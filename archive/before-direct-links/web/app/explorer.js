import {byId,setText} from './controls.js'
import {compile} from './execution.js'
import {createView} from './view.js'
import {createBlockView} from './blocks/view.js'
import {schedule} from './blocks/schedule.js'
import {inspect,locate} from './blocks/window.js'
import {probe} from './blocks/probe.js'
import {openSettings} from './blocks/settings.js'
import {preset} from './blocks/plan.js'
import {integer,outputName,shape,bytes} from './blocks/format.js'
import {prepare,readLink,writeLink,reconfigure,matchPreset} from './blocks/session.js'

const pressed=(el,yes)=>el.setAttribute('aria-pressed',String(yes))
function setMode(session) {
  const {mode,model}=session
  const blocks=mode==='blocks',samples=mode==='examples'
  document.body.dataset.mode=mode
  const comparing=blocks && session.context.strategies.length>1
  byId('work-compare').hidden=!comparing
  document.body.classList.toggle('comparing',comparing)
  byId('modes').hidden=!model
  pressed(byId('mode-blocks'),blocks)
  pressed(byId('mode-element'),!blocks)
  byId('block-options').hidden=!blocks
  byId('block-tools').hidden=samples
  byId('element-source').hidden=blocks||!model
  byId('element-source').value=mode
  byId('detail-info').hidden=mode!=='detail'
  byId('fine').title=blocks?'逐项查看 Host 判断和块操作 · Shift + ← / →':
    '逐项查看 Host 判断和元素读写 · Shift + ← / →'
  setText(byId('scope-note'),blocks?'逐块回放 · 时长仅供演示':mode==='detail'?
    '合成数据投影 · 非硬件实测':'逻辑回放 · L2 仅示意访问，不推断命中')
}
function publish(session) {
  const {doc,run,mode,context}=session
  const name=mode==='examples'?doc.runs[run].label:
    context.plan.choice.name+(mode==='blocks'?' · 数据块':' · 元素')
  document.title=`${doc.name} · ${name} | Ascend 910B`
  const url=writeLink(location.href,session)
  if (url.href!==location.href) history.replaceState(null,'',url)
}
function numberField(id,current,min,max,commit) {
  const input=byId(id)
  const set=()=>{
    input.value=String(current)
    input.style.width=Math.max(4,String(current).length+1.45)+'ch'
    input.setCustomValidity('')
  }
  set()
  input.maxLength=10
  input.oninput=()=>{
    input.setCustomValidity('')
    input.style.width=Math.max(4,input.value.length+1.45)+'ch'
  }
  const valid=()=>/^\d+$/.test(input.value) && +input.value>=min && +input.value<=max
  input.onfocus=()=>input.select()
  input.onchange=()=>{
    if (!valid()) { set(); return }
    if (+input.value!==current) commit(Number(input.value))
    else set()
  }
  input.onkeydown=e=>{
    if (e.key==='Enter') {
      e.preventDefault()
      if (valid()) input.blur()
      else {
        input.setCustomValidity(`请输入 ${min} 至 ${max} 之间的整数`)
        input.reportValidity()
      }
    }
    if (e.key==='Escape') { set();input.blur() }
  }
}
function counter(key,current,max,set) {
  numberField(key+'-number',current+1,1,max,v=>set(v-1))
  const prev=byId(key+'-prev'),next=byId(key+'-next'),last=byId(key+'-last')
  setText(last,'/ '+max)
  prev.disabled=current===0
  next.disabled=last.disabled=current===max-1
  prev.onclick=()=>set(current-1)
  next.onclick=()=>set(current+1)
  last.onclick=()=>set(max-1)
}
function locateControls(session,focus,open) {
  const {mode,context}=session
  const {plan,selection:w}=context
  const {point,selected}=w
  const {core,round,tile,out}=point
  const {p,r}=plan
  const path=byId('block-path')
  const key=mode==='blocks' || plan.key==null?'':' · Key '+plan.key
  setText(path,(plan.experimental?'实验 · ':'')+plan.choice.name+key)
  path.title=`${p.versionInfo.name}${plan.key==null?'':' · Key '+plan.key} · ${r.summary}\n${r.source}`
  const menu=byId('core-number')
  if (menu._plan!==plan) {
    menu._plan=plan
    menu.replaceChildren()
    menu.dataset.active=String(plan.activeCores)
    plan.lanes.forEach(l=>{
      const option=new Option('AIV '+l.id+(l.cycles?'':' · 无块'),String(l.id))
      option.disabled=!l.cycles
      option.title=`${l.rounds} 轮 · ${integer(l.cycles)} 块`
      menu.add(option)
    })
  }
  menu.value=String(core)
  menu.onchange=()=>focus({core:Number(menu.value),round,tile},'core')
  counter('round',round,selected.summary.rounds,v=>focus({core,round:v,tile}))
  setText(byId('tile-kind'),plan.loop.axis+' T')
  byId('tile-kind').title=plan.loop.tileName+' · '+plan.loop.origin+'\n'+plan.loop.why
  counter('tile',tile,selected.task.tiles,v=>focus({core,round,tile:v}))
  numberField('out-offset',out,0,p.output-1,v=>{
    const same=plan.map.contributors(v,selected.block.input)
    const keep=same.count && v>=selected.block.output.start && v<selected.block.output.end
    focus(keep?{...point,out:v}:locate(plan,v))
  })
  const address=byId('out-address')
  setText(address,outputName(p,out))
  const hint=`输出偏移 0 – ${p.output-1}\n${integer(w.all.count)} 项贡献 · 当前块 ${integer(w.local.count)} 项 · ${w.contributors} 个贡献核`
  address.title=hint
  byId('out-offset').title=hint+'\n回车定位负责此位置的核与数据块'
  const btn=byId('inspect-output')
  const detail=mode==='detail'
  setText(btn,detail?'← 返回块图':'追踪元素 ↗')
  btn.title=detail?'回到当前数据块，保留回放位置':`追踪 ${outputName(p,out)} 的合成数值及来源`
  btn.onclick=()=>open(detail?'blocks':'detail')
}
function controls(session,actions) {
  const {context,model,mode,config}=session
  if (!model) return
  const {focus,open,change,selectPreset,version,pause}=actions
  byId('mode-element').onclick=()=>{if (mode==='blocks') open('detail')}
  byId('mode-blocks').onclick=()=>{if (mode!=='blocks') open('blocks')}
  byId('element-source').onchange=event=>open(event.target.value)
  if (mode==='examples') return
  locateControls(session,focus,open)
  if (mode==='detail') {
    setText(byId('detail-info'),session.projection.summary)
    byId('detail-info').title=session.projection.hint
    return
  }
  const {plan,alternative,reason}=context
  const {p}=plan
  const versions=byId('versions')
  versions.hidden=model.versions.length<2
  versions.replaceChildren()
  for (const v of model.versions) {
    const btn=document.createElement('button')
    const selected=v.id===p.version
    btn.type='button'
    btn.textContent=v.name
    btn.disabled=!selected && !alternative
    btn.title=btn.disabled ? reason : selected?plan.choice.name:
      `保持相同输入和输出偏移，查看 ${alternative.choice.name} · 读写 ${bytes(alternative.traffic.total)}`
    pressed(btn,selected)
    btn.onclick=()=>{if (!selected) version(v.id)}
    versions.append(btn)
  }
  versions.title=reason || '保持输入相同，比较两个版本'
  const select=byId('preset')
  select.replaceChildren()
  const current=matchPreset(model,config)
  if (current<0) select.add(new Option('自定义输入','-1'))
  for (const [i,v] of model.presets.entries()) select.add(new Option(v.name,String(i)))
  select.value=String(current)
  select.onchange=()=>selectPreset(+select.value)
  const help=`${shape(p)} · ${p.type}${p.rank?' · '+p.rank+'D':''}`
  setText(byId('block-shape'),help)
  byId('block-shape').title=help+'\n'+plan.map.description
  byId('params-open').onclick=()=>{
    pause()
    openSettings(session,change)
  }
}

// One session per open operator. The detail and block views hold separate
// playheads but share their plan, actual output offset and synthetic data.
export function explorer({install,clock,pause,chooseStep,replayOne,replayCuts,replayRound}) {
  let current,linkTimer
  function render(s,options={}) {
    const {mode,doc,run,sample,context}=s
    const saved=options.saved??s.clocks[mode]
    let next,view,initial
    const handle=fn=>(...args)=>{
      try { return fn(...args) }
      catch (error) { s.report(error) }
    }
    const open=handle(next=>{
      s.clocks[mode]=clock()
      render({...s,mode:next})
    })
    const focus=handle((point,where,instant)=>{
      const previous=s.context.selection.point
      const selection=inspect(context.plan,{round:previous.round,tile:previous.tile,...point})
      const sameCore=selection.point.core===previous.core
      if (mode==='blocks' && sameCore) {
        if (where==='core') return
        return view.jump(selection,where,instant)
      }
      const keep=instant!=null?{...clock(),time:instant,overview:false}:
        mode==='blocks' && where==='core'?clock():null
      render({...s,context:{...context,selection},clocks:{}},{where,saved:keep,position:true})
    })
    let lastPublished=-Infinity
    function visit(selection,playing) {
      const position=s.context.selection.point
      if (Object.keys(position).some(key=>position[key]!==selection.point[key])) {
        s.context={...s.context,selection}
        delete s.clocks.detail
        locateControls(s,focus,open)
      }
      const now=performance.now()
      clearTimeout(linkTimer)
      if (now-lastPublished>=(playing?1000:420)) {
        lastPublished=now
        publish(s)
      } else if (!playing) {
        // A rail drag may pass many blocks per second. Avoid exhausting the
        // browser's History API rate limit; always store the final address.
        linkTimer=setTimeout(()=>{if (current===s) publish(s)},180)
      }
    }
    const change=config=>{
      const compared=prepare(doc,s.model,config)
      render({...s,config,context:compared,mode:'blocks',clocks:{}},{top:true})
    }
    const selectPreset=handle(index=>change(preset(s.model,index)))
    const version=handle(id=>render({...s,...reconfigure(s,{version:id}),clocks:{}},{top:true}))
    const equivalent=handle(()=>render({...s,...reconfigure(s,context.peer.fields),clocks:{}}))
    const actions={open,focus,visit,change,compare:handle(change),selectPreset,version,equivalent,chooseStep,replayOne,replayCuts,replayRound,pause}
    if (mode==='blocks') {
      next=schedule(context.plan,context.selection)
      const {point}=context.selection
      if (!saved && (point.round || point.tile || options.position))
        initial=next.seekPoint(point,options.where)
      view=createBlockView(next,context,actions)
    } else {
      setText(byId('flow-title'),'Ascend 910B 硬件数据流')
      const detail=mode==='detail'
      s.projection=detail?probe(context.plan,context.selection):null
      next=detail?compile(s.projection.record):compile(doc,run,sample)
      const selectTarget=detail?(out,lane)=>{
        const old=s.context.selection.point
        if (out===old.out) return
        s.context={...s.context,selection:inspect(s.context.plan,{...old,out})}
        s.projection.record.focus=lane
        locateControls(s,focus,open)
        publish(s)
      }:null
      view=createView(next,chooseStep,detail?undefined:options.lane??saved?.lane,s.selectRun,replayOne,selectTarget)
    }
    setMode(s)
    controls(s,actions)
    clearTimeout(linkTimer)
    install(next,view,{...options,saved,initial})
    current=s
    publish(s)
  }
  return (doc,run,sample,same,preserve,selectRun,source)=>{
    const {model,params,report}=source
    const session={...source,doc,run,sample,selectRun,mode:'examples',clocks:{}}
    if (same && current) {
      Object.assign(session,{config:current.config,context:current.context,clocks:current.clocks})
      delete session.clocks.examples
    } else if (model) {
      try {
        const {mode,config,point}=readLink(model,params)
        Object.assign(session,{mode,config,context:prepare(doc,model,config,point)})
      } catch (error) {
        const config=preset(model)
        try { Object.assign(session,{mode:'blocks',config,context:prepare(doc,model,config)}) }
        catch { session.model=null }
        report(error)
      }
    }
    const sameExamples=same && current?.mode==='examples'
    render(session,{same:sameExamples,preserve:sameExamples&&preserve,top:!same,
      lane:sameExamples?clock().lane:undefined})
    return ()=>{
      if (current.mode==='examples') return doc
      if (current.mode==='detail') return current.projection.record
      return probe(current.context.plan,current.context.selection).record
    }
  }
}
