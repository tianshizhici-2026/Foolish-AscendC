import { hardware } from './architecture.js'
import { bufferShape, grid, pack, storageClass } from './grid.js'
import {device,gm as memory,l2 as cache,gate,ub,alu} from './chip.js'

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
      if (!processor || store || (!core.dynamic && operands.length===1 && operands[0]===u.dest)) continue
      const key = [core.dynamic?e.id:'',u.dest.bank.id, processor, u.key?.bank.id, ...operands.map(o => o.bank.id)].join('/')
      if (!groups.has(key)) groups.set(key, { processor, output: u.dest.bank, edges: [] })
      groups.get(key).edges.push({ u, operands, source:operands[0] ?? u.dest })
    }
  }
  // Prefer address-dependent work feeding writeback over transient scratch
  // operations. Ties use the size of the dependency group.
  const outputBanks = new Set([...ports.values()].filter(p=>p.store).map(p=>p.bank))
  const rank = g => (core.dynamic && g.output.key===core.primary && g.edges[0].operands.length?8:0) + 4*Number(g.edges.some(e=>e.u.key)) + 2*Number(g.edges[0].operands.length>0) + Number(outputBanks.has(g.output))
  const ordered = [...groups.values()].sort((a,b) => rank(b)-rank(a) ||
    (core.dynamic?b.edges[0].u.at-a.edges[0].u.at:b.edges.length-a.edges.length))
  const panels = ordered.filter((g,i) => i===0 || g.edges.some(e=>e.u.event.op!=='copy'))
  for (const [i,calc] of panels.entries()) {
    calc.panel=core.id+'-'+i
    const destinations = new Set(calc.edges.map(e => e.u.dest))
    calc.targets=i===0 && !core.dynamic ? calc.output.cells : [...destinations].sort((a,b)=>a.i-b.i)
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

// Keep ports fixed throughout playback. Allocate one lane per recorded core.
const routing = (a,b) => ({wire:connection(a,b,a[1]!==b[1]),refs:[]})
const waypoints = (points,angle=0) => ({
  wire:{d:'M'+points.join('L'),points,a:points[0],b:points.at(-1),angle},refs:[],
})
// Reserve space inside the UB shell before resolving any transfer endpoints.
function bufferGrid(core,top,bottom) {
  const shape=bufferShape(core.banks)
  const height=bottom-top-50
  const pitch=height/Math.max(1,shape.rows)
  const heading=!core.dynamic && pitch>=78 && height>300 ? 30 : 0
  const gutter=heading ? 0 : 90
  const surface=grid(shape,ub.x+11+gutter,top+40+heading/2,
    ub.end-ub.x-22-gutter,height,pitch<26?3:4)
  surface.h-=heading
  surface.gutter=gutter
  return surface
}
function coreGeometry(core, profile, slots, y, h) {
  const {channels,calc,panels,copies}=graph(core)
  const dense=h<230
  const top=y+(dense?40:ub.top), bottom=y+h-(dense?8:13)
  const hasCache=core.units.has('dcache') || core.banks.some(b=>b.space==='dcache')
  const registers=core.banks.some(b=>b.space==='scalar')
  const ubBottom=bottom-(registers?45:0)
  const gateBottom=bottom-(hasCache?106:0)
  const read=top+(gateBottom-top)*.24, write=top+(gateBottom-top)*.78
  const gateH=Math.min(70,(gateBottom-top)*.44)
  const local={x:ub.x,right:ub.end}
  const processorH=dense?24:h<350?34:54
  const gap=dense?4:8
  const scalar=top+gap+processorH/2, vector=scalar+processorH+gap
  const inputTop=vector+processorH/2+gap
  // Keep a single pitch for all panels in this core. Only the active
  // panel changes as instructions reuse the same processor.
  const cols=Math.max(4,...panels.flatMap(p=>[...p.sources,...p.targets].map(c=>c.i+1)))
  const rows=Math.max(1,...panels.map(p=>p.args+Number(p.hasKeys)))
  const indexH=dense?15:23
  const space=bottom-indexH-inputTop
  const middle=dense?20:Math.max(31,space*.31)
  const dy=Math.min(66,(space-middle)/(rows+1))
  const resultTop=bottom-indexH-dy
  const gridX=alu.x+10,gridW=alu.w-20
  const grids={
    ub:bufferGrid(core,top,ubBottom),
    inputs:grid({cols,rows,capacity:cols*rows},gridX,inputTop,gridW,dy*rows),
    results:grid({cols,rows:1,capacity:cols},gridX,resultTop,gridW,dy),
  }
  if (hasCache) grids.dcache=grid(profile.dcache,gate.x+6,bottom-73,gate.end-gate.x-12,67,2)
  if (registers) grids.scalar=grid(profile.scalar,ub.x+79,bottom-29,ub.end-ub.x-89,25)
  for (const surface of Object.values(grids)) surface.cells=[]
  pack(core.banks,grids,slots)
  const signalStart=inputTop+rows*dy+2, signalEnd=resultTop-2
  const signY=(signalStart+signalEnd)/2
  const buses={
    load:routing([gate.end,read],[local.x,read]),
    save:routing([local.x,Math.min(ubBottom-12,write)],[gate.end,write]),
    result:routing([alu.x,resultTop+dy/2],[local.right,Math.min(ubBottom-12,resultTop+dy/2)]),
  }
  if (hasCache) {
    const rail=ub.end+25
    buses.read=routing([gate.end,bottom-17],[local.x,bottom-17])
    buses.fromCache=waypoints([[gate.end,bottom-39],[rail,bottom-39],[rail,signY],[alu.x,signY]])
  }
  if (registers) {
    buses.fromReg=routing([local.right,bottom-12],[alu.x,resultTop])
    buses.toReg=routing([alu.x,resultTop+dy/2],[local.right,bottom-22])
    buses.fromRegToUb=waypoints([[ub.x+50,bottom-33],[ub.x+50,ubBottom]],-90)
  }
  for (let j=0;j<rows;j++) {
    const yIn=grids.inputs.pos(j*cols)[1]
    buses['in'+j]=routing([local.right,yIn],[alu.x,yIn])
  }
  for (const copy of copies) {
    const {source,u}=copy
    const route=source.bank.space==='scalar' && u.dest.bank.space==='ub' ? buses.fromRegToUb : null
    if (route) route.refs.push({update:u,cell:source})
    copy.travel=motion([slots.get(source.uid),...(route?.wire.points ?? []),slots.get(u.dest.uid)])
  }
  const c={...core,x:device.core,right:device.right,y,h,top,bottom,ubBottom,gate,gateH,read,write,
    local,alu,scalar,vector,processorH,signalStart,signalEnd,signY,grids,calc,panels,channels,buses,copies}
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
    const startY=c.signalStart, stopY=c.signalEnd, mid=c.signY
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
  const {gate,buses}=c
  const cache=c.grids.l2
  const ports=[['mte2',c.read],['mte3',c.write]]
  if (c.grids.dcache) ports.push(['dcache',c.bottom-47])
  for (const [name,cy] of ports) {
    const left=[l2.right,cy],right=[gate.x,cy]
    buses[name]=name==='mte3' ? routing(right,left) : routing(left,right)
  }
  for (const p of c.channels) {
    const row=gm.rows.find(r=>r.bank===p.global)
    const viaCache = p.via.includes('dcache')
    const scalarRead=!p.store && p.via.includes('scalar') && !p.via.includes('mte2') && !viaCache
    if (scalarRead && !buses.scalarRead) {
      const y=c.top-5
      buses.scalarRead=waypoints([[l2.right,c.read-10],[gate.x-6,c.read-10],[gate.x-6,y],[alu.x-9,y],[alu.x-9,c.scalar],[alu.x,c.scalar]])
    }
    const bus=buses[p.store?'mte3':scalarRead?'scalarRead':viaCache?'dcache':'mte2']
    const inner=scalarRead?null:viaCache ? (p.bank.space==='scalar' ? buses.read : null) :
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
        if (to) travel.push([l2.right-6,bus.wire.b[1]],[l2.right-6,pos[1]],pos,[l2.x+11,pos[1]],[l2.x+11,from.a[1]],...from.points)
        travel.push(atGM)
      } else {
        travel.push(atGM,...from.points)
        if (to) travel.push([l2.x+11,from.b[1]],[l2.x+11,pos[1]],pos,[l2.right-6,pos[1]],[l2.right-6,bus.wire.a[1]],...to.points)
        travel.push(...(inner?.wire.points??[]),atLocal)
      }
      a.travel=motion(travel)
      if (p.cached) a.cacheFraction=a.travel.fractionAt(pos)
      if (p.store && a.update.inputs.includes(a.g)) a.mergeFraction=a.travel.fractionAt(from.b)
    }
  }
}

// Order the displayed banks independently of bank ids and event addresses.
// The same row determines the GM slots, both ports and the L2 cache index.
function memoryRows(plan,gm,l2,slots) {
  const order=['out','Z','self','index','src','X','Y']
  const rank=b=>b.output?-2:b.role==='indices'?-1:order.includes(b.name)?order.indexOf(b.name):order.length
  const banks=[...plan.global].sort((a,b)=>rank(a)-rank(b))
  const compact=banks.length>=5 || banks.filter(b=>b.output).length>1
  const first=compact?150:207
  const pitch=(compact?363:306)/Math.max(1,banks.length-1)
  const cols=8
  return banks.map((bank,index)=>{
    const top=index===0?59:67+first+pitch*(index-1)
    const h=index===0?first:pitch-7
    const y=top+(compact?index===0?50:h*.54+4:index===0?75:h*.53)
    const band=compact?Math.min(36,h-49):h*.38
    const row=grid({cols,rows:1,capacity:cols},memory.left,y-band/2,memory.width,band,5)
    for (const cell of bank.cells) slots.set(cell.uid,row.pos(cell.i))
    const port=(offset,save)=>{
      const a=[gm.right,y+offset], b=[l2.x,y+offset]
      return save?routing(b,a):routing(a,b)
    }
    return {index,bank,top,h,y,grid:row,inbound:port(-6,false),outbound:port(6,true)}
  })
}

export function layout(plan) {
  const slots=new Map()
  const extra=(plan.dispatch.capacity-3)*50
  const host={center:85+extra/2,row:i=>35+50*i,detail:188+extra,height:219+extra,extra:memory.extra}
  const lanes=plan.cores.length
  const gap=12,h=(device.bottom-device.top+gap)/Math.max(1,lanes)-gap
  const cores=plan.cores.map((core,i)=>coreGeometry(core,plan.grid,slots,device.top+i*(h+gap),h))
  const gm={...memory,right:memory.x+memory.w}
  const l2={x:cache.x,right:cache.end,y:device.top,h:device.bottom-device.top}
  gm.rows=memoryRows(plan,gm,l2,slots)
  for (const c of cores) {
    const section=(l2.h-60)/lanes
    const rows=gm.rows.length*2
    c.grids.l2=grid({cols:4,rows,capacity:4*rows},l2.x+19,l2.y+60+c.id*section,112,section-12,3)
    c.grids.l2.cells=[]
    connectMemory(c,gm,l2,slots)
  }
  return {width:device.width,height:device.height,activeBottom:device.height,host,gm,l2,slots,cores}
}
