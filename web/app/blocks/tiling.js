import {div,span} from './regions.js'
import {bytes,integer as n,interval} from './format.js'

// One geometric domain is used for cutting, seeking and displaying the
// address. A row partition uses row coordinates. GM still uses flat offsets.
function domain(name,unit,count,begin,end,at,nominal,description) {
  const last=at(count-1)
  return {name,unit,count,begin,end,at,nominal,description,
    total:end-begin,last,tail:last.size<nominal?last.size:0}
}
export function partitions(plan) {
  const {r,p,byRow,byInput}=plan
  const end=plan.matmul?r.tasks:byInput?p.input:byRow?p.n:p.output
  const at=k=>{
    const s=plan.taskSpan(k)
    return byRow?span(s.start/p.c,s.end/p.c):s
  }
  const text=r.split==='balanced'?'余数分给靠前的核':byInput?'输入地址按核独占':
    r.tasks<=r.blocks?'按核号分配连续的输出区间':'各核轮流领取分区，分区内独占输出'
  const count=byInput?plan.activeCores:r.tasks
  const axis=domain(r.owner+'分区',r.unit,count,0,end,at,r.chunk,text)
  if (plan.matmul) {
    axis.tensors=r.rows+' × '+r.cols
    axis.tail=Number(!!(p.m%p.baseM || p.n%p.baseN))
  } else axis.tensors=byInput?plan.loop.inputNames:plan.loop.output.name
  // Keep the first dispatch to the three visible lanes readable whenever
  // one partition has room for its number on the strip.
  axis.head=count<=32?Math.min(3,r.blocks):0
  return axis
}

export function tileDomain(plan,task,final=false) {
  const {r,byRow,byInput}=plan
  if (plan.matmul) {
    const axis=domain('核内','块',task.tiles,0,task.tiles,k=>span(k,k+1),1,plan.loop.why)
    axis.task=task
    axis.tensors='K × '+r.depth+(task.loops?' → UB × '+task.loops:'')
    axis.tail=Number(!!(plan.p.k%plan.p.baseK || task.halves.some(h=>h.size%task.limit)))
    return axis
  }
  const scan=r.split==='scan'
  const source=final?task.owned:scan?task.output:task.input
  const begin=byRow?0:source.start
  const length=final?source.size:task.iterations
  if (plan.segmented) {
    const axis=domain('段内边','条边',task.tiles,begin,begin+length,
      k=>plan.slice(task,k).input,r.tile,length?'仅扫描当前 CSR 段，长段按容量切块。':'重复指针形成空段，直接写回。')
    axis.tensors=plan.loop.inputNames
    return axis
  }
  if (!length) return null
  const name=final?'收尾输出':byRow?'行号':scan?'分区内输出':byInput?'分区内输入':'共享输入'
  const desc=final?'合并后再按核切输出，每个 Tile 单独收尾。':
    byRow?'每个输出行区间重读全部行号，只搬入命中的源行。':
    scan?'每个输出 Tile 逐点扫描同列索引，只有命中时才读取源值。':
    byInput?'仅在本核持有的输入区间内循环，末块按有效长度搬运。':
    '每个输出分区都要重读整份输入。输入 Tile 的大小与输出分区长度独立。'
  const at=k=>span(begin+k*r.tile,begin+Math.min(length,(k+1)*r.tile))
  const axis=domain(name,byRow?'个行号':'项',div(length,r.tile),begin,begin+length,at,r.tile,desc)
  axis.tensors=final || scan?plan.loop.output.name:plan.loop.inputNames
  return axis
}

// Limit the amount of geometry, not the number of logical tasks. The
// final group is always one actual block so the tail has its true extent.
export function segments(axis,limit=12) {
  if (!axis) return []
  const {count,at}=axis
  const head=count>limit?Math.min(axis.head??0,limit-2):0
  const step=count>limit?div(count-1-head,limit-1-head):1
  const result=[]
  function append(first,end) {
    const range=span(at(first).start,at(end-1).end)
    result.push({first,end,range,fraction:axis.total?range.size/axis.total:1,
      left:axis.total?(range.start-axis.begin)/axis.total:0,
      name:end===first+1?String(first+1).padStart(2,'0'):`${first+1}–${end}`})
  }
  for (let k=0;k<head;k++) append(k,k+1)
  for (let k=head;k<count-1;k+=step) append(k,Math.min(k+step,count-1))
  append(count-1,count)
  return result
}

export function axisDescription(axis) {
  const {count,total,nominal,tail,unit}=axis
  if (!total) return '空段 · 无边块'
  if (count===1) return `${n(total)} ${unit} · 1 块`
  if (!tail) return `${n(total)} = ${n(count)} × ${n(nominal)} ${unit}`
  return `${n(total)} = ${n(count-1)} × ${n(nominal)} + ${n(tail)} ${unit}`
}
export function primaryDescription(plan,axis) {
  const {sizing:s}=plan.r
  if (axis.count===1) return `${n(axis.total)} ${axis.unit} · 1 区`
  if (s.remainder) return `${n(axis.total)} = ${n(s.remainder)} × ${n(s.quotient+1)} + ${n(axis.count-s.remainder)} × ${n(s.quotient)} 项`
  return axisDescription(axis).replace('块','区')
}

function payload(plan) {
  const {p,r,model}=plan
  const {host={}}=model
  const version=p.versionInfo
  const values={...p,...r.sizing,compact:Number(p.rank===1),self:Number(p.self),chunk:r.chunk,tile:r.tile}
  const fields=[...(host.fields??[]),...(version.extraFields??[])].map(([name,k])=>{
    const value=values[k]
    if (!Number.isSafeInteger(value)) throw Error('无效的 TilingData 字段 '+name)
    return {name,value}
  })
  const packed=fields.map(f=>f.name+'='+f.value).join('  ·  ')
  const per=(r.workspacePerOutput??[]).reduce((a,v)=>a+(v==='value'?p.bytes:v),0)
  const extra=per*p.output
  const workspace=version.workspace==='zero'?'0 B':version.workspace==='library'?
    '库工作区'+(extra?' + '+bytes(extra):''):'按接口返回值'
  const workNote=version.workspace==='library'?
    '库工作区由平台返回。'+(per?`额外空间 ${n(p.output)} × ${per} = ${n(extra)} B，包含状态、零值记录和原地备份预留。`:'此分支不额外申请算子工作区。'):
    version.workspace==='zero'?'该版本的 Host 将 workspace[0] 设为 0。':'示例未提供实际工作区大小。'
  const source=version.source??r.source
  return {fields,packed,workspace,workNote,extra,source,
    hint:[host.illustrative?'示例参数':'TilingData · '+(host.fieldType??'字段'),
      ...fields.map(f=>f.name+' = '+f.value),`blockDim = ${r.blocks}`,
      plan.key==null?'':'tilingKey = '+plan.key,`Host 工作区 · ${workspace}`,workNote,source].filter(Boolean).join('\n')}
}

function explain(plan) {
  const {r,p}=plan
  const {sizing:s}=r
  const requested=`${n(p.input)} 项输入 · ${n(p.output)} 项输出`
  const budget=`${bytes(p.ub*1024)} − ${bytes(p.versionInfo.reserve)} = ${bytes(p.usable)}`
  const fit=`${bytes(r.used)} ≤ ${bytes(p.usable)}`
  const cores=`min(${n(p.cores)}, ${n(s.inputTiles??s.groups??p.input)}) = ${n(r.blocks)}`
  if (plan.segmented) return {
    title:'CSR 分段',budget,raw:`tasks = ${p.n} × ${p.h} = ${p.tasks}`,fit,
    result:`启动 ${r.blocks} 核 · ${plan.activeCores} 核有任务`,
    reasoning:`Host 按 N × H 启动，workspace = 0。Kernel 按${r.owner}轮转。每核固定分配 ${bytes(r.used)}，${plan.loop.origin}。`,
    formula:`max(1, min(${p.tasks}, ${p.cores})) = ${r.blocks} 核`}
  if (r.split==='sweep') return {
    title:'UB 限制输出分区',budget,
    raw:`均分对齐 ${n(s.raw)} → ${n(s.desired)} 项`,
    fit:`余 ${n(p.usable-s.fixed)} B · 每 ${p.alignment} 项需 ${s.perGroup} B`,
    result:`min(${n(s.desired)}, ${n(r.capacity)}) = ${n(r.chunk)} 项`,
    reasoning:`blockDim = ${cores}。均分后按 ${p.alignment} 项对齐。固定缓冲占 ${n(s.fixed)} B，每 ${p.alignment} 项还需 ${n(s.perGroup)} B。剩余空间最多放下 ${n(r.capacity)} 项。`,
    formula:`⌊(${n(p.usable)} − ${n(s.fixed)}) / ${s.perGroup}⌋ × ${p.alignment} = ${n(r.capacity)} 项`}
  if (r.split==='rows') return {
    title:'整行缓冲二分试算',budget,
    raw:`行宽 ${n(p.c)} → ${n(r.stride)} 项 · ${n(s.gran)} 行对齐`,
    fit:`从 ${n(s.desired)} 行上限二分查找`,
    result:`每区 ${n(r.chunk)} 行 · 启动 ${n(r.blocks)} 核`,
    reasoning:`行宽只在 UB 中补齐，GM 仍按 ${n(p.c)} 列连续存放。每次试算把行缓存、临时缓冲和掩码分别对齐后求和。`,
    formula:`min(${p.cores}, ⌈${n(p.n)} / ${n(r.chunk)}⌉) = ${r.blocks} 核`}
  if (r.split==='partial') return {
    title:'局部累加与分核',budget,
    raw:`每核存放局部累加结果 · ${fit}`,
    fit:`可用核与输入块取小值 · ${cores}`,
    result:`⌈${n(p.input)} / ${r.blocks}⌉ = ${n(r.chunk)} 项`,
    reasoning:'每核都要容纳完整的局部累加结果、辅助缓冲和输入块。按输入长度确定核数，合并完成后按输出区间收尾。',
    formula:`min(${p.cores}, ⌈${n(p.input)} / ${n(r.tile)}⌉) = ${n(r.blocks)} 核`}
  if (r.split==='scan') return {
    title:'输出均分与对齐',budget,
    raw:`可用核与对齐组取小值 · ${cores}`,
    fit:`⌈${n(p.output)} / ${n(r.blocks)}⌉ = ${n(s.raw)} 项`,
    result:`向上对齐 ${p.alignment} 项 → ${n(r.chunk)} 项`,
    reasoning:`先按 ${p.alignment} 项成组确定可用核，再把每核长度向上对齐。UB 只暂存一个输出 Tile。`,
    formula:`alignUp(${n(s.raw)}, ${p.alignment}) = ${n(r.chunk)} 项`}
  return {title:'均分与余数',budget,raw:`启动核数 · ${cores}`,
    fit:`${n(p.input)} ÷ ${r.blocks} = ${n(s.quotient)} 余 ${s.remainder}`,
    result:s.remainder?`前 ${s.remainder} 核各多取 1 项`:'所有核等长',
    reasoning:`${requested}。按商和余数划分连续区间，每核再独立切 Tile。`,
    formula:`${n(p.input)} = ${n(s.quotient)} × ${r.blocks} + ${s.remainder}`}
}

export function tilingModel(plan) {
  const primary=partitions(plan)
  if (plan.matmul) {
    const {loop,p,r}=plan
    const packed=loop.setting
    const sizing={title:'矩阵分块',budget:bytes(r.used)+' / '+bytes(p.usable),raw:loop.origin,
      formula:r.rows+' × '+r.cols+' = '+r.tasks+' 个 P',result:'ubCalcM = '+r.ubCalcM,fit:loop.setting,
      reasoning:plan.directToUb?loop.why:'沿 M、N 取整切块，尾块只搬有效行列。按 UB 队列和临时块估算可容纳的行数。'}
    const packet={packed,hint:packed,source:plan.model.matmul.source,workspace:bytes(r.workspace),
      workNote:plan.directToUb?loop.why:plan.cv?'每对核独占 '+r.buffers+' 个中转槽，轮流使用，复用前等 V→C。':'直接写回 GM。'}
    return {primary,parts:segments(primary),sizing,packet,assignment:'从 0 开始，行优先编号取模 '+r.blocks+' 得到核号。'}
  }
  const sizing=explain(plan)
  const packet=payload(plan)
  const parts=segments(primary)
  const {blocks}=plan.r,tasks=primary.count
  const assignment=tasks>blocks?
    `图中第 k 区 · 核号 = (k − 1) % ${blocks} · 轮次 = ⌊(k − 1) / ${blocks}⌋ + 1`:
    `第 k 区 → AIV (k − 1) · 每核最多一个分区`+(blocks>tasks?` · 末尾 ${blocks-tasks} 核空闲`:'')
  return {primary,parts,packet,sizing,api:plan.model.host?.api==='aclnn',assignment}
}
export function partTitle(model,plan,k) {
  const {primary}=model
  const id=k%plan.r.blocks,round=Math.floor(k/plan.r.blocks)
  if (plan.matmul) {
    const t=plan.task(id,round)
    return `P${k+1} · ${plan.label} ${id} · 第 ${round+1} 轮\nM${interval(t.m)} × N${interval(t.n)}`
  }
  const r=primary.at(k)
  return `分区 ${k+1} · AIV ${id} · 第 ${round+1} 轮\n${interval(r)}  共 ${n(r.size)} ${primary.unit}`
}
