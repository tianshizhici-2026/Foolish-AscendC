import {byId,picker,setText} from './controls.js'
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
  document.body.dataset.axis=model?.axis??''
  setText(byId('definition'),model?.definition??'')

  byId('replay-round').hidden=!blocks
  byId('modes').hidden=!model
  pressed(byId('mode-blocks'),blocks)
  pressed(byId('mode-element'),!blocks)
  byId('block-options').hidden=!model
  byId('block-tools').hidden=samples
  byId('element-source').hidden=blocks||!model
  if (!model) byId('routes').replaceChildren()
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
  const {model,mode,doc,run,sample}=session
  const {focus,open,change,pause,selectRun}=actions
  picker(byId('paths'),doc.selector ?? '路径',model?null:doc.runs,run,selectRun)
  picker(byId('samples'),doc.sampleLabel ?? '样例',mode==='examples'?doc.samples:null,sample,i=>selectRun(run,i))
  if (!model) return
  byId('mode-element').onclick=()=>{if (mode==='blocks') open('examples')}
  byId('mode-blocks').onclick=()=>{if (mode!=='blocks') open('blocks')}
  for (const btn of byId('element-source').children) {
    const source=btn.dataset.source
    pressed(btn,mode===source)
    btn.onclick=()=>{if (source!==mode) open(source)}
  }
  const hint=byId('example-hint')
  setText(hint,mode==='blocks'?' · '+(model.exampleHint??'看数字演示'):'')
  byId('params-open').onclick=()=>{
    pause()
    openSettings(session,change)
  }
  if (mode!=='examples') locateControls(session,focus,open)
  if (mode!=='blocks') elementRoutes(session,open,selectRun)
}

function readIndex(params,name,items,fallback) {
  const value=params?.get(name)
  return /^\d+$/.test(value) && items?.[+value] ? +value : fallback??0
}

export function explorer({install,clock,restoreProjection,pause,chooseStep,replayOne,replayCuts,replayRound}) {
  let current,linkTimer
  function save() {
    if (current) current.memory.save(current,clock())
  }
  function render(s,options={}) {
    const {mode,doc,run,sample,context,memory}=s
    const saved=options.position?options.saved:memory.restore(s)
    let next,view,initial
    const handle=fn=>(...args)=>{
      try { return fn(...args) }
      catch (error) { s.report(error) }
    }
    const selectRun=handle((index,column=sample)=>{
      save()
      render({...s,mode:'examples',run:index,sample:column})
    })
    const open=handle((target,values=false)=>{
      save()
      // Match the block strategy only on first entry. Thereafter the last
      // element run and column are an independent navigation choice.
      if (mode==='blocks' && target==='examples' && !memory.visitedExamples) {
        const selected=context.plan.choice.id
        const matches=r=>(r.windows?.[sample]?.dispatch??r.dispatch)?.selected===selected
        const i=doc.runs.findIndex(matches)
        if (i>=0 && !matches(doc.runs[run])) return render({...s,mode:target,run:i})
      }
      let nextContext=s.context
      if (target==='blocks') {
        const point=memory.route(context.plan.choice.id)?.point
        if (point) nextContext={...context,selection:inspect(context.plan,point)}
      }
      render({...s,context:nextContext,mode:target},{values})
    })
    const focus=handle((point,where,instant)=>{
      const previous=s.context.selection.point
      const selection=inspect(context.plan,{round:previous.round,tile:previous.tile,...point})
      const sameCore=selection.point.core===previous.core
      if (mode==='blocks' && sameCore) {
        if (where==='core') return
        return view.jump(selection,where,instant)
      }
      const next={...s,context:{...context,selection}}
      if (mode==='detail') {
        save()
        return render(next,{values:true})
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
      render({...s,config,context:next,mode:'blocks'},{panels})
    }
    const compare=handle((config,sourcePlan,same)=>{
      save()
      let spot=memory.route(sourcePlan.choice.id)?.point
      if (!spot && same) {
        const {point,local}=s.context.selection
        spot=locate(sourcePlan,point.out,local.count?local.first:undefined)
      }
      const next=prepare(doc,s.model,config,spot)
      render({...s,config,context:next})
    })
    const actions={open,selectRun,focus,visit,change,compare,remembered:id=>memory.route(id)?.config,
      chooseStep,replayOne,replayCuts,replayRound,pause}
    s.projection=null
    if (mode==='blocks') {
      next=schedule(context.plan,context.selection)
      const {point}=context.selection
      if (!saved && (point.round || point.tile || options.position))
        initial=next.seekPoint(point,options.where)
      view=createBlockView(next,context,actions,options.where==='core')
    } else {
      setText(byId('flow-title'),'Ascend 910B 硬件数据流')
      const detail=mode==='detail'
      s.projection=detail?probe(context.plan,context.selection):null
      next=detail?compile(s.projection.record):compile(doc,run,sample)
      if (detail && !saved && options.values) {
        const {core}=context.selection.point
        const local=next.events.filter(e=>e.core.number===core && !e.via.includes('gm'))
        const math=context.plan.segmented?local.findLast(e=>e.updates[0].dest?.bank.key==='acc'):local.find(e=>e.op===context.plan.model.op &&
          (context.plan.p.rank || e.updates[0].dest.i===next.focus))
        const event=math??local.find(e=>e.op==='check' || e.updates[0].key)??next.events.at(-1)
        initial=event.end
      }
      const selectTarget=detail?(out,lane)=>{
        const old=s.context.selection.point
        if (context.plan.segmented && lane>0) return
        if (out===old.out) return
        save()
        s.context={...s.context,selection:inspect(s.context.plan,{...old,out})}
        restoreProjection(memory.restore(s))
        s.projection.record.focus=lane
        locateControls(s,focus,open)
        publish(s)
      }:null
      view=createView(next,chooseStep,detail?undefined:saved?.lane,selectRun,replayOne,selectTarget,detail?context:null)
    }
    setMode(s)
    controls(s,actions)
    clearTimeout(linkTimer)
    install(next,view,{...options,saved,initial})
    current=s
    publish(s)
  }
  function enter(source,params) {
    save()
    const {doc,model,memory,report}=source
    const last=memory.last
    const run=last?.run??readIndex(params,'run',doc.runs,doc.default)
    const sample=last?.sample??readIndex(params,'sample',doc.samples,doc.defaultSample)
    const session={...source,run,sample,mode:'examples'}
    if (model) {
      try {
        const {mode,config,point}=last?.config?last:readLink(model,params)
        Object.assign(session,{mode,config,context:prepare(doc,model,config,point)})
      } catch (error) {
        const config=preset(model)
        try { Object.assign(session,{mode:'blocks',config,context:prepare(doc,model,config)}) }
        catch { session.model=null }
        report(error)
      }
    }
    render(session)
  }
  function exportRecord() {
    if (current.mode==='examples') return current.doc
    if (current.mode==='detail') return current.projection.record
    return probe(current.context.plan,current.context.selection).record
  }
  return {enter,pause,exportRecord}
}
