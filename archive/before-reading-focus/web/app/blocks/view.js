import {byId,setText} from '../controls.js'
import {bindHost} from '../host.js'
import {instruction} from '../operation-ui.js'
import {diagram} from './diagram.js'
import {bindLane} from './animation.js'
import {bindGlobalMemory} from './gm-view.js'
import {bindTiling} from './tiling-view.js'
import {bindRound} from './round.js'
import {loopAction} from './loop.js'
import {bindLegend} from './legend.js'
import {partitionId,tileId} from './identities.js'
import {blockControls} from './playback.js'
import {bindComparison} from './comparison.js'
import {inspect,locate,locateInput} from './window.js'
import {bytes,integer,interval,outputName} from './format.js'

function status(plan,timeline,frame) {
  const {overview,command,event,time}=frame
  const {choice,r,p}=plan
  const {item,op}=event
  let lines,code=choice.name,note=r.summary
  if (overview) {
    const mode=plan.experimental?'实验参数':'自动选路'
    lines=[choice.name,mode,`${r.blocks} 核 · ${integer(timeline.host.model.primary.count)} 个${r.owner}分区 P · 每个 T 至多 ${integer(r.tile)} ${timeline.program.unit}`,
      `写回 ${integer(timeline.writeCount)} 个 ${plan.loop.symbol}`,`读写 ${bytes(plan.traffic.total)}`]
    note=plan.loop.why
    code=p.versionInfo.name+(plan.key==null?'':' · Key '+plan.key)
  } else if (command?.verb) {
    lines=[command.phase==='api'?'aclnn · 示意':command.hostStep.name,command.verb,command.formula,command.effect]
    code=command.code
    note=command.note
  } else if (command) {
    lines=instruction(plan,frame)
    code='Host · '+(plan.dispatch.choices[command.choice]?.name??'Tiling')
    const test=plan.dispatch.choices[command.choice]?.checks[command.test]
    note=test && !test.pass ? test.expected+'，继续检查下一策略。' : plan.dispatch.note
  } else {
    const {kind}=op
    const cache=timeline.program.gate==='dcache'
    const tag=event.section==='finish'?`收尾 ${tileId(event.final)}`:
      event.section==='matches'?`命中行 ${event.ordinal+1}`:
      ['before','after'].includes(event.section)?event.op.stage.name:
      ['enter','leave'].includes(event.section)?`${partitionId(event.task.index)} · 第 ${event.task.round+1} 轮`:
      `${partitionId(event.task.index)} · ${tileId(event.tile)}`
    const path=kind==='load'?(cache?'GM → L2 → DCache → Scalar':'GM → L2 → MTE2 → UB'):
      kind==='write'?'UB → MTE3 → L2 → GM':''
    const detail=item.skip?item.detail:kind==='sync'?item.detail:
      path?`${path}   ·   ${op.count?item.detail:interval(item.range)}`:`${item.title}  ·  ${item.detail}`
    const state=time===timeline.duration?'全程完成':time===event.end?op.commit?'已写回':'已完成':''
    lines=[`AIV ${event.id} · ${tag}`,item.skip?'跳过':op.verb,detail,item.volume?bytes(item.volume):'',state]
    code=op.code
    note=loopAction(plan,event)?.note??item.note
  }
  const ids=['op-context','op-verb','op-expression','op-effect','op-phase']
  for (const [i,id] of ids.entries()) {
    const el=byId(id),value=lines[i]??''
    setText(el,value)
    el.title=i===3 && item?.volume?`${integer(item.volume)} B`:value
  }
  byId('replay-op').hidden=overview || !!command || !item
  byId('op-verb').disabled=byId('replay-op').hidden
  byId('operation').dataset.phase=op?.kind??'host'
  const barrier=byId('barrier')
  barrier.hidden=op?.kind!=='sync' || overview
  setText(barrier,barrier.hidden?'':'全核屏障')
  setText(byId('instruction'),code)
  byId('instruction').title=[code,command?timeline.host.model.packet.source:r.source,choice.source].filter(Boolean).join('\n')
  setText(byId('caption'),note)
  byId('caption').title=note
}

export function createBlockView(timeline,context,handlers) {
  const {plan,selection,alternative,reason,peer}=context
  const {chooseStep,replayOne,focus,selectPreset,visit}=handlers
  const scene=diagram(plan,selection,alternative,reason,peer,timeline)
  const canvas=byId('flow')
  canvas.classList.remove('op-highlight','computing')
  canvas.setAttribute('viewBox',`0 0 ${scene.width} ${scene.height}`)
  canvas.parentElement.style.setProperty('--fit',String(scene.width/(scene.activeBottom-scene.host.offset)))
  byId('drawing').innerHTML=scene.art
  setText(byId('flow-description'),[plan.doc.name,plan.choice.name,plan.r.summary,plan.loop.why,
    '重放本轮查看所选核的完整一轮。UB 上方显示容量，中间是当前输入，底部是结果。锁形表示跨块驻留。',
    '重放切分可查看 UB 预算、分区、分核与核内 Tile。点击切分带定位到对应区间。',
    `全程写回 ${timeline.writeCount} 个结果块。GM 蓝格正在计算，橙格正在写回，绿格已经完成。`,
    '点击 GM 格子和核底部的进度带定位。Shift 加点击输出格查看写回时刻。上下键切换核心，左右键慢放，Ctrl 加左右键跳阶段，Shift 加左右键逐条。'].join('。'))
  const play=blockControls(timeline,chooseStep,handlers.replayCuts,plan.loop)
  const compare=bindComparison(timeline,context,handlers.compare)
  const host=bindHost(canvas,plan,selectPreset,timeline.host.model.packet)
  const planning=bindTiling(canvas,scene,plan,timeline,handlers)
  const round=bindRound(canvas,scene,plan,timeline,handlers)
  const lanes=timeline.visible.map((_,i)=>bindLane(canvas,scene,plan,timeline,i))
  const memory=bindGlobalMemory(canvas,scene,plan,timeline)
  const legend=bindLegend(canvas,scene,plan,timeline)
  const signals=Array.from(canvas.querySelectorAll('.b-signal'))
  const chosen=timeline.chosen
  const operation=byId('operation')
  operation.onpointerover=operation.onpointerleave=null
  operation.classList.remove('op-highlight')
  byId('op-expression').replaceChildren()
  byId('replay-op').title='慢放当前块的这条操作'
  let live=selection,anchor=selection.point,current,previous,links=[],locationKey=''
  byId('replay-op').onclick=()=>{
    const core=scene.cores[current.driver]
    replayOne(current.event,{...core,y:core.y+scene.planning.offset})
  }
  byId('op-verb').onclick=()=>chooseStep(current.event.end)

  function jump(w,where,instant) {
    anchor=w.point
    locationKey=''
    previous=null
    chooseStep(instant??timeline.seekPoint(anchor,where),'none')
  }
  function activate(event,keyboard) {
    if (round.activate(event,keyboard)) return
    if (planning.activate(event,keyboard,current)) return
    const node=event.target.closest('[data-core],[data-slot],[data-compute],[data-rail],[data-equivalent]')
    if (!node) return
    event.preventDefault()
    event.stopPropagation()
    if (node.hasAttribute('data-equivalent')) return handlers.equivalent()
    if (node.dataset.core!=null) return focus({core:+node.dataset.core},'core')
    if (node.dataset.compute!=null) {
      const i=+node.dataset.compute
      const lane=current.lanes[i]
      if (!lane.block) return
      const target={core:lane.id,round:lane.task.round,tile:lane.tile}
      const calc=timeline.program.ops[lane.section]?.sequence.find(op=>op.kind==='compute')
      if (calc) {
        const at=lane.start+calc.stop
        if (i===chosen) return chooseStep(at)
        return focus(target,'compute',at)
      }
      return focus(target,'compute')
    }
    const box=node.getBoundingClientRect()
    const fraction=keyboard ? .5 : Math.max(0,Math.min(1,(event.clientX-box.left)/box.width))
    if (node.dataset.rail!=null) {
      const core=+node.dataset.rail
      const summary=plan.lanes[core]
      const k=Math.min(summary.cycles-1,Math.floor(summary.cycles*fraction))
      return focus({core,round:Math.floor(k/summary.first.tiles),tile:k%summary.first.tiles})
    }
    const t=scene.banks.find(b=>b.key===node.dataset.bankKey)
    const cell=t.grid.cells[+node.dataset.slot]
    const k=cell.first+Math.min(cell.n-1,Math.floor(fraction*cell.n))
    const offset=t.grid.axis.address(k)
    const input=t.prop==='indices' && plan.p.rank===1 ? offset*plan.p.c : offset
    const target=t.prop==='output'?locate(plan,offset):locateInput(plan,input)
    if (t.prop==='output' && timeline.program.commit.section==='finish' && (!t.grid.output || event.shiftKey)) {
      const owner=plan.lanes.find(l=>l.first?.owned.end>offset)
      if (!owner?.cycles) return focus(target)
      Object.assign(target,{core:owner.id,round:0,tile:owner.last.tiles-1})
    }
    if (t.grid.output && event.shiftKey) return focus(target,'write',timeline.writtenAt(offset))
    if (t.grid.output || !t.read) return focus(target)
    // Shared inputs are re-read every round. Keep the worker and round
    // already being watched when the same address is valid there.
    if (t.prop!=='output' && !plan.byInput && t.read.section==='tile' && timeline.program.gate!=='dcache') {
      const {id,task}=current.event
      Object.assign(target,{core:id,round:task.round})
    }
    return focus(target,'load',timeline.loadTime(target,t.read,input))
  }
  canvas.onclick=e=>activate(e,false)
  canvas.onkeydown=e=>{ if (['Enter',' '].includes(e.key)) activate(e,true) }
  canvas.onpointerover=canvas.onpointerleave=null

  // Live focus is derived from the selected worker's own program counter.
  // Retain a manually selected address in its tile and use the current
  // matched row during a sparse transfer. Rewinding restores the same focus.
  function follow(lane,playing) {
    const round=lane.task.round,tile=lane.tile
    const key=[round,tile,lane.ordinal,lane.final].join('/')
    if (locationKey!==key) {
      locationKey=key
      let out=anchor.round===round && anchor.tile===tile?anchor.out:undefined
      if (lane.ordinal!=null) out=lane.item.ranges.targetRow.start+anchor.out%plan.p.c
      if (lane.item?.ranges.final) {
        const {start,end}=lane.item.ranges.final
        if (!(out>=start && out<end)) out=start
      }
      live=inspect(plan,{core:lane.id,round,tile,out})
      setText(byId('flow-title'),`${plan.doc.name} · AIV ${lane.id} · ${outputName(plan.p,live.point.out)}`)
      visit(live,playing)
    } else if (previous?.playing && !playing) visit(live,false)
  }
  function draw(time,overview,playing) {
    const frame=timeline.at(time)
    Object.assign(frame,{overview,playing,memory:timeline.memoryAt(time)})
    if (overview) frame.command=null
    current=frame
    const {command}=frame
    const changed=!previous || previous.playing!==playing || previous.overview!==overview ||
      previous.command?.stage!==command?.stage || previous.command?.ready!==command?.ready ||
      frame.written!==previous.written || (time===0n)!==(previous.time===0n) ||
      frame.lanes.some((l,i)=>previous.lanes[i]!==l ||
        (time===l.end)!==(previous.time===l.end))
    play(frame,changed)
    compare(frame)
    planning.draw(frame,changed)
    if (changed) {
      const tracked=frame.lanes[chosen]
      follow(tracked,playing)
      host(frame)
      links=command?scene.controls.filter(link=>link.stage===command.link):[]
      signals.forEach((node,i)=>node.classList.toggle('off',!links[i]))
      const selected={...tracked,point:live.point}
      const gm=memory(frame,selected)
      round.draw(frame)
      for (const lane of lanes) lane.update(frame)
      legend.draw(frame,gm)
      status(plan,timeline,frame)
    } else if (frame.memory!==previous.memory) {
      legend.draw(frame,memory(frame,{...frame.lanes[chosen],point:live.point}))
    }
    previous=frame
    for (const lane of lanes) lane.draw(frame)
    if (command) {
      links.forEach((link,i)=>{
        const [x,y]=link.travel(command.ratio)
        signals[i].setAttribute('cx',x)
        signals[i].setAttribute('cy',y)
      })
      return command.hostStep.section==='tiling'?scene.planning.center:
        command.phase==='api'?0:scene.host.center
    }
    return scene.planning.offset+scene.cores[frame.driver].y+129
  }
  return {draw,jump,dispose:legend.dispose,lane:()=>live.point.core,shift:d=>focus({core:(live.point.core+d+plan.activeCores)%plan.activeCores},
    'core'),height:scene.height,activeBottom:scene.activeBottom,deviceTop:scene.planning.roundTop,
    workerBottom:scene.planning.offset+scene.cores[chosen].y+scene.cores[chosen].h}
}
