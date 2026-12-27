// One physical-looking component per shared store, one branch per logical AIV.
// All path coordinates, including the animated packets, use the same ports.
export const width = 1480

const headerLines = {
  host: [[172, 48], [230, 48]],
  tiling: [[554, 48], [618, 48]],
  launch: [[904, 48], [973, 48]],
  pcie: [[1131, 48], [1206, 48]],
}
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

function controlLink(edge, core) {
  if (!edge.block) return connection(...headerLines[edge.from])
  const y = core.y + 24
  switch (edge.from) {
    case 'ts': {
      const points = [[1440, 48], [1464, 48], [1464, y], [1440, y]]
      return { d: `M1440,48H1454Q1464,48 1464,58V${y - 10}Q1464,${y} 1454,${y}H1440`,
        a: points[0], b: points.at(-1), angle: 180, points }
    }
    case 'aiv': return connection([1044, y], [1074, y])
    case 'icache': return connection([1144, y], [1180, y])
    case 'scalar': return connection([1252, y], [1290, y])
    default: throw new Error(`Unknown dispatch path: ${edge.from}`)
  }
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

export function vectorLayout(program) {
  const { blocks, blockDim: n, owners } = program.tiling
  const single = n === 1
  const coreH = [0, 392, 238, 208][n]
  const step = coreH + (n === 2 ? 22 : 15)
  const top = single ? 124 : 100
  const coreLeft = [0, 624, 696, 716][n]
  const last = top + step * (n - 1) + coreH
  const mid = (top + last) / 2 + 21
  const gm = { x: 15, right: 343, y: mid - 239, bottom: mid + 178 }
  const l2 = { x: 402, rail: 414, right: 581, y: mid - 207, bottom: mid + 191 }
  const idleY = Math.max(last, gm.bottom + 13) + 23
  const height = idleY + 102
  const tensors = program.tensors
  const order = tensor => tensors.findIndex(t => t.id === tensor.id) - 1
  const gmY = tensor => mid + order(tensor) * 105
  const gmX = i => {
    const gap = 8
    const cell = (298 - (n - 1) * gap) / program.count
    return 30 + cell * (i + 0.5) + owners[i].id * gap
  }
  const cores = blocks.map(block => {
    const y = top + block.id * step
    const local = y + [0, 226, 147, 130][n]
    const dy = [0, 98, 51, 42][n]
    const cacheMid = mid + (block.id - (n - 1) / 2) * (n === 2 ? 150 : 112)
    const mte = { x: coreLeft + 21, right: coreLeft + 125 }
    const ub = { x: mte.right + (single ? 39 : 62), right: single ? 1080 : 1125 }
    const vector = { x: single ? 1124 : 1196, right: 1420 }
    return {
      ...block, x: coreLeft, right: 1440, y, h: coreH, mte, ub, vector, local, dy, cacheMid,
      dataY: tensor => local + order(tensor) * dy,
      cacheY: tensor => cacheMid + order(tensor) * [0, 101, 42, 33][n],
    }
  })

  function cachePoint(core, tensor, i) {
    const k = i - core.offset, rowCount = Math.ceil(core.length / 4)
    const perRow = Math.min(4, core.length)
    return [500 + (k % perRow - (perRow - 1) / 2) * 31,
      core.cacheY(tensor) + (Math.floor(k / perRow) - (rowCount - 1) / 2) * 32]
  }
  function localPoint(core, node, tensor, i) {
    const box = core[node]
    const tagWidth = node === 'ub' ? (single ? 29 : 65) : 0
    const pitch = Math.min(60, (box.right - box.x - 16 - tagWidth) / core.length)
    const x = (box.x + box.right + tagWidth) / 2 + (i - core.offset - (core.length - 1) / 2) * pitch
    return [x, core.dataY(tensor)]
  }
  function location(node, core, tensor, i) {
    if (node === 'gm') return [gmX(i), gmY(tensor)]
    if (node === 'l2') return cachePoint(core, tensor, i)
    if (node === 'ub' || node === 'vector') return localPoint(core, node, tensor, i)
    const offset = core.length <= 4 ? (i - core.offset - (core.length - 1) / 2) * 26 : 0
    return [(core.mte.x + core.mte.right) / 2 + offset, core.dataY(tensor)]
  }
  function dataLink(edge, c, tensor) {
    const y = c.dataY(tensor)
    const shared = [gm.right, gmY(tensor)], cache = [l2.x, gmY(tensor)]
    const port = [l2.right, c.cacheY(tensor)], engine = [c.mte.x, y]
    const inlet = [c.mte.right, y], buffer = [c.ub.x, y]
    const source = [c.ub.right, y], alu = [c.vector.x, y]
    switch (edge.from) {
      case 'gm': return connection(shared, cache)
      case 'l2': return tensor.input ? connection(port, engine, true) : connection(cache, shared)
      case 'mte2': return connection(inlet, buffer)
      case 'ub': return tensor.input ? connection(source, alu) : connection(buffer, inlet)
      case 'vector': return connection(alu, source)
      case 'mte3': return connection(engine, port, true)
      default: throw new Error(`Unknown data path: ${edge.from}`)
    }
  }
  function route(edge) {
    const core = cores[edge.block?.id]
    if (edge.tensor === 'control') {
      const wire = controlLink(edge, core)
      return { edge, wire, position: motion(wire.points) }
    }
    const tensor = tensors.find(t => t.id === edge.tensor)
    const wire = dataLink(edge, core, tensor)
    const shared = edge.from === 'gm' || edge.to === 'gm'
    const indices = shared ? Array.from({length: program.count}, (_, i) => i) : core.indices
    const paths = new Map()
    for (const i of indices) {
      const owner = cores[owners[i].id]
      const start = location(edge.from, owner, tensor, i)
      const end = location(edge.to, owner, tensor, i)
      const travel = [start, ...wire.points, end]
      // Keep the selected value in the side channel until it reaches its
      // slice. It should never cut diagonally across another core's values.
      if (edge.from === 'gm') travel.splice(-1, 0, [l2.rail, gmY(tensor)], [l2.rail, end[1]])
      if (edge.to === 'gm') travel.splice(1, 0, [l2.rail, start[1]], [l2.rail, gmY(tensor)])
      paths.set(i, motion(travel))
    }
    // Short slices travel as a group. Close their spacing at the source
    // and spread them back to the destination cells, keeping each value
    // attached to its own logical index.
    const grouped = indices.length <= 4
    let groupPosition
    if (grouped) {
      const centers = i => [paths.get(indices[0])(i), paths.get(indices.at(-1))(i)]
      const start = line(...centers(0), .5)
      const end = line(...centers(1), .5)
      const travel = motion([start, ...wire.points, end])
      groupPosition = (t, i) => {
        const [x, y] = travel(t)
        const j = i - core.offset - (core.length - 1) / 2
        const gap = j * 26
        const offset = t < .16 ? linear(paths.get(i)(0)[0] - start[0], gap, t / .16)
          : t > .84 ? linear(gap, paths.get(i)(1)[0] - end[0], (t - .84) / .16) : gap
        return [x + offset, y]
      }
    }
    return { edge, core, tensor, wire, shared, indices, paths, groupPosition }
  }
  return { height, idleY, gm, l2, gmX, gmY, cores, location, route }
}
