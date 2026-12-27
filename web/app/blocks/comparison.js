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
  balanced:'M3 4h22v20H3zM10 4v20m8-20v20'
}
function symbol(plan) {
  const el=node('span','route-icon')
  const d=drawings[plan.r.split]??drawings.balanced
  el.innerHTML='<svg viewBox="0 0 28 28" aria-hidden="true"><path d="'+d+'"/></svg>'
  return el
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
    const button=node('button','route')
    const {name,id}=route.choice
    button.dataset.route=id
    button.setAttribute('aria-pressed',String(current))
    const heading=node('span','route-name',name)
    const rank=card.showRank?' · '+route.p.rank+'D':''
    heading.append(node('small','route-type',(card.label??route.choice.method)+rank))
    const money=node('span','route-cost',bytes(route.traffic.total))
    const note=!same?'另一样例 · '+scale(route.p):!compare?scale(route.p):
      base===route?'基准':saving(route,base)
    money.append(node('small',!same?'different':'saving',note))
    const detail=node('span','route-detail',card.text??route.r.summary)
    button.append(symbol(route),heading,detail,money)
    if (current) {
      progress=node('i','route-progress')
      button.append(progress)
    }
    button.title=[shape(route.p)+' · '+route.p.type+(route.p.rank?' · '+route.p.rank+'D':''),
      route.r.summary,'逻辑读 '+integer(route.traffic.reads)+' B · 写 '+integer(route.traffic.writes)+' B',
      !same?'当前输入无法命中，切换时载入代表样例。此卡总量不参与本次对比。':
      current?'当前路径':'保持目标映射和输出位置，重新执行 Host 选路。'].join('\n')
    button.onclick=()=>{if (!current) change(config,route,same)}
    cards.append(button)
  }
  const title=node('strong','budget-label','全程逻辑读写')
  title.title='图例与详情中可查看各核读写明细。统计所有核访问 GM 的有效字节数，不代表实际耗时。'
  const text=node('span','budget-text')
  if (compare) {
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
