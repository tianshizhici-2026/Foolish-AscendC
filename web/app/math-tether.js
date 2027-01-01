import {byId} from './controls.js'

const selector='.math-piece,.math-row,[data-cell],[data-relation],[data-op-core]'
const visible=(rect,clip)=>rect.width && rect.height && rect.left<clip.right && rect.right>clip.left &&
  rect.top+rect.height/2>=clip.top && rect.top+rect.height/2<clip.bottom

function curve(from,to,secondary) {
  const [x,y]=from,[a,b]=to
  const bend=Math.max(12,(x-a)*.45)
  return `<g class="${secondary?'source':'target'}"><path d="M${x},${y} C${x-bend},${y} ${a+bend},${b} ${a},${b}"/>`+
    `<circle cx="${x}" cy="${y}" r="3"/><circle cx="${a}" cy="${b}" r="3"/></g>`
}

export function bindTether(scene) {
  const board=byId('workbench'),svg=byId('math-tether'),hardware=byId('hardware')
  const viewport=byId('viewport'),legend=byId('block-legend'),reader=byId('legend-scroll')
  const narrow=window.matchMedia('(max-width:740px)')
  const controller=new AbortController()
  const tiles=new Map()
  for (const el of hardware.querySelectorAll('[data-cell]')) {
    const id=el.dataset.cell
    if (!tiles.has(id)) tiles.set(id,[])
    // The same address can also appear in L2 or a Vector operand port.
    // Prefer the physical GM/UB frame, even before its first write.
    const group=tiles.get(id)
    if (el.matches('.global-cell,.ub-value,.scalar-value,.dcache-value,.cube-store .cell')) group.unshift(el)
    else group.push(el)
  }

  let links=[],operations,live,hover,focus,request,marked=[]
  function clear() {
    for (const el of marked) el.classList.remove('math-lit')
    marked=[]
    hardware.classList.remove('math-spot')
    svg.replaceChildren()
  }
  function mark(el) {
    el.classList.add('math-lit')
    marked.push(el)
  }
  function paint() {
    request=0
    clear()
    if (legend.hidden || !legend.classList.contains('math-docked')) {
      hover=focus=null
      return
    }
    const target=hover??focus
    const right=target && links.find(l=>l.el===target)
    const id=target?.dataset.cell
    let matches,ids
    if (right) {
      matches=[right]
      ids=[...right.item.cells]
      const primary=right.item.jump?.dest?.uid
      // Show one representative per operand bank before repeating lanes.
      const banks=new Set(),rest=[]
      ids.sort((a,b)=>Number(b===primary)-Number(a===primary))
      ids=ids.filter(uid=>{
        const bank=uid.split(':')[0]
        if (banks.has(bank)) { rest.push(uid); return false }
        banks.add(bank)
        return true
      }).concat(rest)
    } else if (id) {
      matches=links.filter(l=>l.item.cells.has(id))
      ids=[id]
    } else if (target) {
      const u=scene.edges[target.dataset.relation]?.u??operations?.byCore[target.dataset.opCore]?.u
      if (!u) return
      ids=[u.dest,...u.inputs,u.key,...u.controls].filter(Boolean).map(c=>c.uid)
      matches=links.filter(l=>l.item.steps.includes(u))
    } else {
      if (!live) return
      matches=live.links
      ids=[live.uid]
    }
    if (!matches.length || !ids.length) return
    if (target) {
      hardware.classList.add('math-spot')
      for (const {el} of matches) mark(el)
    }
    for (const uid of ids) for (const el of tiles.get(uid)??[]) mark(el)
    if (narrow.matches) return

    const box=svg.getBoundingClientRect(),bounds=viewport.getBoundingClientRect()
    const bar=byId('zoom-bridge')
    const clip=bar.hidden?bounds:{left:bounds.left,right:bounds.right,bottom:bounds.bottom,
      top:Math.max(bounds.top,bar.getBoundingClientRect().bottom)}
    const side=reader.getBoundingClientRect()
    const top=legend.querySelector('.legend-heading').getBoundingClientRect().bottom
    const starts=[],ends=[]
    for (const {el} of matches) {
      const r=el.getBoundingClientRect()
      if (visible(r,{top,bottom:side.bottom,left:side.left,right:side.right}))
        starts.push([r.left-box.left,r.top+r.height/2-box.top])
      if (starts.length===3) break
    }
    if (!starts.length) return
    if (target && !right) {
      const r=(target.querySelector('.cell-frame')??target).getBoundingClientRect()
      if (visible(r,clip)) ends.push([r.right-box.left,r.top+r.height/2-box.top])
    } else {
      // Keep the whole dot product together, including its accumulator.
      // Multi-step links still use the compact, representative fan-out.
      const steps=right?.item.steps
      const limit=steps?.length===1 && steps[0].dest?.bank.shape?Math.max(3,steps[0].inputs.length+1):3
      for (const uid of ids) {
        for (const el of tiles.get(uid)??[]) {
          const r=el.querySelector('.cell-frame').getBoundingClientRect()
          if (!visible(r,clip) || r.right>clip.right) continue
          ends.push([r.right-box.left,r.top+r.height/2-box.top])
          break
        }
        if (ends.length===limit) break
      }
    }
    if (!ends.length) return
    const count=!target?1:right?ends.length:starts.length
    svg.innerHTML=Array.from({length:count},(_,i)=>curve(starts[i]??starts[0],ends[i]??ends[0],i>0)).join('')
  }
  function schedule() {
    if (!request) request=requestAnimationFrame(paint)
  }
  function listen(el,type,fn) {
    el.addEventListener(type,fn,{signal:controller.signal,passive:true})
  }
  listen(board,'pointerover',e=>{
    const next=e.target.closest(selector)
    if (hover!==next) { hover=next; schedule() }
  })
  listen(board,'pointerleave',()=>{hover=null; schedule()})
  listen(board,'focusin',e=>{
    focus=e.target.matches(':focus-visible')?e.target.closest(selector):null
    if (focus) hover=null
    schedule()
  })
  listen(board,'focusout',()=>{focus=null; schedule()})
  for (const el of [viewport,reader]) listen(el,'scroll',schedule)
  listen(window,'resize',schedule)
  listen(byId('scene'),'zoomsettled',schedule)
  const resize=new ResizeObserver(schedule)
  for (const el of [board,hardware,legend,reader,byId('math-panel'),byId('plan-panel')]) resize.observe(el)
  function dispose() {
    controller.abort()
    resize.disconnect()
    cancelAnimationFrame(request)
    clear()
  }
  function select(items) {
    links=items.filter(l=>l.item.cells && l.item.text==null)
    hover=focus=live=null
    schedule()
  }
  function update(frame,current) {
    operations=frame.operations
    const uid=(current?.dest??current?.inputs[0]??current?.key??current?.controls[0])?.uid
    live=uid?{uid,links:links.filter(l=>l.item.steps.includes(current))}:null
    schedule()
  }
  return {select,update,dispose}
}
