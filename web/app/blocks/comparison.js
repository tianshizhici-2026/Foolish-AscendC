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
export function routeChoices({plan,strategies}) {
  const {model,doc}=plan
  const options=new Map()
  for (const {id} of model.versions) {
    for (const rule of doc.hostPolicies[id]) {
      if (options.has(rule.id)) continue
      const card=model.strategies[rule.id].card??{}
      let target=strategies.find(x=>x.plan===plan && plan.choice.id===rule.id)
        ??strategies.find(x=>x.plan.choice.id===rule.id)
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
function routeCard(id,split,name,subtitle,detail,amount,note,current,different=false) {
  const button=node('button','route')
  button.dataset.route=id
  button.setAttribute('aria-pressed',String(current))
  const heading=node('span','route-name',name)
  heading.append(node('small','route-type',subtitle))
  const money=node('span','route-cost',amount)
  money.append(node('small',different?'different':'saving',note))
  button.append(symbol(split),heading,node('span','route-detail',detail),money)
  return button
}

// Examples select complete traces. A projected window stays attached to
// its block plan and never substitutes a differently shaped sample.
export function elementRoutes(session,open) {
  const {model,mode,doc,run,sample,selectRun,projection,context}=session
  const cards=byId('routes')
  cards.replaceChildren()
  if (mode==='detail') {
    const {plan,selection}=context
    const {p,r,choice}=plan
    const card=model.strategies[choice.id].card
    const current=routeCard(choice.id,r.split,choice.name,card.label,card.text,shape(p),r.blocks+' 核',true)
    current.title='返回当前数据块'
    current.onclick=()=>open('blocks')
    const info=node('div','projection')
    const {core,round,tile}=selection.point
    const origin=node('strong','',`AIV ${core}  ·  第 ${round+1} 轮  ·  T${String(tile+1).padStart(2,'0')}`)
    const back=node('button','','返回数据块 ↗')
    back.onclick=current.onclick
    const detail=projection.hint.replace(projection.summary+'。','')
    info.append(origin,node('span','saving',projection.summary),back,node('span','route-detail',detail))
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
    const size=model.axis==='segmented'?`N ${facts.n} · H ${facts.h} · C ${facts.c}`:indexed?spec.inputs[0][1].split(' FP')[0].replaceAll(' ',''):facts.n+' 项'
    const note=indexed?emit.blocks+' 核'+(facts.includeSelf?' · 含 self':''):entry.cores.map(c=>c.banks[0].size).join(' + ')+' 项'
    const button=routeCard(id,split,name,subtitle,card.text,size,note,i===run,i!==run)
    button.dataset.run=i
    button.title=entry.hint
    button.onclick=()=>{if (i!==run) selectRun(i)}
    cards.append(button)
  }
}

function saving(plan,base) {
  const a=plan.traffic.total,b=base.traffic.total
  return a===b?'读写量相同':a<b?'省 '+percent(b-a,b):'多 '+percent(a-b,b)
}
const scale=p=>p.rank?p.e+'×'+p.c:integer(p.input)+' 项'
const cost=plan=>plan.choice.name+' '+bytes(plan.traffic.total)

export function bindComparison(timeline,context,change) {
  const {plan}=context
  const {traffic}=plan
  const choices=routeChoices(context)
  // Compare distinct routes in card order, independent of the active card.
  const comparable=choices.filter(item=>item.same)
  const base=comparable[0].plan
  const compare=comparable.length>1
  const cards=byId('routes'),strip=byId('work-compare')
  cards.replaceChildren()
  let progress
  for (const {plan:route,config,same,card} of choices) {
    const current=route===plan
    const {name,id}=route.choice
    const rank=card.showRank?' · '+route.p.rank+'D':''
    const note=route.segmented?
      `E ${integer(route.p.e)} · ${Object.values(route.p.ports).filter(t=>t.prop==='input').slice(0,1).map(t=>t.name+' '+bytes(route.traffic.volumes[t.key])).join('')}`:
      !same?'另一样例 · '+scale(route.p):!compare?scale(route.p):
      base===route?'基准':saving(route,base)
    const button=routeCard(id,route.r.split,name,(card.label??route.choice.method)+rank,
      card.text??route.r.summary,bytes(route.traffic.total),note,current,!same)
    if (current) {
      progress=node('i','route-progress')
      button.append(progress)
    }
    button.title=[shape(route.p)+' · '+route.p.type+(route.p.rank?' · '+route.p.rank+'D':''),
      route.r.summary,'逻辑读 '+integer(route.traffic.reads)+' B · 写 '+integer(route.traffic.writes)+' B',
      route.segmented?'各卡为独立工况，悬停查看有效载荷。':!same?'当前输入无法命中，切换时载入代表样例。此卡总量不参与本次对比。':
      current?'当前路径':'保持目标映射和输出位置，重新执行 Host 选路。'].join('\n')
    button.onclick=()=>{if (!current) change(config,route,same)}
    cards.append(button)
  }
  const title=node('strong','budget-label','全程逻辑读写')
  title.title='图例与详情中可查看各核读写明细。统计所有核访问 GM 的有效字节数，不代表实际耗时。'
  const text=node('span','budget-text')
  if (plan.segmented) {
    const {p,r}=plan
    const score=Object.values(p.ports).find(t=>t.prop==='input')
    const extra=traffic.volumes[score.key]-BigInt(score.count*score.size)
    text.append('读 '+bytes(traffic.reads)+' + 写 '+bytes(traffic.writes)+' = '+bytes(traffic.total),
      node('strong','saving',extra?score.name+' 重读 +'+bytes(extra):score.name+' 只读一遍'))
  } else if (compare) {
    const target=plan===base?comparable[1].plan:plan
    text.append(cost(base)+' → '+cost(target),node('strong','saving',saving(target,base)))
  } else {
    text.append(plan.choice.name+' · '+scale(plan.p)+' · 读 '+bytes(traffic.reads)+' + 写 '+bytes(traffic.writes)+' = '+bytes(traffic.total))
  }
  const bar=node('span','budget-meter'),fill=node('i',''),spent=node('span','budget-spent')
  bar.append(fill)
  strip.replaceChildren(title,text,bar,spent)
  // Same-budget writeback counts remain available in the inspector.
  const tracks=comparable.map(({plan:item})=>{
    const work=item===plan?timeline.work:schedule(item,inspect(item)).work
    const title=item.choice.name+(item.p.rank?' · '+item.p.rank+'D':'')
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
      progress.style.transform=fill.style.transform='scaleX('+Math.min(1,ratio)+')'
      setText(spent,'已读写 '+bytes(amount)+' · '+percent(amount,traffic.total))
      last={amount,tracks:tracks.map(fn=>fn(frame.time,amount))}
    }
    frame.comparison=last
  }
}
