import {label,rect} from '../svg.js'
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
  if (kind==='load' && layout.scan) state.unit='scalar'
  if (kind!=='compute') return state
  const gather=op.code==='GatherMask'
  const row=section==='matches'
  const miss=plan.loop.whole && !gather && !block.hits
  const vector=op.code==='InitLocal' || row || !plan.p.rank
  state.unit=vector?'vector':'scalar'
  if (row) state.address=layout.slots.get('index')
  const resolve=k=>layout.slots.get(layout.final && k==='self'?'src':k)
  const unique=keys=>[...new Set(keys.map(resolve).filter(Boolean))]
  state.reads=unique(op.use??[]).filter(b=>b!==state.address &&
    (!miss || b.key==='index') && b.keys.some(k=>slots.has(k)))
  state.writes=miss?[]:gather?[layout.slots.get('seen')]:unique([key,...(op.fills??[])])
  return state
}

// Each line is composed of plain text and colored tensor names. Measure
// in the same mono grid as the diagram and shrink only unusually long IDs.
const badge=(text,tone)=>({text,tone})
const idx=text=>badge(text,'violet'),src=text=>badge(text,'cyan'),out=text=>badge(text,'gold')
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
function describe(plan,lane,frame,state) {
  const {op,task,block,item,section}=lane
  const {loop,byRow,p,program}=plan
  const {kind,end}=state
  const part=task?partitionId(task.index):'—'
  const tile=tileId(section==='finish'?lane.final:lane.tile)
  const scan=program.gate==='dcache'
  const answer=(title,a,b)=>[title,Array.isArray(a)?a:[a],Array.isArray(b)?b:[b]]
  if (!task || section==='idle') return answer('本核空闲','当前没有待执行的操作','UB 已释放')
  if (frame.overview) {
    if (scan) return answer('逐点扫描','逐项比对同列 index','命中时取 src 求最大值')
    if (loop.merge) return answer('核内累加','各核维护一份局部结果','再到 GM 原子合并')
    if (byRow) return answer('先筛行，再批算','按 index 找出命中行','整行搬入并更新 '+part)
    if (loop.whole) return answer('整区累加',['按 ',idx('index'),' 筛选 ',out(part)],'扫完 '+integer(task.tiles)+' 块再写回')
    return answer('逐块相加',[out('Z'),' = ',src('X'),' + ',idx('Y')],'每块算完立即写回')
  }
  if (frame.command) return answer('等待下发','Host 正在分核与切分','数据尚未进入 UB')
  if (item.skip) return answer('跳过搬运','本次无有效数据','不占用输入槽')
  if (kind==='sync') return answer(op.sync,'等待各核完成'+(section==='after'?'合并':'初始化'),
    section==='after'?'同步后读回 GM 结果':'同步后按块读取输入')
  const count=short(item.count)
  const volume=bytes(item.volume)
  const port=badge(op.port.name,op.port.tone)
  if (kind==='load') {
    const name=op.range==='sourceRow'?src('src[行 '+item.range.start/p.c+']'):port
    const title=(scan?'逐点读取':op===loop.initial?'分区初值':section==='finish'?'收尾读入':tile+' 搬入')+' · '+volume
    if (scan) return answer(title,['经 DCache 读取 ',port],'直接送入 Scalar')
    return answer(title,[name,end?' 已就位':' 正在搬入'],
      op===loop.initial?['锁定 ',out(part),' 作为累加区']:section==='finish'?'准备检查合并结果':
        loop.whole?[out(part),' 保留在 UB']:loop.merge?'本核局部副本保留':'等待 X 和 Y 全部就位')
  }
  if (op.atomic) {
    const which=op.key==='out'?'局部':op.port.name
    return answer('GM 原子合并 · '+volume,'本核提交 '+count+' 项',
      [op.atomic==='max'?'atomicMax(':'atomicMin(',port,', ',badge(which,op.port.tone),')'])
  }
  if (kind==='write') {
    if (!op.commit) return answer('初始化 GM · '+volume,['提交 ',port,' 的初值'],'UB 副本继续保留')
    return answer(loop.action+' · '+volume,[loop.whole?'整区 ':'数据块 ',out(loop.whole?part:tile),' → GM'],
      end?'写回完成，槽位已释放':'经 MTE3 → L2 写回')
  }
  if (op.code==='InitLocal') return answer('初始化 · '+count+' 项','建立本核局部副本','设置初值与命中状态')
  if (section==='finish') return answer('收尾 · '+count+' 项',['检查 ',badge('状态','mint'),' 与零值记录'],
    ['未命中保留 ',badge('self','slate')])
  if (!p.rank) return answer('逐通道 · '+count+' 项',[out('Z['+tile+']'),' ='],
    [src('X['+tile+']'),' + ',idx('Y['+tile+']')])
  if (scan) return answer('命中 '+short(block.hits)+' 项',['逐项比对 ',idx('index'),' == p'],
    ['命中取 ',src('src'),' 更新 max'])
  if (op.code==='GatherMask') return answer('筛行 · 检查 '+count+' 行',
    ['① 扫 ',idx('index['+tile+']')],['筛出 ',badge(integer(lane.rows)+' 行','mint'),' 命中 ',out(part)])
  if (section==='matches') {
    const source=item.ranges.sourceRow.start/p.c,target=item.ranges.targetRow.start/p.c
    const first=!p.self && !plan.map.contributors(item.range.start,{start:0,end:item.ranges.sourceRow.start}).count
    const dest=out(part+'['+(target-task.output.start/p.c)+']')
    const value=src('src[行 '+source+']')
    return answer('整行 · '+count+' 项',['② ',dest,first?' 首次写入':' ='],
      first?[dest,' = ',value]:['max(',dest,', ',value,')'])
  }
  if (loop.merge) return answer('局部累加 · '+count+' 项',[out('局部'),'[',idx('idx'),'] ='],
    ['max(',out('局部'),', ',src('src'),')'])
  if (!block.hits) return answer('检查 '+count+' 项 · 0 命中',['本块无项落入 ',out(part)],'跳过更新，保留原值')
  return answer('检查 '+count+' 项',['① ',idx('index'),' 命中 ',out(part),' '+integer(block.hits)+' 项'],
    ['② ',out(part),' = max(',out(part),', ',src('src'),')'])
}
export function formula(plan,lane,frame,state) {
  const [title,a,b]=describe(plan,lane,frame,state)
  const first=plan.loop.whole && !plan.byRow && !plan.p.self && state.kind==='compute' && lane.block.hits
  return label(1405,221,title,'math-title')+line(256,a)+line(289,b)+
    (first?label(1405,320,'首次取 src','math-note'):'')
}
