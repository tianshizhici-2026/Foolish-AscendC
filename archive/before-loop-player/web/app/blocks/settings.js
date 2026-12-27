import {byId,setText} from '../controls.js'
import {patterns} from './regions.js'
import {limits,planBlocks,versionIssue} from './plan.js'
import {bytes,integer,percent,shape} from './format.js'

export function compareVersions(doc,model,config) {
  const plan=planBlocks(doc,model,config)
  const next=model.versions.find(v=>v.id!==plan.p.version)
  let alternative,reason=''
  if (next) {
    const issue=versionIssue(next,plan.p)
    if (issue) reason=next.name+issue
    else {
      try { alternative=planBlocks(doc,model,{...config,version:next.id}) }
      catch (error) { reason=next.name+' · '+error.message }
    }
  }
  let peer
  const group=model.equivalent
  const here=group?.find(v=>Object.entries(v.fields).every(([k,val])=>plan.p[k]===val))
  const there=here && group.find(v=>v!==here)
  if (there) {
    const target={...config,...there.fields}
    if (!versionIssue(plan.p.versionInfo,target)) {
      try {
        const other=planBlocks(doc,model,target)
        if (plan.map.description===other.map.description && plan.p.input===other.p.input &&
          plan.p.output===other.p.output) peer={...there,plan:other}
      } catch { /* No valid schedule for this representation and UB budget. */ }
    }
  }
  return {plan,alternative,reason,peer}
}

function textBox(tag,content,cls='') {
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=content
  return node
}
function estimate(root,context) {
  const {plan,alternative,reason}=context
  const {p,r,traffic:t}=plan
  const key=plan.key==null?'':`  ·  Key ${plan.key}`
  const badge=plan.experimental?'实验条件':'默认分块规则'
  const header=textBox('div',plan.choice.name+key,'estimate-path')
  header.append(textBox('span',badge))
  const owner=`${r.owner}分区 ${integer(r.tasks)} 个 · 启动 ${r.blocks} 核`
  const split=r.split==='balanced'?`每核 ${Math.floor(p.input/r.blocks)} 项 · 余 ${p.input%r.blocks} 项`:
    `每区至多 ${integer(r.chunk)} ${r.unit}`
  const live=`${split} · Tile ${integer(r.tile)}${r.split==='rows'?' 行号':' 项'}`
  const usage=`每核 UB ${bytes(r.used)} / ${bytes(p.usable)} 可用 · ${percent(r.used,p.usable)}`
  const source=textBox('p',r.source,'estimate-source')
  source.title=r.source
  const title=alternative?'相同输入的逻辑读写':'预计逻辑读写'
  root.replaceChildren(header,textBox('strong',shape(p)),textBox('div',owner),textBox('div',live),
    textBox('div',usage),textBox('p',r.summary),source,textBox('h3',title))
  const list=plan.model.versions.map(v=>plan.p.version===v.id?plan:alternative).filter(Boolean)
  const max=Math.max(...list.map(it=>Number(it.traffic.total)))
  for (const item of list) {
    const stats=item.traffic
    const row=textBox('div',item.p.versionInfo.name+' · '+item.choice.name,'traffic-line')
    row.append(textBox('strong',bytes(stats.total)))
    const bar=textBox('div','','traffic-bar')
    for (const [name,count] of [['read',stats.reads],['write',stats.writes]]) {
      const chunk=textBox('i','',name)
      chunk.style.width=Number(count)/max*100+'%'
      bar.append(chunk)
    }
    const detail=textBox('div',`读 ${bytes(stats.reads)} · 写 ${bytes(stats.writes)}`,'traffic-meta')
    detail.title=`读 ${integer(stats.reads)} B · 写 ${integer(stats.writes)} B`
    root.append(row,bar,detail)
  }
  if (reason) root.append(textBox('p',reason+'，暂无法同输入比较。','params-warning'))
  if (p.rank) {
    const specific=r.split==='partial'?`原子提交 ${bytes(t.atomic)}`:
      r.split==='scan'?`每个输出检查 ${integer(p.e)} 行`:`扫描输入索引 ${integer(r.tasks)} 遍`
    root.append(textBox('p',`本次索引读 ${bytes(t.indices)} · ${specific}`,'traffic-meta'))
  }
}

// The form edits a draft. A cancel leaves the running plan, current focus
// and clock intact. Shape and cost validation run before replacing any view.
export function openSettings(session,apply) {
  const {model,doc,config}=session
  const form=byId('params-form'),dialog=byId('parameters')
  const field=key=>form.elements.namedItem(key)
  const indexed=model.axis==='indexed'
  const message=byId('params-error'),preview=byId('estimate-body')
  form.classList.toggle('linear',!indexed)
  setText(byId('e-label'),indexed?'输入行数 E':'元素数')
  for (const [name,[min,max]] of Object.entries(limits)) {
    const el=field(name)
    el.min=String(min)
    el.max=String(max)
    el.step='1'
  }
  function options(key,list) {
    const el=field(key)
    el.replaceChildren()
    for (const [id,name] of list) el.add(new Option(name,id))
  }
  options('version',model.versions.map(v=>[v.id,v.name]))
  options('type',Object.keys(model.types).map(t=>[t,t]))
  options('pattern',Object.entries(patterns))
  function load(data) {
    for (const key of Object.keys(model.defaults)) {
      if (key==='broadcast') continue
      if (key==='self') field(key).checked=data[key]
      else if (key==='rank' && data.rank===2 && data.broadcast) field(key).value='repeat'
      else field(key).value=key==='tile' && !data[key]?'':String(data[key])
    }
    update()
  }
  function read() {
    const data={}
    for (const [key,value] of Object.entries(model.defaults)) {
      const el=field(key)
      if (key==='broadcast') data[key]=field('rank').value==='repeat'
      else if (key==='rank' && field('rank').value==='repeat') data[key]=2
      else if (!indexed && ['rank','n','c','self','pattern'].includes(key)) data[key]=value
      else if (key==='self') data[key]=el.checked
      else if (key==='tile' && !el.value && !el.validity.badInput) data[key]=0
      else data[key]=typeof value==='number'?(el.value?Number(el.value):NaN):el.value
    }
    if (!indexed) data.n=data.e
    return data
  }
  function update() {
    const data=read()
    const policy=doc.hostPolicies[data.version][0]
    const rule=model.strategies[policy.id]
    const mult=rule.multiple??model.strategies[rule.reuse].multiple
    setText(byId('tile-help'),`Tile 留空或填 0 时自动确定。自设值须为 ${mult} 的倍数。更改 Tile 或 UB 后显示为实验条件。`)
    const go=byId('params-apply')
    try {
      const context=compareVersions(doc,model,data)
      const {plan}=context
      setText(byId('pattern-help'),indexed?plan.map.description+'。i 为输入行号，从 0 开始。':'两路等长输入，按同一偏移切块。')
      estimate(preview,context)
      go.disabled=false
      setText(message,'')
      return data
    } catch (error) {
      preview.replaceChildren(textBox('p',error.message,'params-warning'))
      setText(byId('pattern-help'),'')
      go.disabled=true
      setText(message,error.message)
      return null
    }
  }
  form.oninput=update
  form.onsubmit=event=>{
    event.preventDefault()
    const draft=update()
    if (!draft) return
    try { apply(draft);dialog.close() }
    catch (error) { setText(message,error.message) }
  }
  byId('params-default').onclick=()=>load(model.defaults)
  byId('params-cancel').onclick=byId('params-close').onclick=()=>dialog.close()
  load(config)
  dialog.showModal()
}
