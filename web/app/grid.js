// Sizes here count displayed elements. They never represent byte capacities.
// Choose pitches from declarations across the record, before playing a run.
const dimensions = (cols, rows) => ({cols, rows, capacity:cols*rows})
const sizeOf = bank => Math.min(8, Math.max(0, Number(bank?.values?.length ?? bank?.size) || 0))

export function storageClass(space) {
  if (space==='dcache' || space==='scalar') return space
  return 'ub'
}

export function gridProfile(record) {
  let cache=0, registers=0
  function scan(part) {
    if (Array.isArray(part?.cores)) for (const core of part.cores) {
      const sizes={dcache:0,scalar:0}
      if (!Array.isArray(core?.banks)) continue
      for (const bank of core.banks) {
        const kind=storageClass(bank?.space)
        if (kind!=='ub') sizes[kind]+=sizeOf(bank)
      }
      cache=Math.max(cache,sizes.dcache)
      registers=Math.max(registers,sizes.scalar)
    }
  }
  for (const run of record.runs) {
    scan(run)
    for (const window of run.windows ?? []) scan(window)
  }
  const compact=(n,c,r)=>{
    const cols=Math.max(c,Math.ceil(Math.sqrt(n*c/r)))
    return dimensions(cols,Math.max(r,Math.ceil(n/cols)))
  }
  return {
    dcache:compact(cache,4,4), scalar:compact(registers,6,1),
  }
}

// The same row boundaries drive captions, empty wells and occupied slots.
// Padding at the end of a tensor never receives a cell or a trace address.
export function bufferShape(banks) {
  const local=banks.filter(b=>storageClass(b.space)==='ub')
  const cols=Math.min(8,Math.max(4,...local.map(b=>b.cells.length)))
  const groups=new Map()
  let rows=0
  for (const bank of local) {
    const span=Math.ceil(bank.cells.length/cols)
    groups.set(bank,{start:rows*cols,span})
    rows+=span
  }
  return {...dimensions(cols,rows),groups}
}

// The lattice is independent of the value occupying each position. All
// routes and overlays resolve coordinates through the same slot function.
export function grid(shape, x, y, width, height, gap=3) {
  const dx=width/shape.cols, dy=height/Math.max(1,shape.rows)
  const pos = i => [x+(i%shape.cols+.5)*dx, y+(Math.floor(i/shape.cols)+.5)*dy]
  return {...shape, x, y, w:dx-gap, h:dy-gap, dx, dy, pos}
}

export function pack(banks, grids, slots) {
  const offset={ub:0,dcache:0,scalar:0}
  for (const bank of banks) {
    const kind=storageClass(bank.space), surface=grids[kind]
    if (kind==='ub') offset.ub=surface.groups.get(bank).start
    for (const cell of bank.cells) {
      const index=offset[kind]++
      if (index>=surface.capacity) throw Error('数据超过固定槽位数量')
      surface.cells[index]=cell
      slots.set(cell.uid,surface.pos(index))
    }
  }
}
