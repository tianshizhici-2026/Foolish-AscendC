import {setText} from '../controls.js'
import {bytes,integer,interval} from './format.js'
import {indexRange,span} from './regions.js'
import {ribbon} from './memory.js'

const toggle=(el,key,value)=>el.classList.toggle(key,!!value)
const all=(el,q)=>Array.from(el.querySelectorAll(q))
const length=(region,n)=>region?.size?Math.max(3,ribbon.w*region.size/n):0
function position(bar,region,n) {
  const width=length(region,n)
  bar.setAttribute('width',width)
  if (width) bar.setAttribute('x',Math.min(ribbon.w-width,ribbon.w*region.start/n))
}
function box(region,n) {
  const w=length(region,n)
  if (!w) return ''
  const x=Math.min(ribbon.w-w,ribbon.w*region.start/n)
  return `M${x} 1h${w}v21h-${w}Z`
}
function brackets(region,n) {
  const w=length(region,n)
  if (!w) return ''
  const x=Math.min(ribbon.w-w,ribbon.w*region.start/n)
  const arm=Math.min(w/3,6)
  return `M${x+arm} -4h-${arm}v31h${arm}M${x+w-arm} -4h${arm}v31h-${arm}`
}
export const addressX=(range,t)=>ribbon.x+ribbon.w*(range.start+range.size/2)/t.count

// Small executions use exact output rectangles. In a large execution the
// ribbon samples 64 fixed addresses. The numeric write counter stays exact.
function commits(plan,timeline) {
  const result=[]
  const add=region=>{
    if (!region.size) return
    const address=region.start+Math.floor(region.size/2)
    const x=ribbon.w*region.start/plan.p.output,w=ribbon.w*region.size/plan.p.output
    result.push({at:timeline.writtenAt(address),path:`M${x} 0h${w}v23h-${w}Z`})
  }
  if (timeline.writeCount>64) {
    for (let j=0;j<64;j++)
      add(span(Math.floor(plan.p.output*j/64),Math.floor(plan.p.output*(j+1)/64)))
  } else if (timeline.program.commit.section==='leave') {
    for (let j=0;j<plan.r.tasks;j++) add(plan.taskSpan(j))
  } else {
    for (const lane of plan.lanes) {
      const part=lane.first?.owned
      if (part) for (let i=part.start;i<part.end;i+=plan.r.tile)
        add(span(i,Math.min(i+plan.r.tile,part.end)))
    }
  }
  return result
}
export function bindGM(canvas,t,plan,timeline) {
  const node=canvas.querySelector(`[data-bank="${t.key}"]`)
  const title=node.querySelector('title')
  const initial=title.textContent
  const text=node.querySelector('.b-range'),role=node.querySelector('.b-role')
  const range=node.querySelector('.b-live-range'),cursor=node.querySelector('.b-cursor')
  const frameLine=node.querySelector('.b-cut-frame')
  const partition=node.querySelector('.b-partition'),block=node.querySelector('.b-selection')
  const delivered=node.querySelector('.b-delivered'),others=node.querySelector('.b-peer-ranges')
  const output=t.key===timeline.program.commit.at
  const results=output?commits(plan,timeline):[]
  const explain=output ? (timeline.writeCount>64?'输出条按 64 个区间中点采样。':'绿色为已写回区间。'):''
  return (frame,selected)=>{
    const {lanes,time,overview}=frame
    const active=lanes.filter(l=>!overview && !l.item?.skip && ['load','write'].includes(l.op?.kind)
      && l.op.port.at===t.key)
    const current=active.find(l=>l.id===selected.id)??active[0]
    const task=selected.task
    const region=current?.item.range??selected.block?.[t.prop]
    const owned=t.prop==='output'?task?.owned:!t.share?null:
      t.prop==='indices'?indexRange(plan.p,task.input):task?.input
    position(partition,owned?.size<t.count?owned:null,t.count)
    position(block,overview || !output?region:null,t.count)
    position(range,current?.item.range,t.count)
    others.setAttribute('d',active.filter(c=>c!==current).map(c=>box(c.item.range,t.count)).join(''))
    frameLine.setAttribute('d',Array.from(new Set(active.map(c=>brackets(c.item.range,t.count)))).join(''))
    if (cursor) cursor.setAttribute('transform',`translate(${ribbon.w*(selected.point.out+.5)/t.count} 0)`)
    if (output) {
      const committed=results.filter(bin=>time>=bin.at)
      delivered.setAttribute('d',committed.map(bin=>bin.path).join(''))
    }
    toggle(node,'b-active',active.length)
    toggle(node,'b-committing',current?.op.commit && time===current.end)
    const action=current?.op.kind==='write'?'写回':'读取'
    const same=active.length>1 && active.every(l=>l.item.range.start===region.start && l.item.range.end===region.end)
    setText(role,same?`${active.length} 核同${action[0]}`:current?`${action} · 核${current.id}`:
      output && time===timeline.duration?'已写回':t.share?'本核':'共享')
    setText(text,output && time===timeline.duration?`${integer(t.count)} 项`:interval(region))
    const lines=active.map(c=>`AIV ${c.id} · ${c.op.port.name} ${interval(c.item.range)} · ${integer(c.item.volume)} B`)
    setText(title,[initial,explain,...lines].filter(Boolean).join('\n'))
  }
}

// Derive the live buffer contents from a bounded prefix of the program. A
// persistent result is allocated by the enclosing loop. A tile's temporary
// operands expire on the next iteration. No state is inherited from the
// last animation frame, so arbitrary backward seeks remain reproducible.
function resident(program,lane,arrived) {
  const slots=new Map()
  if (!lane.op) return slots
  const {ops,ports}=program
  const {section,op,item}=lane
  function replay(name) {
    for (const action of ops[name].sequence) {
      if (action===op && !arrived) return
      if (action.kind==='compute' || (action.kind==='load' && program.gate!=='dcache')) {
        const region=item.ranges[action.range]
        const size=region?.size??0
        for (const key of [action.slot??action.key,...(action.fills??[])]) {
          const port=ports[key]
          if (action.kind==='compute' && slots.has(key)) continue
          const n=action.count?Number(lane.block[action.count]):size
          slots.set(key,{tone:port.tone,bytes:n*port.bytes})
        }
      }
      if (action.commit) slots.clear()
      if (action===op) return
    }
  }
  if (section==='finish') replay('finish')
  else {
    replay('before')
    if (section!=='before') {
      replay('enter')
      if (section==='tile' || section==='matches') replay('tile')
      if (section==='matches') replay('matches')
      if (section==='leave' || section==='after') replay(section)
    }
  }
  const sums=new Map()
  for (const {tone,bytes} of slots.values()) sums.set(tone,(sums.get(tone)??0)+bytes)
  return sums
}
export function bindBuffer(node,geo,program) {
  const bindings=all(node,'[data-allocation]').map(el=>{
    const tone=el.dataset.allocation
    return {el,tone,group:geo.buffers[tone],label:el.querySelector('.b-legend-size'),
      cells:all(el,'.b-used')}
  })
  return (lane,overview,time)=>{
    const arrived=time===lane.end
    const sums=resident(program,lane,arrived)
    for (const {el,tone,label,cells,group} of bindings) {
      const n=Math.min(sums.get(tone)??0,group.size)
      toggle(el,'b-lit',lane.item && !lane.item.skip && lane.item.affected.includes(tone))
      const amount=overview?bytes(group.size):n?bytes(n):'—'
      setText(label,amount)
      if (amount.length>8) {
        label.setAttribute('textLength',70)
        label.setAttribute('lengthAdjust','spacingAndGlyphs')
      } else label.removeAttribute('textLength')
      let left=overview?0:n
      cells.forEach((cell,i)=>{
        const {width,bytes}=group.cells[i]
        const ratio=Math.min(1,left/bytes)
        cell.setAttribute('width',ratio?Math.min(width,Math.max(1,ratio*width)):0)
        left=Math.max(0,left-bytes)
      })
    }
  }
}

export function bufferPoint(geo,program,op) {
  const key=op.slot??op.key
  const buffer=geo.buffers[program.ports[key]?.tone]
  if (!buffer) return null
  const cell=buffer.cells[0]
  return [cell.left+Math.min(65,cell.width/2),cell.top+8]
}
