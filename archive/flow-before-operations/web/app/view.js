import { byId, setText, createSteps } from './controls.js'
import { diagram } from './diagram.js'
import { bindHost } from './host.js'
import { activePanel } from './layout.js'
import { clamp, format, snapshot } from './execution.js'
import { address, describe, traceTarget, mergeSummary } from './provenance.js'
import { commandAt, positions, transfers, packetLayer, operandAt, resultAt } from './motion.js'

const all = (canvas,q) => Array.from(canvas.querySelectorAll(q))
const toggle = (el,cls,yes) => el.classList.toggle(cls,!!yes)
const describeCell = (cell,rev) => {
  const location = cell.bank.owner==null ? `GM · 元素偏移 ${cell.offset}` : `AIV ${cell.bank.owner} · ${cell.bank.space.toUpperCase()}`
  return [location,rev?.event ? describe(rev) : `${address(cell)} = ${format(rev?.value)}`].join('   ')
}

function bindings(canvas, plan, scene) {
  const lookup = new Map(plan.banks.flatMap(b=>b.cells.map(c=>[c.uid,c])))
  const tiles = all(canvas,'[data-cell]').map(el=>{
    const cell = lookup.get(el.dataset.cell)
    const channel = scene.caches[el.dataset.cache]
    const ub=el.classList.contains('ub-value')
    const stop = Number(el.closest('[data-until]')?.dataset.until ?? Infinity)
    const start = Number(el.closest('[data-arrival]')?.dataset.arrival ?? 0)
    const panel = el.closest('[data-panel]')?.dataset.panel
    const early = el.classList.contains('result') ? scene.edges.filter(e=>e.panel===panel && e.u.dest===cell) : []
    const title = document.createElementNS('http://www.w3.org/2000/svg','title')
    el.prepend(title)
    const text = el.querySelector('.number')
    const maxWidth = Number(el.querySelector('rect').getAttribute('width'))-2
    const history = channel?.history.get(cell)
    const overviewRev=history?.findLast(r=>r.store &&
      r.source===snapshot(r.source.cell,scene.overviewAt.get(r.source.cell)))
    return {cell, el, channel, start, stop, early, title, text, maxWidth, history,overviewRev,ub,last:false}
  })
  const refs = all(canvas,'[data-ref]').map(el=>({el,id:el.dataset.ref}))
  const edges = all(canvas,'[data-relation]').map(el=>({el,edge:scene.edges[el.dataset.relation]}))
  const wires = all(canvas,'[data-link]').map(el=>({el,tone:el.classList.item(1),...scene.wires[el.dataset.link]}))
  const meters=all(canvas,'[data-occupancy]').map(el=>({
    core:+el.dataset.occupancy, text:el.querySelector('.occupancy'), name:el.parentNode.querySelector('.slot-name'),
  }))
  let hovered=null
  function hover(el) {
    if (hovered===el) return
    if (hovered) setText(meters[lookup.get(hovered.dataset.cell).bank.owner].name,'')
    hovered=el
    if (!el) return
    const cell=lookup.get(el.dataset.cell)
    const text=meters[cell.bank.owner].name
    const value=address(cell)
    const length=[...value].reduce((n,ch)=>n+(ch.codePointAt(0)>127 ? 2 : 1),0)
    text.setAttribute('class',`slot-name ${cell.bank.color}`)
    if (length>10) {
      text.setAttribute('textLength','85')
      text.setAttribute('lengthAdjust','spacingAndGlyphs')
    } else text.removeAttribute('textLength')
    setText(text,value)
  }
  canvas.onpointerover=event=>hover(event.target.closest('.ub-value.present'))
  canvas.onpointerleave=()=>hover(null)
  const processors=all(canvas,'.processor').map(el=>({
    el, core:scene.cores[+el.closest('[data-execution]').dataset.execution],
  }))
  const owners = all(canvas,'[data-owner]').map(el=>({el,owner:+el.dataset.owner}))
  const panels = all(canvas,'[data-panel]')
  const rendezvous = byId('rendezvous')
  const units = all(canvas,'[data-unit]').map(el=>({
    el, node:el.dataset.node, owner:el.closest('.core')?.dataset.owner,
  }))
  const focus = canvas.querySelector('.focus-id')
  const offset = canvas.querySelector('.focus-offset')
  const summary = canvas.querySelector('.focus-summary')
  function select(trace) {
    for (const {el,cell,channel} of tiles) {
      const hit = channel ? channel.accesses.some(a=>a.g===cell && trace.revisions.has(a.update)) : trace.ids.has(cell.uid)
      toggle(el,'focus',hit)
      toggle(el,'target',cell===trace.cell && !channel)
    }
    for (const {el,id} of refs) toggle(el,'focus',trace.ids.has(id))
    for (const {el,owner} of owners) toggle(el,'selected',trace.owners.has(owner))
    for (const {el,edge} of edges) toggle(el,'focus',trace.revisions.has(edge.u))
    for (const {el,refs} of wires) toggle(el,'related',refs.some(a=>trace.revisions.has(a.update)))
    setText(focus,address(trace.cell))
    setText(offset,trace.cell.bank.owner==null ? `GM 元素偏移 ${trace.cell.offset}` : `AIV ${trace.cell.bank.owner}`)
    setText(byId('trace-owner'),address(trace.cell))
  }
  function update(frame, trace) {
    const {time, moving, command, overview} = frame
    for (const el of panels) toggle(el,'off',!frame.panels.has(el.dataset.panel))
    for (const {el,core} of processors) {
      const visible=core.panels.find(p=>frame.panels.has(p.panel))
      toggle(el,'engaged',visible?.processor===el.dataset.unit)
    }
    if (rendezvous) {
      const sync = !overview && frame.step.barrier &&
        !plan.events.some(e=>e.step===frame.step && e.end>time)
      toggle(rendezvous,'off',!sync)
      if (sync) for (const tag of all(rendezvous,'.sync-name')) setText(tag,frame.step.barrier)
    }
    const live = new Set(moving)
    const busy = new Set(moving.flatMap(e=>e.updates.flatMap(u=>[...u.inputs,...u.controls,u.key,u.dest])))
    const occupancy=scene.cores.map(()=>0)
    for (const t of tiles) {
      const {el, cell, history, stop, text, title} = t
      const until=overview ? scene.overviewAt.get(cell) ?? time : time
      // The processor sees operands only once they arrive. A computed
      // result appears here just before it travels back to local storage.
      const computing=t.early.find(e=>time>=resultAt(e.u.event) && time<e.u.event.end)
      const rev = history ? (overview && t.overviewRev || history.findLast(r=>r.at<=time)) :
        time<t.start ? null : computing?.u ?? snapshot(cell, Math.min(stop,until))
      if (t.ub && rev) occupancy[cell.bank.owner]++
      toggle(el,'busy',history ? history.some(r=>live.has(r.update.event)) : busy.has(cell))
      if (t.last===rev) continue
      t.last=rev
      if (!rev && hovered===el) hover(null)
      toggle(el,'present',!!rev)
      const value = rev ? format(rev.value) : ''
      setText(text,value)
      if (value.length*11.5>t.maxWidth) {
        text.setAttribute('textLength',t.maxWidth)
        text.setAttribute('lengthAdjust','spacingAndGlyphs')
      } else text.removeAttribute('textLength')
      const phase = overview && until<time && rev!==snapshot(cell) ? '计算阶段 · ' : ''
      const loc = t.ub ? `格 ${String(el.dataset.slot).padStart(2,'0')} · ` : ''
      setText(title,history ? `L2 · ${address(cell)}  ${value}` : phase+loc+describeCell(cell,rev))
    }
    for (const {core,text} of meters) {
      const count=occupancy[core], total=scene.cores[core].grids.ub.capacity
      setText(text,`${count} / ${total} 格`)
    }
    for (const {el,edge} of edges) {
      toggle(el,'live',live.has(edge.u.event))
      toggle(el,'pending',!overview && time<edge.u.event.begin)
    }
    for (const link of wires) {
      const {el,refs,control,disabled}=link
      if (disabled) continue
      if (!control) {
        const traffic=refs.find(ref=>live.has(ref.update.event)) ??
          refs.find(ref=>trace.revisions.has(ref.update)) ?? refs[0]
        const color=(traffic.cell ?? traffic.g).bank.color
        if (link.tone!==color) {
          el.classList.replace(link.tone,color)
          link.tone=color
        }
      }
      toggle(el,'moving',control ? command?.link==='aiv' : refs.some(ref=>live.has(ref.update.event)))
      toggle(el,'future',!overview && !control && refs.every(ref=>time<ref.update.event.begin))
    }
    for (const {el,node,owner} of units) {
      if (owner!=null && scene.cores[owner].idle) continue
      toggle(el,'current',command?.node===node || moving.some(e=>
        (owner==null || +owner===e.core.id) && e.via.includes(node)))
      toggle(el,'receiving',command?.to===node || moving.some(e=>
        (owner==null || +owner===e.core.id) && e.via.at(-1)===node))
    }
    const rev = snapshot(trace.cell,time)
    const complete = overview || time>=plan.duration
    const bridge = mergeSummary(trace,time)
    const focusWrite = moving.flatMap(e=>e.updates).find(u=>trace.revisions.has(u) && u.args.length>1)
    const equation = complete ? trace.equation : focusWrite ? describe(focusWrite) : format(rev?.value)
    const summaryText = bridge || (complete ? trace.equation :
      focusWrite ? describe(focusWrite) : rev ? describeCell(trace.cell,rev) : '等待写入')
    setText(summary,summaryText.length>31 ? summaryText.slice(0,29)+'…' : summaryText)
    setText(byId('formula'),equation)
    byId('formula').title=equation
  }
  return {lookup,select,update}
}

function status(frame, trace, finished, plan) {
  const {step, moving, overview} = frame
  const active = moving.find(e=>e.updates.some(u=>trace.revisions.has(u))) ??
    moving.find(e=>trace.owners.has(e.core.id)) ?? moving[0]
  const operation = active?.updates.find(u=>trace.revisions.has(u)) ?? active?.updates[0]
  const text = active?.note || step.description
  const extra = operation?.key && operation.dest ? ` · ${describe(operation)}` : ''
  const caption = active?.note ? `AIV ${active.core.id}  ·  ${text}${extra}` : text
  const barrier = byId('barrier')
  barrier.hidden = overview || !step.barrier
  setText(barrier,step.barrier)
  if (!overview) {
    setText(byId('instruction'),active?.code || step.code)
    setText(byId('caption'),finished ? `${step.description}  ${address(trace.cell)} = ${format(snapshot(trace.cell)?.value)}` : caption)
  }
  const choice=plan.dispatch.choices[frame.command?.choice]
  if (choice && frame.command.test!=null) {
    const test=choice.checks[frame.command.test]
    setText(byId('instruction'),`Host  ·  ${choice.name}`)
    setText(byId('caption'),test ? `${test.display}  ·  ${test.pass?'条件满足':test.expected+'，继续检查下一策略'}` : choice.method)
  } else if (frame.command?.ready || choice) {
    setText(byId('caption'),plan.dispatch.note)
  }
  byId('caption').title=byId('caption').textContent
  byId('instruction').title=[byId('instruction').textContent,choice?.source,...plan.sources].filter(Boolean).join('\n')
}

export function createView(plan, chooseStep, initialLane, selectRun) {
  const scene=diagram(plan)
  transfers(scene)
  const traces=plan.targets.map(traceTarget)
  const canvas=byId('flow')
  canvas.setAttribute('viewBox',scene.viewBox)
  canvas.parentElement.style.setProperty('--fit',String(scene.width/(scene.activeBottom-scene.host.offset)))
  byId('drawing').innerHTML=scene.art
  setText(byId('metadata'),plan.meta)
  setText(byId('flow-description'),[plan.name,plan.label,plan.expression,plan.hint,
    ...plan.dispatch.choices.map(c=>c.name+' '+c.method),plan.dispatch.note,
    ...plan.cores.map(c=>`AIV ${c.id} ${c.note}`), '上下键切换输出，左右键逐步查看，空格播放或暂停。'].join('。'))
  const nodes=bindings(canvas,plan,scene)
  const host=bindHost(canvas,plan,selectRun)
  const packets=packetLayer(byId('packets'))
  const strips=createSteps(plan,chooseStep)
  const seek=byId('seek'), play=byId('toggle')
  seek.max=String(plan.duration)
  const transitions=[...new Set([...plan.events.flatMap(e=>[e.begin,e.end]),
    ...scene.edges.flatMap(e=>[operandAt(e.u.event),resultAt(e.u.event)]),
    ...scene.caches.flatMap(p=>[...p.history.values()].flat().map(r=>r.at))])].sort((a,b)=>a-b)
  let lane,trace,latest,previous=''
  function select(index, unlinked) {
    lane=(index+traces.length)%traces.length
    trace=unlinked ? traceTarget(unlinked) : traces[lane]
    nodes.select(trace)
    previous=''
    if (latest) draw(...latest)
  }
  select(initialLane!=null && traces[initialLane] ? initialLane : plan.focus)
  canvas.onclick=event=>{
    const node=event.target.closest('[data-cell],[data-ref],[data-relation]')
    if (!node) return
    const id=node.dataset.cell ?? node.dataset.ref ?? scene.edges[node.dataset.relation]?.u.dest.uid
    const idx=traces.findIndex(t=>t.cell.uid===id)
    if (idx>=0) return select(idx)
    const match=traces.findIndex(t=>t.ids.has(id))
    if (match>=0) return select(match)
    const cell=nodes.lookup.get(id)
    if (cell) select(lane,cell)
  }
  function draw(time, overview, playing) {
    latest=[time,overview,playing]
    const frame=plan.at(overview ? plan.duration : time)
    frame.overview=overview
    if (!playing && !overview && frame.time<frame.step.finish) {
      const committed=plan.events.filter(e=>e.step===frame.step && e.end===frame.time)
      if (committed.length) {
        frame.moving=committed
        frame.committed=true
      }
    }
    frame.command=!overview && commandAt(plan,time)
    frame.panels=new Set(scene.cores.map(c=>activePanel(c,frame)?.panel))
    const {step,command}=frame
    const finished=!overview && time>=plan.duration
    const key=[overview,playing,finished,frame.committed,time===0,step.index,command?.stage,command?.ready,
      transitions.findIndex(v=>v>frame.time)].join('/')
    if (key!==previous) {
      previous=key
      toggle(document.body,'playing',playing)
      toggle(canvas,'overview',overview)
      const action=playing?'暂停':finished?'重新播放':overview?'播放全程':'播放'
      play.title=`${action} · 空格`
      play.setAttribute('aria-label',action)
      byId('prev').disabled=overview || time===0
      byId('next').disabled=finished
      for (const s of strips) {
        if (!overview && s.step===step) s.button.setAttribute('aria-current','step')
        else s.button.removeAttribute('aria-current')
      }
      seek.setAttribute('aria-valuetext',overview?'全流程总览':finished?'写回完成':step.name)
      if (overview) {
        setText(byId('instruction'),plan.expression)
        setText(byId('caption'),trace===traces[lane] ? plan.hint : '该位置没有参与最终输出。点选输出可恢复追踪。')
      }
      nodes.update(frame,trace)
      host(frame)
      status(frame,trace,finished,plan)
    }
    seek.value=String(Math.round(time))
    for (const s of strips) {
      const progress=clamp((time-s.step.begin)/s.step.duration)
      s.fill.style.transform=`scaleX(${progress})`
    }
    const moves=overview || frame.committed ? [] : positions(scene,frame,trace)
    packets(moves)
    const target=moves.find(m=>m.focus) ?? moves[0]
    if (target) return target.point[1]
    if (command) return scene.host.center
    const current=frame.moving.find(e=>trace.owners.has(e.core.id)) ?? frame.moving[0]
    const core=scene.cores[current?.core.id]
    return core ? core.y+core.h/2 : (scene.gm.y+scene.gm.h/2)
  }
  return {draw,lane:()=>lane,shift:delta=>select(lane+delta),height:scene.height,activeBottom:scene.activeBottom}
}
