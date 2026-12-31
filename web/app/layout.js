import { hardware } from './architecture.js'
import { bufferShape, grid, pack, storageClass, bankBands, position } from './grid.js'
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
  const ports = new Map(), groups = new Map(), transfers=[]
  for (const e of core.events) {
    for (const u of e.updates) {
      if (!u.dest) continue
      if (u.receiver) continue // Resolved after both cores have physical slots.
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
      if (e.via.includes('mte1') && u.inputs.length) {
        transfers.push({source:u.inputs[0],u})
        continue
      }
      const processor = e.via.find(isCompute)
      const operands = u.key ? u.inputs.filter(cell => cell !== u.dest) : u.inputs
      if (!processor || store || (!core.parallel && !core.dynamic && operands.length===1 && operands[0]===u.dest)) continue
      // Broadcast and dot products reuse operand addresses. Bind ALU
      // columns to instruction lanes instead of the first input address.
      const {shape,major}=u.dest.bank
      const parallel=core.parallel || processor==='cube' || (!!shape && !u.key)
      // Replay wide instructions one visual row at a time. For a short
      // column operation (including a swap), keep all its lanes together.
      const laneGroup=!shape || e.batch.count<=4 ? 0 : shape[1]<=4
        ? position(u.dest.i,...shape,major)[0] : Math.floor(e.index/4)
      const key = parallel ? e.batch.id+'/'+laneGroup : [core.dynamic?e.id:'',u.dest.bank.id, processor, u.key?.bank.id, ...operands.map(o => o.bank.id)].join('/')
      if (!groups.has(key)) groups.set(key, { processor, parallel, output: u.dest.bank, edges: [] })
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
    calc.targets=calc.parallel ? [...destinations] : i===0 && !core.dynamic ? calc.output.cells : [...destinations].sort((a,b)=>a.i-b.i)
    calc.sources = [...new Set(calc.edges.map(e => e.source))].sort((a,b) => a.i-b.i)
    calc.indexed = !calc.parallel && (calc.edges.some(e => e.u.key) || destinations.size < calc.edges.length ||
      calc.sources.length!==calc.targets.length ||
      calc.edges.some(e => e.source.i !== e.u.dest.i))
    calc.args = Math.max(1,...calc.edges.map(e => e.operands.length))
    calc.hasKeys = calc.edges.some(e => e.u.key)
    calc.until = Math.max(...calc.edges.map(e => calc.parallel?e.u.event.batch.end:e.u.event.step.finish))
    calc.sorted = [...calc.edges].sort((a,b) => a.source.i-b.source.i)
  }
  const channels = [...ports.values()].sort((a,b) => +a.store - +b.store || a.global.id - b.global.id)
  for (const channel of channels) {
    channel.cells = [...new Set(channel.accesses.map(a => a.g))].sort((a,b) => a.i - b.i)
  }
  const copies=transfers.concat(ordered.filter(group=>!panels.includes(group)).flatMap(group=>group.edges))
  return { channels, calc:panels[0], panels, copies }
}

export function activePanel(core, frame) {
  if (core.panels.length<=1) return core.calc
  const u=frame.operations?.byCore[core.id]?.u
  if (frame.overview && !core.calc.output.shape) return core.calc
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
function bufferGrid(core,top,bottom,bands,slots) {
  if (bands) {
    const {rows}=bands.place(ub.x+6,top+39,ub.end-ub.x-12,bottom-top-42,slots)
    return {rowsByBank:rows,capacity:rows.reduce((n,r)=>n+r.bank.size,0)}
  }
  const shape=bufferShape(core.banks)
  const banks=[...shape.groups.keys()]
  // Adjacent banks with the same column titles share one caption strip.
  const ends=banks.filter((bank,i)=>bank.cells.some(c=>c.label) &&
    !bank.cells.every((c,j)=>banks[i+1]?.cells[j]?.label===c.label))
    .map(bank=>shape.groups.get(bank).start+shape.cols)
  const labelHeight=ends.length?Math.min(21,Math.floor((bottom-top-50)*.15/ends.length)):0
  const height=bottom-top-50-labelHeight*ends.length
  const pitch=height/Math.max(1,shape.rows)
  const heading=!core.dynamic && pitch>=78 && height>300 ? 30 : 0
  const gutter=heading ? 0 : 90
  const surface=grid(shape,ub.x+11+gutter,top+40+heading/2,
    ub.end-ub.x-22-gutter,height,pitch<26?3:4)
  surface.h-=heading
  if (ends.length) {
    const position=surface.pos
    surface.labelHeight=labelHeight
    surface.showLabel=i=>ends.includes((Math.floor(i/shape.cols)+1)*shape.cols)
    surface.pos=i=>{
      const [x,y]=position(i)
      return [x,y+ends.filter(end=>i>=end).length*labelHeight]
    }
  }
  surface.gutter=gutter
  return surface
}

// AIC memories have different widths and no common UB address space.
// Keep one grid per declared bank and share the same physical slot map.
function cubeStorage(core,top,bottom,slots,bands) {
  if (bands) return bands.place(ub.x,top,ub.end-ub.x,bottom-top,slots)
  const order=['l1','l0a','l0b','bt','l0c']
  const banks=[...core.banks].sort((a,b)=>order.indexOf(a.space)-order.indexOf(b.space))
  const bridge=core.units.has('mte1') ? Math.min(26,(bottom-top)*.13) : 0
  const labeled=banks.filter(b=>b.cells.some(c=>c.label)).length
  const labelHeight=Math.min(17,(bottom-top-bridge)/(banks.length+labeled)*.55)
  const h=(bottom-top-bridge-labeled*labelHeight)/banks.length
  let y=top, mte1
  const rows=banks.map(bank=>{
    if (bridge && bank.space!=='l1' && !mte1) {
      mte1=[(ub.x+ub.end)/2,y+bridge/2]
      y+=bridge
    }
    const cols=bank.size
    const surface=grid({cols,rows:1,capacity:cols},ub.x+136,y+3,ub.end-ub.x-143,h-6,3)
    surface.cells=bank.cells
    surface.labelHeight=labelHeight
    for (const cell of surface.cells) slots.set(cell.uid,surface.pos(cell.i))
    const row={bank,surface,y,h:h+(bank.cells.some(c=>c.label)?labelHeight:0)}
    y+=row.h
    return row
  })
  return {rows,mte1}
}

function coreGeometry(core, profile, slots, y, h, bands) {
  const {channels,calc,panels,copies}=graph(core)
  const cube=core.kind==='aic'
  const dense=h<230
  const top=y+(dense?40:ub.top), bottom=y+h-(dense?8:13)
  const hasCache=core.units.has('dcache') || core.banks.some(b=>b.space==='dcache')
  const registers=!cube && core.banks.some(b=>b.space==='scalar')
  const ubBottom=bottom-(registers?45:0)
  const gateBottom=bottom-(hasCache?106:0)
  const read=top+(gateBottom-top)*.24, write=top+(gateBottom-top)*.78
  const gateH=Math.min(70,(gateBottom-top)*.44)
  const local={x:ub.x,right:ub.end}
  const processorH=dense?24:h<350?34:54
  const gap=dense?4:8
  const scalar=top+gap+processorH/2, vector=scalar+processorH+gap
  const inputTop=(cube?scalar:vector)+processorH/2+gap
  // Keep a single pitch for all panels in this core. Only the active
  // panel changes as instructions reuse the same processor.
  const cols=Math.max(bands?3:4,...panels.flatMap(p=>p.parallel?[p.edges.length]:[...p.sources,...p.targets].map(c=>c.i+1)))
  const rows=Math.max(1,...panels.map(p=>p.args+Number(p.hasKeys)))
  const indexH=dense?15:23
  const space=bottom-indexH-inputTop
  const middle=bands?Math.min(52,space*.19):dense?20:Math.max(31,space*.31)
  const dy=Math.min(66,(space-middle)/(rows+1))
  const resultTop=bottom-indexH-dy
  const gridX=alu.x+10,gridW=alu.w-20
  const grids={
    ...(!cube && {ub:bufferGrid(core,top,ubBottom,bands,slots)}),
    inputs:grid({cols,rows,capacity:cols*rows},gridX,inputTop,gridW,dy*rows),
    results:grid({cols,rows:1,capacity:cols},gridX,resultTop,gridW,dy),
  }
  if (hasCache) grids.dcache=grid(profile.dcache,gate.x+6,bottom-73,gate.end-gate.x-12,67,2)
  if (registers) grids.scalar=grid(profile.scalar,ub.x+79,bottom-29,ub.end-ub.x-89,25)
  for (const surface of Object.values(grids)) surface.cells=[]
  const storage=cube?cubeStorage(core,top,bottom,slots,bands):null
  if (!cube) pack(core.banks,grids,slots)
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
    const bridge=storage?.mte1
    const points=bridge ? [[slots.get(source.uid)[0],bridge[1]]] : route?.wire.points ?? []
    copy.travel=motion([slots.get(source.uid),...points,slots.get(u.dest.uid)])
  }
  const c={...core,x:device.core,right:device.right,y,h,top,bottom,ubBottom,gate,gateH,read,write,
    storage,local,alu,scalar,vector,processorH,signalStart,signalEnd,signY,grids,calc,panels,channels,buses,copies}
  for (const panel of panels) matrixGeometry(c,panel,slots)
  return c
}

function matrixGeometry(c,calc,slots) {
  const {inputs,results}=c.grids
  const lanes=new Map(calc.edges.map((e,i)=>[e.u.dest,i]))
  calc.column=cell=>calc.parallel?lanes.get(cell):cell.i
  calc.dest=cell=>results.pos(calc.column(cell))
  for (const edge of calc.edges) {
    edge.column=calc.parallel?lanes.get(edge.u.dest):edge.source.i
    edge.start=inputs.pos(edge.column+Number(calc.hasKeys)*inputs.cols)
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
      const goal=inputs.pos(edge.column+(k+Number(calc.hasKeys))*inputs.cols)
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
  const write=c.kind==='aic'?'fix':'mte3'
  const ports=[['mte2',c.read],[write,c.write]]
  if (c.grids.dcache) ports.push(['dcache',c.bottom-47])
  for (const [name,cy] of ports) {
    const left=[l2.right,cy],right=[gate.x,cy]
    buses[name]=name===write ? routing(right,left) : routing(left,right)
  }
  for (const p of c.channels) {
    const row=gm.rows.find(r=>r.bank===p.global)
    const viaCache = p.via.includes('dcache')
    const scalarRead=!p.store && p.via.includes('scalar') && !p.via.includes('mte2') && !viaCache
    if (scalarRead && !buses.scalarRead) {
      const y=c.top-5
      buses.scalarRead=waypoints([[l2.right,c.read-10],[gate.x-6,c.read-10],[gate.x-6,y],[alu.x-9,y],[alu.x-9,c.scalar],[alu.x,c.scalar]])
    }
    const bus=buses[p.store?write:scalarRead?'scalarRead':viaCache?'dcache':'mte2']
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
      const cacheIndex=(row.cacheStart??row.stride*row.index)+a.g.i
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
  const narrow=banks.length>=6 && banks.every(b=>b.size<=4)
  const cols=narrow?4:8
  return banks.map((bank,index)=>{
    const top=index===0?59:67+first+pitch*(index-1)
    const h=index===0?first:pitch-7
    const side=narrow && index>0
    const y=top+(side?h*.38:compact?index===0?50:h*.54+4:index===0?75:h*.53)
    const band=side?Math.min(38,h*.58):compact?Math.min(36,h-49):h*.38
    const inset=side?226:0
    const row=grid({cols,rows:1,capacity:cols},memory.left+inset,y-band/2,memory.width-inset,band,5)
    for (const cell of bank.cells) slots.set(cell.uid,row.pos(cell.i))
    const port=(offset,save)=>{
      const a=[gm.right,y+offset], b=[l2.x,y+offset]
      return save?routing(b,a):routing(a,b)
    }
    return {index,bank,top,h,y,side,stride:cols,grid:row,inbound:port(-6,false),outbound:port(6,true)}
  })
}

function matrixMemory(gm,l2,bands,slots) {
  const {rows}=bands.place(30,59,526,gm.h-165,slots)
  let cacheStart=0
  return rows.map(({bank,surface:grid,x,y:top,w,h},index)=>{
    // Two neighbouring tensors have distinct ports on the same GM edge.
    const y=top+h*(w===526 ? .5 : x===30 ? .32 : .68)
    const port=offset=>offset<0?routing([gm.right,y+offset],[l2.x,y+offset]):
      routing([l2.x,y+offset],[gm.right,y+offset])
    const row={bank,index,grid,x,top,w,h,y,cacheStart,inbound:port(-6),outbound:port(6)}
    cacheStart+=bank.size
    return row
  })
}

function storagePlan(core) {
  if (!core.banks.some(b=>b.shape || b.size>8)) return
  if (core.kind==='aic') {
    const order=['l1','l0a','l0b','bt','l0c']
    const banks=[...core.banks].sort((a,b)=>order.indexOf(a.space)-order.indexOf(b.space))
    return bankBands(banks,'cube')
  }
  return bankBands(core.banks.filter(b=>storageClass(b.space)==='ub'),'ub')
}

function connectDirect(cores,slots) {
  const links=[]
  for (const from of cores) for (const event of from.events) {
    if (!event.receiver) continue
    const to=cores[event.receiver.id]
    const [u]=event.updates,source=u.inputs[0]
    const key='c2v'+to.id
    if (!from.buses[key]) {
      const rail=gate.x-28-8*Object.keys(from.buses).filter(k=>k.startsWith('c2v')).length
      const y=to.units.has('mte2')?to.read+to.gateH/2+12:to.read
      const route=waypoints([[gate.x,from.write],[rail,from.write],[rail,y],[ub.x,y]])
      route.wire.direct=true
      from.buses[key]=route
      to.directInput=true
      links.push({from,to,route})
    }
    const route=from.buses[key]
    const ref={update:u,cell:source,b:u.dest}
    route.refs.push(ref)
    from.buses.save.refs.push(ref)
    from.copies.push({source,u,travel:motion([slots.get(source.uid),...from.buses.save.wire.points,
      ...route.wire.points,slots.get(u.dest.uid)])})
  }
  return links
}

export function layout(plan) {
  const slots=new Map()
  const extra=(plan.dispatch.capacity-3)*50
  const host={center:85+extra/2,row:i=>35+50*i,detail:188+extra,height:219+extra,extra:memory.extra}
  const lanes=plan.cores.length
  const cube=plan.cores.some(c=>c.kind==='aic')
  const bands=plan.cores.map(storagePlan)
  const matrix=plan.global.some(b=>b.shape || b.size>8)
  const priority=b=>(b.shape?.[0]>1?0:2)+Number(!b.output)
  const global=matrix && bankBands([...plan.global].sort((a,b)=>priority(a)-priority(b)),'gm')
  const gap=plan.events.some(e=>e.receiver)?66:cube?32:matrix?24:12
  const base=device.bottom-device.top
  const available=Math.max(base,matrix?global.minHeight+173:0)
  const heights=plan.cores.map((core,i)=>{
    const reserves=62+(core.kind==='aic'?0:42)+(core.banks.some(b=>b.space==='scalar')?45:0)
    return bands[i]?Math.max(318,bands[i].minHeight+reserves):cube?297:0
  })
  const needed=heights.reduce((sum,h)=>sum+h,0)+gap*(lanes-1)
  const extent=Math.max(available,needed)
  const height=device.height+extent-base
  let y=device.top
  const cores=plan.cores.map((core,i)=>{
    const h=heights[i]+(extent-needed)/lanes
    const c=coreGeometry(core,plan.grid,slots,y,h,bands[i])
    y+=h+gap
    return c
  })
  const gm={...memory,right:memory.x+memory.w,matrix}
  const l2={x:cache.x,right:cache.end,y:device.top,h:extent}
  if (matrix) gm.h+=extent-base
  gm.rows=matrix?matrixMemory(gm,l2,global,slots):memoryRows(plan,gm,l2,slots)
  for (const c of cores) {
    const section=(l2.h-60)/lanes
    const rows=matrix?Math.ceil(plan.global.reduce((n,b)=>n+b.size,0)/4):gm.rows.length*gm.rows[0].stride/4
    c.grids.l2=grid({cols:4,rows,capacity:4*rows},l2.x+19,l2.y+60+c.id*section,112,section-12,3)
    c.grids.l2.cells=[]
    connectMemory(c,gm,l2,slots)
  }
  return {direct:connectDirect(cores,slots),width:device.width,height,activeBottom:height,host,gm,l2,slots,cores}
}
