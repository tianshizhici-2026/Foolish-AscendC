import {setText} from '../controls.js'
import {interval,integer} from './format.js'
import {bindBuffer,fit} from './ub-view.js'
import {formula} from './operands.js'
import {railWidth,routes} from './diagram.js'
import {partitionId,tileId} from './identities.js'

const toggle=(el,key,value)=>el.classList.toggle(key,!!value)
const clip=v=>Math.max(0,Math.min(1,v))
const ratio=(time,a,b)=>b<=a?0:clip(Number(time-a)/Number(b-a))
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
  if (op.atomic) return '原子合并 '+op.port.name
  if (op===loop.initial) return '整区取初值'
  if (op.kind==='sync') return op.sync
  if (op.kind==='load' && plan.program.gate==='dcache') return '逐点读取 '+op.port.name
  if (op.kind!=='compute') return op.verb
  if (section==='before') return '建立局部副本'
  if (section==='finish') return '合并结果与初值'
  if (section==='matches') return '更新命中行'
  if (loop.merge) return '更新局部副本'
  if (loop.whole && op.key!==loop.output.key) return block.hits?'筛出命中行':'没有命中行'
  if (loop.whole && !block.hits) return '未命中 · 保留整区'
  return loop.whole?'命中 '+integer(block.hits)+' 项':plan.p.rank?'逐点取最大值':'Z = X + Y'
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
  const compact=scene.cores[i].compact
  const buffer=bindBuffer(node,plan,scene,compact)
  const chips=node.querySelectorAll('[data-processor]')
  const lines=node.querySelector('.math-lines'),mini=node.querySelector('.mini-processor')
  const advance=progress(node)
  let lastLane,lastEnd,lastOverview,lastDriver
  function update(frame) {
    const lane=frame.lanes[i]
    const {op,section,task,summary}=lane
    if (lastLane===lane && lastEnd===(frame.time===lane.end) && lastOverview===frame.overview && lastDriver===frame.driver) return
    const state=buffer.update(lane,frame)
    const {kind,unit}=state
    const gate=kind==='write'?'mte3':kind==='load'?program.gate:''
    const inMotion=['compute','load','write'].includes(kind)
    stream.dataset.action=kind
    node.dataset.action=kind
    if (lastLane!==lane || lastOverview!==frame.overview || lastDriver!==frame.driver) {
      stream.innerHTML=routes(scene,i,op,state)
      // Only the driver traces GM. Peer transfers still reach their own
      // L2 ports, without adding vertical traces across the other lanes.
      for (const link of stream.children) {
        if (link.dataset.channel!==kind) continue
        if (i===frame.driver) link.classList.add('lit')
        else if (!link.classList.contains('global-link')) link.classList.add('peer')
      }
      toggle(stream,'vector-bus',unit==='vector')
    }
    lastLane=lane
    lastEnd=state.end
    lastOverview=frame.overview
    lastDriver=frame.driver
    for (const chip of chips) {
      const scalar=chip.dataset.processor==='scalar'
      const working=unit===chip.dataset.processor
      const filter=kind==='compute' && (op.code==='GatherMask' ||
        plan.loop.whole && !plan.byRow && program.processors.has('vector'))
      toggle(chip,'working',working)
      toggle(chip,'filtering',!scalar && filter)
      setText(chip.querySelector('.gate-caption'),scalar?
        (op?.code==='GatherMask'?'行号判定':'标量控制'):filter?'生成掩码':'向量批算')
    }
    if (compact) {
      fit(action,coreAction(plan,lane,frame.overview,frame.command),202)
      setText(mini,unit==='vector'?'Vector · 向量批算':unit==='scalar'?'Scalar · 标量控制':
        gate?gate==='mte3'?'MTE3 · 写回':'MTE2 · 搬入':kind==='sync'?'核间同步':'当前动作')
    } else lines.innerHTML=formula(plan,lane,frame,state)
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
    fit(title,gate?op.port.name:kind==='sync'?'全核同步':'AIV '+id,114)
  }
  if (!compact) {
    processor.setAttribute('aria-label',`在 AIV ${id} 查看本块计算`)
    processor.setAttribute('role','button')
    processor.setAttribute('tabindex','0')
    processor.dataset.compute=String(i)
  }
  return {update,draw(frame){
    const lane=frame.lanes[i]
    advance(lane,frame.time,frame.overview)
    if (!compact && lane.op) buffer.draw(ratio(frame.time,lane.begin,lane.end))
  }}
}
