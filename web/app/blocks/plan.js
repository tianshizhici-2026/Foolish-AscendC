import {simtPlan} from './simt.js'
import {attentionPlan} from './attention.js'
import {dispatchFor, matchingChoice} from '../dispatch.js'
import {align,balanced,div,gcd,mapping,part,patterns,whole} from './regions.js'
import {traffic} from './traffic.js'
import {compileProgram} from './program.js'
import {linalgPlan} from './linalg.js'
import {matmulPlan} from './matmul.js'
import {segmentedPlan} from './segmented.js'
import {loopPolicy} from './loop.js'

const maxElements=2147483647
export const limits={e:[1,67108864],n:[1,67108864],c:[1,1048576],cores:[1,128],ub:[32,1024],tile:[0,65536]}
const names={e:'输入行数',n:'输出行数',c:'列数',cores:'AIV 数',ub:'UB 容量',tile:'实验 Tile'}
function ensure(ok,reason) { if (!ok) throw Error(reason) }

function portsFor(model) {
  const declared=model.ports
  ensure(Array.isArray(declared) && declared.length>=1 && declared.length<=(model.axis==='attention'?12:8),'请声明有效的 GM 端口数量')
  const result=Object.create(null)
  for (const [key,name,prop,tone,axes,bytes] of declared) {
    ensure(/^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(key) && !result[key],'张量端口无效或重复')
    ensure(typeof name==='string' && name.length>0 && name.length<=18,'端口名称应为 1 到 18 个字符')
    ensure(['input','output','indices'].includes(prop) || ['matmul','linalg','attention'].includes(model.axis) && prop==='workspace','张量缺少区间映射')
    ensure(['slate','violet','gold','cyan','mint','rose'].includes(tone),'请使用预设张量颜色')
    result[key]={key,name,prop,tone,axes}
    if (model.axis==='matmul') result[key].bytes=bytes
  }
  ensure(Object.values(result).some(t=>t.prop==='output'),'缺少输出端口')
  return result
}

export function preset(model,i) {
  const data={...model.defaults}
  const entry=model.presets[i??model.defaultPreset??0]
  for (const k of Object.keys(data)) if (entry?.[k]!=null) data[k]=entry[k]
  if (model.axis==='linear') data.n=data.e
  return data
}
export function versionIssue(v,p) {
  if (v.rank && p.rank!==v.rank) return `需要 ${v.rank} 维索引`
  if (v.type && p.type!==v.type) return `仅支持 ${v.type}`
  if (!v.allowSelf && p.self) return '不支持 include_self'
  return ''
}
function parameters(model,raw) {
  ensure(model.schema==='ascendc-blocks/1','数据块描述版本不匹配')
  const p={...model.defaults,...raw}
  if (model.axis==='linear') Object.assign(p,{n:p.e,c:1,rank:0,self:false})
  else ensure([1,2].includes(p.rank),'索引维度应为 1 或 2')
  for (const [key,[min,max]] of Object.entries(limits))
    ensure(Number.isSafeInteger(p[key]) && p[key]>=min && p[key]<=max,`${names[key]}需要 ${min} 至 ${max} 之间的整数`)
  const version=model.versions.find(v=>v.id===p.version)
  ensure(version,'未找到版本')
  ensure(Object.hasOwn(model.types,p.type) && Object.hasOwn(patterns,p.pattern),'数据类型或索引分布无效')
  const reason=versionIssue(version,p)
  ensure(!reason,version.name+reason)
  const input=p.e*p.c,output=p.n*p.c, bytes=model.types[p.type]
  ensure(input<=maxElements && output<=maxElements,'当前模型的单张量上限为 2,147,483,647 项，请减小行数或列数')
  const usable=p.ub*1024-version.reserve
  return {...p,versionInfo:version,bytes,input,output,usable,alignment:model.alignment/bytes,ports:portsFor(model)}
}

// [name, tone, length key, bytes/entry, repetitions, precision filter, slot].
// Each TBuf is independently aligned. Compact rows allocate padded channels.
function geometry(model,p,rule,chunk) {
  const tile=p.tile || rule.tile
  const stride=rule.vectorWidth ? align(p.c,rule.vectorWidth) : p.c
  const lens={chunk,tile,output:p.output,stride,matrix:chunk*stride}
  const parts=[]
  for (const [name,color,key,size,count=1,condition,slot] of rule.buffers) {
    if (condition==='half' && p.bytes!==2) continue
    const bytes=align(lens[key]*(size==='value'?p.bytes:size),model.alignment)*count
    ensure(Number.isSafeInteger(bytes),'缓冲区容量超出展示范围')
    if (bytes) parts.push({name,color,bytes,slot})
  }
  return {parts,used:parts.reduce((total,b)=>total+b.bytes,0),stride,tile}
}
function candidate(model,p,rule) {
  const {input,output,alignment,cores,usable}=p
  const size=n=>geometry(model,p,rule,n)
  const tile=p.tile || rule.tile
  const blocksForOutput=Math.min(cores,div(output,alignment))
  let blocks,chunk,tasks,capacity=0,fixed=0,required
  // Retain the values used to make the decision. The front end replays
  // these intermediates instead of trying to reverse-engineer the result.
  const sizing={probes:[]}
  if (rule.split==='balanced') {
    blocks=Math.min(cores,input)
    chunk=div(input,blocks)
    tasks=blocks
    Object.assign(sizing,{quotient:Math.floor(input/blocks),remainder:input%blocks})
  } else if (rule.split==='partial') {
    blocks=Math.min(cores,div(input,tile))
    chunk=div(input,blocks)
    tasks=blocks
    sizing.inputTiles=div(input,tile)
  } else if (rule.split==='rows') {
    const gran=model.alignment/gcd(p.c*p.bytes,model.alignment)
    const groups=div(p.n,gran)
    let low=0, high=div(groups,Math.min(groups,cores))
    Object.assign(sizing,{gran,groups,desired:high*gran})
    while (low<high) {
      const mid=div(low+high,2)
      const amount=Math.min(p.n,mid*gran)
      const need=size(amount).used
      const probe={amount,need,pass:need<=usable,low:low*gran,high:Math.min(p.n,high*gran)}
      if (need<=usable) low=mid
      else high=mid-1
      sizing.probes.push({...probe,nextLow:Math.min(p.n,low*gran),nextHigh:Math.min(p.n,high*gran)})
    }
    chunk=Math.min(p.n,low*gran)
    required=size(chunk || Math.min(p.n,gran)).used
    tasks=chunk ? div(p.n,chunk) : 0
    blocks=Math.min(cores,tasks)
  } else {
    blocks=blocksForOutput
    chunk=align(div(output,blocks),alignment)
    Object.assign(sizing,{groups:div(output,alignment),raw:div(output,blocks),desired:chunk})
    if (rule.split==='sweep') {
      fixed=size(0).used
      const one=size(alignment).used-fixed
      capacity=Math.max(0,Math.floor((usable-fixed)/one))*alignment
      sizing.perGroup=one
      sizing.probes.push({amount:chunk,need:size(chunk).used,pass:chunk<=capacity})
      chunk=Math.min(chunk,capacity)
    }
    tasks=chunk ? div(output,chunk) : 0
  }
  const allocation=size(chunk)
  if (rule.split==='sweep' || rule.split==='rows')
    sizing.probes.push({amount:chunk,need:allocation.used,pass:allocation.used<=usable,final:true})
  sizing.fixed=size(0).used
  return {...rule,...allocation,blocks,chunk,tasks,capacity,fixed,sizing,required:required??allocation.used}
}

function resolveRules(doc,model,p) {
  const policy=doc.hostPolicies[p.version]
  ensure(policy?.length,'所选路径缺少 Host 策略')
  const facts={input:p.input,rows:p.n,output:p.output,outputBytes:p.output*p.bytes,
    rank:p.rank,usable:p.usable,includeSelf:p.self,n:p.input,blocks:Math.min(p.cores,p.input)}
  facts.r=p.input%facts.blocks
  const candidates=new Map()
  for (const item of policy) {
    const def=model.strategies[item.id]
    ensure(def,'缺少块级调度模板')
    const rule={...model.strategies[def.reuse],...def}
    ensure(!p.tile || p.tile%rule.multiple===0,`当前版本的实验 Tile 需为 ${rule.multiple} 的倍数`)
    const result=candidate(model,p,rule)
    if (rule.fact) facts[rule.fact]=result.required
    if (rule.split==='sweep') Object.assign(facts,{fixed:result.fixed,capacity:result.capacity})
    candidates.set(item.id,result)
  }
  const selected=matchingChoice(policy,facts)
  ensure(selected,'所有策略均未通过。请减小实验 Tile 或提高模拟 UB 容量')
  const rule=candidates.get(selected.id)
  ensure(rule.chunk && rule.used<=p.usable,'当前块的缓冲区无法放入 UB，请减小 Tile')
  const key=rule.keys?.[Object.keys(model.types).indexOf(p.type)]
  return {facts,choice:selected,rule,key}
}

function host(doc,model,p,selection) {
  const {choice,facts,key,rule}=selection
  const {chunk,blocks,tile,unit,used,split}=rule
  const feeds=Object.values(p.ports).filter(t=>t.prop==='input')
  const base=Object.values(p.ports).find(t=>t.prop==='output')
  const inputs=p.rank ? [[feeds[0].name,`${p.e} × ${p.c}`],[base.name,`${p.n} × ${p.c}`],['类型',`${p.type} · ${p.rank}D`]] :
    [['元素数',p.input],['类型',p.type],['输入',feeds.map(t=>t.name).join('、').slice(0,40)||'无']]
  const resources=[['可用核',p.cores],['UB / 核',p.ub+' KiB'],['预留',p.versionInfo.reserve/1024+' KiB']]
  const field=key=>model.host?.fields?.find(([,prop])=>prop===key)?.[0]??key
  const partition=split==='balanced'?['P · 商 / 余数',`${Math.floor(p.input/blocks)} / ${p.input%blocks}`]:
    ['P · '+field('chunk'),`${chunk} ${unit}`]
  const fields=[partition,['T · '+field('tile'),`${tile} ${rule.program.unit}`]]
  const spec={policy:p.version,selected:choice.id,facts,inputs,resources,emit:{blocks,key,fields},
    resourceNote:`每核 ${p.ub*1024} B，预留 ${p.versionInfo.reserve} B，可用 ${p.usable} B。本路径占用 ${used} B，各缓冲区独立对齐。`,
    note:[p.tile?'实验 Tile':'',choice.name,rule.summary].filter(Boolean).join(' · ')}
  const d=dispatchFor({hostPolicies:doc.hostPolicies,runs:[]},{dispatch:spec},null,Math.min(blocks,3),0)
  d.spec=spec
  d.choices.forEach((item,i)=>{
    if (i!==d.selected) item.example=model.presets.findIndex(ex=>ex.route===item.id)
  })
  return d
}

export function planBlocks(doc,model,raw) {
  if (model.axis==='simt') return simtPlan(doc,model,raw,portsFor(model))
  if (model.axis==='attention') return attentionPlan(doc,model,raw,portsFor(model))
  if (model.axis==='linalg') return linalgPlan(doc,model,raw,portsFor(model))
  if (model.axis==='matmul') return matmulPlan(doc,model,raw,portsFor(model))
  if (model.axis==='segmented') return segmentedPlan(doc,model,raw,portsFor(model))
  const p=parameters(model,raw)
  const selection=resolveRules(doc,model,p)
  const {rule:r,choice,key}=selection
  const {split,chunk,blocks,tasks,tile}=r
  const byInput=split==='partial' || split==='balanced'
  const byRow=split==='rows'
  const length=byInput?p.input:byRow?p.n:p.output
  const ownedWidth=align(div(p.output,blocks),p.alignment)
  const taskSpan=id=>{
    const region=split==='balanced' ? balanced(length,blocks,id) : part(length,id,chunk)
    return byRow ? part(p.output,id,chunk*p.c) : region
  }
  const task=(core,round=0)=>{
    const index=round*blocks+core
    if (index>=tasks) return null
    const range=taskSpan(index)
    const input=byInput ? range : whole(p.input)
    const output=split==='partial' ? whole(p.output) : range
    const iterations=byRow ? p.e : split==='scan' ? range.size : input.size
    return {core,round,index,range,input,output,iterations,tiles:div(iterations,tile),
      owned:split==='partial'?part(p.output,core,ownedWidth):output}
  }
  const lanes=Array.from({length:blocks},(_,id)=>{
    const rounds=Math.max(0,div(tasks-id,blocks))
    const first=task(id)
    const last=rounds ? task(id,rounds-1) : null
    const elements=last ? (rounds-1)*first.range.size+last.range.size : 0
    return {id,rounds,first,last,elements,cycles:(rounds-1)*(first?.tiles??0)+(last?.tiles??0)}
  })
  // An experimental tiny Tile can leave a final atomic worker with no input.
  // It still participates in both barriers, but has no inspectable tile.
  const plan={doc,model,p,r,key,choice,lanes,task,taskSpan,byInput,byRow,
    dispatch:host(doc,model,p,selection),map:mapping(p),activeCores:lanes.filter(l=>l.cycles>0).length,
    experimental:!!p.tile || p.ub!==model.defaults.ub}
  plan.program=compileProgram(plan)
  plan.loop=loopPolicy(plan)
  p.primary=plan.loop.output
  plan.traffic=traffic(plan)
  return plan
}
