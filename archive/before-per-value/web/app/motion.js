import { clamp, format } from './execution.js'

const phase = (event,t) => clamp((t-event.begin)/(event.end-event.begin))
const stagger = .105
export const arrival = (event,ratio) => event.begin+(event.end-event.begin)*ratio
export const operandAt = event => arrival(event,.34)
export const resultAt = event => arrival(event,.72)

export function commandAt(plan, t) {
  const item=plan.commands.find(c=>t<=c.finish && c.finish>c.begin)
  if (!item) return null
  const ready=item.ready || (item.to==='launch' && t===item.finish)
  return {...item,ready,ratio:clamp((t-item.begin)/(item.finish-item.begin))}
}

export function transfers(scene) {
  // Cache values describe observed traffic on each branch. Outbound values
  // use a local read revision, never the merged value at its GM destination.
  // A read followed by a write to the same address updates one cache slot.
  scene.caches=scene.cores.map(core=>{
    const history=new Map(), accesses=[]
    for (const p of core.channels) {
      const groups=new Map()
      for (const a of p.accesses) {
        const event=a.update.event
        if (!groups.has(event)) groups.set(event,[])
        groups.get(event).push(a)
      }
      for (const a of p.accesses) {
        const source = p.store ? a.b : a.g
        a.source = a.update.args.find(r=>r.cell===source)
        if (!p.cached) continue
        accesses.push(a)
        if (!history.has(a.g)) history.set(a.g,[])
        const peers=groups.get(a.update.event)
        const hit=peers.length>4 ? a.cacheFraction :
          (a.cacheFraction+stagger*peers.indexOf(a))/(1+stagger*(peers.length-1))
        history.get(a.g).push({
          at:arrival(a.update.event,hit),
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
  const moves = [], active = new Set(moving)
  if (command) {
    for (const link of scene.controls) {
      if (link.stage===command.link) moves.push({point:link.travel(command.ratio),color:link.color || 'control'})
    }
    return moves
  }
  for (const p of scene.channels) {
    const items = p.accesses.filter(a=>active.has(a.update.event))
    if (!items.length) continue
    const selected = items.find(a=>a.update===current) ?? items.find(a=>trace.revisions.has(a.update))
    const group = items.length<=4 ? items : [selected ?? items[0]]
    group.forEach((a,i)=>{
      const f = phase(a.update.event,time)
      const t = f*(1+stagger*(group.length-1)) - stagger*i
      if (t>=0 && t<=1) moves.push({point:a.travel(t), color:p.global.color, value:a.source.value,
        focus:a===selected,primary:a.update===current})
    })
  }
  for (const core of scene.cores) for (const {u,source,travel} of core.copies) {
    if (active.has(u.event)) moves.push({point:travel(phase(u.event,time)),color:source.bank.color,
      value:u.value,focus:trace.revisions.has(u) || u===current,primary:u===current})
  }
  for (const edge of scene.edges) {
    const {u,operands} = edge
    if (!active.has(u.event) || (frame.panels && !frame.panels.has(edge.panel))) continue
    const focus = trace.revisions.has(u) || current===u
    const t = phase(u.event,time)
    if (t < .34) {
      for (const a of edge.arrivals) {
        const read = u.parents.find(rev=>rev.cell===a.cell)
        moves.push({point:a.travel(t/.34),color:a.cell.bank.color,value:read.value,focus,primary:u===current})
      }
    } else if (t < .72) {
      const f = (t-.34)/.38
      const original = u.args.find(r=>r.cell===operands[0]) ?? u
      const r = f<.8 ? original : u
      moves.push({point:edge.travel(f),color:r.cell.bank.color,value:r.value,focus,primary:u===current})
    } else {
      moves.push({point:edge.back((t-.72)/.28),color:u.dest.bank.color,value:u.value,focus,primary:u===current})
    }
  }
  return moves.sort((a,b) => Number(b.primary)-Number(a.primary) || Number(b.focus)-Number(a.focus))
}

// Only the moving chips change per animation frame. Tile values, captions
// and component outlines are updated separately at discrete event boundaries.
export function packetLayer(parent) {
  const pool = []
  function make(tag, root, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg',tag)
    for (const [key,val] of Object.entries(attrs)) node.setAttribute(key,val)
    root.append(node)
    return node
  }
  function allocate() {
    const group = make('g',parent,{})
    const body = make('rect',group,{class:'cargo'})
    const text = make('text',group,{class:'digit','text-anchor':'middle',y:5})
    pool.push({group,body,text})
  }
  return moves => {
    const shown = []
    for (const {point:[x,y],color,value,focus} of moves) {
      const msg = format(value)
      const w = value==null ? 11 : Math.max(29,msg.length*10+10)
      const h = value==null ? 11 : 25
      // Fan-outs share physical wire segments. A selected value takes
      // priority until the routes diverge far enough to show all the chips.
      if (shown.some(p => Math.abs(p.x-x)<(p.w+w)/2+2 && Math.abs(p.y-y)<h)) continue
      if (pool.length<=shown.length) allocate()
      const {group,body,text} = pool[shown.length]
      group.removeAttribute('display')
      group.setAttribute('transform',`translate(${x.toFixed(2)} ${y.toFixed(2)})`)
      group.setAttribute('class',color + (focus?' primary':''))
      for (const [k,v] of Object.entries({x:-w/2, y:-h/2, width:w,height:h,rx:h/2})) body.setAttribute(k,v)
      text.textContent = value==null ? '' : msg
      shown.push({x,y,w})
    }
    for (let i=shown.length;i<pool.length;i++) pool[i].group.setAttribute('display','none')
  }
}
