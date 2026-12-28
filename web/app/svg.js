import {meanings} from './copy.js'

const escape = str => String(str).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const rect = (x, y, w, h, cls, round = 8) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${round}" class="${cls}"/>`
const label = (x, y, value, cls, anchor = 'start') =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${escape(value)}</text>`
export function fitted(x,y,value,cls,width,pitch,anchor='start') {
  const result=label(x,y,value,cls,anchor)
  const size=[...String(value)].reduce((n,ch)=>n+(ch.codePointAt(0)>255?1.7:1),0)*pitch
  return size<=width ? result : result.replace('<text ',`<text textLength="${width}" lengthAdjust="spacingAndGlyphs" `)
}
export function tensorTag(x,y,name) {
  const meaning=meanings.get(name)
  if (!meaning) return fitted(x,y,name,'tensor-tag',102,11)
  return `<text x="${x}" y="${y}" class="tensor-tag">${escape(name)}<tspan dx="8" class="tensor-meaning">${escape(meaning)}</tspan></text>`
}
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
// Hardware bodies and ports carry the hierarchy. No global row/column axes.
function shell(x, y, w, h, cls, cut = 10) {
  return `<path d="M${x + cut} ${y}H${x + w - cut}l${cut} ${cut}V${y + h - cut}l-${cut} ${cut}H${x + cut}l-${cut}-${cut}V${y + cut}Z" class="${cls}"/>`
}

export { escape, rect, label, path, icon, glyph, centerText, unit, shell }
