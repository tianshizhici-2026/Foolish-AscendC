import { hardware } from './architecture.js'
import { grid, pack, storageClass } from './grid.js'
export const width = 1480

const linear = (a, b, t) => a + (b - a) * t
const line = (a, b, t) => [linear(a[0], b[0], t), linear(a[1], b[1], t)]

// A cubic fan-out with horizontal tangents at both component ports.
// Sample once to keep the data moving at a uniform speed along each bend.
function connection(a, b, curved = false) {
  const mid = (a[0] + b[0]) / 2
  const d = curved
    ? `M${a} C${mid},${a[1]} ${mid},${b[1]} ${b}`
    : `M${a} L${b}`
  const points = [a]
  if (curved) {
    for (let i = 1; i < 40; i++) {
      const t = i / 40, u = 1 - t
      points.push([
        u ** 3 * a[0] + 3 * u * t * mid + t ** 3 * b[0],
        linear(a[1], b[1], t * t * (3 - 2 * t)),
      ])
    }
  }
  return { d, a, b, points: [...points, b], angle: b[0] < a[0] ? 180 : 0 }
}

function motion(points) {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1]
    lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - x, points[i][1] - y))
  }
  const travel = t => {
    const s = lengths.at(-1) * t
    let i = 1
    while (i < lengths.length - 1 && lengths[i] < s) i++
    return line(points[i - 1], points[i], (s - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1))
  }
  travel.fractionAt = point => lengths[points.indexOf(point)] / (lengths.at(-1) || 1)
  return travel
}


export { connection, motion }
const isGlobal = c => c?.bank.space === 'gm'
const isCompute = unit => unit === 'scalar' || hardware.get(unit)?.role === 'compute'

// A transfer port is shared by repeated visits to the same two banks.
// Compute groups come from local writes through an execution unit. Duplicate
// destination addresses automatically produce a fan-in, regardless of opcode.
function graph(core) {
  const ports = new Map(), groups = new Map()
  for (const e of core.events) {
    for (const u of e.updates) {
      if (!u.dest) continue
      const store = isGlobal(u.dest)
      const origin = u.inputs.find(cell => isGlobal(cell) !== store)
      if (origin) {
        const g = store ? u.dest : origin, b = store ? origin : u.dest
        const id = [g.bank.id, b.bank.id, store, e.via.includes('l2')].join('/')
        if (!ports.has(id)) ports.set(id, {
          id, global: g.bank, bank: b.bank, store, via: e.via, cached:e.via.includes('l2'), accesses: [],
        })
        ports.get(id).accesses.push({ g, b, update: u })
        continue
      }
      const processor = e.via.find(isCompute)
      const operands = u.key ? u.inputs.filter(cell => cell !== u.dest) : u.inputs
      if (!processor || store || (operands.length===1 && operands[0]===u.dest)) continue
      const key = [u.dest.bank.id, processor, u.key?.bank.id, ...operands.map(o => o.bank.id)].join('/')
      if (!groups.has(key)) groups.set(key, { processor, output: u.dest.bank, edges: [] })
      groups.get(key).edges.push({ u, operands, source:operands[0] ?? u.dest })
    }
  }
  // Prefer address-dependent work feeding writeback over transient scratch
  // operations. Ties use the size of the dependency group.
  const outputBanks = new Set([...ports.values()].filter(p=>p.store).map(p=>p.bank))
  const rank = g => 4*Number(g.edges.some(e=>e.u.key)) + 2*Number(g.edges[0].operands.length>0) + Number(outputBanks.has(g.output))
  const ordered = [...groups.values()].sort((a,b) => rank(b)-rank(a) || b.edges.length-a.edges.length)
  const panels = ordered.filter((g,i) => i===0 || g.edges.some(e=>e.u.event.op!=='copy'))
  for (const [i,calc] of panels.entries()) {
    calc.panel=core.id+'-'+i
    const destinations = new Set(calc.edges.map(e => e.u.dest))
    calc.targets=i===0 ? calc.output.cells : [...destinations].sort((a,b)=>a.i-b.i)
    calc.sources = [...new Set(calc.edges.map(e => e.source))].sort((a,b) => a.i-b.i)
    calc.indexed = calc.edges.some(e => e.u.key) || destinations.size < calc.edges.length ||
      calc.sources.length!==calc.targets.length ||
      calc.edges.some(e => e.source.i !== e.u.dest.i)
    calc.args = Math.max(1,...calc.edges.map(e => e.operands.length))
    calc.hasKeys = calc.edges.some(e => e.u.key)
    calc.until = Math.max(...calc.edges.map(e => e.u.event.step.finish))
    calc.sorted = [...calc.edges].sort((a,b) => a.source.i-b.source.i)
  }
  const channels = [...ports.values()].sort((a,b) => +a.store - +b.store || a.global.id - b.global.id)
  for (const channel of channels) {
    channel.cells = [...new Set(channel.accesses.map(a => a.g))].sort((a,b) => a.i - b.i)
  }
  const copies=ordered.filter(group=>!panels.includes(group)).flatMap(group=>group.edges)
  return { channels, calc:panels[0], panels, copies }
}

export function activePanel(core, frame) {
  if (frame.overview || core.panels.length<=1) return core.calc
  const u=frame.operations?.byCore[core.id]?.u
  return core.panels.find(p=>p.edges.some(e=>e.u===u)) ??
    core.panels.find(p=>p.edges.some(e=>frame.moving.includes(e.u.event))) ??
    core.panels.find(p=>p.edges.some(e=>e.u.event.step===frame.step)) ?? core.calc
}

// Hardware geometry is independent of the operator, number of active
// cores and playback step. Inactive lanes keep the very same ports.
const lanes=3, coreHeight=258, coreSpacing=274
const routing = (a,b) => ({wire:connection(a,b,a[1]!==b[1]),refs:[]})
const waypoints = (points,angle=0) => ({
  wire:{d:'M'+points.join('L'),points,a:points[0],b:points.at(-1),angle},refs:[],
})
function coreGeometry(id, plan, slots, offset) {
  const profile=plan.grid
  const core=plan.cores[id] ?? {id,note:'空闲',events:[],banks:[],units:new Set(),idle:true}
  const {channels,calc,panels,copies}=graph(core)
  const y=102+offset+id*coreSpacing
  const gate={x:625,right:755}
  const local={x:800,right:1060}
  const alu={x:1110,right:1422}
  const grids={
    ub:grid(profile.ub,local.x+10,y+73,240,120),
    dcache:grid(profile.dcache,gate.x+7,y+173,116,68,2),
    scalar:grid(profile.scalar,local.x+73,y+217,179,25),
    inputs:grid(profile.inputs,alu.x+10,y+67,292,80),
    results:grid(profile.results,alu.x+10,y+195,292,32,4),
  }
  grids.inputs.h=Math.min(25,grids.inputs.h)
  for (const surface of Object.values(grids)) surface.cells=[]
  pack(core.banks,grids,slots)
  const buses={
    load:routing([gate.right,y+64],[local.x,y+86]),
    save:routing([local.x,y+163],[gate.right,y+119]),
    read:routing([gate.right,y+228],[local.x,y+229.5]),
    fromCache:waypoints([[gate.right,y+205],[1084,y+205],[1084,y+153],[alu.x,y+153]]),
    fromReg:routing([local.right,y+230],[alu.x,y+230]),
    toReg:routing([alu.x,y+211],[local.right,y+219]),
    fromRegToUb:waypoints([[839,y+213],[839,y+200]],-90),
    result:routing([alu.x,y+185],[local.right,y+176]),
  }
  for (let j=0;j<profile.inputs.rows;j++) {
    const yIn=grids.inputs.pos(j*grids.inputs.cols)[1]
    buses['in'+j]=routing([local.right,yIn],[alu.x,yIn])
  }
  for (const copy of copies) {
    const {source,u}=copy
    const route=source.bank.space==='scalar' && u.dest.bank.space==='ub' ? buses.fromRegToUb : null
    if (route) route.refs.push({update:u,cell:source})
    copy.travel=motion([slots.get(source.uid),...(route?.wire.points ?? []),slots.get(u.dest.uid)])
  }
  const c = {...core,x:610,right:1440,y,h:coreHeight,gate,local,alu,grids,calc,panels,channels,buses,copies}
  for (const panel of panels) matrixGeometry(c,panel,slots)
  return c
}

function matrixGeometry(c,calc,slots) {
  const {inputs,results}=c.grids
  calc.dest=cell=>results.pos(cell.i)
  calc.input=(cell,k)=>inputs.pos(cell.i+(k+Number(calc.hasKeys))*inputs.cols)
  for (const edge of calc.edges) {
    edge.start=calc.input(edge.source,0)
    edge.end=calc.dest(edge.u.dest)
    edge.panel=calc.panel
    edge.arrivals=[]
    const [x]=edge.start, [dx,dy]=edge.end
    const startY=c.y+147, stopY=dy-20, mid=(startY+stopY)/2
    edge.path=`M${x} ${startY}C${x} ${mid} ${dx} ${mid} ${dx} ${stopY}`
    edge.travel=t=>{
      const s=t*t*(3-2*t)
      return [linear(x,dx,s),linear(edge.start[1],dy,t)]
    }
    function input(cell,k) {
      const kind=storageClass(cell.bank.space)
      const port=kind==='dcache' ? 'fromCache' : kind==='scalar' ? 'fromReg' : 'in'+(k+Number(calc.hasKeys))
      const bus=c.buses[port]
      bus.refs.push({update:edge.u,cell})
      const goal=calc.input(edge.source,k)
      edge.arrivals.push({cell,travel:motion([slots.get(cell.uid),...bus.wire.points,goal])})
    }
    edge.operands.forEach(input)
    if (edge.u.key) input(edge.u.key,-1)
    const dest=edge.u.dest
    const back=c.buses[dest.bank.space==='scalar'?'toReg':'result']
    back.refs.push({update:edge.u,cell:dest})
    edge.back=motion([edge.end,...back.wire.points,slots.get(dest.uid)])
  }
}

function connectMemory(c,gm,l2,slots) {
  const {y,gate,buses}=c
  const cache=c.grids.l2
  const ports=[
    ['mte2',.21,64],['mte3',.49,119],['dcache',.81,198],
  ]
  for (const [name,fraction,dy] of ports) {
    const left=[l2.right,cache.y+cache.dy*cache.rows*fraction]
    const right=[gate.x,y+dy]
    buses[name]=name==='mte3' ? routing(right,left) : routing(left,right)
  }
  for (const p of c.channels) {
    const row=gm.rows.find(r=>r.bank===p.global)
    const viaCache = p.via.includes('dcache')
    const bus=buses[p.store?'mte3':viaCache?'dcache':'mte2']
    const inner=viaCache ? (p.bank.space==='scalar' ? buses.read : null) :
      buses[p.store?'save':'load']
    const outer=p.store ? row.outbound : row.inbound
    if (p.cached) {
      outer.refs.push(...p.accesses)
      bus.refs.push(...p.accesses)
    }
    if (inner) inner.refs.push(...p.accesses)
    // A trace without an L2 access bypasses the cache and its readout.
    const direct=p.store ? routing(bus.wire.a,outer.wire.b) : routing(outer.wire.a,bus.wire.b)
    if (!p.cached) {
      buses['direct'+p.id]=direct
      direct.refs.push(...p.accesses)
    }
    for (const a of p.accesses) {
      const atGM=slots.get(a.g.uid), atLocal=slots.get(a.b.uid)
      const cacheIndex=row.grid.cols*row.index+a.g.i
      const pos=cache.pos(cacheIndex)
      if (p.cached) cache.cells[cacheIndex]=a.g
      const via=p.cached ? [outer.wire, bus.wire] : [direct.wire]
      const [from,to]=via
      const travel=[]
      if (p.store) {
        travel.push(atLocal,...(inner?.wire.points??[]),...via.at(-1).points)
        if (to) travel.push(pos,[l2.x+11,pos[1]],[l2.x+11,from.a[1]],...from.points)
        travel.push(atGM)
      } else {
        travel.push(atGM,...from.points)
        if (to) travel.push([l2.x+11,from.b[1]],[l2.x+11,pos[1]],pos,...to.points)
        travel.push(...(inner?.wire.points??[]),atLocal)
      }
      a.travel=motion(travel)
      if (p.cached) a.cacheFraction=a.travel.fractionAt(pos)
      if (p.store && a.update.inputs.includes(a.g)) a.mergeFraction=a.travel.fractionAt(from.b)
    }
  }
}

export function layout(plan) {
  const slots = new Map()
  const extra=(plan.dispatch.capacity-3)*50
  const host = {offset:120+extra,center:85+extra/2,row:i=>35+50*i,detail:188+extra}
  const cores = Array.from({length:lanes},(_,id)=>coreGeometry(id,plan,slots,host.offset))
  const gh=128+94*plan.grid.gm.rows
  const gm={x:15,right:352,y:150+host.offset,h:gh}
  const l2={x:411,right:566,y:118+host.offset,h:Math.max(690,gh+58)}
  const bottom=Math.max(cores.at(-1).y+coreHeight,gm.y+gh+12,l2.y+l2.h)
  gm.rows=Array.from({length:plan.grid.gm.rows},(_,index)=>{
    const bank=plan.global[index]
    const y=gm.y+110+94*index
    const cols=plan.grid.gm.cols
    const row=grid({cols,rows:1,capacity:cols},31,y-19,305,38,4)
    if (bank) for (const cell of bank.cells) slots.set(cell.uid,row.pos(cell.i))
    return {index,bank,y,grid:row,
      inbound:routing([gm.right,y-7],[l2.x,y-7]),
      outbound:routing([l2.x,y+7],[gm.right,y+7])}
  })
  for(const c of cores) {
    const section=(l2.h-78)/lanes
    c.grids.l2=grid(plan.grid.l2,l2.x+25,l2.y+48+c.id*section,124,section-12,3)
    c.grids.l2.cells=[]
    connectMemory(c,gm,l2,slots)
  }
  return {width,height:bottom+126,activeBottom:bottom+12,host,gm,l2,slots,cores}
}
