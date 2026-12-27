import {byId,setText} from '../controls.js'
import {integer,interval} from './format.js'
import {states} from './gm-grid.js'
import {colorFor} from './tiling-art.js'
import {bindLinks} from './legend-links.js'
import {bindPauseLinks} from './pause-links.js'
import {bindInspector} from './inspector-view.js'
import {coreRef,currentRefs,partitionRef,roundRef,stateRef,tileRef} from './identities.js'

const glyphs={
  pending:'',held:'M10 3v13m-5-5 5 5 5-5',compute:'M10 6a4 4 0 1 0 .01 0Z',
  writing:'M4 16 16 4M7 4h9v9',done:'m4 10 4 4 8-9',empty:''
}
const entries=[...states,['empty','空位']]
const selector='[data-part],[data-slice],[data-task],[data-core],[data-rack],[data-slot],[data-total],[data-share],[data-loop-item]'

function entry(parent,cls,key) {
  const button=document.createElement('button')
  button.type='button'
  button.className=cls
  button.dataset.legend=key
  parent.append(button)
  return button
}
function preview(plan,frame,base,hover,origin) {
  if (!hover) return base
  if (hover.kind==='part') {
    const same=hover.key===base.part?.key
    return {task:hover.task,part:hover,tile:same?base.tile:null}
  }
  if (hover.kind==='tile') {
    if (hover.shared && !origin?.dataset.loopItem) return {...base,tile:hover}
    return {task:hover.task,part:partitionRef(plan,hover.task.index),tile:hover}
  }
  if (hover.kind==='core') {
    const lane=frame.lanes.find(l=>l.id===hover.core)
    const task=lane?.task
    if (!task) return {part:null,tile:null,task:null}
    const final=lane.section==='finish'
    const tile=tileRef(plan,task,final?lane.final:lane.tile,undefined,final)
    return {task,part:partitionRef(plan,task.index),tile}
  }
  return base
}

export function bindLegend(canvas,scene,context,timeline) {
  const {plan}=context
  const panel=byId('block-legend')
  const links=bindLinks(canvas,scene,plan,timeline)
  const controller=new AbortController()
  const {signal}=controller
  const mode=byId('legend-mode'),unlock=byId('legend-unlock')
  const axes=byId('legend-cores'),status=byId('legend-states')
  axes.replaceChildren()
  status.replaceChildren()
  const refs=new Map()
  const primary=panel.querySelector('[data-legend="part"]')
  const inner=panel.querySelector('[data-legend="tile"]')
  const turn=panel.querySelector('[data-legend="round"]')
  const turnNo=turn.querySelector('.legend-round-number')
  const outputBank=scene.banks.find(t=>t.grid.output)
  const {grid}=outputBank
  const omitted=plan.r.blocks-timeline.visible.length
  const others=byId('legend-omitted')
  setText(byId('legend-units'),integer(grid.axis.n)+' 个 '+plan.loop.symbol)
  setText(byId('legend-write'),plan.loop.action)
  const rule=byId('legend-rule')
  setText(rule,plan.loop.whole?'P 留在 UB，T 逐块换入':plan.loop.merge?'P 分输入，合并后分 T 写回':'P 内再切 T，每个 T 单独写回')
  rule.title=plan.loop.why+'\n'+plan.loop.origin
  status.title=grid.per===1?'按输出块统计 · 空位不计入总数':
    `每格合并至多 ${integer(grid.per)} 块，以下数量按实际块数统计。同一格可包含多种状态。`
  const cores=timeline.visible.map(({id},i)=>{
    const node=entry(axes,'legend-core unit-'+i,'core-'+id)
    node.textContent='AIV '+id
    node.title='关联该核领取的分区。点击可锁定，切换观察核请使用上方核心选择器。'
    refs.set(node,coreRef(id))
    return {id,node}
  })
  const counts=entries.map(([id,label])=>{
    const node=entry(status,'legend-row legend-state','state-'+id)
    const path=glyphs[id]
    const icon=path?`<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${path}"/></svg>`:''
    node.innerHTML=`<span class="legend-icon ${id}">${icon}</span><span>${label}</span><span class="legend-amount"></span>`
    refs.set(node,stateRef(id,label))
    return {id,label,node,amount:node.querySelector('.legend-amount')}
  })
  let frame,base,output,origin,pointed,keyboard,pin,previousKey=''
  const trace=bindPauseLinks(canvas,scene,plan,timeline,signal,refresh)
  const inspector=bindInspector(canvas,scene,context,timeline,signal,refresh)
  function showRef(el,ref,placeholder,message) {
    const symbol=el.querySelector('.legend-code')
    const name=el.querySelector('.legend-caption'),range=el.querySelector('.legend-range')
    const part=el===primary
    if (part && ref && !ref.group) symbol.dataset.lane=colorFor(timeline,ref.task.core)
    else delete symbol.dataset.lane
    const text=ref?interval(ref.range)+' '+ref.unit:message
    setText(symbol,ref?.tag??(part?'P':'T'))
    setText(name,ref?.title??placeholder)
    setText(range,text)
    el.classList.toggle('long',(ref?.tag.length??0)>6)
    el.disabled=!ref
    el.title=ref?`${ref.title} ${ref.tag} · ${text}\n${integer(ref.range.size)} ${ref.unit}${ref.group?' · 合并显示':''}\n${part?timeline.host.model.sizing.reasoning:plan.loop.origin}\n点击锁定关联高亮，按 Esc 解锁。`:message
    refs.set(el,ref)
  }
  function refresh() {
    if (!base) return
    if (origin && !canvas.contains(origin)) origin=null
    const graph=links.inspect(origin,base)
    const {part,tile,task}=preview(plan,frame,base,graph??pin,origin)
    const waiting=!part && !graph
    const key=[part?.key,tile?.key,graph?.key,task?.index,waiting].join('|')
    if (previousKey!==key) {
      previousKey=key
      showRef(primary,part,plan.r.owner+'分区',waiting?'等待 Host 切分':'本核无分区')
      showRef(inner,tile,plan.loop.tileName,waiting || frame.command?'等待核内切分':'定位后查看核内块')
      const multiple=part?.group
      const current=part && !multiple?task:null
      const round=current?roundRef(task.round):null
      turn.disabled=!round
      setText(turnNo,round?.tag??(multiple?'分组显示':'待分配'))
      refs.set(turn,round)
      turn.title=current?`AIV ${current.core} · 第 ${current.round+1} / ${plan.lanes[current.core].rounds} 轮`:''
      const activeCore=graph?.kind==='core'?graph.core:current?.core
      const remote=activeCore!=null && !cores.some(c=>c.id===activeCore)
      setText(others,remote?'AIV '+activeCore+' · 省略':omitted?'另 '+omitted+' 核':'')
      for (const {id,node} of cores) {
        const chosen=activeCore===id
        node.classList.toggle('current',chosen)
        if (chosen) node.setAttribute('aria-current','true')
        else node.removeAttribute('aria-current')
      }
    }
    const active=graph??refs.get(pointed)??refs.get(keyboard)??pin
    for (const [node,ref] of refs) {
      node.setAttribute('aria-pressed',String(!!pin && pin.key===ref?.key))
      node.classList.toggle('preview',!!active && ref?.key===active.key)
    }
    unlock.hidden=!pin
    links.paint(active,frame,base,output)
    const worker=inspector.draw(frame,active)
    const subject=trace(frame,active,worker)
    const label=graph && graph.key!==pin?.key?'查看 '+graph.tag:pin?'锁定 '+pin.tag:
      subject?subject.tag+' 路径 · 点击编号锁定':'悬停联动 · 点击锁定'
    setText(mode,label)
    mode.title=subject?'箭头表示全程流转方向，格子颜色表示当前状态。':label
  }
  function draw(f,gm) {
    frame=f
    output=gm
    base=currentRefs(plan,timeline,frame)
    const visible=!frame.command || frame.command.finish>timeline.host.sections.cut.begin
    for (const {id,label,node,amount} of counts) {
      const empty=id==='empty'
      const value=empty?grid.slots.length-grid.cells.length:gm.totals[id]
      const text=visible?integer(value):'—'
      setText(amount,text)
      node.disabled=!visible || !value
      node.classList.toggle('active',visible && value>0)
      node.title=!visible?'等待切分':empty?`${value} 个空位，不计入输出块数`:
        `${label} · ${text} / ${integer(grid.axis.n)} 个 ${plan.loop.symbol}`
    }
    refresh()
  }
  function clear() {
    origin=pointed=keyboard=pin=null
    refresh()
  }
  panel.addEventListener('legendclose',clear,{signal})
  unlock.addEventListener('click',clear,{signal})
  for (const el of [primary,inner,turn,...refs.keys()]) {
    el.addEventListener('pointerenter',()=>{pointed=el;refresh()},{signal})
    el.addEventListener('pointerleave',()=>{pointed=null;refresh()},{signal})
    el.addEventListener('focus',()=>{if (el.matches(':focus-visible')) {keyboard=el;refresh()}},{signal})
    el.addEventListener('blur',()=>{keyboard=null;refresh()},{signal})
    el.addEventListener('click',()=>{
      const ref=refs.get(el)
      pin=pin?.key===ref?.key?null:ref
      pointed=keyboard=null
      refresh()
    },{signal})
  }
  function over(node) {
    const el=node?.closest?.(selector)
    const next=el && canvas.contains(el)?el:null
    const changed=inspector.over(node)
    if (origin!==next || changed) {origin=next;refresh()}
  }
  canvas.addEventListener('pointerover',e=>over(e.target),{signal})
  canvas.addEventListener('pointerout',e=>over(e.relatedTarget),{signal})
  canvas.addEventListener('focusin',e=>{if(e.target.matches(':focus-visible')) over(e.target)},{signal})
  canvas.addEventListener('focusout',()=>over(null),{signal})
  return {draw,activate:inspector.activate,dispose:()=>controller.abort()}
}
