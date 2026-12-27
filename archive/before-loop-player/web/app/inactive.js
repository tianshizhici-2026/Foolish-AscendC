// These miniatures are part of the schematic, never playback targets.
// Only hardware absent from the entire operator trace gets a silhouette.
const paths = {
  chip: 'M-15-14h30v28h-30zM-9-8H9V8H-9zM-9-18v4M0-18v4M9-18v4M-9 14v4M0 14v4M9 14v4M-19-8h4M-19 0h4M-19 8h4M15-8h4M15 0h4M15 8h4',
  cube: 'M0-18 16-9v18L0 18-16 9V-9ZM-16-9 0 0l16-9M0 0v18M-8-13.5 8-4.5v18M8-13.5-8-4.5v18M-16 0 0 9 16 0',
  memory: 'M-19-13h38v26h-38zM-19-5h38M-19 4h38M-12-9h4M-12 0h4M-12 9h4M12-9h1M12 0h1M12 9h1',
  l0c: 'M-19-13h38v26h-38zM-19-4h38M-19 5h38M-10-13v26M0-13v26M10-13v26',
  cache: 'M0-16 19-7 0 2-19-7ZM-19 0 0 9 19 0M-19 7 0 16 19 7',
  transfer: 'M-19-10h18v-6L14-5-1 5v-6h-18zM-19 6h11M-19 13H4L19 2',
  fix: 'M-19-10h12L0 0h19M-19 10h12L0 0M12-7l7 7-7 7M-19-3v6M-13-3v6M-7-3v6',
  vector: 'M-18-14h36v28h-36zM-11 7V-4M-4 7V-9M4 7V-1M11 7V-6',
  aicpu: 'M-16-14h32v28h-32zM-9-8h6v6h-6zM3-8h6v6H3zM-9 3h6v6h-6zM3 3h6v6H3zM-21-7h5M-21 0h5M-21 7h5M16-7h5M16 0h5M16 7h5',
  ctrl: 'M-17-15h34v30h-34zM-10-8l6 6-6 6M-1 7H9M-21-8h4M-21 0h4M-21 8h4M17-8h4M17 0h4M17 8h4',
  sdma: 'M-19-7h36M10-14l7 7-7 7M19 7h-36M-10 0l-7 7 7 7',
  dvpp: 'M-19-13h38v26h-38zM-13-13v26M13-13v26M-19-5h6M13-5h6M-19 5h6M13 5h6M-5-6 5 0-5 6z',
  hccs: 'M-20-14h13V0h-13zM7 0h13v14H7zM-7-7H7v-5l7 5-7 5v-5M7 7H-7v5l-7-5 7-5v5',
  roce: 'M-18-13h36v26h-36zM-12-7h24V4H6v4H-6V4h-6zM-7-7v4M0-7v4M7-7v4',
}

function miniature(nodes, x) {
  if (nodes.length > 1) {
    return nodes.map((unit, i) =>
      `<g data-idle="${unit.id}" transform="translate(${x} ${592 + 34 * i})">
        <rect x="-31" y="-13" width="62" height="26" rx="4" class="register"/>
        <path d="M-24-6V6M-20-6V6" class="outline"/>
        <text x="6" y="5">${unit.label}</text>
      </g>`).join('')
  }
  const [unit] = nodes
  const shape = paths[unit.id] || paths[unit.role] || paths.chip
  return `<g data-idle="${unit.id}" transform="translate(${x} 599)">
    <path class="outline" d="${shape}"/>
    <text y="38">${unit.label}</text>
  </g>`
}

export function inactiveDiagram(inactive) {
  if (!inactive.length) return ''
  const remaining = new Map(inactive.map(unit => [unit.id, unit]))
  const core = [['aic'], ['l1'], ['mte1'], ['l0a', 'l0b'], ['cube'], ['l0c'], ['fix'], ['bt', 'fp']]
    .map(ids => ids.flatMap(id => {
      const unit = remaining.get(id)
      remaining.delete(id)
      return unit ? [unit] : []
    })).filter(group => group.length)
  const other = Array.from(remaining.values(), unit => [unit])
  const pitch = 1376 / (core.length + other.length)
  const center = i => 92 + pitch * (i + 0.5)
  let art = `<g class="inactive" role="group" aria-label="本例未参与的组件">
    <text x="43" y="615" class="idle-title">未参与</text>`
  if (core.length) {
    art += `<rect x="92" y="567" width="${pitch * core.length}" height="84" rx="10" class="idle-core"/>`
    // Passive printed traces only; no direction markers or runtime effects.
    const links = [['l1', 'mte1'], ['mte1', 'l0a'], ['l0a', 'cube'], ['cube', 'l0c'], ['l0c', 'fix']]
    const locate = id => core.findIndex(nodes => nodes.some(unit => unit.id === id))
    for (const [from, to] of links) {
      const a = locate(from)
      const b = locate(to)
      if (a < 0 || b !== a + 1) continue
      const left = center(a) + 23
      const right = center(b) - 23
      let line = `M${left} 599H${right}`
      if (core[b].length > 1) {
        line = `M${left} 599h14M${left + 14} 592H${right - 8}M${left + 14} 592V626H${right - 8}`
      } else if (core[a].length > 1) {
        line = `M${left + 8} 592H${right - 14}V626H${left + 8}M${right - 14} 599h14`
      }
      art += `<path d="${line}" class="etch"/>`
    }
  }
  return art + [...core, ...other].map((nodes, i) => miniature(nodes, center(i))).join('') + '</g>'
}
