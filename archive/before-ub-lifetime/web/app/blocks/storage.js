import {setText} from '../controls.js'
import {bytes} from './format.js'

const toggle=(el,key,value)=>el.classList.toggle(key,!!value)
const all=(el,q)=>Array.from(el.querySelectorAll(q))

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
      toggle(el,'b-occupied',n>0)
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
