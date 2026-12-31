import {simtView} from './simt-view.js'
import {attentionView} from './attention-view.js'
import {linalgView} from './linalg-view.js'
import {byId,setText,bindPlan} from '../controls.js'
import {bindHost} from '../host.js'
import {showCue} from './reading.js'
import {diagram} from './diagram.js'
import {bindLane} from './animation.js'
import {bindGlobalMemory} from './gm-view.js'
import {bindTiling} from './tiling-view.js'
import {bindLegend} from './legend.js'
import {blockControls} from './playback.js'
import {bindComparison} from './comparison.js'
import {inspect,locate,locateInput} from './window.js'
import {outputName,blockSummary} from './format.js'

// Keep the cache ports, gates and wires on one coordinate system during
// focus changes. Only the row transforms change, never the hardware viewBox.
function redraw(scene,switching) {
  const root=byId('drawing')
  const animate=switching && !matchMedia('(prefers-reduced-motion: reduce)').matches
  const previous=animate?Array.from(root.querySelectorAll('.worker'),row=>({
    y:row.transform.baseVal.getItem(0).matrix.f,h:+row.querySelector('.core-body').getAttribute('height')
  })):[]
  root.innerHTML=scene.art
  if (!previous.length) return
  root.querySelectorAll('.worker').forEach((row,i)=>{
    const old=previous[i],{y,h}=scene.cores[i]
    if (!old || old.y===y && old.h===h) return
    row.animate([{transform:`translateY(${old.y}px) scaleY(${old.h/h})`,opacity:.45},
      {transform:`translateY(${y}px) scaleY(1)`,opacity:1}],{duration:200,easing:'ease-out'})
  })
}

export function createBlockView(timeline,context,handlers,switching=false) {
  const {plan,selection}=context
  const {chooseStep,replayOne,focus,visit}=handlers
  const scene=diagram(plan,timeline)
  if (plan.simt) return simtView(timeline,context,handlers,scene)
  if (plan.attention) return attentionView(timeline,context,handlers,scene)
  if (plan.linalg) return linalgView(timeline,context,handlers,scene)
  const canvas=byId('flow'),root=byId('scene')
  root.className='block-map'
  canvas.classList.remove('op-highlight','computing')
  byId('hardware').setAttribute('viewBox',`0 0 ${scene.width} ${scene.height}`)
  const control=byId('planning-flow')
  control.setAttribute('viewBox',`0 0 ${scene.width} ${scene.planning.height}`)
  control.innerHTML=scene.control
  redraw(scene,switching)
  const {p,r}=plan
  const summary=byId('plan-summary'),bar=bindPlan()
  function summarize(n) {
    setText(summary,blockSummary(plan,n,timeline.visible.length))
  }
  summarize(selection.selected.task.tiles)
  setText(byId('flow-description'),[plan.doc.name,plan.choice.name,r.summary,plan.loop.why,
    '点击分核与切分查看 Host 选路、UB 预算和任务分配。点击副核展开 UB 和计算通道，双击主核放大看内部数值。',
    '点击 GM 格子或核内进度定位。Shift 加点击输出格查看写回。上下键换核，左右键慢放。'].join('。'))
  const play=blockControls(timeline,chooseStep,plan.loop)
  const compare=bindComparison(timeline,context,handlers.compare,handlers.remembered)
  const host=bindHost(canvas,plan,null,timeline.host.model.packet)
  const planning=bindTiling(canvas,scene,plan,timeline,handlers)
  const lanes=timeline.visible.map((_,i)=>bindLane(canvas,scene,plan,timeline,i))
  const memory=bindGlobalMemory(canvas,scene,plan,timeline)
  const legend=bindLegend(canvas,scene,context,timeline)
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
    replayOne(current.event,core)
  }
  byId('replay-round').onclick=()=>{
    const lane=current.lanes[chosen]
    handlers.replayRound(lane.roundStart,lane.roundEnd)
  }

  function jump(w,where,instant) {
    anchor=w.point
    locationKey=''
    previous=null
    chooseStep(instant??timeline.seekPoint(anchor,where),'none')
  }
  function activate(event,keyboard) {
    if (event.target.closest('[data-values]')) {
      event.preventDefault()
      event.stopPropagation()
      return handlers.drill()
    }
    const compact=event.target.closest('.b-core.compact')
    if (compact && !event.target.closest('[data-rail]') && compact.querySelector('[data-core]')) {
      event.preventDefault()
      event.stopPropagation()
      focus({core:+compact.dataset.lane},'core')
      if (keyboard) canvas.querySelector('.b-core.selected [data-core]')?.focus({preventScroll:true})
      return
    }
    if (legend.activate(event)) return
    if (planning.activate(event,keyboard,current)) return
    const node=event.target.closest('[data-core],[data-slot],[data-compute],[data-rail]')
    if (!node) return
    event.preventDefault()
    event.stopPropagation()
    if (node.dataset.core!=null) return focus({core:+node.dataset.core},'core')
    if (node.dataset.compute!=null) {
      const i=+node.dataset.compute
      const lane=current.lanes[i]
      if (!lane.block) return
      const target={core:lane.id,round:lane.task.round,tile:lane.tile}
      if (plan.segmented || plan.matmul) return focus(target,'compute')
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
      if (timeline.rail) return focus(timeline.rail(core,fraction))
      const summary=plan.lanes[core]
      const k=Math.min(summary.cycles-1,Math.floor(summary.cycles*fraction))
      return focus({core,round:Math.floor(k/summary.first.tiles),tile:k%summary.first.tiles})
    }
    const t=scene.banks.find(b=>b.key===node.dataset.bankKey)
    const cell=t.grid.cells[+node.dataset.slot]
    const k=cell.first+Math.min(cell.n-1,Math.floor(fraction*cell.n))
    const offset=t.grid.axis.address(k)
    if (plan.matmul) {
      const target=t.grid.axis.point(k,current.lanes[chosen].task)
      if (!target) return
      const w=inspect(plan,target)
      return focus(w.point,t.prop==='output'?event.shiftKey?'write':undefined:t.key)
    }
    if (plan.segmented) {
      const output=t.prop==='output',pointer=t.prop==='indices'
      const group=!output && !pointer?t.grid.axis.group(k):null
      const segment=pointer?Math.min(p.n-1,k):group?.segment
      const index=output?k:segment*(r.perHead?p.h:1)
      const target=locate(plan,index*r.chunk,group?offset/t.stride:undefined)
      return focus(target,output?event.shiftKey?'write':undefined:t.key)
    }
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
  function follow(lane,playing,pinned) {
    const round=lane.task.round,tile=lane.tile
    const key=[round,tile,lane.ordinal,lane.final,!!pinned].join('/')
    if (locationKey!==key) {
      locationKey=key
      let out=anchor.round===round && (plan.segmented || plan.directToUb || anchor.tile===tile)?anchor.out:undefined
      if (lane.ordinal!=null) out=lane.item.ranges.targetRow.start+anchor.out%plan.p.c
      if (lane.item?.ranges.final) {
        const {start,end}=lane.item.ranges.final
        if (!(out>=start && out<end)) out=start
      }
      live=pinned??inspect(plan,{core:lane.id,round,tile,out})
      setText(byId('flow-title'),`${plan.doc.name} · ${plan.label??'AIV'} ${lane.id} · ${outputName(plan.p,live.point.out)}`)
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
      previous.command?.examined!==command?.examined ||
      frame.written!==previous.written || (time===0n)!==(previous.time===0n) ||
      frame.lanes.some((l,i)=>previous.lanes[i]!==l ||
        (time===l.end)!==(previous.time===l.end))
    bar.follow(frame)
    play(frame,changed)
    compare(frame)
    planning.draw(frame,changed)
    if (changed) {
      const tracked=frame.lanes[chosen]
      follow(tracked,playing,handlers.pinned(time,playing))
      host(frame)
      links=command?scene.controls.filter(link=>link.stage===command.link):[]
      signals.forEach((node,i)=>node.classList.toggle('off',!links[i]))
      const selected={...tracked,point:live.point}
      const gm=memory(frame,selected)
      summarize(tracked.task.tiles)
      for (const lane of lanes) lane.update(frame)
      legend.draw(frame,gm)
      showCue(root,plan,timeline,frame)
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
      return 0
    }
    const core=scene.cores[frame.driver]
    return core.y+core.h/2
  }
  return {draw,bar,legend,jump,playFrom:()=>bar.expanded?0n:timeline.launched+1n,dispose:legend.dispose,lane:()=>live.point.core,
    shift:d=>focus({core:(live.point.core+d+plan.activeCores)%plan.activeCores},'core'),
    height:scene.height,activeBottom:scene.height}
}
