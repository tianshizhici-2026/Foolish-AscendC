import {setText} from '../controls.js'
import {interval,integer} from './format.js'
import {bindBuffer} from './ub-view.js'
import {railWidth,routes} from './diagram.js'
import {partitionId,tileId} from './identities.js'

const toggle=(el,key,value)=>el.classList.toggle(key,!!value)
const clip=v=>Math.max(0,Math.min(1,v))
const ratio=(time,a,b)=>b<=a?0:clip(Number(time-a)/Number(b-a))
const fit=(el,text,space)=>{
  setText(el,text)
  const units=[...text].reduce((n,c)=>n+(c.codePointAt(0)>255?1.75:1),0)
  if (units*9.4>space) {
    el.setAttribute('textLength',space)
    el.setAttribute('lengthAdjust','spacingAndGlyphs')
  } else el.removeAttribute('textLength')
}
export function blockNumber(lane) {
  return lane.task?lane.task.round*lane.summary.first.tiles+lane.tile+1:0
}
function progress(node) {
  const track=node.querySelector('[data-rail]')
  if (!track) return ()=>{}
  const done=track.querySelector('.b-rail-done')
  const current=track.querySelector('.b-rail-current')
  const cursor=track.querySelector('.b-rail-pointer')
  return (lane,time,overview)=>{
    const n=lane.summary.cycles
    const index=blockNumber(lane)-1
    const begin=lane.tile?lane.tileStart:lane.roundStart
    const end=lane.tile===lane.task.tiles-1?lane.roundEnd:lane.tileEnd
    const fraction=ratio(time,begin,end)
    const x=railWidth*index/n
    const pos=x+railWidth*fraction/n
    current.setAttribute('width',Math.min(railWidth,Math.max(3,railWidth*(1-fraction)/n)))
    current.setAttribute('x',Math.min(railWidth-3,pos))
    toggle(current,'off',fraction===1)
    done.setAttribute('width',overview?0:pos)
    toggle(cursor,'off',overview || time<begin || time>end)
    cursor.setAttribute('cx',pos)
  }
}
function coreAction(plan,lane,overview,command) {
  const {op,item,task,block,section}=lane
  const {loop}=plan
  if (!task || section==='idle') return task?'本核完成':'未分配任务'
  if (overview) return plan.byRow?'只搬命中行':loop.whole?'扫完所有 T 再写回':loop.merge?'先算本核最大值':
    plan.program.gate==='dcache'?'逐点扫描同列':plan.r.sizing.remainder?'余量给前几核':'各核等长相加'
  if (command) return '等待下发'
  if (!item || item.skip) return item?'跳过':'等待'
  if (op.commit) return loop.action
  if (op===loop.initial) return '整区取初值'
  if (op.kind==='sync') return op.sync
  if (op.kind!=='compute') return op.verb
  if (section==='before') return '建立局部副本'
  if (section==='finish') return '合并结果与初值'
  if (section==='matches') return '更新命中行'
  if (loop.merge) return '更新局部副本'
  if (loop.whole && op.key!==loop.output.key) return block.hits?'筛出命中行':'没有命中行'
  if (loop.whole && !block.hits) return '未命中 · 保留整区'
  return loop.whole?'更新命中位置':'计算当前块'
}

export function bindLane(canvas,scene,plan,timeline,i) {
  const {program,visible}=timeline
  const {id}=visible[i]
  const node=canvas.querySelector(`[data-lane="${id}"]`)
  const processor=node.querySelector('.b-engine'),port=canvas.querySelector(`[data-port="${i}"]`)
  const stream=canvas.querySelector(`[data-stream="${i}"]`)
  const title=port.querySelector('.b-port-act')
  const ub=node.querySelector('.b-ub'),gates=Array.from(node.querySelectorAll('.b-gate'))
  const ownership=node.querySelector('.b-ownership'),counter=node.querySelector('.b-iterations')
  const action=node.querySelector('.b-action'),head=node.querySelector('.b-core-label title')
  const buffer=bindBuffer(node,plan)
  const advance=progress(node)
  let lastOp
  function update(frame) {
    const lane=frame.lanes[i]
    const {op,item,section,task,summary}=lane
    const active=i===frame.driver && !!item && !item.skip && !frame.overview && !frame.command
    const kind=active?op.kind:''
    const gate=kind==='write'?'mte3':kind==='load'?program.gate:''
    const inMotion=['compute','load','write'].includes(kind)
    stream.dataset.action=kind
    node.dataset.action=kind
    const transfer=inMotion?op:null
    if (lastOp!==transfer) {
      stream.innerHTML=routes(scene,i,transfer)
      for (const link of stream.children) toggle(link,'lit',link.dataset.channel===kind)
      lastOp=transfer
    }
    toggle(processor,'b-active',kind==='compute')
    toggle(processor,'b-sync',kind==='sync')
    toggle(node,'b-finished',section==='idle')
    toggle(ub,'engaged',inMotion && !(scene.scan && kind==='load'))
    toggle(port,'b-loading',kind==='load')
    toggle(port,'b-writing',kind==='write')
    for (const element of gates) toggle(element,'b-active',element.dataset.unit===gate)
    const final=section==='finish'
    const header=final?'收尾写回':task?.range.size?partitionId(task.index)+' · '+plan.r.owner+'分区':'本核无任务'
    const round=task?'第 '+(task.round+1)+' / '+summary.rounds+' 轮':''
    const n=final?visible[i].countFinal:task?.tiles
    const tag=section==='idle'?'完成':n?tileId(final?lane.final:lane.tile)+' / '+integer(n):''
    const job=plan.r.split==='balanced' && task?integer(task.range.size)+' 项':round
    fit(ownership,header+'   ·   '+job,303)
    fit(counter,tag,140)
    setText(head,`AIV ${id} · ${header} ${interval(task?.range)}
${round} · 累计第 ${blockNumber(lane)} / ${summary.cycles} 块`)
    fit(action,coreAction(plan,lane,frame.overview,frame.command),184)
    fit(title,gate?op.port.name:kind==='sync'?'全核同步':'AIV '+id,114)
    buffer(lane,frame,inMotion)
  }
  processor.setAttribute('aria-label',`在 AIV ${id} 查看本块计算`)
  processor.setAttribute('role','button')
  processor.setAttribute('tabindex','0')
  processor.dataset.compute=String(i)
  return {update,draw(frame){advance(frame.lanes[i],frame.time,frame.overview)}}
}
