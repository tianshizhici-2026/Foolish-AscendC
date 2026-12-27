import {setText} from '../controls.js'
import {motion} from '../layout.js'
import {interval,short} from './format.js'
import {bufferPoint} from './storage.js'
import {bindBuffer} from './ub-view.js'
import {packetName,packetRoute} from './gm-grid.js'
import {railWidth} from './diagram.js'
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
function packetBinding(canvas,scene,plan,program,i) {
  const stream=canvas.querySelector(`[data-stream="${i}"]`)
  const packet=stream.querySelector('.b-moving'),trail=stream.querySelector('.b-trail')
  const text=packet.querySelector('text')
  const geo=scene.cores[i]
  let travel,compute
  function update(lane) {
    const op=lane.op,item=lane.item
    travel=null
    const move=item && !item.skip && op.kind!=='sync'
    toggle(stream,'off',!move)
    if (!move) return
    compute=op.kind==='compute'
    const path=compute?'compute':op.kind+op.port.at
    const points=[...geo.routes[path]]
    const buffer=bufferPoint(geo,plan,op,lane.section==='finish'?geo.operands.final:geo.operands.normal)
    const tensor=scene.banks.find(t=>t.key===op.port.at)
    let seq
    if (compute) {
      if (buffer) {
        // The stored route is shared between actions.
        points[points.length-2]=[1073,buffer[1]]
        points[points.length-1]=buffer
      }
      const partial=program.commit.section==='finish' && lane.section!=='finish'
      const range=tensor.grid.output && program.commit.section==='leave'?lane.task.output:item.range
      seq=partial?'局部':plan.loop.whole && tensor.grid.output && !lane.block.hits?'保留':packetName(plan,tensor,range)
    } else {
      const route=packetRoute(tensor,item.range)
      const partial=program.commit.section==='finish' && op.kind==='write' && lane.section!=='finish'
      seq=op.port.at!==op.key?op.port.name:partial?lane.section==='before'?'初值':'局部':
        op.count?short(item.count)+'次':packetName(plan,tensor,item.range)
      if (op.kind==='load') {
        points.splice(0,1,...route)
        if (buffer && !scene.scan) {
          points[points.length-2]=[800,buffer[1]]
          points[points.length-1]=buffer
        }
      } else {
        points.splice(-1,1,...route.reverse())
        if (buffer) {
          points[0]=buffer
          points[1]=[800,buffer[1]]
        }
      }
    }
    travel=motion(points)
    stream.setAttribute('class','b-anim '+item.tone)
    trail.setAttribute('d','M'+points.join('L'))
    fit(text,seq,48)
  }
  function move(lane,time) {
    if (!travel) return
    const q=ratio(time,lane.begin,lane.end)
    const delay=compute?0:.12+.055*i
    const t=clip((q-delay)/(1-delay))
    // Each transfer starts at the GM slice or UB slot that owns the data.
    // Its ends ease in/out. The clock also drives the moving dashes.
    const a=t*t*(3-2*t)
    const [x,y]=travel(a)
    const visibility=Math.min(1,t*10,(1-t)*10)
    const scale=(.35+.65*visibility)*(compute?1-.44*Math.sin(Math.PI*t):1)
    packet.setAttribute('opacity',visibility)
    packet.setAttribute('transform',`translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(3)})`)
    trail.setAttribute('stroke-dashoffset',-t*96)
    trail.setAttribute('opacity',q===1 ? .2 : 1)
  }
  return {update,move}
}
function coreAction(plan,lane,overview,command) {
  const {op,item,task,block,section}=lane
  const {loop}=plan
  if (!task || section==='idle') return task?'本核完成':'未分配任务'
  if (overview) return loop.whole?'筛选并更新分区':loop.merge?'局部累积':
    plan.program.gate==='dcache'?'逐点计算':'按块计算'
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
  const legs=canvas.querySelector(`[data-legs="${i}"]`)
  const title=port.querySelector('.b-port-act')
  const ub=node.querySelector('.b-ub'),gates=Array.from(node.querySelectorAll('.b-gate'))
  const ownership=node.querySelector('.b-ownership'),counter=node.querySelector('.b-iterations')
  const action=node.querySelector('.b-action')
  const label=node.querySelector('.b-compute'),head=node.querySelector('.b-core-label title')??node.querySelector('title')
  const packet=packetBinding(canvas,scene,plan,program,i)
  const buffer=bindBuffer(node,scene.cores[i],plan)
  const advance=progress(node)
  function update(frame) {
    const {overview,time,command}=frame,lane=frame.lanes[i]
    const {op,item,section,block,task,summary}=lane
    const active=!!item && !item.skip
    const compute=active && op.kind==='compute'
    const load=active && op.kind==='load'
    const write=active && op.kind==='write'
    const sync=active && op.kind==='sync'
    const gate=write?'mte3':load?program.gate:''
    const done=section==='idle'
    toggle(legs,'b-loading',load)
    toggle(legs,'b-writing',write)
    toggle(legs,'b-operating',compute)
    toggle(processor,'b-active',compute)
    toggle(processor,'b-sync',sync)
    toggle(node,'b-finished',done)
    toggle(ub,'b-active',compute||write||load&&!scene.scan)
    toggle(port,'b-loading',load)
    toggle(port,'b-writing',write)
    for (const element of gates) toggle(element,'b-active',element.dataset.unit===gate)
    const span=task?.range
    const owned=span && plan.byRow?{size:span.size,start:span.start/plan.p.c,end:span.end/plan.p.c}:span
    const final=section==='finish'
    const header=final?'收尾':owned?.size?partitionId(task.index)+' · '+plan.r.owner+'分区':'没有分配任务'
    const stage={enter:'取初值',leave:'整区写回',before:'初始化',after:'合并'}
    const status=section==='leave' && time===lane.end?'已写回':stage[section]??tileId(lane.tile)
    const tag=done?'完成':final?tileId(lane.final):block?status:'无输入'
    fit(ownership,header,232)
    fit(counter,overview || command?'':tag,131)
    setText(head,`AIV ${id} · ${header} ${interval(final?task.owned:owned)}\n第 ${(task?.round??0)+1} / ${summary.rounds} 轮 · ${tag}\n累计第 ${blockNumber(lane)} / ${summary.cycles} 块`)
    fit(action,coreAction(plan,lane,overview,command),258)
    setText(label,sync?'SyncAll':'Compute')
    fit(title,load || write?op.port.name:sync?'同步':'',112)
    buffer(lane,overview,time)
    packet.update(lane)
  }
  processor.setAttribute('aria-label',`在 AIV ${id} 查看本块计算`)
  processor.setAttribute('role','button')
  processor.setAttribute('tabindex','0')
  processor.dataset.compute=String(i)
  return {update,draw(frame){
    const lane=frame.lanes[i]
    advance(lane,frame.time,frame.overview)
    packet.move(lane,frame.time)
  }}
}
