// Sizes here count displayed elements. They never represent byte capacities.
// Choose pitches from declarations across the record, before playing a run.
const dimensions = (cols, rows) => ({cols, rows, capacity:cols*rows})
const sizeOf = bank => Math.min(8, Math.max(0, Number(bank?.values?.length ?? bank?.size) || 0))

export function storageClass(space) {
  if (space==='dcache' || space==='scalar') return space
  return 'ub'
}

export function gridProfile(record) {
  let peak=0, cache=0, registers=0, globalRows=4, inputRows=2
  const countTensors = part => {
    if (Array.isArray(part?.tensors)) globalRows=Math.max(globalRows, Math.min(8,part.tensors.length))
  }
  function scan(part) {
    countTensors(part)
    if (Array.isArray(part?.cores)) for (const core of part.cores) {
      const sizes={ub:0,dcache:0,scalar:0}
      if (!Array.isArray(core?.banks)) continue
      for (const bank of core.banks) sizes[storageClass(bank?.space)] += sizeOf(bank)
      peak=Math.max(peak,sizes.ub)
      cache=Math.max(cache,sizes.dcache)
      registers=Math.max(registers,sizes.scalar)
    }
    if (Array.isArray(part?.steps)) for (const step of part.steps) {
      if (!Array.isArray(step?.events)) continue
      for (const event of step.events) {
        if (!Array.isArray(event?.rows)) continue
        for (const row of event.rows) {
          if (!Array.isArray(row?.read)) continue
          const reads=row.key ? row.read.filter(r=>r!==row.to).length+1 : row.read.length
          inputRows=Math.max(inputRows, Math.min(9,reads))
        }
      }
    }
  }
  countTensors(record)
  for (const sample of record.samples ?? []) countTensors(sample)
  for (const run of record.runs) {
    scan(run)
    for (const window of run.windows ?? []) scan(window)
  }
  const desired=peak + Math.max(8, Math.ceil(peak/4))
  const ub = [[8,5],[9,6],[10,7],[12,7]].map(([c,r])=>dimensions(c,r))
    .find(shape=>shape.capacity>=desired)
  if (!ub) throw Error('局部存储超出展示上限，请减少投影位置')
  const compact=(n,c,r)=>{
    const cols=Math.max(c,Math.ceil(Math.sqrt(n*c/r)))
    return dimensions(cols,Math.max(r,Math.ceil(n/cols)))
  }
  return {
    peak, ub, gm:dimensions(8,globalRows), l2:dimensions(4,2*globalRows),
    dcache:compact(cache,4,4), scalar:compact(registers,6,1),
    inputs:dimensions(8,inputRows), results:dimensions(8,1),
  }
}

// The lattice is independent of the value occupying each position. All
// routes and overlays resolve coordinates through the same slot function.
export function grid(shape, x, y, width, height, gap=3) {
  const dx=width/shape.cols, dy=height/shape.rows
  const pos = i => [x+(i%shape.cols+.5)*dx, y+(Math.floor(i/shape.cols)+.5)*dy]
  return {...shape, x, y, w:dx-gap, h:dy-gap, dx, dy, pos}
}

export function pack(banks, grids, slots) {
  const offset={ub:0,dcache:0,scalar:0}
  for (const bank of banks) {
    const kind=storageClass(bank.space), surface=grids[kind]
    for (const cell of bank.cells) {
      const index=offset[kind]++
      if (index>=surface.capacity) throw Error('数据超过固定槽位数量')
      surface.cells[index]=cell
      slots.set(cell.uid,surface.pos(index))
    }
  }
}
