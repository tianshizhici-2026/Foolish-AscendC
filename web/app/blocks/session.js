import {preset} from './plan.js'
import {compareVersions} from './settings.js'
import {inspect,locate} from './window.js'

const pointKeys=['core','round','tile','out']
const numeric=/^\d+$/
// A public case number can outlive the position of a preset in the list.
const caseNumber=(entry,i)=>entry.case??i+1
const positionKey=k=>k==='tile'?'block':k
const reserved=new Set(['B','N2','G','S1','S2','D','batch','order','rhs','forDet','sharedLu','sharedRhs','transpose','m','k','baseM','baseN','baseK','op','mode','run','sample','case','h','degrees','e','n','c','type','rank','cores','ub',
  'pattern','self','broadcast','tile','version','core','round','block','out'])

export function readLink(model,params) {
  if (!model) return {mode:'examples'}
  const legacy=params?.has('run') || params?.has('sample')
  const mode=params?.get('mode')==='element'?'examples':['examples','detail','blocks'].includes(params?.get('mode')) ?
    params.get('mode') : legacy?'examples':'blocks'
  const id=params?.get('case')
  const index=numeric.test(id)?model.presets.findIndex((entry,i)=>caseNumber(entry,i)===Number(id)):undefined
  const version=params?.get('version')
  if (index===-1 || (version && !model.versions.some(v=>v.id===version)))
    return {config:preset(model),mode,point:{}}
  const custom=Object.keys(model.defaults).some(k=>params?.has(k))
  const config=custom && index==null ? {...model.defaults} : preset(model,index)
  for (const [k,v] of Object.entries(model.defaults)) {
    if (!params?.has(k)) continue
    const raw=params.get(k)
    if (typeof v==='number' && numeric.test(raw)) config[k]=Number(raw)
    else if (typeof v==='boolean' && ['0','1'].includes(raw)) config[k]=raw==='1'
    else if (typeof v==='string') config[k]=raw
    else throw Error('链接包含无效参数 '+k)
  }
  const point={}
  for (const k of pointKeys) {
    const raw=params?.get(positionKey(k))
    if (numeric.test(raw)) point[k]=Number(raw)
  }
  return {config,mode,point}
}
export function matchPreset(model,config) {
  return model.presets.findIndex((_,i)=>{
    const example=preset(model,i)
    return Object.keys(model.defaults).every(k=>example[k]===config[k])
  })
}
export function writeLink(href,session) {
  const {config,model,id,doc,run,sample,context}=session
  const mode=session.origin==='block'?'detail':session.mode
  const url=new URL(href)
  const q=url.searchParams
  for (const key of reserved) q.delete(key)
  if (id.startsWith('local:')) return url
  q.set('op',id)
  if (mode==='examples') {
    q.set('run',String(run))
    if (doc.samples) q.set('sample',String(sample))
  } else {
    q.set('mode',mode)
    const example=matchPreset(model,config)
    if (example>=0) q.set('case',String(caseNumber(model.presets[example],example)))
    else for (const [k,def] of Object.entries(model.defaults)) {
      if (config[k]!==def) q.set(k,typeof def==='boolean'?String(+config[k]):String(config[k]))
    }
    for (const k of pointKeys) {
      const v=context.selection.point[k]
      if (v || k==='out') q.set(positionKey(k),String(v))
    }
  }
  return url
}

export function prepare(doc,model,config,point) {
  const comparison=compareVersions(doc,model,config)
  const {plan}=comparison
  // A link carrying only an address seeks its owner, including a tail tile.
  const requested=point?.out!=null && point?.core==null && point?.tile==null && point?.round==null ?
    locate(plan,point.out) : point
  return {...comparison,selection:inspect(plan,requested)}
}
