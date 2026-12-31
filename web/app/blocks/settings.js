import {directNote} from './matmul.js'
import {routeLabel} from '../copy.js'
import {byId,setText} from '../controls.js'
import {patterns} from './regions.js'
import {limits,planBlocks,versionIssue,preset} from './plan.js'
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
  const strategies=[{plan,config}]
  if (alternative) strategies.push({plan:alternative,config:{...config,version:next.id}})
  if (plan.matmul) for (const v of model.versions) {
    if (v.id===plan.p.version || v===next) continue
    const target={...config,version:v.id}
    try { strategies.push({plan:planBlocks(doc,model,target),config:target}) }
    catch { /* A different path may require a larger UB. */ }
  }
  const group=model.equivalent
  const here=group?.find(v=>Object.entries(v.fields).every(([k,val])=>plan.p[k]===val))
  const there=here && group.find(v=>v!==here)
  if (there) {
    // Each candidate goes through Host selection. Only representations
    // declared equivalent by the descriptor may cross an index rank.
    for (const version of model.versions) {
      const target={...config,...there.fields,version:version.id}
      if (versionIssue(version,target)) continue
      try {
        const other=planBlocks(doc,model,target)
        if (['period','spacing','split'].some(k=>plan.map[k]!==other.map[k]) || plan.p.input!==other.p.input ||
          plan.p.output!==other.p.output) continue
        if (version.id===plan.p.version) peer={...there,plan:other}
        strategies.push({plan:other,config:target})
      } catch { /* No valid schedule for this representation and UB budget. */ }
    }
  }
  strategies.sort((a,b)=>model.versions.indexOf(a.plan.p.versionInfo)-model.versions.indexOf(b.plan.p.versionInfo)
    || b.plan.p.rank-a.plan.p.rank)
  return {plan,alternative,reason,peer,strategies}
}

function textBox(tag,content,cls='') {
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=content
  return node
}
function estimate(root,context) {
  const {plan,strategies,reason}=context
  const {p,r,traffic:t}=plan
  const key=plan.key==null?'':`  ·  Key ${plan.key}`
  const badge=plan.experimental?'实验条件':'默认分块规则'
  const header=textBox('div',routeLabel(plan.choice.name)+key,'estimate-path')
  header.title=plan.choice.name
  header.append(textBox('span',badge))
  if (plan.simt) {
    root.replaceChildren(header,textBox('strong',shape(p)),
      textBox('div',r.summary+' · '+r.blocks+' 个 Block × '+plan.simt.threads+' 线程'),
      textBox('div','静态共享 UB '+bytes(r.used)+' · 每块 '+r.barriers+' 次同步'),
      textBox('h3','相同输入 · GM 逻辑读写'))
    for (const v of plan.variants) {
      const line=textBox('div',v.name+(v===r?' ✓':'（假设）'),'traffic-line')
      line.append(textBox('strong',bytes(v.traffic.total)))
      root.append(line,textBox('div','读 '+bytes(v.traffic.reads)+' · 写 '+bytes(v.traffic.writes),'traffic-meta'))
    }
    return
  }
  if (plan.attention) {
    root.replaceChildren(header,textBox('strong',shape(p)+' · '+p.type),
      textBox('div',`${r.blocks} AIC + ${r.blocks*2} AIV · ${r.tasks} × ${r.depth} = ${r.tasks*r.depth} 个 CV 块`),
      textBox('div',`Workspace 单轮逻辑量 ${bytes(r.workspace)}`),
      textBox('div','每组 Bmm1Out + P + Bmm2Out'),
      textBox('div',Object.values(r.slots).map(bytes).join(' + ')),
      textBox('div',`UB 单片 ${bytes(r.used)} · 最多 ${r.vectorRows} 行`),
      textBox('div',r.ubTotal?'每 AIV 预留 UB 约 '+bytes(r.ubTotal):'B 模板仅估算打分切片'),
      textBox('p',r.summary),textBox('h3','总 GM 搬运量 · '+bytes(t.total)),
      textBox('div','读 '+bytes(t.reads)+' · 写 '+bytes(t.writes)))
    return
  }
  if (plan.linalg) {
    root.replaceChildren(header,textBox('strong',shape(p)+' · '+p.type),
      textBox('div',`${r.blocks} AIV · ${r.parallel} 份并行 · 每份 ${r.workers} 核`),
      textBox('div',`pitch = ${r.pitch} · ${p.rhs?'每任务一个右端列':'每核最多 '+r.columns+' 列 · '+r.panels+' 面板'}`),
      textBox('div',`每核 UB ≤ ${r.used} B / 192 KiB`),
      textBox('div','用户 Workspace '+r.workspace+' B'),
      textBox('p',r.summary),textBox('h3','总 GM 搬运量 · '+bytes(t.total)))
    return
  }
  if (plan.matmul) {
    root.replaceChildren(header,textBox('strong',shape(p)+' → '+p.type),
      textBox('div',`${r.rows} × ${r.cols} = ${r.tasks} 个输出块 · ${r.blocks} ${plan.label}`),
      textBox('div',plan.loop.origin+' · K 分 '+r.depth+' 块'),
      textBox('div',(plan.directToUb?directNote:'Workspace '+bytes(r.workspace))+' · 每核 UB '+bytes(r.used)+' / '+bytes(p.usable)),
      textBox('p',r.summary),textBox('h3','总 GM 搬运量 · '+bytes(t.total)))
    for (const {plan:item} of strategies) {
      const {r,traffic}=item
      root.append(textBox('strong',item.choice.name+' · '+bytes(traffic.total)),
        textBox('div',item.directToUb?
          `stageNum = ${r.stageNum} · 暂存 ${bytes(r.scratchBytes)} · stageSize = ${r.stageSize} 项（基块每批 ${r.ubCalcM} 行）`:
          `激活暂存 ${bytes(r.scratchBytes)} · ubCalcM ${r.ubCalcM} · 首块 ${item.task(0).loops} 次`))
    }
    return
  }
  if (plan.segmented) {
    header.title+=' · '+r.card.label+' · tasks = '+p.tasks+' · Tile = '+r.tile
    root.replaceChildren(header,textBox('strong',shape(p)),
      textBox('div',`${r.tasks} 份任务 · 启动 ${r.blocks} 核 · ${plan.activeCores} 核有任务`),
      textBox('div',`每次最多搬 ${r.tile} 条边 · ${r.perHead?'每行对齐 '+r.stride:'每条边 '+p.width+' 项'}`),
      textBox('div',`每核缓存占用 ${bytes(r.used)} / ${bytes(p.usable)} · 无需额外工作区`),
      textBox('p',r.summary),textBox('h3','总数据搬运量 · '+bytes(t.total)),
      textBox('strong','读 '+bytes(t.reads)+' · 写 '+bytes(t.writes)))
    for (const [key,v] of Object.entries(t.volumes)) {
      const line=textBox('div',key,'traffic-line')
      line.append(textBox('strong',bytes(v)))
      line.title=integer(v)+' B'
      root.append(line)
    }
    return
  }
  const owner=`${r.owner}分区 ${integer(r.tasks)} 个 · 启动 ${r.blocks} 核`
  const split=r.split==='balanced'?`每核 ${Math.floor(p.input/r.blocks)} 项 · 余 ${p.input%r.blocks} 项`:
    `每区至多 ${integer(r.chunk)} ${r.unit}`
  const live=`${split} · 每块最多 ${integer(r.tile)}${r.split==='rows'?' 行号':' 项'}`
  const usage=`每核 UB ${bytes(r.used)} / ${bytes(p.usable)} 可用 · ${percent(r.used,p.usable)}`
  const source=textBox('p',r.source,'estimate-source')
  source.title=r.source
  const title=strategies.length>1?'相同目标下的数据搬运量':'预计数据搬运量'
  root.replaceChildren(header,textBox('strong',shape(p)),textBox('div',owner),textBox('div',live),
    textBox('div',usage),textBox('p',r.summary),source,textBox('h3',title))
  const list=strategies.map(s=>s.plan)
  const max=Math.max(...list.map(it=>Number(it.traffic.total)))
  for (const item of list) {
    const stats=item.traffic
    const label=(plan.model.versions.length>1?item.p.versionInfo.name+' · ':'')+routeLabel(item.choice.name)+(item.p.rank?` · ${item.p.rank}D`:'')
    const row=textBox('div',label,'traffic-line')
    row.title=item.choice.name
    row.classList.toggle('current',item===plan)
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
  if (reason) root.append(textBox('p',reason+'。'+(list.length>1?'其余比较项使用等价的目标映射。':''),'params-warning'))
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
  const simt=model.axis==='simt'
  form.classList.toggle('simt',simt)
  field('rank').querySelector('[value="repeat"]').hidden=simt
  byId('estimate-note').hidden=simt
  const indexed=simt || model.axis==='indexed',segmented=model.axis==='segmented'
  const matrix=model.axis==='matmul',linalg=model.axis==='linalg'
  const attention=model.axis==='attention'
  form.classList.toggle('attention',attention)
  form.classList.toggle('linalg',linalg)
  for (const el of form.querySelectorAll('[data-param]')) el.hidden=!(linalg || attention) || !Object.hasOwn(model.defaults,el.dataset.param)
  form.classList.toggle('matmul',matrix)
  form.classList.toggle('direct-ub',!!model.matmul?.directToUb)
  setText(byId('shape-title'),attention?'注意力形状':matrix || linalg?'矩阵形状':'张量与索引')
  setText(byId('type-label'),matrix?'输出类型':'数据类型')
  setText(byId('version-label'),matrix?'激活路径':'算法版本')
  setText(byId('cores-label'),attention || model.matmul?.mix==='1:2'?'可用核组数':matrix?'可用核对数':'可用 AIV 数')
  form.classList.toggle('segmented',segmented)
  setText(byId('n-label'),matrix?'矩阵 N':segmented?'组数 N':'输出行数 N')
  setText(byId('c-label'),segmented?'通道数 C':'列数 C')
  const message=byId('params-error'),preview=byId('estimate-body')
  form.classList.toggle('linear',!indexed)
  setText(byId('e-label'),indexed?'输入行数 E':'元素数')
  for (const [name,[min,max]] of Object.entries(limits)) {
    const el=field(name)
    el.min=String(min)
    el.max=String(max)
    el.step='1'
  }
  if (simt) for (const key of ['n','e','c']) field(key).max='4294967295'
  if (segmented) {
    field('n').max='4096'
    field('c').max=String(model.segment.maxChannels)
  }
  if (matrix) for (const key of ['m','n','k','baseM','baseN','baseK']) field(key).max='1048576'
  if (model.matmul?.directToUb) field('ub').min='1'
  function options(key,list) {
    const el=field(key)
    el.replaceChildren()
    for (const [id,name] of list) el.add(new Option(name,id))
  }
  options('version',model.versions.map(v=>[v.id,v.name]))
  field('version').closest('label').hidden=model.versions.length===1
  options('type',Object.keys(model.types).map(t=>[t,t]))
  options('pattern',Object.entries(patterns))
  let draft
  function load(data) {
    draft=data
    for (const key of Object.keys(model.defaults)) {
      if (key==='broadcast' || matrix && !field(key)) continue
      if (key==='self' || linalg && typeof data[key]==='boolean') field(key).checked=data[key]
      else if (key==='rank' && data.rank===2 && data.broadcast) field(key).value='repeat'
      else field(key).value=key==='tile' && !data[key]?'':String(data[key])
    }
    update()
  }
  function read() {
    const data={}
    for (const [key,value] of Object.entries(model.defaults)) {
      const el=field(key)
      if (matrix && !el) data[key]=draft[key]
      else if (key==='broadcast') data[key]=field('rank').value==='repeat'
      else if (key==='rank' && field('rank').value==='repeat') data[key]=2
      else if (!matrix && !indexed && !segmented && ['rank','n','c','self','pattern'].includes(key)) data[key]=value
      else if (key==='self' || linalg && typeof value==='boolean') data[key]=el.checked
      else if (key==='tile' && !el.value && !el.validity.badInput) data[key]=0
      else data[key]=typeof value==='number'?(el.value?Number(el.value):NaN):el.value
    }
    if (!attention && !linalg && !matrix && !indexed && !segmented) data.n=data.e
    return data
  }
  function update() {
    const data=read()
    const policy=doc.hostPolicies[model.versions.find(v=>v.id===data.version)?.policy??data.version][0]
    const rule=model.strategies[policy.id]
    const mult=rule.multiple??model.strategies[rule.reuse]?.multiple
    setText(byId('tile-help'),simt?'N ≤ 512 且 E ≥ 256 走共享 UB。GM 原地更新，假设索引有效、来源为非零有限数，不计缓存合并。':attention?'每组 1 AIC 配 2 AIV。UB 单片按 FP32 打分计算，Workspace 按逻辑交接量估算，未计复用和双缓冲。':linalg?'每核 UB 为 192 KiB。自动校验分配上限，工作区仅计用户部分。':matrix?'按基块和 UB 容量估算，尾块只计有效读写。':segmented?'启动的核数最多为组数乘以头数。算子会自动决定每批读多少条边。':`Tile 留空或填 0 时自动确定。自设值须为 ${mult} 的倍数。更改 Tile 或 UB 后显示为实验条件。`)
    const go=byId('params-apply')
    try {
      const context=compareVersions(doc,model,data)
      const {plan}=context
      setText(byId('pattern-help'),simt?`indexColumns = ${plan.p.indexColumns} · 行号按 ${data.rank===1?'e':'(e+c)'} % N 循环。每条线程各读一次索引。`:attention?`N1 = N2 × G = ${plan.p.N1}。每 ${data.G} 个 Q 头共享一对 K、V 头。`:linalg?(data.rhs?'每个右端列是一个任务，前后各扫一遍矩阵。':'n > 192 或 n > 32 且批数 < 4 时尝试分列。高精度只在 n > 192 生效。'):matrix?'左矩阵 M × K，右矩阵 K × N，输出 M × N。':segmented?'ptr = ['+plan.p.ptr.slice(0,12).join(', ')+(data.n>=12?', …':'')+'] · 重复指针对应空段。':indexed?plan.map.description+'。i 为输入行号，从 0 开始。':'两路等长输入，按同一偏移切块。')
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
  const samples=byId('preset')
  samples.replaceChildren(new Option('选择样例…',''))
  model.presets.forEach(({name},i)=>samples.add(new Option(name,String(i))))
  samples.onchange=()=>{
    if (samples.value!=='') load(preset(model,+samples.value))
  }
  form.oninput=e=>{
    if (e.target===samples) return
    samples.value=''
    update()
  }
  form.onsubmit=event=>{
    event.preventDefault()
    const draft=update()
    if (!draft) return
    try { apply(draft);dialog.close() }
    catch (error) { setText(message,error.message) }
  }
  byId('params-default').onclick=()=>{load(preset(model));samples.value=String(model.defaultPreset??0)}
  byId('params-cancel').onclick=byId('params-close').onclick=()=>dialog.close()
  load(config)
  samples.value=''
  dialog.showModal()
}
