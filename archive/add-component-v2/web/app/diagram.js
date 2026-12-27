import { inactiveDiagram } from './inactive.js'
import { slotKey } from './execution.js'
import { vectorLayout, width } from './layout.js'

const escape = str => String(str).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const rect = (x, y, w, h, cls, round = 8) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${round}" class="${cls}"/>`
const label = (x, y, value, cls, anchor = 'start') =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${escape(value)}</text>`
const path = (d, cls) => `<path d="${d}" class="${cls}"/>`
const icon = (x, y, lines) =>
  `<g transform="translate(${x} ${y})">${path(lines, 'symbol')}</g>`
const glyph = {
  gm: 'M2 3h21v6H2zM2 13h21v6H2zM6 6h2M6 16h2M17 6h2M17 16h2',
  l2: 'm1 6 11-5 11 5-11 5zM1 11l11 5 11-5M1 16l11 5 11-5',
  ub: 'M2 3h21v16H2zM9 3v16M16 3v16M2 11h21',
  vector: 'M2 18V7M8 18V2M14 18V9M20 18V4M1 21h21',
  aiv: 'M4 3h16v16H4zM8 7h8v8H8zM8 0v3M16 0v3M8 19v3M16 19v3M1 7h3M1 15h3M20 7h3M20 15h3',
  host: 'M1 2h22v14H1zM8 21h8M12 16v5M5 6l3 3-3 3M11 12h5',
  mte2: 'M1 5h7l4 5 4-5h7M12 10v10m-5-5 5 5 5-5M2 11h3M19 11h3',
  mte3: 'M12 1v9M12 10l-8 9m0-6v6h6M12 10l8 9m0-6v6h-6',
  tiling: 'M1 2h22v18H1zM10 2v18M18 2v18',
  launch: 'M1 4h12M1 11h19m-5-5 5 5-5 5M1 18h12',
  pcie: 'M1 6h21l-5-5M23 16H2l5 5',
  ts: 'M1 4h4v4H1zM1 14h4v4H1zM10 6h12M10 16h12',
}

const centerText = (x, y, text, cls) => label(x, y, text, cls, 'middle')
const unit = (id, content, cls = '', node = id) =>
  `<g class="unit ${cls}" data-unit="${id}" data-node="${node}">${content}</g>`
const laneGroup = (i, content, cls) =>
  `<g class="${cls}" data-lane="${i}">${content}</g>`
const slot = (id, tensor, block, cells) =>
  `<g class="slot ${tensor.color}" data-block="${block.id}" data-slot="${slotKey(id, tensor.id, block.id)}">${cells}</g>`

// Hardware bodies and ports carry the hierarchy. No global row/column axes.
function shell(x, y, w, h, cls, cut = 10) {
  return `<path d="M${x + cut} ${y}H${x + w - cut}l${cut} ${cut}V${y + h - cut}l-${cut} ${cut}H${x + cut}l-${cut}-${cut}V${y + cut}Z" class="${cls}"/>`
}

function host(program) {
  const { count, type, tiling } = program
  const { blockDim, base, rest } = tiling
  function stage(id, x, w, heading, detail) {
    const tag = id === 'tiling' || id === 'launch' ? 'host' : id
    return unit(tag, rect(x, 15, w, 66, 'control-body', 11) +
      icon(x + 16, 36, glyph[id]) + label(x + 54, 43, heading, 'host-title') +
      label(x + 54, 65, detail, 'caption'), `stage-${id}`, id)
  }
  const split = rest ? `每核 ${base} 个，前 ${rest} 核各多分 1 个` : `每核 ${base} 个，均匀切分`
  return stage('host', 15, 157, 'Host', `N = ${count} · ${type}`) +
    stage('tiling', 230, 324, `Tiling · ${count} ÷ ${blockDim} = ${base} 余 ${rest}`, split) +
    stage('launch', 618, 286, `SetBlockDim(${blockDim})`, `Kernel 启动 · ${blockDim} 个逻辑块`) +
    stage('pcie', 973, 158, 'PCIe', '任务下发') +
    stage('ts', 1206, 234, 'STARS / TS', '设备调度')
}

function dataRow(layout, core, node, tensor) {
  const small = node === 'l2', alu = node === 'vector'
  const w = small ? 29 : node === 'gm' ? 33 : core.length > 4 ? 29 :
    node === 'ub' ? (core.length === 4 ? 35 : 42) : core.length === 4 ? 40 : 47
  const h = small ? 26 : node === 'gm' ? 39 : alu && core.dy < 60 ? 28 : core.dy > 70 ? 42 : 32
  return slot(node, tensor, core, core.indices.map(i => {
    const [x,y] = layout.location(node, core, tensor, i)
    return laneGroup(i,
      rect(x - w / 2, y - h / 2, w, h, 'cell-frame', small ? 5 : 7) +
      centerText(x, y + (small ? 5.5 : 6.5), tensor.values[i], 'number') +
      centerText(x, y + 5, '·', 'empty'), `cell${small ? ' mini' : ''}${alu ? ' operand' : ''}`)
  }).join(''))
}

function globalMemory(program, layout) {
  const { gm, gmX, gmY, cores } = layout
  const { x, y, right, bottom } = gm
  const w = right - x, h = bottom - y
  let body = rect(x + 10, y + 12, w - 20, h, 'chip-layer rear', 16) +
    rect(x + 5, y + 6, w - 10, h, 'chip-layer', 16) +
    rect(x, y, w, h, 'body main-store', 16) +
    icon(x + 18, y + 21, glyph.gm) + label(x + 54, y + 41, 'GM', 'large-title') +
    label(right - 17, y + 39, '全局内存 · HBM', 'detail', 'end') +
    path(`M${x + 1} ${y + 59}h${w - 2}`, 'hairline')

  for (const tensor of program.tensors) {
    const cy = gmY(tensor)
    body += `<g class="${tensor.color}">` +
      label(x + 18, cy - 34, tensor.id, 'tensor-tag') +
      label(x + 42, cy - 34, tensor.global, 'tensor-name') +
      label(right - 17, cy - 34, `${program.bytes * program.count} B`, 'bytes', 'end') + '</g>'
    for (const core of cores) body += dataRow(layout, core, 'gm', tensor)
    if (tensor.id === program.tensors[0].id) {
      for (let i = 0; i < program.count; i++) {
        body += laneGroup(i, centerText(gmX(i), cy + 39, `${i}`, 'index'), 'lane-index')
      }
    }
  }
  const base = bottom - 39
  for (const c of cores) {
    const a = gmX(c.offset) - 15, b = gmX(c.end - 1) + 15
    body += `<g class="allocation" data-owner="${c.id}">` +
      path(`M${a} ${base}v6H${b}v-6`, 'brace') +
      centerText((a + b) / 2, base + 26, `AIV ${c.id}`, 'bracket-title') + '</g>'
  }
  return unit('gm', body)
}

function cache(program, layout) {
  const { l2, cores } = layout
  const { x, y, right, bottom } = l2, w = right - x
  let body = shell(x, y, w, bottom - y, 'body cache-body', 13) +
    icon(x + 15, y + 15, glyph.l2) +
    label(x + 51, y + 34, 'L2', 'unit-title') +
    label(right - 11, y + 33, '共享缓存', 'small-label', 'end') +
    path(`M${l2.rail} ${y + 57}V${bottom - 37}`, 'cache-rail')
  for (const tensor of program.tensors) {
    const ty = layout.gmY(tensor)
    body += `<g class="${tensor.color}"><circle cx="${l2.rail}" cy="${ty}" r="10" class="cache-port"/>` +
      centerText(l2.rail, ty + 4.5, tensor.id, 'port-letter') + '</g>'
  }
  for (const core of cores) {
    const mid = core.cacheMid
    const bankH = core.length > 4 ? 285 : core.dy > 42 ? 122 : 98
    body += `<g class="cache-bank" data-owner="${core.id}">` +
      rect(x + 26, mid - bankH / 2, w - 33, bankH, 'bank', 8)
    for (const tensor of program.tensors) {
      body += dataRow(layout, core, 'l2', tensor)
    }
    body += '</g>'
  }
  return unit('l2', body + centerText(x + w / 2, bottom - 10, '硬件管理 · 访问值', 'foot'))
}

function registerFile(program, layout, c) {
  const { x, right } = c.ub, w = right - x
  const top = c.y + 42, bottom = c.y + c.h - 13
  let body = rect(x, top, w, bottom - top, 'body buffer', 10) +
    icon(x + 12, top + 6, glyph.ub) + label(x + 44, top + 24, 'UB', 'unit-title') +
    label(right - 12, top + 23, `${c.localBytes} B / 路`, 'small-label', 'end')
  for (const tensor of program.tensors) {
    const cy = c.dataY(tensor)
    body += `<g class="${tensor.color}">` + (c.length > 4 ?
      label(x + 12, cy + 6, tensor.id, 'tensor-tag') :
      label(x + 10, cy + 5, tensor.local, 'local-name')) + '</g>'
    if (c.length > 4) {
      body += label(x + 14, cy - 32, tensor.local, 'tensor-name') +
        label(right - 13, cy - 32, tensor.input ? 'VECIN' : 'VECOUT', 'bytes', 'end')
    }
    body += dataRow(layout, c, 'ub', tensor)
  }
  return unit('ub', body)
}

function alu(program, layout, c) {
  const { x, right } = c.vector
  const top = c.y + 42, bottom = c.y + c.h - 13
  let body = shell(x, top, right - x, bottom - top, 'body alu', 12) +
    icon(x + 13, top + 5, glyph.vector) +
    label(x + 45, top + 24, 'Vector', 'unit-title') +
    label(right - 12, top + 23, `${program.name} · ${program.type}`, 'small-label', 'end')
  for (const i of c.indices) {
    const cx = layout.location('vector', c, program.tensors[0], i)[0]
    const pad = c.dy > 60 ? 25 : 18
    const pitch = c.length > 4 ? 32 : c.length === 4 ? 46 : 53
    body += laneGroup(i,
      rect(cx - pitch / 2, c.local - c.dy - pad, pitch, 2 * (c.dy + pad), 'equation-bg', 7) +
      centerText(cx, c.local - c.dy / 2 + 5, program.operation, 'operator plus') +
      centerText(cx, c.local + c.dy / 2 + 5, '=', 'operator equals'), 'equation')
  }
  for (const tensor of program.tensors) body += dataRow(layout, c, 'vector', tensor)
  return unit('vector', body)
}

function engines(c) {
  const { x, right } = c.mte, w = right - x
  const center = (x + right) / 2, top = c.y + 42
  const first = c.local - c.dy, last = c.local + c.dy
  const cut = c.local + c.dy / 2
  let read = shell(x, top, w, cut - 5 - top, 'body engine', 9) +
    centerText(center, top + 24, 'MTE2', 'engine-title') +
    centerText(center, (first + c.local) / 2 + 5, `${c.bytes} B / 路`, 'engine-detail')
  for (const [i, name] of ['cyan', 'violet'].entries()) {
    const cy = i === 0 ? first : c.local
    read += `<g class="${name}">` + path(`M${x + 22} ${cy}h60m-7-6 7 6-7 6`, 'engine-arrow') + '</g>'
  }
  const write = shell(x, cut + 5, w, c.y + c.h - 13 - cut - 5, 'body engine', 8) +
    centerText(center, last + 5, 'MTE3', 'engine-title') +
    (c.dy > 60 ? centerText(center, last + 28, `${c.bytes} B`, 'engine-detail') : '')
  return unit('mte2', read) + unit('mte3', write)
}

function core(program, usage, layout, c) {
  const y = c.y + 24
  let art = shell(c.x, c.y, c.right - c.x, c.h, 'core-body', 15) +
    icon(c.x + 21, y - 11, glyph.aiv) + label(c.x + 55, y + 7, `AIV ${c.id}`, 'core-title') +
    label(c.x + 138, y + 6, `offset ${c.offset}   ·   len ${c.length}`, 'core-range')
  for (const [id, x, title] of [['icache', 1109, 'ICache'], ['scalar', 1216, 'Scalar'], ['queue', 1350, '指令队列']]) {
    if (usage.has(id)) art += unit(id, centerText(x, y + 5.5, title, 'dispatch'))
  }
  if (usage.has('mte2') || usage.has('mte3')) art += engines(c)
  if (usage.has('ub')) art += registerFile(program, layout, c)
  if (usage.has('vector')) art += alu(program, layout, c)
  return `<g class="core" data-owner="${c.id}">${unit('aiv', art)}</g>`
}

function cable(route, id) {
  const { wire, core, tensor, shared, indices, groupPosition } = route
  const { d, a, b, angle } = wire
  const owner = core && !shared ? `data-owner="${core.id}"` : ''
  const color = tensor?.color || 'control'
  const tip = `translate(${b}) rotate(${angle})`
  const lines = path(d, 'cable-base') + path(d, 'flow-light') +
    `<g transform="${tip}"><path d="M-11-5 0 0-11 5-9 0Z" class="arrow-head"/></g>`
  const ports = tensor ? `<circle cx="${a[0]}" cy="${a[1]}" r="3.5" class="out-port"/>` : ''
  let packet
  if (tensor) {
    const w = groupPosition ? 26 : 35
    packet = indices.map(i => laneGroup(i,
      rect(-w / 2, -14, w, 28, 'cargo', groupPosition ? 5 : 9) +
      centerText(0, 5.5, tensor.values[i], 'digit'), 'piece')).join('')
  } else {
    packet = '<circle r="8" class="halo"/><circle r="4" class="bead"/>'
  }
  return `<g data-wire="${id}" ${owner} class="wire ${color} ${groupPosition ? 'bundle' : 'single'}">` +
    lines + ports + `<g class="packet">${packet}</g></g>`
}

export function diagram(program, usage, timeline) {
  const layout = vectorLayout(program)
  const { height, cores, idleY } = layout
  let art = ''
  if (usage.has('host')) art += host(program)
  if (usage.has('gm')) art += globalMemory(program, layout)
  if (usage.has('l2')) art += cache(program, layout)
  if (usage.has('aiv')) for (const c of cores) art += core(program, usage, layout, c)
  const wires = []
  for (const edge of timeline.edges) {
    // All blocks use the same GM link and branch at the shared cache.
    if (edge.block?.id > 0 && (edge.from === 'gm' || edge.to === 'gm')) continue
    const route = layout.route(edge)
    art += cable(route, wires.length)
    wires.push(route)
  }
  art += path(`M15 ${idleY - 8}H1465`, 'hairline') +
    `<g transform="translate(0 ${idleY - 567})">${inactiveDiagram(usage.inactive)}</g>`
  return { art, wires, layout, viewBox: `0 0 ${width} ${height}` }
}
