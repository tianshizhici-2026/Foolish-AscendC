import {directNote} from './matmul.js'
import {sameConfig} from '../view-memory.js'
import {routeLabel} from '../copy.js'
import {byId,setText} from '../controls.js'
import {planBlocks,preset} from './plan.js'
import {schedule} from './schedule.js'
import {inspect} from './window.js'
import {bytes,integer,percent,shape} from './format.js'

function node(tag,cls,label) {
  const el=document.createElement(tag)
  el.className=cls
  if (label) el.textContent=label
  return el
}

// Prefer the current mapping, including explicitly equivalent index layouts.
// A preset is only a proposal. Host must actually select the advertised path.
export function routeChoices({plan,strategies},remembered) {
  const {model,doc}=plan
  const options=new Map()
  for (const {id,policy} of model.versions) {
    for (const rule of doc.hostPolicies[policy??id]) {
      if (options.has(rule.id)) continue
      const card=model.strategies[rule.id].card??{}
      let target=strategies.find(x=>x.plan===plan && plan.choice.id===rule.id)
        ??strategies.find(x=>x.plan.choice.id===rule.id)
      // Show the traffic for the input that clicking the tab will restore.
      // A saved custom shape must not enter the same-input comparison.
      const config=plan.matmul || rule.id===plan.choice.id?null:remembered?.(rule.id)
      if (config && (!target || !sameConfig(config,target.config))) {
        options.set(rule.id,{plan:planBlocks(doc,model,config),config,same:false,card,restored:true})
        continue
      }
      const same=!!target
      if (!target) {
        const cases=model.presets.map((entry,i)=>({entry,i})).filter(x=>x.entry.route===rule.id)
        cases.sort((a,b)=>Number(!!b.entry.featured)-Number(!!a.entry.featured))
        for (const {i} of cases) {
          const config=preset(model,i)
          try {
            const sample=planBlocks(doc,model,config)
            if (sample.choice.id!==rule.id) continue
            target={plan:sample,config}
            break
          } catch { /* A different version or UB budget may be required. */ }
        }
      }
      if (target) options.set(rule.id,{...target,same,card})
    }
  }
  return [...options.values()].sort((a,b)=>(a.card.order??Infinity)-(b.card.order??Infinity))
}

const drawings={
  scan:'M4 6h20M4 14h20M4 22h20M9 3v22m6-22v22m6-22v22',
  sweep:'M4 5h20M4 11h20M4 17h8m-8 6h8M16 17h9v7h-9z',
  rows:'M3 5h22M3 23h22M3 11h22v6H3zM8 11v6m6-6v6m6-6v6',
  partial:'M4 4v5l10 7 10-7V4M14 4v19m-4-4 4 4 4-4',
  segments:'M4 5h20M4 11h13M4 17h20M4 23h9',
  heads:'M4 4h20v20H4zM11 4v20m6-20v20M4 14h20',
  balanced:'M3 4h22v20H3zM10 4v20m8-20v20'
}
function symbol(split) {
  const el=node('span','route-icon')
  const d=drawings[split]??drawings.balanced
  el.innerHTML='<svg viewBox="0 0 28 28" aria-hidden="true"><path d="'+d+'"/></svg>'
  return el
}
function routeHint(name,card) {
  const source=card.label?.startsWith('Process')?card.label:name
  return card.text?source+' · '+card.text:source
}
function routeTab({id,split,name,amount,note,current,title,label=routeLabel(name)}) {
  const button=node('button','route')
  button.type='button'
  button.dataset.route=id
  button.setAttribute('aria-pressed',String(current))
  button.title=title.filter(Boolean).join('\n')
  button.append(symbol(split),node('span','route-name',label))
  if (amount) button.append(node('span','route-cost',amount))
  if (note) button.append(node('small',note.increase?'route-delta increase':'route-delta',note.text))
  return button
}

// Examples select complete traces. A projected window stays attached to
// its block plan and never substitutes a differently shaped sample.
export function elementRoutes(session,open,selectRun) {
  const {model,mode,doc,run,sample,projection,context}=session
  const cards=byId('routes')
  cards.replaceChildren()
  if (!model || model.axis==='simt') {
    if (doc.runs.length>1) doc.runs.forEach((entry,i)=>{
      const button=routeTab({id:String(i),label:entry.label,current:i===run,title:[entry.label,entry.hint]})
      button.dataset.run=i
      button.onclick=()=>{if (i!==run) selectRun(i)}
      cards.append(button)
    })
    return
  }
  if (mode==='detail') {
    const {plan}=context
    const {p,r,choice}=plan
    const card=model.strategies[choice.id].card
    const current=routeTab({id:choice.id,split:r.split,name:choice.name,current:true,
      title:[routeHint(choice.name,card),choice.name,shape(p)+' · '+r.blocks+' 核','返回当前数据块']})
    current.onclick=()=>open('blocks')
    const info=node('div','projection')
    info.title=projection.hint
    info.append(node('span','',projection.summary))
    cards.append(current,info)
    return
  }
  const indexed=model.axis!=='linear'
  const examples=new Map()
  doc.runs.forEach((entry,i)=>{
    const spec=entry.windows?.[sample]?.dispatch??entry.dispatch
    const strategy=model.strategies[spec?.selected]
    if (!strategy) return
    const key=indexed?spec.selected:i
    if (examples.has(key) && i!==run) return
    examples.set(key,{i,spec,strategy,entry})
  })
  const order=item=>indexed?item.strategy.card.order:item.i
  for (const {i,spec,strategy,entry} of [...examples.values()].sort((a,b)=>order(a)-order(b))) {
    const {card,split}=strategy
    const {facts,emit,selected:id}=spec
    const rule=doc.hostPolicies[spec.policy].find(r=>r.id===id)
    const name=indexed?rule.name:emit.blocks+' 核'
    const rank=card.showRank?' · '+facts.rank+'D':''
    const subtitle=indexed?card.label+rank:rule.name
    const size=model.axis==='attention'?card.label:model.axis==='matmul'?entry.meta:model.axis==='segmented'?`${facts.n}×${facts.h}×${facts.c}`:indexed?spec.inputs[0][1].split(' FP')[0].replaceAll(' ',''):facts.n+' 项'
    const note=model.axis==='attention' || model.matmul?.mix==='1:2'?'1 AIC : 2 AIV':indexed?emit.blocks+(model.axis==='matmul'?' 核对':' 核')+(facts.includeSelf?' · 含 self':''):entry.cores.map(c=>c.banks[0].size).join(' + ')+' 项'
    const button=routeTab({id,split,name,amount:size,current:i===run,
      title:[routeHint(rule.name,card),name+' · '+subtitle,note,entry.hint]})
    button.dataset.run=i
    button.onclick=()=>{if (i!==run) selectRun(i)}
    cards.append(button)
  }
}

// A segmented preset has its own CSR input. Count rereads within that
// plan, never a difference between two independent presets.
function routeNote(route,base,same,restored) {
  const {p,traffic}=route
  if (route.matmul) {
    const {r}=route
    return {note:route.cv?{text:route.directToUb?r.stageNum+' 份暂存 · '+r.ubCalcM+' 行':'激活暂存 '+bytes(r.scratchBytes)}:null,
      hint:route.directToUb?directNote+' · stageNum = '+r.stageNum+' · stageSize = '+r.stageSize+' 项 / '+r.ubCalcM+' 行':`UB ${bytes(r.used)} · ubCalcM ${r.ubCalcM} · 首块 ${route.task(0).loops} 次 · ${r.scratchNote??''}`}
  }
  if (route.segmented) {
    const score=Object.values(p.ports).find(t=>t.prop==='input')
    const extra=traffic.volumes[score.key]-BigInt(score.count*score.size)
    const note=extra>0n && !route.r.perHead?{text:'+'+bytes(extra),increase:true}:null
    const detail=extra>0n?'重读 +'+bytes(extra):'只读一遍'
    return {note,hint:`${score.name} ${bytes(traffic.volumes[score.key])} · ${detail}（独立工况）`}
  }
  if (!same) return {hint:restored?'恢复上次输入，不参与当前输入对比。':'切换时载入代表样例，不参与当前输入对比。'}
  const a=traffic.total,b=base.traffic.total
  if (route===base || a===b) return {}
  const text=a<b?'省'+percent(b-a,b):'多'+percent(a-b,b)
  return {note:{text,increase:a>b},hint:'与 '+base.choice.name+' 相比，逻辑读写量'+text}
}

export function bindComparison(timeline,context,change,remembered) {
  const {plan}=context
  const {traffic}=plan
  const choices=routeChoices(context,remembered)
  // Keep the comparison baseline stable when switching between tabs.
  const comparable=choices.filter(item=>item.same)
  const base=comparable[0].plan
  const cards=byId('routes'),strip=byId('work-compare')
  cards.replaceChildren()
  for (const {plan:route,config,same,card,restored} of choices) {
    const current=route===plan
    const {name,id}=route.choice
    const {note,hint}=routeNote(route,base,same,restored)
    const rank=route.p.rank?' · '+route.p.rank+'D':''
    const button=routeTab({id,split:route.r.split,name,label:route.matmul?card.label:routeLabel(name),current,amount:bytes(route.traffic.total),note,
      title:[routeHint(name,card),name+' · '+(card.label??route.choice.method),shape(route.p)+' · '+route.p.type+rank,
        route.r.summary,'逻辑读 '+integer(route.traffic.reads)+' B · 写 '+integer(route.traffic.writes)+' B',hint]})
    button.onclick=()=>{if (!current) change(config,route,same)}
    cards.append(button)
  }
  const spent=strip.querySelector('.budget-spent'),fill=strip.querySelector('.budget-meter i')
  strip.title=(plan.directToUb?directNote+'\n':plan.cv?'GM Workspace 中转读写 '+bytes(traffic.relay)+'\n':'')+`总数据搬运量，越少通常越快。点击查看数据搬运量对比 · 读 ${bytes(traffic.reads)} + 写 ${bytes(traffic.writes)} = ${bytes(traffic.total)}\n统计所有核访问 GM 的有效字节数，不代表实际耗时。`
  // Same-budget writeback counts remain available in the inspector.
  const tracks=comparable.map(({plan:item})=>{
    const work=item===plan?timeline.work:schedule(item,inspect(item)).work
    const title=routeLabel(item.choice.name)+(item.p.rank?' · '+item.p.rank+'D':'')
    return (time,amount)=>{
      const n=item===plan?work.committed(time):work.atBudget(amount)
      return {title,n,ratio:percent(n,item.p.output),total:item.traffic.total}
    }
  })
  let last
  return frame=>{
    const amount=timeline.work.spent(frame.time)
    if (last?.amount!==amount) {
      const ratio=Number(amount)/Number(traffic.total)
      fill.style.transform='scaleX('+Math.min(1,ratio)+')'
      setText(spent,(plan.directToUb?directNote+'\n':'')+'已搬运 '+bytes(amount)+' · '+percent(amount,traffic.total))
      last={amount,tracks:tracks.map(fn=>fn(frame.time,amount))}
    }
    frame.comparison=last
  }
}
