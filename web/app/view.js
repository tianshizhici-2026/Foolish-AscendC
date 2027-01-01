import {simtElementView} from './simt-element.js'
import { blockSummary, exampleSummary } from './blocks/format.js'
import { byId, setText, bindPlan, playbackControls } from './controls.js'
import { diagram } from './diagram.js'
import { bindHost } from './host.js'
import { operationState } from './operations.js'
import { bindMath } from './math-panel.js'
import { bindOperations } from './operation-ui.js'
import { activePanel } from './layout.js'
import { clamp, displayed, snapshot } from './execution.js'
import { emptyGroup, lowest } from './copy.js'
import { sourceAddress, address, describe, traceTarget, mergeSummary } from './provenance.js'
import { commandAt, positions, transfers, packetLayer, operandAt, resultAt } from './motion.js'

const all = (canvas,q) => Array.from(canvas.querySelectorAll(q))
const toggle = (el,cls,yes) => el.classList.toggle(cls,!!yes)
const arrivalHighlightMs=140
function cellMark(tile,rev,frame,busy,arrived) {
  if (rev && frame.operations.operands.get(tile.panel)?.has(rev)) return 'compute'
  if (arrived) return 'arrived'
  if (busy) return 'busy'
  return tile.baseMark
}
const describeCell = (cell,rev) => {
  const location = cell.bank.owner==null ? `GM · 元素偏移 ${cell.offset}` : `${cell.bank.coreLabel} · ${cell.bank.space.toUpperCase()}`
  const full=cell.bank.decimals!=null && rev && String(rev.value)!==displayed(rev)?(cell.bank.dtype??'FP32')+' '+rev.value:''
  return [location,rev?.event ? describe(rev) : `${address(cell)} = ${displayed(rev)}`,full].filter(Boolean).join('   ')
}

function bindings(canvas, plan, scene) {
  const lookup = new Map(plan.banks.flatMap(b=>b.cells.map(c=>[c.uid,c])))
  const rims=[]
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
  const tiles = all(canvas,'[data-cell]').map(el=>{
    const cell = lookup.get(el.dataset.cell)
    const channel = scene.caches[el.dataset.cache]
    const ub=el.classList.contains('ub-value')
    const stop = Number(el.closest('[data-until]')?.dataset.until ?? Infinity)
    const start = Number(el.closest('[data-arrival]')?.dataset.arrival ?? 0)
    const panel = el.closest('[data-panel]')?.dataset.panel
    const early = el.classList.contains('result') ? scene.edges.filter(e=>e.panel===panel && e.u.dest===cell) : []
    if (cell.bank.output && el.classList.contains('global-cell')) {
      el.setAttribute('tabindex','0')
      el.setAttribute('role','button')
      el.setAttribute('aria-label','追踪 '+address(cell))
    }
    const title = document.createElementNS('http://www.w3.org/2000/svg','title')
    el.prepend(title)
    const text = el.querySelector('.number')
    const rim=el.querySelector('.cell-rim')
    const maxWidth = Number(el.querySelector('rect').getAttribute('width'))-2
    const digitWidth=scene.gm.matrix ? parseFloat(text.style.fontSize)*.64 : 11.5
    const history = channel?.history.get(cell)
    const overviewRev=history?.findLast(r=>r.store &&
      r.source===snapshot(r.source.cell,scene.overviewAt.get(r.source.cell)))
    return {cell, el, channel, start, stop, early, title, text, rim, maxWidth, digitWidth, history,overviewRev,ub,panel,last:false}
  })
  const refs = all(canvas,'[data-ref]').map(el=>({el,id:el.dataset.ref}))
  const edges = all(canvas,'[data-relation]').map(el=>({el,edge:scene.edges[el.dataset.relation]}))
  const wires = all(canvas,'[data-link]').map(el=>({el,tone:el.classList.item(1),...scene.wires[el.dataset.link]}))
  const meters=all(canvas,'[data-occupancy]').map(el=>({
    core:+el.dataset.occupancy, text:el.querySelector('.occupancy'),
  }))
  let hovered=null
  function hover(el) {
    const cell=lookup.get(el?.dataset.cell)
    if (hovered===cell) return
    hovered=cell
    for (const t of tiles) toggle(t.el,'address-hover',cell && t.cell===cell)
    for (const link of wires) toggle(link.el,'address-hover',cell && link.refs.some(r=>
      r.g===cell || r.b===cell || r.cell===cell))
  }
  const processors=all(canvas,'[data-processor]').map(el=>({
    el, core:scene.cores[+el.closest('[data-execution]').dataset.execution],
  }))
  const owners = all(canvas,'[data-owner]').map(el=>({el,owner:+el.dataset.owner}))
  const panels = all(canvas,'[data-panel]')
  const literals=all(canvas,'[data-literal]').map(el=>({el,at:Number(el.dataset.literal)}))
  const rendezvous = byId('rendezvous')
  const units = all(canvas,'#hardware [data-unit]').map(el=>({
    el, node:el.dataset.node, owner:el.closest('.core')?.dataset.owner,
  }))
  const focus = canvas.querySelector('.focus-id')
  const offset = canvas.querySelector('.focus-offset')
  const summary = canvas.querySelector('.focus-summary')
  function select(trace) {
    for (const t of tiles) {
      const {cell,channel}=t
      const hit = channel ? channel.accesses.some(a=>a.g===cell && trace.revisions.has(a.update)) : trace.ids.has(cell.uid)
      t.baseMark=cell===trace.cell && !channel ? 'target' : hit ? 'trace' : ''
    }
    for (const {el,id} of refs) toggle(el,'focus',trace.ids.has(id))
    for (const {el,owner} of owners) toggle(el,'selected',trace.owners.has(owner))
    for (const {el,edge} of edges) toggle(el,'focus',trace.revisions.has(edge.u))
    for (const {el,refs} of wires) toggle(el,'related',refs.some(a=>trace.revisions.has(a.update)))
    setText(focus,address(trace.cell))
    const projected=trace.cell.index!==trace.cell.coordinate
    setText(offset,trace.cell.bank.owner==null ? `${projected?'偏移':'GM 元素偏移'} ${trace.cell.offset}` : `${trace.cell.bank.coreLabel}`)
    if (focus.textContent.length>16) {
      focus.setAttribute('textLength','147')
      focus.setAttribute('lengthAdjust','spacingAndGlyphs')
    } else focus.removeAttribute('textLength')
    setText(byId('trace-owner'),'全程 '+address(trace.cell)+' =')
    setText(byId('formula'),trace.equation)
    byId('formula').title=trace.equation
  }
  function update(frame, trace) {
    const {time, moving, command, overview} = frame
    rims.length=0
    toggle(canvas,'computing',frame.operations.executing.size)
    for (const el of panels) toggle(el,'off',!frame.panels.has(el.dataset.panel))
    for (const {el,at} of literals) toggle(el,'off',time<at)
    for (const {el,core} of processors) {
      const via=frame.operations.byCore[core.id]?.u.event.via
      toggle(el,'working',via?.includes(el.dataset.processor))
    }
    if (rendezvous) {
      const sync = !overview && frame.step.barrier &&
        !plan.events.some(e=>e.step===frame.step && e.end>time)
      const cv=rendezvous.classList.contains('cv-sync')
      toggle(rendezvous,'off',!sync && !cv)
      toggle(rendezvous,'sync-active',sync)
      for (const tag of all(rendezvous,'.sync-name')) setText(tag,sync?frame.step.barrier:scene.direct.length?
        'CrossCoreSetFlag(PIPE_FIX) → CrossCoreWaitFlag(PIPE_V)':'CrossCoreSync · 核间同步')
    }
    const live = new Set(moving)
    const busy = new Set(moving.flatMap(e=>e.updates.flatMap(u=>[...u.inputs,...u.controls,u.key,u.dest])))
    const occupancy=scene.cores.map(()=>0)
    // A pass-through output may be restored after the main reduction.
    // Show its actual writeback source in local storage without replacing
    // the result of a different operation in the processor readout.
    const writeback=new Map()
    if (overview) for (const row of frame.operations.byCore) {
      if (row?.u.dest?.bank.space!=='gm') continue
      for (const r of row.u.args) if (r.cell.bank.owner!=null) writeback.set(r.cell,r.at)
    }
    for (const t of tiles) {
      const {el, cell, history, stop, text, title} = t
      const local=t.panel ? undefined : writeback.get(cell)
      const until=overview ? local ?? scene.overviewAt.get(cell) ?? time : time
      // The processor sees operands only once they arrive. A computed
      // result appears here just before it travels back to local storage.
      const computing=t.early.find(e=>time>=resultAt(e.u.event) && time<e.u.event.end)
      const rev = history ? (overview && t.overviewRev || history.findLast(r=>r.at<=time)) :
        time<t.start ? null : computing?.u ?? snapshot(cell, Math.min(stop,until))
      if (t.ub && rev) occupancy[cell.bank.owner]++
      // Drive the arrival accent from playback time so pausing, seeking
      // and reversing show the same state, including equal-value writes.
      const arrived=t.start || (rev && t.early.some(e=>e.u===rev) ? resultAt(rev.event) : rev?.at)
      const recent=!overview && rev && arrived>0 && time>=arrived && time<arrived+arrivalHighlightMs
      const inUse=history ? history.some(r=>live.has(r.update.event)) : busy.has(cell)
      const mark=cellMark(t,rev,frame,inUse,recent)
      if (mark!==t.mark) {
        t.mark=mark
        if (mark) el.dataset.mark=mark
        else el.removeAttribute('data-mark')
      }
      if (mark==='compute') rims.push(t.rim)
      if (t.last===rev) continue
      t.last=rev
      if (!rev && hovered===cell && el.matches(':hover')) hover(null)
      toggle(el,'present',!!rev)
      const value = rev ? displayed(rev) : ''
      setText(text,value)
      const placeholder=rev?.value===lowest && cell.bank.decimals!=null
      if (placeholder || value.length*t.digitWidth>t.maxWidth) {
        text.setAttribute('textLength',t.maxWidth)
        text.setAttribute('lengthAdjust','spacingAndGlyphs')
      } else text.removeAttribute('textLength')
      const phase = overview && until<time && rev!==snapshot(cell) ? '计算阶段 · ' : ''
      const loc = t.ub ? `格 ${String(el.dataset.slot).padStart(2,'0')} · ` : ''
      const hint=history ? `L2 · ${address(cell)}  ${value}` : phase+loc+describeCell(cell,rev)
      const source=sourceAddress(cell)
      const note=placeholder?(cell.bank.key==='logsumexp'?emptyGroup:'最高分的初值（源码 kLowest）'):''
      setText(title,[hint,source!==address(cell)?source:'',note].filter(Boolean).join('\n'))
    }
    for (const {core,text} of meters) {
      const count=occupancy[core], total=scene.cores[core].grids.ub.capacity
      setText(text,`已填 ${count} / ${total} 格`)
    }
    for (const {el,edge} of edges) {
      toggle(el,'live',live.has(edge.u.event))
      toggle(el,'pending',!overview && time<edge.u.event.begin)
    }
    for (const link of wires) {
      const {el,refs}=link
      const traffic=refs.find(ref=>live.has(ref.update.event)) ??
        refs.find(ref=>trace.revisions.has(ref.update)) ?? refs[0]
      const color=(traffic.cell ?? traffic.g).bank.color
      if (link.tone!==color) {
        el.classList.replace(link.tone,color)
        link.tone=color
      }
      const action=refs.find(ref=>live.has(ref.update.event))?.update
      toggle(el,'moving',!overview && !!action)
      if (action && !overview) el.dataset.direction=action.dest?.bank.space==='gm'?'write':
        action.inputs.some(cell=>cell.bank.space==='gm')?'load':'compute'
      else delete el.dataset.direction
      toggle(el,'future',!overview && refs.every(ref=>time<ref.update.event.begin))
    }
    for (const {el,node,owner} of units) {
      toggle(el,'current',command?.node===node || moving.some(e=>
        (owner==null || +owner===(node==='ub' && e.receiver?e.receiver:e.core).id) && e.via.includes(node)))
      toggle(el,'receiving',command?.to===node || (plan.mix && command?.to==='aic' && node==='aiv') || moving.some(e=>
        (owner==null || +owner===(e.receiver??e.core).id) && e.via.at(-1)===node))
    }
    const rev = snapshot(trace.cell,time)
    const complete = overview || time>=plan.duration
    const bridge = mergeSummary(trace,time)
    const u=frame.operations.current?.u
    const focusWrite = u?.dest && trace.revisions.has(u) ? u : null
    const summaryText = bridge || (complete ? trace.equation :
      focusWrite ? describe(focusWrite) : rev ? describeCell(trace.cell,rev) : '等待写入')
    const length=[...summaryText].reduce((n,c)=>n+(c.codePointAt(0)>255?16:10),0)
    setText(summary,summaryText)
    if (length>495) {
      summary.setAttribute('textLength',495)
      summary.setAttribute('lengthAdjust','spacingAndGlyphs')
    } else summary.removeAttribute('textLength')
  }
  // Use the replay clock, including backwards scrubbing. No second timer.
  function light(time) {
    if (!rims.length) return
    const turn=(time%1100)/1100
    const offset=reduced.matches ? 0 : -100*turn
    const intensity=reduced.matches ? .78 : .83+.17*Math.cos(turn*2*Math.PI)
    for (const rim of rims) {
      rim.setAttribute('stroke-dashoffset',offset.toFixed(2))
      rim.setAttribute('stroke-opacity',intensity.toFixed(2))
    }
  }
  return {lookup,select,update,light,tiles,edges,hover}
}

function status(frame, trace, finished, plan, summary) {
  const {step, overview} = frame
  const active = frame.operations.current?.u.event
  const text = active?.note || step.description
  const caption = active?.note ? `${active.core.label}  ·  ${text}` : text
  const barrier = byId('barrier')
  barrier.hidden = overview || !step.barrier
  barrier.title=step.barrier
  setText(barrier,step.barrier)
  if (!overview) {
    setText(byId('instruction'),active?.code || step.code)
    const result=finished && (summary??`${step.description}  ${address(trace.cell)} = ${displayed(snapshot(trace.cell))}`)
    setText(byId('caption'),result || caption)
  }
  const choice=plan.dispatch.choices[frame.command?.choice]
  if (choice && frame.command.test!=null) {
    const test=choice.checks[frame.command.test]
    setText(byId('instruction'),`Host  ·  ${choice.name}`)
    setText(byId('caption'),test && !test.pass ? test.expected+'，继续检查下一策略' : choice.method)
  } else if (frame.command?.ready || choice) {
    setText(byId('caption'),plan.dispatch.note)
  }
  byId('caption').title=byId('caption').textContent
  byId('instruction').title=[byId('instruction').textContent,choice?.source,...plan.sources].filter(Boolean).join('\n')
}

export function createView(plan, chooseStep, initialLane, selectRun, replayOne, onTarget, projection, onTrace) {
  if (plan.simt) return simtElementView(plan,chooseStep,initialLane,selectRun,replayOne,onTrace)
  const scene=diagram(plan)
  transfers(scene)
  const traces=plan.targets.map(traceTarget)
  const canvas=byId('flow')
  byId('scene').className='element-map'
  const planning=byId('planning-flow')
  planning.setAttribute('viewBox',`0 0 ${scene.width} ${scene.host.height}`)
  planning.innerHTML=scene.control
  const bar=bindPlan()
  const d=plan.dispatch
  const shown=scene.cores.length
  setText(byId('plan-summary'),projection?
    blockSummary(projection.plan,projection.selection.selected.task.tiles,shown):plan.mix?d.note:exampleSummary(d,shown))
  byId('hardware').setAttribute('viewBox',scene.viewBox)
  byId('inactive-hardware').innerHTML=scene.unused
  byId('drawing').innerHTML=scene.art
  setText(byId('metadata'),plan.meta)
  setText(byId('flow-description'),[plan.name,plan.label,plan.expression,plan.hint,
    ...plan.dispatch.choices.map(c=>c.name+' '+c.method),plan.dispatch.note,
    ...plan.cores.map(c=>`${c.label} ${c.note}`), '点击核内算式或运算符查看该条，底栏可重放。上下键切换输出，按住左右键以半速前后移动，松开暂停。Ctrl 加左右键跳阶段，Shift 加左右键逐条查看，空格播放或暂停。'].join('。'))
  const nodes=bindings(canvas,plan,scene)
  const host=bindHost(canvas,plan,selectRun)
  const packets=packetLayer(byId('packets'),scene)
  const hostPackets=packetLayer(byId('host-packets'),scene)
  const playback=playbackControls(plan,chooseStep)
  const arrivals=[...plan.events.map(e=>e.end),
    ...scene.edges.flatMap(e=>[operandAt(e.u.event),resultAt(e.u.event)]),
    ...scene.caches.flatMap(p=>[...p.history.values()].flat().map(r=>r.at))]
  const transitions=[...new Set([...plan.events.map(e=>e.begin),...scene.mergeAt.values(),
    ...arrivals.flatMap(at=>[at,at+arrivalHighlightMs])])].sort((a,b)=>a-b)
  let lane,trace,latest,pin,operations,previous=''
  // The two segment outputs share one formula panel. Seeking the other branch
  // should show its hardware instruction without changing the tracked cell.
  const math=bindMath(plan,projection,scene,u=>{
    pin=u
    previous=''
    chooseStep(u?.at??0)
  })
  function select(index, unlinked, refresh=true) {
    pin=null
    lane=(index+traces.length)%traces.length
    trace=unlinked ? traceTarget(unlinked) : traces[lane]
    nodes.select(trace)
    math.select(trace)
    onTrace?.(address(trace.cell))
    if (latest && !unlinked) onTarget?.(trace.cell.offset,lane)
    previous=''
    if (latest && refresh) draw(...latest)
  }
  select(initialLane!=null && traces[initialLane] ? initialLane : plan.focus)
  function pick(u,replay) {
    if (!u) return
    let index=trace.revisions.has(u) ? lane : traces.findIndex(t=>t.revisions.has(u))
    if (index<0 && u.dest) index=traces.findIndex(t=>t.ids.has(u.dest.uid))
    if (index>=0 && trace!==traces[index]) select(index,null,false)
    pin=u
    previous=''
    if (replay) replayOne(u.event,scene.cores[u.event.core.id])
    else chooseStep(u.event.end)
  }
  const operationUI=bindOperations(canvas,plan,nodes,pick)
  canvas.onpointerover=event=>{
    nodes.hover(event.target.closest('[data-cell]'))
    operationUI.explore(event.target)
  }
  canvas.onpointerleave=()=>{
    nodes.hover(null)
    operationUI.explore(null)
  }
  canvas.onkeydown=event=>{
    if (event.target.matches('.global-cell') && ['Enter',' '].includes(event.key)) {
      event.preventDefault()
      event.stopPropagation()
      const index=traces.findIndex(t=>t.cell.uid===event.target.dataset.cell)
      if (index>=0) select(index)
      return
    }
    const chip=event.target.closest('[data-op-core]')
    if (!chip || !['Enter',' '].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    pick(operationUI.forCore(chip.dataset.opCore),false)
  }
  canvas.onclick=event=>{
    const node=event.target.closest('[data-cell],[data-ref],[data-relation],[data-op-core]')
    if (!node) {
      const core=event.target.closest('.core')
      if (!core) return
      const owner=+core.dataset.owner
      const owns=t=>snapshot(t.cell)?.event?.core.id===owner
      if (trace.owners.has(owner)) return
      const target=traces.find(t=>owns(t) && t.cell.bank===trace.cell.bank) ??
        traces.find(owns) ?? traces.find(t=>t.owners.has(owner))
      if (target && target!==trace) select(traces.indexOf(target))
      return
    }
    if (node.hasAttribute('data-op-core')) return pick(operationUI.forCore(node.dataset.opCore),false)
    if (node.hasAttribute('data-relation')) return pick(scene.edges[node.dataset.relation].u,false)
    const id=node.dataset.cell ?? node.dataset.ref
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
    if (pin && (overview || time<pin.event.begin || time>pin.event.end)) pin=null
    if (!playing && !overview) {
      const committed=plan.events.filter(e=>e.step===frame.step && e.end===frame.time)
      if (committed.length) {
        // Explain the arrival, but freeze the other in-flight numbers where
        // they are. A transfer starting at this tick has not left yet.
        frame.committed=committed
        frame.moving=frame.moving.filter(e=>e.begin<frame.time)
      }
    }
    frame.command=!overview && commandAt(plan,time)
    const {step,command}=frame
    bar.follow({command,time,overview,playing})
    const finished=!overview && time>=plan.duration
    const key=[overview,playing,finished,!!frame.committed,time===0,step.index,command?.stage,command?.ready,command?.examined,pin?.event.id,
      transitions.findIndex(v=>v>frame.time)].join('/')
    if (key!==previous) operations=operationState(scene,frame,trace,pin)
    frame.operations=operations
    frame.panels=new Set(scene.cores.map(c=>activePanel(c,frame)?.panel))
    playback(time,step,overview,playing,key!==previous)
    if (key!==previous) {
      previous=key
      if (overview) {
        setText(byId('instruction'),plan.expression)
        setText(byId('caption'),trace===traces[lane] ? math.summary??plan.hint : '该位置没有参与最终输出。点选输出可恢复追踪。')
      }
      nodes.update(frame,trace)
      const badge=math.update(frame)
      operationUI.update(frame,badge)
      host(frame)
      status(frame,trace,finished,plan,math.summary)
    }
    nodes.light(frame.time)
    // A detail view can open on the exact commit of one element while
    // adjacent lanes are still in flight. Keep their values in the cells
    // and resume the moving labels with the clock.
    const moves=overview || (onTarget && frame.committed) ? [] : positions(scene,frame,trace)
    hostPackets(command?moves:[])
    packets(command?[]:moves)
    if (command) return 0
    const target=!frame.committed && (moves.find(m=>m.focus) ?? moves[0])
    if (target) return target.point[1]
    const current=operations.current?.u.event
    const core=scene.cores[current?.core.id]
    return core ? core.y+core.h/2 : (scene.gm.y+scene.gm.h/2)
  }
  function pinSource(event) {
    pin=event?.updates.find(u=>trace.revisions.has(u))??event?.updates[0]
    previous=''
  }
  return {draw,pinSource,bar,current:()=>operations?.current?.u.event,dispose:math.dispose,lane:()=>lane,shift:delta=>select(lane+delta),height:scene.height,activeBottom:scene.activeBottom}
}
