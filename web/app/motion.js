import { clamp, displayed } from './execution.js'

const phase = (event,t) => clamp((t-event.begin)/(event.end-event.begin))
export const arrival = (event,ratio) => event.begin+(event.end-event.begin)*ratio
export const operandAt = event => arrival(event,.34)
export const resultAt = event => arrival(event,.72)

export function commandAt(plan, t) {
  const item=plan.commands.find(c=>t<=c.finish && c.finish>c.begin)
  if (!item) return null
  const ready=item.ready || (item.to==='launch' && t===item.finish)
  // The sequence records the count after each check. Keep the current
  // candidate pending until its final probe reaches the card.
  const examined=item.test!=null && t<item.finish ? item.choice : item.examined
  return {...item,ready,examined,ratio:clamp((t-item.begin)/(item.finish-item.begin))}
}

export function transfers(scene) {
  scene.panelFor=new Map(scene.edges.map(edge=>[edge.u,edge.panel]))
  scene.mergeAt=new Map()
  // Cache values describe observed traffic on each branch. Outbound values
  // use a local read revision, never the merged value at its GM destination.
  // A read followed by a write to the same address updates one cache slot.
  scene.caches=scene.cores.map(core=>{
    const history=new Map(), accesses=[]
    for (const p of core.channels) {
      for (const a of p.accesses) {
        const source = p.store ? a.b : a.g
        a.source = a.update.args.find(r=>r.cell===source)
        // A memory-side reduction is highlighted on the last leg inside GM.
        if (a.mergeFraction!=null) scene.mergeAt.set(a.update,arrival(a.update.event,a.mergeFraction))
        if (!p.cached) continue
        accesses.push(a)
        if (!history.has(a.g)) history.set(a.g,[])
        history.get(a.g).push({
          at:arrival(a.update.event,a.cacheFraction),
          value:a.source.value, update:a.update, source:a.source, store:p.store,
        })
      }
    }
    for (const h of history.values()) h.sort((a,b)=>a.at-b.at)
    return {history,accesses}
  })
}

export function positions(scene, frame, trace) {
  const {time, command, moving} = frame
  const current=frame.operations?.current?.u
  const executing=frame.operations?.executing
  const moves = [], active = new Set(moving)
  function add(u,move) {
    const owner=u.event.core.id
    const receded=scene.cores.length>1 && trace.owners.size && !trace.owners.has(u.receiver?.id??owner)
    moves.push({...move,focus:trace.revisions.has(u) || u===current,primary:u===current,
      accent:receded?' receded worker-'+owner:''})
  }
  if (command) {
    for (const link of scene.controls) {
      if (link.stage===command.link) moves.push({point:link.travel(command.ratio),color:link.color || 'control'})
    }
    return moves
  }
  for (const p of scene.channels) {
    for (const a of p.accesses) {
      const u=a.update
      if (!active.has(u.event)) continue
      add(u,{point:a.travel(phase(u.event,time)),color:p.global.color,value:displayed(a.source),computing:executing?.has(u)})
    }
  }
  // On-chip transfers (including MTE1) carry the recorded source revision
  // without visiting either an ALU operand port or the shared L2 cache.
  for (const core of scene.cores) for (const {u,source,travel} of core.copies) {
    if (!active.has(u.event)) continue
    const read=u.args.find(r=>r.cell===source)
    add(u,{point:travel(phase(u.event,time)),color:source.bank.color,value:displayed(read??u)})
  }
  for (const edge of scene.edges) {
    const {u,operands} = edge
    if (!active.has(u.event) || (frame.panels && !frame.panels.has(edge.panel))) continue
    const t = phase(u.event,time)
    if (t < .34) {
      for (const a of edge.arrivals) {
        const read = u.parents.find(rev=>rev.cell===a.cell)
        add(u,{point:a.travel(t/.34),color:a.cell.bank.color,value:displayed(read)})
      }
    } else if (t < .72) {
      const f = (t-.34)/.38
      const original = u.args.find(r=>r.cell===operands[0]) ?? u
      const r = f<.8 ? original : u
      add(u,{point:edge.travel(f),color:r.cell.bank.color,value:displayed(r),computing:executing?.has(u)})
    } else {
      add(u,{point:edge.back((t-.72)/.28),color:u.dest.bank.color,value:displayed(u)})
    }
  }
  return moves.sort((a,b) => Number(b.primary)-Number(a.primary) || Number(b.focus)-Number(a.focus))
}

// Offset a chip that would cover a caption or another chip. Its pointer
// stays on the original route, including the final segment into the UB.
function labelPoint(point,w,h,shown,bounds) {
  const [x,y]=point
  const overlaps=(cx,cy)=>shown.find(p=>Math.abs(p.x-cx)<(p.w+w)/2+1 &&
    Math.abs(p.y-cy)<(p.h+h)/2+1)
  const hit=overlaps(x,y)
  if (!hit) return point
  const dx=(hit.w+w)/2+2, dy=(hit.h+h)/2+2
  const xs=[hit.x-dx,hit.x+dx], ys=[hit.y-dy,hit.y+dy]
  const choices=[...xs.map(a=>[a,y]),...ys.map(b=>[x,b]),
    ...xs.flatMap(a=>ys.map(b=>[a,b])),[x,y-2*dy],[x,y+2*dy]]
  const distance=([a,b])=>(x-a)**2+(y-b)**2
  return choices.sort((a,b)=>distance(a)-distance(b)).find(([a,b])=>
    a>=w/2 && a<=bounds.width-w/2 && b>=h/2 && b<=bounds.activeBottom-h/2 &&
    !overlaps(a,b)) ?? point
}

// Only the moving chips change per animation frame. Tile values, captions
// and component outlines are updated separately at discrete event boundaries.
export function packetLayer(parent,bounds) {
  const pool = []
  // Captions and packets share device coordinates. Measure once per scene,
  // independent of the viewport scale or the current playback position.
  const captions=Array.from(parent.ownerSVGElement.querySelectorAll('.bank-caption,.slot-name,.c2v-name,.c2v-port'),el=>{
    const {x,y,width:w,height:h}=el.getBBox()
    return {x:x+w/2,y:y+h/2,w,h}
  })
  function make(tag, root, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg',tag)
    for (const [key,val] of Object.entries(attrs)) node.setAttribute(key,val)
    root.append(node)
    return node
  }
  const guides=make('g',parent,{})
  function allocate() {
    const anchor=make('g',guides,{})
    const pointer=make('line',anchor,{class:'packet-line'})
    make('circle',anchor,{class:'packet-dot',r:3})
    const group = make('g',parent,{})
    const body = make('rect',group,{class:'cargo'})
    const text = make('text',group,{class:'digit','text-anchor':'middle',y:5})
    pool.push({group,body,text,anchor,pointer})
  }
  return moves => {
    const shown = [...captions]
    for (const [i,{point,color,value,focus,computing,accent=''}] of moves.entries()) {
      const msg = value??''
      const w = value==null ? 11 : Math.max(29,[...msg].reduce((n,c)=>n+(c.codePointAt(0)>255?16:10),10))
      const h = value==null ? 11 : 25
      const [x,y]=value==null ? point : labelPoint(point,w,h,shown,bounds)
      if (pool.length<=i) allocate()
      const {group,body,text,anchor,pointer} = pool[i]
      if (Math.abs(x-point[0])>w/2 || Math.abs(y-point[1])>h/2) {
        anchor.removeAttribute('display')
        anchor.setAttribute('class',color+accent)
        anchor.setAttribute('transform',`translate(${point})`)
        pointer.setAttribute('x2',x-point[0])
        pointer.setAttribute('y2',y-point[1])
      } else anchor.setAttribute('display','none')
      group.removeAttribute('display')
      group.setAttribute('transform',`translate(${x.toFixed(2)} ${y.toFixed(2)})`)
      group.setAttribute('class',color + (focus?' primary':'') + (computing?' calculating':'') + accent)
      for (const [k,v] of Object.entries({x:-w/2, y:-h/2, width:w,height:h,rx:h/2})) body.setAttribute(k,v)
      text.textContent = value==null ? '' : msg
      shown.push({x,y,w,h})
    }
    for (let i=moves.length;i<pool.length;i++) {
      pool[i].group.setAttribute('display','none')
      pool[i].anchor.setAttribute('display','none')
    }
  }
}
