import { hardware } from './architecture.js'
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
  return t => {
    const s = lengths.at(-1) * t
    let i = 1
    while (i < lengths.length - 1 && lengths[i] < s) i++
    return line(points[i - 1], points[i], (s - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1))
  }
}


export { connection, motion }
export const spread = (n, i, cx, pitch) => cx + (i - (n - 1) / 2) * pitch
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
        const id = [g.bank.id, b.bank.id, store].join('/')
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
      calc.edges.some(e => calc.sources.indexOf(e.source) !== calc.targets.indexOf(e.u.dest))
    calc.op = calc.edges.find(e => e.u.event.op !== 'copy')?.u.event.op ?? calc.edges[0].u.event.op
    calc.args = Math.max(1,...calc.edges.map(e => e.operands.length))
    calc.hasKeys = calc.edges.some(e => e.u.key)
    calc.until = Math.max(...calc.edges.map(e => e.u.event.step.finish))
    calc.sorted = [...calc.edges].sort((a,b) => a.source.i-b.source.i)
  }
  const channels = [...ports.values()].sort((a,b) => +a.store - +b.store || a.global.id - b.global.id)
  for (const channel of channels) {
    channel.cells = [...new Set(channel.accesses.map(a => a.g))].sort((a,b) => a.i - b.i)
  }
  return { channels, calc:panels[0], panels }
}

export function activePanel(core, frame) {
  if (frame.overview || core.panels.length<=1) return core.calc
  return core.panels.find(p=>p.edges.some(e=>frame.moving.includes(e.u.event))) ??
    core.panels.find(p=>p.edges.some(e=>e.u.event.step===frame.step)) ?? core.calc
}

function coreGeometry(core, y, count) {
  const {channels, calc, panels} = graph(core)
  const single = count === 1
  const gap = single ? 78 : count > 2 ? 43 : 53
  const sinks = new Set(channels.filter(p => p.store).map(p => p.bank))
  const banks = [...core.banks].sort((a,b) => Number(sinks.has(a))-Number(sinks.has(b)))
  const lineSizes = banks.map(bank => bank.size > 4 ? Math.max(63, gap) : gap)
  const body = lineSizes.reduce((a,b) => a+b,0)
  const h = Math.max(single ? 376 : 208, body + 86, channels.length * 37 + 90,
    ...panels.map(p=>p.indexed ? 256 + p.args * 32 : (p.args+1)*44+76))
  const x = single ? 625 : 667
  const local = { x: x + 156, right: single ? 1068 : 1055 }
  const alu = { x: single ? 1116 : 1109, right: 1421 }
  const gate = { x: x + 17, right: x + 111 }
  const lineStart = y + 73
  let top = lineStart
  const rows = banks.map((bank, i) => {
    const height = lineSizes[i] * (h-86) / body
    const cy = top + height/2
    const wide = bank.size > 4
    const label = wide ? 0 : 68
    const center = (local.x + local.right + label) / 2
    const dx = Math.min(single ? 54 : 44, (local.right-local.x-label-12)/bank.size)
    const row = {bank, top, height, wide, pitch:dx, cy:cy+(wide?10:0),
      pos: j => [spread(bank.size,j,center,dx), cy+(wide?10:0)]}
    top += height
    return row
  })
  for (const p of channels) {
    p.row = rows.find(r => r.bank===p.bank)
    const both = channels.some(q => q!==p && q.bank===p.bank && q.store!==p.store)
    p.y = p.row.cy + (both ? (p.store?6:-6) : 0)
  }
  const primary = channels.filter(p=>p.store)
  const inbound = channels.filter(p=>!p.store)
  const read = inbound.find(p=>p.via.some(n=>hardware.get(n).role==='transfer'))
  const reader = read?.via.find(n=>hardware.get(n).role==='transfer') ||
    inbound.flatMap(p=>p.via).find(n=>n==='dcache') || 'scalar'
  const writer = primary.flatMap(p=>p.via).find(n=>hardware.get(n).role==='transfer') || 'scalar'
  const span = list => list.length ? [Math.min(...list.map(p=>p.y)),Math.max(...list.map(p=>p.y))] : null
  const a = span(inbound), b = span(primary)
  // Keep in/out ports distinct even if a bank is read again after writeback.
  const boundary = b ? Math.min(y+h-57, Math.max(y+106,b[0]-23)) : y+h-13
  const inPorts = [...new Set(inbound.map(p=>p.bank))]
  for (const p of inbound) {
    const k = inPorts.indexOf(p.bank)
    p.gateY = Math.min(p.y, boundary - 15 - (inPorts.length - k - 1) * 25)
  }
  for (const p of primary) p.gateY = Math.max(boundary + 26,p.y)
  const cacheSize = channels.reduce((n,p)=>n + (p.cached ? (p.cells.length>4?53:30) : 0),0)
  return { ...core, x, right:1440, y, h, rows, local, alu, calc, panels,channels, cacheSize, gate,
    reader, writer, boundary, hasRead:!!a, hasWrite:!!b }
}

function matrixGeometry(c,calc) {
  const { alu } = c
  const center = (alu.x + alu.right)/2
  const w = alu.right - alu.x - 20
  const top = c.y + 90, bottom = c.y + c.h - (calc.indexed ? 51 : 37)
  const sources = calc.sources.length, dests = calc.targets.length
  calc.point = (count,i,y) => [spread(count, i, center, Math.min(75,w/count)), y]
  calc.dest = cell => calc.point(dests,calc.targets.indexOf(cell),bottom)
  calc.input = (cell,k) => calc.point(sources,calc.sources.indexOf(cell),
    top + (calc.indexed ? (k+Number(calc.hasKeys))*32 : k*(bottom-top)/calc.args))
  for (const edge of calc.edges) {
    edge.start = calc.input(edge.source,0)
    edge.end = calc.dest(edge.u.dest)
    edge.panel = calc.panel
    const [x,y] = edge.start, [dx,dy] = edge.end
    const startY = y + (calc.indexed ? (calc.args-1)*32 : 0) + 16
    const stopY = dy-25, mid = (startY+stopY)/2
    edge.path = `M${x} ${startY}C${x} ${mid} ${dx} ${mid} ${dx} ${stopY}`
    edge.travel = t => {
      const s = t*t*(3-2*t)
      return [linear(x,dx,s), linear(startY,stopY,t)]
    }
  }
}

export function layout(plan) {
  let top = 102
  const cores = plan.cores.map(c => {
    const core = coreGeometry(c,top,plan.cores.length)
    for (const calc of core.panels) matrixGeometry(core,calc)
    top += core.h+16
    return core
  })
  const gh = 128 + 94*plan.global.length
  const rowsHeight = cores.reduce((s,c)=>s+c.cacheSize+10,0)
  const lh = Math.max(86 + rowsHeight,gh - 96)
  const bottom = Math.max(top-16,gh+114,lh+114)
  const cy = (bottom+102)/2
  const gm = {x:15, right:352, y:cy-gh/2, h:gh}
  const l2 = {x:411, right:566, y:cy-lh/2, h:lh}
  const slots = new Map()
  gm.rows = plan.global.map((bank,i)=>{
    const y = gm.y+110+94*i
    const dx = Math.min(69,305/bank.size)
    const pos = j => [spread(bank.size,j,183.5,dx),y]
    bank.cells.forEach(cell=>slots.set(cell.uid,pos(cell.i)))
    const directions = new Set(cores.flatMap(c=>c.channels.filter(p=>p.cached && p.global===bank).map(p=>p.store)))
    return {bank,y,dx,pos,port:store=>y+(directions.size>1 ? (store ? 8 : -8) : 0),
      directions:[...directions]}
  })
  let offset = l2.y+48 + (lh - 86 - rowsHeight)/2
  for (const c of cores) {
    c.cacheTop = offset
    for (const row of c.rows) for (const cell of row.bank.cells) slots.set(cell.uid,row.pos(cell.i))
    for (const p of c.channels) {
      const n = p.cells.length
      const height = n>4?53:30
      const cacheY = offset + height/2
      if (p.cached) offset+=height
      const gmY = gm.rows.find(r=>r.bank===p.global).port(p.store)
      const x = l2.right
      p.cacheY = cacheY
      p.cachePoint = j => [spread(Math.min(4,n),j%4,495,29), cacheY+(n>4 ? (j<4?-12:12):0)]
      const start = [gm.right,gmY], entry = [l2.x,gmY]
      const a = [x,cacheY], b = [c.gate.x,p.gateY], d = [c.gate.right,p.gateY], e = [c.local.x,p.y]
      p.outer = !p.cached ? null : p.store ? connection(entry,start) : connection(start,entry)
      const exit = p.cached ? a : start
      p.branch = p.store ? connection(b,exit,true) : connection(exit,b,true)
      p.inner = p.store ? connection(e,d,true) : connection(d,e,true)
      for (const access of p.accesses) {
        const pos = p.cachePoint(p.cells.indexOf(access.g))
        const cache = p.cached ? [start,entry,[423,gmY],[423,pos[1]],pos] : []
        const points = [slots.get(access.g.uid), ...cache,
          ...connection(exit,b,true).points,...connection(d,e,true).points,slots.get(access.b.uid)]
        access.travel = motion(p.store ? points.reverse() : points)
      }
    }
    offset+=10
  }
  return {width,height:bottom+126,activeBottom:bottom+12,gm,l2,slots,cores}
}
