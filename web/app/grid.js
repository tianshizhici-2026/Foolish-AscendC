// Sizes here count displayed elements. They never represent byte capacities.
// Choose pitches from declarations across the record, before playing a run.
const dimensions = (cols, rows) => ({cols, rows, capacity:cols*rows})
const sizeOf = bank => Math.min(16, Math.max(0, Number(bank?.values?.length ?? bank?.size) || 0))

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
  const cols=Math.min(16,Math.max(4,...local.map(b=>b.cells.length)))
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
export function position(i,rows,cols,major) {
  return major==='col' ? [i%rows,Math.floor(i/rows)] : [Math.floor(i/cols),i%cols]
}

export function grid(spec, x, y, width, height, gap=3) {
  const shape=spec.shape?{...dimensions(spec.shape[1],spec.shape[0]),major:spec.major}:spec
  const dx=width/shape.cols, dy=height/Math.max(1,shape.rows)
  const pos = i => {
    const [r,c]=position(i,shape.rows,shape.cols,shape.major)
    return [x+(c+.5)*dx,y+(r+.5)*dy]
  }
  return {...shape, x, y, w:dx-gap, h:dy-gap, dx, dy, pos}
}

export function pack(banks, grids, slots) {
  const offset={ub:0,dcache:0,scalar:0}
  for (const bank of banks) {
    const kind=storageClass(bank.space), surface=grids[kind]
    if (kind==='ub' && surface.rowsByBank) continue
    if (kind==='ub') offset.ub=surface.groups.get(bank).start
    for (const cell of bank.cells) {
      const index=offset[kind]++
      if (index>=surface.capacity) throw Error('数据超过固定槽位数量')
      surface.cells[index]=cell
      slots.set(cell.uid,surface.pos(index))
    }
  }
}

// Plan bands before allocating any slots. The same plan measures both the
// minimum height of the shell and the rectangles used for drawing and motion.
export function bankBands(banks,area) {
  const gm=area==='gm',cube=area==='cube'
  const bands=[]
  for (const bank of banks) {
    const [rows,cols]=bank.shape??[1,bank.size]
    const level=cube?({l0a:'inputs',l0b:'inputs'}[bank.space]??bank.space):'storage'
    const labels=!gm && bank.cells.some(c=>c.label)
    const item={bank,rows,cols,labels,major:bank.major,capacity:bank.size}
    const prev=bands.at(-1)
    const pair=prev?.items.length===1 && prev.level===level &&
      prev.items[0].cols<=4 && cols<=4
    if (pair) prev.items.push(item)
    else bands.push({level,items:[item]})
  }
  const bridge=cube && bands.some(b=>b.level==='l1')?26:0
  const gap=gm?10:5, title=gm?31:23
  const pitch=gm?46:cube?24:25
  for (const band of bands) {
    band.rows=Math.max(...band.items.map(b=>b.rows))
    band.h=title+band.rows*(pitch+(band.items.some(b=>b.labels)?17:0))+gap
  }
  const minHeight=bands.reduce((h,b)=>h+b.h,bridge)
  function place(x,top,width,height,slots) {
    const rows=[]
    const extra=(height-minHeight)/bands.length
    let y=top,mte1
    for (const band of bands) {
      if (bridge && band.level!=='l1' && !mte1) {
        mte1=[x+width/2,y+bridge/2]
        y+=bridge
      }
      const h=band.h+extra-gap
      const w=(width+gap)/band.items.length-gap
      for (const [i,item] of band.items.entries()) {
        const {bank,labels}=item,left=x+i*(w+gap)
        const inset=gm?8:4
        const room=h-title
        const caption=gm?15:labels?17:0
        const dy=Math.min(gm?50:46+caption,room/band.rows)
        const surface=grid(item,left+inset,y+title+(room-dy*item.rows)/2,
          w-2*inset,dy*item.rows,gm?5:3)
        if (caption) {
          // Reserve a caption underneath each row, including interior rows.
          surface.h-=caption
          const pos=surface.pos
          surface.pos=i=>{const [cx,cy]=pos(i);return [cx,cy-caption/2]}
        }
        if (labels) surface.labelHeight=17
        surface.cells=bank.cells
        for (const cell of bank.cells) slots.set(cell.uid,surface.pos(cell.i))
        rows.push({bank,surface,x:left,y,w,h})
      }
      y+=h+gap
    }
    return {rows,mte1}
  }
  return {minHeight,place}
}
