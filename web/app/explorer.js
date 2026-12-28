import {byId,setText} from './controls.js'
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
  if (document.body.dataset.mode!==mode) {
    byId('debug-panel').hidden=true
    byId('debug-toggle').setAttribute('aria-expanded','false')
  }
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
  const {model,mode}=session
  if (!model) return
  const {focus,open,change,pause}=actions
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
  if (mode!=='blocks') elementRoutes(session,open)
}

// One session per open operator. The detail and block views hold separate
// playheads but share their plan, actual output offset and synthetic data.
export function explorer({install,clock,pause,chooseStep,replayOne,replayCuts,replayRound}) {
  let current,linkTimer
  function render(s,options={}) {
    const {mode,doc,run,sample,context}=s
    const saved=options.values?null:options.saved??s.clocks[mode]
    let next,view,initial
    const handle=fn=>(...args)=>{
      try { return fn(...args) }
      catch (error) { s.report(error) }
    }
    const open=handle((next,values=false)=>{
      s.clocks[mode]=clock()
      if (mode==='blocks' && next==='examples') {
        const selected=context.plan.choice.id
        const matches=r=>(r.windows?.[sample]?.dispatch??r.dispatch)?.selected===selected
        const i=doc.runs.findIndex(matches)
        if (i>=0 && !matches(doc.runs[run])) return s.selectRun(i)
      }
      render({...s,mode:next},{values})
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
    const compare=handle((config,sourcePlan,same)=>{
      if (!same) return change(config)
      const {point,local}=s.context.selection
      const spot=locate(sourcePlan,point.out,local.count?local.first:undefined)
      const next=prepare(doc,s.model,config,spot)
      render({...s,config,context:next,clocks:{}},{top:true})
    })
    const actions={open,focus,visit,change,compare,chooseStep,replayOne,replayCuts,replayRound,pause}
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
      if (detail && options.values) {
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
        s.context={...s.context,selection:inspect(s.context.plan,{...old,out})}
        s.projection.record.focus=lane
        locateControls(s,focus,open)
        publish(s)
      }:null
      view=createView(next,chooseStep,detail?undefined:options.lane??saved?.lane,s.selectRun,replayOne,selectTarget,detail?context:null)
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
