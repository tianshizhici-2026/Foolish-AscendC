import {label,rect,fitted} from '../svg.js'
import {bytes,integer,short} from './format.js'
import {partitionId,tileId} from './identities.js'

// The diagram follows the data operation, not the union of processors
// supported by the entire strategy. A row address is control information,
// not a vector operand. GatherMask produces the selection in the mask area.
export function operands(plan,lane,frame,layout,slots) {
  const {op,item,section,block}=lane
  const active=op && !item.skip && !frame.overview && !frame.command
  const kind=active?op.kind:''
  const end=frame.time===lane.end
  const key=op?.slot??op?.key
  const box=layout.slots.get(key)
  const transfer=kind==='write' || (kind==='load' && !layout.scan)?box:null
  const state={kind,end,transfer,unit:'',reads:[],writes:[],address:null}
  if (plan.program.groups && active) {
    const boxes=keys=>layout.boxes.filter(b=>keys.includes(b.key))
    state.unit=op.unit??(op.gate==='scalar'?'scalar':'')
    state.transfer=kind==='write'?boxes(op.use).find(b=>b.result):kind==='load' && op.fills?.includes(key)?box:null
    state.reads=boxes(op.use??[])
    state.writes=boxes(kind==='compute'?[key,...(op.fills??[])]:[])
    return state
  }
  if (kind==='load' && layout.scan) state.unit='scalar'
  if (kind!=='compute') return state
  const gather=op.range==='indices'
  const row=section==='matches'
  const miss=plan.loop.whole && !gather && !block.hits
  const vector=plan.program.processors.has('vector') &&
    (section==='before' || row || !plan.program.processors.has('scalar'))
  state.unit=vector?'vector':'scalar'
  const unique=keys=>[...new Set(keys.map(k=>layout.slots.get(k)).filter(Boolean))]
  const inputs=unique(op.use??[])
  const index=b=>b.port.prop==='indices'
  if (row) state.address=inputs.find(index)
  state.reads=inputs.filter(b=>b!==state.address && (!miss || index(b)) && b.keys.some(k=>slots.has(k)))
  state.writes=miss?[]:gather?layout.boxes.filter(b=>b.auxiliary):unique([key,...(op.fills??[])])
  return state
}

// Each line is composed of plain text and colored tensor names. Measure
// in the same mono grid as the diagram and shrink only unusually long IDs.
const badge=(text,tone)=>({text,tone})
const tensor=(port,text=port.name)=>badge(text,port.tone)
function line(y,parts) {
  const spans=parts.map(part=>{
    const {text,tone}=typeof part==='string'?{text:part}:part
    const width=[...text].reduce((n,c)=>n+(c.codePointAt(0)>255?17:10.25),0)
    return {text,tone,width}
  })
  const width=spans.reduce((n,s)=>n+s.width+(s.tone?14:0),0)
  let x=0
  const content=spans.map(s=>{
    const bg=s.tone?rect(x+1,-20,s.width+12,28,'math-badge',5):''
    const text=label(x+(s.tone?7:0),0,s.text,'math-text')
    x+=s.width+(s.tone?14:0)
    return `<g class="${s.tone??''}">${bg}${text}</g>`
  }).join('')
  return `<g transform="translate(1405 ${y}) scale(${Math.min(1,224/width)} 1)">${content}</g>`
}
// Template tokens are badges, never executable expressions.
function template(text,ports) {
  return text.split(/(\{[^{}]+\})/g).filter(Boolean).map(part=>{
    if (!part.startsWith('{')) return part
    const [key,tone]=part.slice(1,-1).split(':')
    return tone?badge(key,tone):tensor(ports[key])
  })
}
function describe(plan,lane,frame,state) {
  const {op,task,block,item,section}=lane
  const {loop,byRow,p,program}=plan
  const {kind,end}=state
  const part=task?partitionId(task.index):'—'
  const tile=tileId(section==='finish'?lane.final:lane.tile)
  const scan=program.gate==='dcache'
  const ports=Object.values(p.ports)
  const [source]=ports.filter(port=>port.prop==='input')
  const index=ports.find(port=>port.prop==='indices')
  const out=text=>tensor(loop.output,text)
  const operator=plan.model.op
  const binary=suffix=>ports.filter(t=>t.prop==='input').flatMap((t,i)=>
    [...(i?[' '+operator+' ']:[]),tensor(t,t.name+suffix)])
  const answer=(title,a,b)=>[title,Array.isArray(a)?a:[a],Array.isArray(b)?b:[b]]
  if (!task || section==='idle') return answer('本核空闲','当前没有待执行的操作','UB 已释放')
  if (frame.overview && program.overview) {
    const [title,...lines]=program.overview
    return [title,...lines.map(s=>template(s,program.ports))]
  }
  if (frame.overview) {
    if (scan) return answer('逐点读取','输入经 DCache 到达','标量计算后写入 UB')
    if (loop.merge) return answer('局部累加','各核保留局部累加结果','再到 GM 原子合并')
    if (byRow) return answer('先筛行，再批算','按 '+index.name+' 找出命中行','整行搬入并更新 '+part)
    if (loop.whole) return answer('整区累加',['按 ',tensor(index),' 筛选 ',out(part)],'扫完 '+integer(task.tiles)+' 块再写回')
    return answer('逐块计算',[out(),' = ',...binary('')],'每块算完立即写回')
  }
  if (frame.command) return answer('等待下发','Host 正在分核与切分','数据尚未进入 UB')
  if (op.lines) {
    const title=op.kind==='compute'?`Pass ${op.pass} · ${op.code}`:op.label+' · '+bytes(item.volume)
    return [title,...op.lines.map(s=>template(s,program.ports))]
  }
  if (item.skip) return answer('跳过搬运','本次无有效数据','不占用输入槽')
  if (kind==='sync') return answer(op.sync,'等待各核完成'+(section==='after'?'合并':'初始化'),
    section==='after'?'同步后读回 GM 结果':'同步后按块读取输入')
  const count=short(item.count)
  const volume=bytes(item.volume)
  const port=tensor(op.port)
  if (kind==='load') {
    const name=op.range==='sourceRow'?tensor(op.port,op.port.name+'[行 '+item.range.start/p.c+']'):port
    const title=(scan?'逐点读取':op===loop.initial?'分区初值':section==='finish'?'收尾读入':tile+' 搬入')+' · '+volume
    if (scan) return answer(title,['经 DCache 读取 ',port],'直接送入 Scalar')
    return answer(title,[name,end?' 已就位':' 正在搬入'],
      op===loop.initial?['锁定 ',out(part),' 作为累加区']:section==='finish'?'准备检查合并结果':
        loop.whole?[out(part),' 保留在 UB']:loop.merge?'保留局部累加结果':'等待输入全部就位')
  }
  if (op.atomic) {
    const which=op.key===loop.output.key?'局部累加':op.port.name
    return answer('GM 原子合并 · '+volume,'本核提交 '+count+' 项',
      [op.atomic==='max'?'atomicMax(':'atomicMin(',port,', ',badge(which,op.port.tone),')'])
  }
  if (kind==='write') {
    if (!op.commit) return answer('初始化 GM · '+volume,['提交 ',port,' 的初值'],'保留局部累加结果')
    return answer(loop.action+' · '+volume,[loop.whole?'整区 ':'数据块 ',out(loop.whole?part:tile),' → GM'],
      end?'写回完成，槽位已释放':'经 MTE3 → L2 写回')
  }
  if (section==='before') return answer('初始化 · '+count+' 项','初始化局部累加结果','设置初值与'+(program.auxPurpose??'标记'))
  if (section==='finish') return answer('收尾 · '+count+' 项',['检查 ',badge(program.auxPurpose??'标记','mint')],
    ['未命中保留 ',tensor(ports.find(t=>t.prop==='output'))])
  if (!p.rank) return answer('逐通道 · '+count+' 项',[out(loop.output.name+'['+tile+']'),' ='],binary('['+tile+']'))
  if (scan) return answer('命中 '+short(block.hits)+' 项',['逐项比对 ',tensor(index),' == p'],
    ['命中取 ',tensor(source),' 更新 '+operator])
  if (op.range==='indices') return answer('筛行 · 检查 '+count+' 行',
    ['① 扫 ',tensor(index,index.name+'['+tile+']')],['筛出 ',badge(integer(lane.rows)+' 行','mint'),' 命中 ',out(part)])
  if (section==='matches') {
    const row=item.ranges.sourceRow.start/p.c,target=item.ranges.targetRow.start/p.c
    const first=!p.self && !plan.map.contributors(item.range.start,{start:0,end:item.ranges.sourceRow.start}).count
    const dest=out(part+'['+(target-task.output.start/p.c)+']')
    const value=tensor(source,source.name+'[行 '+row+']')
    return answer('整行 · '+count+' 项',['② ',dest,first?' 首次写入':' ='],
      first?[dest,' = ',value]:[operator+'(',dest,', ',value,')'])
  }
  if (loop.merge) return answer('局部累加 · '+count+' 项',[out('局部累加'),'[',tensor(index),'] ='],
    [operator+'(',out('局部累加'),', ',tensor(source),')'])
  if (!block.hits) return answer('检查 '+count+' 项 · 0 命中',['本块无项落入 ',out(part)],'跳过更新，保留原值')
  return answer('检查 '+count+' 项',['① ',tensor(index),' 命中 ',out(part),' '+integer(block.hits)+' 项'],
    ['② ',out(part),' = '+operator+'(',out(part),', ',tensor(source),')'])
}
export function formula(plan,lane,frame,state) {
  const [title,a,b]=describe(plan,lane,frame,state)
  const first=!plan.program.groups && plan.loop.whole && !plan.byRow && !plan.p.self && state.kind==='compute' && lane.block.hits
  return fitted(1405,221,title,'math-title',221,9.6)+line(256,a)+line(289,b)+
    (first?label(1405,320,'首次取 '+Object.values(plan.p.ports).find(t=>t.prop==='input').name,'math-note'):'')
}
