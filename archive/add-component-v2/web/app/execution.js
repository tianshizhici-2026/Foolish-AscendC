import { componentOf } from './architecture.js'

export const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(v, max))
export const slotKey = (node, tensor, block) => `${node}/${tensor}/${block}`

// Use a single monotonic clock for one Host task and all its logical blocks.
// Timestamps are illustrative phase boundaries, never profiling measurements.
export function compile(program) {
  const { blocks } = program.tiling
  const arrivals = new Map()
  const edges = []
  let elapsed = 0

  function record(node, tensor, block, time) {
    const key = slotKey(node, tensor, block)
    if (!arrivals.has(key)) arrivals.set(key, time)
  }
  for (const {unit, tensor} of program.initial) {
    for (const block of blocks) record(unit, tensor, block.id, 0)
  }
  const steps = program.steps.map((step, index) => {
    const begin = elapsed
    elapsed += step.duration
    const units = new Set()
    const paths = []
    for (const route of step.routes) {
      const { nodes, tensor = 'control', start = 0, end = 1 } = route
      const perBlock = tensor !== 'control' || route.perBlock
      const duration = step.duration * (end - start)
      const base = begin + start * step.duration
      for (const block of perBlock ? blocks : [null]) {
        const blockId = block?.id ?? 'shared'
        nodes.forEach((node, i) => {
          units.add(componentOf(node))
          const arrival = base + duration * (i / (nodes.length - 1))
          record(node, tensor, blockId, arrival)
          if (!i) return
          const edge = {
            id: edges.length, block, tensor, step: index, from: nodes[i - 1], to: node,
            begin: base + duration * ((i - 1) / (nodes.length - 1)), end: arrival,
          }
          edges.push(edge)
          paths.push(edge)
        })
      }
    }
    return { ...step, index, units, paths, begin, finish: elapsed }
  })

  function at(time) {
    const t = clamp(time, 0, elapsed)
    const step = steps.find(s => t <= s.finish) ?? steps.at(-1)
    return {
      time: t, step,
      fraction: (t - step.begin) / step.duration,
      moving: step.paths.filter(edge => edge.begin <= t && t < edge.end),
      present: key => arrivals.has(key) && t >= arrivals.get(key),
    }
  }
  return { steps, edges, arrivals, duration: elapsed, at }
}
