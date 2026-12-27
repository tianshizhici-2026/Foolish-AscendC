import {byId} from '../controls.js'
import {inspectComponent,topics} from './inspection.js'

const bindings={
  api:'.api-flow',host:'.stage-host,.stage-resources,.candidate[data-choice]',packet:'.stage-launch',
  budget:'.tl-limit',split:'.tl-ruler,.tl-rack,.round-flow',gm:'.b-gm,.gm-bank',
  l2:'[data-unit="l2"],.b-port,.b-gate',core:'.b-core',ub:'.b-ub',compute:'.b-engine',traffic:'.b-ledger'
}
// Existing seek, switch and replay targets always take precedence over
// opening a panel, including events on nested text or icons.
const actions=['api','part','slice','task','last','planning-phase','replay-cuts','round-action','round-step',
  'core','slot','compute','rail','equivalent'].map(k=>'[data-'+k+']').concat('.candidate.available').join(',')
const number=v=>v==null?undefined:Number(v)
const tag=(name,cls,text)=>{
  const el=document.createElement(name)
  if (cls) el.className=cls
  if (text!=null) el.textContent=text
  return el
}

function render(root,view,full) {
  const {title,note,rows,sources}=view
  const nodes=[tag('h3','inspect-title',title)]
  if (note && full) nodes.push(tag('p','inspect-note',note))
  const list=tag('dl','inspect-metrics')
  for (const [name,value] of full?rows:rows.slice(0,3)) {
    const line=tag('div','inspect-row'+(value.length>19?' wide':''))
    line.append(tag('dt','',name),tag('dd','',value))
    list.append(line)
  }
  nodes.push(list)
  if (full) for (const source of sources) nodes.push(tag('div','inspect-source',source))
  root.replaceChildren(...nodes)
}

export function bindInspector(canvas,scene,context,timeline,signal,refresh) {
  const panel=byId('block-legend'),guide=byId('legend-body'),section=byId('inspector')
  const tab=byId('detail-tab'),back=byId('legend-tab'),select=byId('inspect-kind')
  const content=byId('inspect-content')
  let pinned,hover,previous
  select.replaceChildren()
  for (const [value,title] of Object.entries(topics)) {
    if (value==='api' && !timeline.host.model.api) continue
    const option=tag('option','',title)
    option.value=value
    select.append(option)
  }
  for (const [kind,query] of Object.entries(bindings)) {
    for (const el of canvas.querySelectorAll(query)) {
      if (el.classList.contains('vacant') || el.classList.contains('muted') ||
          el.dataset.port!=null && !timeline.visible[el.dataset.port]) continue
      el.dataset.inspect=kind
      if (el.matches(actions)) continue
      // Only standalone surfaces are extra tab stops. The full topic
      // selector remains accessible even where an SVG group has actions.
      if (el.matches('.host-box,.b-ub,.b-gate,.b-port,[data-unit="l2"]')) {
        el.setAttribute('role','button')
        el.setAttribute('tabindex','0')
        el.setAttribute('aria-label','查看'+topics[kind])
      }
    }
  }

  function describe(target) {
    const el=target?.closest?.('[data-inspect]')
    if (!el || !canvas.contains(el) || target.closest('.b-gate.muted')) return
    const d=el.dataset
    const core=number(el.closest('.b-core')?.dataset.lane)??timeline.visible[d.port]?.id??number(d.rack)
    return {kind:d.inspect,core,bank:d.bank,choice:number(d.choice),surface:d.node,
      api:number(target.closest('[data-api]')?.dataset.api),
      slot:number(target.closest('[data-slot]')?.dataset.slot)}
  }
  function show(subject) {
    pinned=subject
    const full=!!pinned
    guide.hidden=full
    section.hidden=!full
    panel.classList.toggle('inspecting',full)
    tab.setAttribute('aria-pressed',String(full))
    back.setAttribute('aria-pressed',String(!full))
    if (full) {
      select.value=pinned.kind
      if (panel.hidden) panel.dispatchEvent(new Event('legendopen'))
    }
    previous=null
    panel.scrollTop=0
    refresh()
  }
  function draw(frame,ref) {
    const active=pinned??hover
    const worker=hover?.core??pinned?.core
    if (!active || panel.hidden) {
      section.hidden=true
      previous=null
      return worker
    }
    const subject=active.kind==='split' && !pinned?{...active,ref}:active
    const identity=[subject.kind,subject.core,subject.bank,subject.choice,subject.surface,subject.api,subject.slot,subject.ref?.key].join('/')
    if (previous?.frame===frame && previous.identity===identity) return worker
    previous={frame,identity}
    section.hidden=false
    const view=inspectComponent(context,timeline,scene,frame,subject)
    render(content,view,!!pinned)
    return worker
  }
  function over(target) {
    const next=describe(target)
    if (next===hover) return false
    if (next && hover && Object.keys(next).every(k=>next[k]===hover[k])) return false
    hover=next
    return true
  }
  function activate(event) {
    if (event.target.closest(actions)) return false
    const subject=describe(event.target)
    if (!subject) return false
    event.preventDefault()
    event.stopPropagation()
    show(subject)
    return true
  }
  const leave=()=>show(null)
  const current=()=>show({kind:'step'})
  back.addEventListener('click',leave,{signal})
  tab.addEventListener('click',()=>{if (!pinned) current()},{signal})
  select.addEventListener('change',()=>{
    const kind=select.value
    show({kind,core:['core','ub','l2','compute'].includes(kind)?pinned?.core:undefined})
  },{signal})
  byId('inspect-clear').addEventListener('click',leave,{signal})
  byId('inspect-step').addEventListener('click',current,{signal})
  byId('work-compare').querySelector('.budget-label')?.addEventListener('click',()=>show({kind:'traffic'}),{signal})
  panel.addEventListener('legendclose',()=>{hover=null;leave()},{signal})
  leave()
  return {draw,over,activate}
}
