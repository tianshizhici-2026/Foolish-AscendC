import {resolveSync} from './timeline-sync.js'
import {byId,picker,setText} from './controls.js'
import {zoomBridge} from './zoom-bridge.js'
import {compile} from './execution.js'
import {createView} from './view.js'
import {elementRoutes} from './blocks/comparison.js'
import {createBlockView} from './blocks/view.js'
import {schedule} from './blocks/schedule.js'
import {inspect,locate} from './blocks/window.js'
import {probe} from './blocks/probe.js'
import {openSettings} from './blocks/settings.js'
import {preset} from './blocks/plan.js'
import {integer,outputName} from './blocks/format.js'
import {prepare,readLink,writeLink} from './blocks/session.js'

const pressed=(el,yes)=>el.setAttribute('aria-pressed',String(yes))
function setMode(session) {
  const {mode,model}=session
  const blocks=mode==='blocks',samples=mode==='examples'
  document.body.dataset.mode=mode
  document.body.dataset.axis=model?.axis??(session.doc.runs[session.run].simt?'simt':'')
  const definition=byId('definition')
  setText(definition,model?.definition??session.doc.definition??'')
  definition.title=definition.textContent

  byId('replay-round').hidden=!blocks
  byId('modes').hidden=!model
  pressed(byId('mode-blocks'),blocks)
  pressed(byId('mode-element'),!blocks)
  byId('block-options').hidden=!model
  byId('block-tools').hidden=samples
  byId('fine').title=blocks?'逐项查看 Host 判断和块操作 · Shift + ← / →':
    '逐项查看 Host 判断和元素读写 · Shift + ← / →'
  setText(byId('scope-note'),session.origin==='block'?'同路径代表窗口 · 显示样例坐标':blocks?'逐块回放 · 时长仅供演示':mode==='detail'?
    '合成数据投影 · 非硬件实测':'逻辑回放 · L2 仅示意访问，不推断命中')
}
const chip=doc=>doc.arch==='A5'?'Ascend 950':'Ascend 910B'
function publish(session) {
  const {doc,run,mode,context}=session
  const name=mode==='examples'?doc.runs[run].label:
    context.plan.choice.name+(mode==='blocks'?' · 数据块':' · 元素')
  setText(byId('chip-title'),chip(doc))
  document.title=`${doc.name} · ${name} | ${chip(doc)}`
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
    menu.setAttribute('aria-label','观察的 '+(plan.label??'AIV')+' 核号')
    menu.replaceChildren()
    menu.dataset.active=String(plan.activeCores)
    plan.lanes.forEach(l=>{
      const option=new Option((plan.label??'AIV')+' '+l.id+(l.cycles?'':' · 无块'),String(l.id))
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
    if (plan.simt || plan.matmul || plan.linalg || plan.attention) return focus(plan.contains(selected.block,v)?{...point,out:v}:locate(plan,v))
    const same=plan.map.contributors(v,selected.block.input)
    const keep=same.count && v>=selected.block.output.start && v<selected.block.output.end
    focus(keep?{...point,out:v}:locate(plan,v))
  })
  const address=byId('out-address')
  setText(address,outputName(p,out))
  const hint=plan.linalg?`输出偏移 0 – ${p.output-1} · 批、列、行（从 0 数）`:`输出偏移 0 – ${p.output-1}\n${integer(w.all.count)} 项贡献 · 当前块 ${integer(w.local.count)} 项 · ${w.contributors} 个贡献核`
  address.title=hint
  byId('out-offset').title=hint+'\n回车定位负责此位置的核与数据块'
  const btn=byId('inspect-output')
  const detail=mode==='detail'
  setText(btn,detail?'← 返回块图':'追踪元素 ↗')
  btn.title=detail?'回到当前数据块，保留回放位置':`追踪 ${outputName(p,out)} 的合成数值及来源`
  if (plan.simt) btn.title='打开同一路径的数值样例'
  btn.onclick=()=>open(detail?'blocks':'detail')
}
function controls(session,actions) {
  const {model,mode,doc,run,sample}=session
  const {focus,open,change,pause,selectRun}=actions
  byId('paths').hidden=true
  picker(byId('samples'),doc.sampleLabel ?? '样例',mode==='examples'?doc.samples:null,sample,i=>selectRun(run,i))
  if (mode!=='blocks') elementRoutes(session,open,selectRun)
  if (!model) return
  byId('mode-element').onclick=()=>{if (mode==='blocks') open('examples')}
  byId('mode-blocks').onclick=()=>{if (mode!=='blocks') open('blocks')}
  const hint=byId('example-hint')
  setText(hint,mode==='blocks'?' · '+(model.exampleHint??'看数字演示'):'')
  byId('params-open').onclick=()=>{
    pause()
    openSettings(session,change)
  }
  if (mode!=='examples') locateControls(session,focus,open)
}

function readIndex(params,name,items,fallback) {
  const value=params?.get(name)
  return /^\d+$/.test(value) && items?.[+value] ? +value : fallback??0
}

// Only the initial URL supplies explicit parameters. A menu change carries
// the current granularity, but keeps each operator's own run and block point.
export function entryOptions({doc,model,memory},params,previousMode) {
  const last=memory.last
  const run=readIndex(params,'run',doc.runs,last?.run??doc.default)
  const sample=readIndex(params,'sample',doc.samples,last?.sample??doc.defaultSample)
  const link=readLink(model,params)
  const mode=!model?'examples':params || !previousMode?link.mode:previousMode==='blocks'?'blocks':'examples'
  const {config,point}=!params && last?.config?last:link
  if (model?.axis==='simt' && mode==='detail') return {run,sample,mode:'examples',origin:'block',config,point}
  return {run,sample,mode,config,point}
}

export function explorer({install,clock,snapshot,restoreProjection,pause,chooseStep,replayOne,replayCuts,replayRound}) {
  const zoom=zoomBridge()
  let current,linkTimer
  function save() {
    if (current) current.memory.save(current,clock())
  }
  // SIMT has one recorded window per route. A drill keeps its block address
  // even though playback uses the examples engine.
  function simtWindow(s,drill,sync) {
    const {record}=probe(s.context.plan,s.context.selection)
    render({...s,mode:'examples',origin:drill?'block':null,
      run:record.default,sample:record.defaultSample},{lane:record.focus,drill,sync})
  }
  function render(s,options={}) {
    const {mode,doc,run,sample,context,memory}=s
    const saved=options.position?options.saved:memory.restore(s)
    let next,view,initial,landing
    const handle=fn=>(...args)=>{
      try { return fn(...args) }
      catch (error) { s.report(error) }
    }
    const selectRun=handle((index,column=sample)=>{
      save()
      // Shared tensors give the routes the same output coordinates.
      const shared=['attention','linalg','simt'].includes(s.model?.axis) || (!s.model || s.model.axis==='matmul') && doc.tensors
      const lane=shared && mode==='examples'?clock().lane:undefined
      render({...s,mode:'examples',origin:null,run:index,sample:column},
        {lane,sync:snapshot(s.context?.selection.point)})
    })
    const open=handle(target=>{
      const sync=snapshot(s.context.selection.point)
      const transition={sync,drill:target==='detail' && mode==='blocks'}
      save()
      if (context?.plan.simt && mode==='blocks' && target!=='blocks') return simtWindow(s,target==='detail',sync)
      // Match the block strategy only on first entry. Thereafter the last
      // element run and column are an independent navigation choice.
      if (target==='examples' && !memory.visitedExamples) {
        const selected=context.plan.choice.id
        const matches=r=>(r.windows?.[sample]?.dispatch??r.dispatch)?.selected===selected
        const i=doc.runs.findIndex(matches)
        if (i<0 && ['attention','linalg'].includes(s.model.axis)) {
          const sample=s.model.strategies[selected].example
          if (sample!=null) return render({...s,mode:target,run:sample},transition)
        }
        if (i>=0 && !matches(doc.runs[run])) return render({...s,mode:target,run:i},transition)
      }
      render({...s,mode:target,origin:null},transition)
    })
    const focus=handle((point,where,instant)=>{
      const previous=s.context.selection.point
      const selection=inspect(context.plan,{round:previous.round,tile:previous.tile,...point})
      const sameCore=selection.point.core===previous.core
      if (mode==='blocks' && sameCore) {
        if (where==='core') return
        pinnedTime=undefined
        return view.jump(selection,where,instant)
      }
      const next={...s,context:{...context,selection}}
      if (mode==='detail') {
        save()
        return render(next,{sync:snapshot(previous),drill:true})
      }
      const panels=clock()
      const keep=instant!=null?{...panels,time:instant,overview:false}:where==='core'?panels:null
      render(next,{where,saved:keep,panels,position:true})
    })
    let lastPublished=-Infinity
    function visit(selection,playing) {
      const position=s.context.selection.point
      if (Object.keys(position).some(key=>position[key]!==selection.point[key])) {
        s.context={...s.context,selection}
        zoom.visit(s.context)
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
      const next=prepare(doc,s.model,config)
      save()
      const id=next.plan.choice.id
      const panels=memory.configure(id,config)
      const point=memory.route(id)?.point
      if (point) next.selection=inspect(next.plan,point)
      render({...s,config,context:next,mode:'blocks',origin:null},{panels})
    }
    const compare=handle((config,sourcePlan,same)=>{
      save()
      if (sourcePlan.matmul && same) {
        memory.configure(sourcePlan.choice.id,config)
        const {point}=s.context.selection
        const next=prepare(doc,s.model,config,point)
        const panels=clock()
        if (sourcePlan.directToUb && !panels.overview) {
          // Changing the scratch budget can move this row to a different UB cut.
          const task=next.plan.task(point.core,point.round)
          const row=Math.floor(point.out/next.plan.p.n)-task.m.start
          const tile=point.tile<next.plan.r.depth?point.tile:
            next.plan.r.depth+Math.floor(row%task.half/task.limit)
          next.selection=inspect(next.plan,{...point,tile})
          render({...s,config,context:next},{position:true,panels,sync:{...snapshot(point),changed:true}})
          return
        }
        const sameSchedule=context.plan.r.ubCalcM===next.plan.r.ubCalcM &&
          !context.plan.r.program && !next.plan.r.program
        render({...s,config,context:next},{position:true,panels,
          saved:panels.overview || sameSchedule?{...panels,legend:{open:panels.legend?.open}}:undefined})
        return
      }
      let spot=memory.route(sourcePlan.choice.id)?.point
      if (!spot && same) {
        const {point,local}=s.context.selection
        spot=locate(sourcePlan,point.out,local.count?local.first:undefined)
      }
      const next=prepare(doc,s.model,config,spot)
      render({...s,config,context:next})
    })
    // Host, round-wide barriers and final commits can execute outside
    // the selected tile. Keep the drill address until playback moves.
    let pinnedTime
    function pinned(time,playing) {
      if (playing || time!==pinnedTime) pinnedTime=undefined
      if (pinnedTime!=null) return context.selection
    }
    const actions={open,pinned,drill:()=>open('detail'),selectRun,focus,visit,change,compare,remembered:id=>memory.route(id)?.config,
      chooseStep,replayOne,replayCuts,replayRound,pause}
    s.projection=null
    if (mode==='blocks') {
      next=schedule(context.plan,context.selection)
      const {point}=context.selection
      if (options.sync) {
        const last=memory.route(context.plan.choice.id)?.point
        const sameTile=last && ['core','round','tile'].every(key=>last[key]===point[key])
        landing=resolveSync(next,options.sync,{point,saved:sameTile?saved:null})
        pinnedTime=landing.time
      } else if (!saved && (point.round || point.tile || options.position))
        initial=next.seekPoint(point,options.where)
      view=createBlockView(next,context,actions,options.where==='core')
    } else {
      setText(byId('flow-title'),chip(doc)+' 硬件数据流')
      const detail=mode==='detail'
      s.projection=detail?probe(context.plan,context.selection):null
      next=detail?compile(s.projection.record):compile(doc,run,sample)
      const selectTarget=detail?(out,lane)=>{
        const old=s.context.selection.point
        if (s.projection.local || context.plan.segmented && lane>0) return
        if (out===old.out) return
        save()
        s.context={...s.context,selection:inspect(s.context.plan,{...old,out})}
        restoreProjection(memory.restore(s))
        s.projection.record.focus=lane
        locateControls(s,focus,open)
        publish(s)
      }:null
      const lane=detail && !context.plan.segmented && !s.projection?.local?undefined:options.lane??saved?.lane
      view=createView(next,chooseStep,lane,selectRun,replayOne,selectTarget,detail?context:null,zoom.track)
    }
    if (mode!=='blocks' && options.sync)
      landing=resolveSync(next,options.sync,{point:context?.selection.point,lane:view.lane(),drill:options.drill})
    setMode(s)
    controls(s,actions)
    zoom.bind(s,actions)
    clearTimeout(linkTimer)
    // Carry edits through detail ↔ examples without counting the automatic seek.
    const changed=mode!=='blocks' && current?.mode!=='blocks' && options.sync?.changed
    const route=mode==='examples'?next.dispatch.choices[next.dispatch.selected].id:context.plan.choice.id
    install(next,view,{...options,saved,initial,landing,changed,
      source:{id:s.id,route,point:()=>s.context?.selection.point}})
    zoom.transition(current,s)
    current=s
    publish(s)
  }
  function enter(source,params) {
    save()
    const {doc,model,report}=source
    let options
    try {
      options=entryOptions(source,params,current?.mode)
    } catch (error) {
      report(error)
      options=entryOptions(source,undefined,current?.mode)
    }
    const {config,point}=options
    const session={...source,...options}
    if (model) {
      try { session.context=prepare(doc,model,config,point) }
      catch (error) {
        session.config=preset(model)
        try { session.context=prepare(doc,model,session.config) }
        catch { session.model=null; session.mode='examples'; session.origin=null }
        report(error)
      }
    }
    if (session.context && session.origin==='block') return simtWindow(session,true)
    render(session)
  }
  function exportRecord() {
    if (current.mode==='examples') return current.doc
    if (current.mode==='detail') return current.projection.record
    return probe(current.context.plan,current.context.selection).record
  }
  return {enter,pause,exportRecord}
}
