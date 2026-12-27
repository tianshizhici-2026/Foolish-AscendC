import {setText} from '../controls.js'
import {identify} from './identities.js'
import {bufferSnapshot} from './storage.js'
import {allocations} from './ub-art.js'

export function bindBuffer(node,plan) {
  const {loop,p}=plan
  const groups=allocations(plan)
  const zones=Array.from(node.querySelectorAll('[data-zone]'),el=>{
    const key=el.dataset.zone
    const parts=groups[key]
    const title=el.querySelector('title')
    return {el,key,parts,title,hint:title.textContent,text:el.querySelector('.zone-name')}
  })
  return (lane,frame,active)=>{
    const {result,feed,occupancy}=bufferSnapshot(plan,lane,frame.overview,frame.time)
    const id=feed.ref?.tag??''
    const status=loop.whole && (frame.overview || result.state==='驻留')?'锁定留存':result.state
    const labels={
      aux:p.rank?(loop.merge?'状态与零值 · 合并标记':'辅助缓冲 · 状态与筛选'):groups.aux[0]?.name+' 输入槽 '+id,
      feed:!p.rank?groups.feed[0]?.name+' 输入槽 '+id:
        feed.note || (plan.byRow?'行号与源行 ':lane.section==='finish'?'收尾读入 ':'输入槽 ')+id+' · 轮换',
      result:loop.whole?result.id+' · '+status:
        result.local?(frame.overview?'本核局部副本':'局部结果 · '+status):'输出 '+result.id+' · '+status
    }
    for (const {el,key,parts,title,hint,text} of zones) {
      const caption=lane.section==='idle'?'已释放':labels[key]
      setText(text,caption)
      if (caption.length>14) {
        text.setAttribute('textLength','175')
        text.setAttribute('lengthAdjust','spacingAndGlyphs')
      } else text.removeAttribute('textLength')
      const ref=key==='result'?result.ref:feed.ref
      if (el.hasAttribute('data-loop-item')) identify(el,ref)
      const present=parts.some(b=>occupancy.has(b.color))
      const busy=active && parts.some(b=>lane.item.affected.includes(b.color))
      el.classList.toggle('occupied',present)
      el.classList.toggle('in-use',!!busy)
      el.classList.toggle('locked',key==='result' && (result.locked || frame.overview))
      setText(title,hint+'\n'+caption+(key==='result'?'\n'+loop.why:''))
    }
  }
}
