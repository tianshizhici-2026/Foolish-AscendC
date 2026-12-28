import {div,part,span,whole} from './regions.js'
import {bytes,integer,interval,short} from './format.js'

// A program describes the body of a loop, never a list of iterations. All
// durations are explanatory milliseconds. The clock uses integer offsets.
const sections=['before','enter','tile','matches','leave','after','finish']
const lengths={load:840n,compute:760n,write:900n,sync:620n}
const titles={load:'搬入',compute:'Compute',write:'写回',sync:'同步'}
const scopes={before:'初始化',enter:'取分区',leave:'写回',after:'合并',finish:'收尾'}
const regions=new Set(['input','output','indices','partition','owned','full','final','sourceRow','targetRow'])
// A transfer can be priced from the extent of its enclosing loop. Reject
// other scopes early so the meter and the renderer never count different data.
const measures={
  before:['full','owned'],enter:['partition'],matches:['sourceRow','targetRow'],
  leave:['partition'],after:['full','owned'],finish:['final'],
}
const check=(ok,msg)=>{if (!ok) throw Error('块循环 · '+msg)}

export function compileProgram(plan) {
  const {r,p,model}=plan
  const spec=r.program
  check(spec?.tile?.length,'缺少逐块动作')
  const ports={}
  for (const [key,port] of Object.entries(p.ports))
    ports[key]={...port,at:key,bytes:port.prop==='indices'?model.indexBytes:p.bytes}
  for (const [key,port] of Object.entries(spec.aux??{})) {
    check(!!p.ports[port.at] && port.bytes>0,'附加端口无效')
    ports[key]={...port,key}
  }
  const ops={},steps=[],gate=spec.gate??'mte2'
  const tileMeasures=r.split==='scan'?['output','indexReads','hits','reads']:
    r.split==='balanced'?['input','output']:['indices','input']
  let commit=null
  for (const section of sections) {
    const actions=spec[section]??[]
    let elapsed=0n
    const sequence=actions.map((raw,index)=>{
      const keys=Object.keys(lengths).filter(k=>raw[k])
      check(keys.length===1,'每条指令需有一个动作')
      const kind=keys[0],targets=Array.isArray(raw.write)?raw.write:[raw[kind]]
      const key=targets[0],port=ports[key]
      if (targets.length!==1) check(raw.commit && new Set(targets).size===targets.length &&
        targets.every(k=>ports[k]?.prop==='output'),'联合提交需要独立的输出端口')
      const moveBytes=targets.reduce((sum,k)=>sum+(ports[k]?.bytes??0),0)
      const sync=kind==='sync'
      check(sync || port && regions.has(raw.range),'张量或区间无效')
      check(!raw.count || ['hits','reads','indexReads'].includes(raw.count),'计数方式无效')
      if (kind==='load' || kind==='write') {
        const allowed=section==='tile'?tileMeasures:measures[section]
        check(allowed.includes(raw.count??raw.range),section+' 的搬运区间不属于本层循环')
      }
      check(!raw.slot || ports[raw.slot],'缓冲槽无效')
      for (const ref of [...(raw.use??[]),...(raw.fills??[])]) check(ports[ref],'缓冲区引用无效')
      const duration=lengths[kind]
      const verb=sync?'核间同步':kind==='compute'?'Compute':titles[kind]+' '+port.name
      const code=raw.code??(sync?key:kind==='load'?(gate==='dcache'?'GetValue':'CopyIn'):
        kind==='write'?'CopyOut':'Compute')
      const start=elapsed
      elapsed+=duration
      if (raw.commit) {
        check(!commit && kind==='write' && index===actions.length-1 &&
          ['tile','leave','finish'].includes(section),'最终写回应位于循环体末尾')
        commit={section,key,at:port.at,targets}
      }
      return {...raw,key,targets,moveBytes,port,kind,section,index,start,stop:elapsed,duration,code,verb}
    })
    // Group adjacent transfers for Ctrl + arrows. Shift + arrows still
    // stop on the boundary of every individual transfer, including metadata.
    for (let i=0;i<sequence.length;) {
      let j=i+1
      while (j<sequence.length && sequence[i].kind===sequence[j].kind) j++
      const first=sequence[i],last=sequence[j-1]
      const compact=['before','after','finish'].includes(section)
      const label=scopes[section]??(section==='matches' && first.kind==='load'?'搬行':
        section==='tile' && spec.matches ? first.kind==='load'?'读行号':'筛行':titles[first.kind])
      if (!compact || i===0) {
        steps.push({name:label,index:steps.length,section,kind:first.kind,
          stop:compact?elapsed:last.stop,description:first.note??r.summary})
      }
      for (const op of sequence.slice(i,j)) {
        op.stage=steps.at(-1)
        op.phaseStart=first.start
        op.phaseEnd=last.stop
      }
      i=j
    }
    ops[section]={sequence,duration:elapsed}
  }
  check(commit,'缺少最终写回')
  check(!ops.matches.duration || plan.byRow,'逐行内循环需要按行分区')
  check(!ops.after.duration || ops.after.sequence.at(-1).kind==='sync','跨核合并后需要显式同步')
  check(commit.section===(ops.finish.duration?'finish':ops.leave.duration?'leave':'tile'),'写回层级与循环不符')
  const processors=new Set(spec.processors)
  if (spec.vectorWhen && (p.rank!==spec.vectorWhen.rank || p.n>spec.vectorWhen.maxRows))
    processors.delete('vector')
  const aux=Object.keys(spec.aux??{}).map(key=>ports[key])
  return {ops,ports,steps,gate,commit,processors,aux,auxPurpose:spec.auxPurpose,unit:spec.unit}
}

// Invert the row-hit prefix inside the current index tile. The match count
// for any prefix is available without generating an index tensor.
export function matchedRow(plan,block,ordinal) {
  const {p,map}=plan
  let lo=block.sub.start,hi=block.sub.end-1
  while (lo<hi) {
    const mid=Math.floor((lo+hi)/2)
    const count=map.hits(span(block.input.start,(mid+1)*p.c),block.output)/p.c
    if (count>ordinal) hi=mid
    else lo=mid+1
  }
  const input=part(p.input,lo,p.c),target=map.target(input.start)
  return {sourceRow:input,targetRow:span(target,target+p.c)}
}

export function regionsAt(plan,task,block,ordinal,final) {
  const ranges={partition:task.range,owned:task.owned,full:whole(plan.p.output),
    input:block?.input,indices:block?.indices,output:block?.output}
  if (ordinal!=null) Object.assign(ranges,matchedRow(plan,block,ordinal))
  if (final!=null) {
    const start=task.owned.start+final*plan.r.tile
    ranges.final=span(start,Math.min(task.owned.end,start+plan.r.tile))
  }
  return ranges
}

export function describeAction(plan,program,op,clock) {
  const {block,task,ordinal,final}=clock
  const {kind,section,port,key}=op
  const {r,p}=plan
  const sync=kind==='sync',compute=kind==='compute'
  const ranges=regionsAt(plan,task,block,ordinal,final)
  const range=sync?null:ranges[op.range]
  const count=sync?0n:BigInt(op.count?block[op.count]:range.size)
  const volume=sync || compute ? 0n : count*BigInt(op.moveBytes)
  const skip=!sync && count===0n
  const note=op.note??(sync?'等待全部核心到达。':compute?r.summary:
    kind==='load'?`按当前偏移读取 ${port.name}，只搬入本次有效区间。`:
      op.commit?'结果到达 GM 后保留写回标记，继续下一次循环。':'将当前缓冲内容提交到 GM。')
  const title=sync?op.sync:skip?'无有效数据':compute?`${short(count)} 项`:`${port.name} · ${bytes(volume)}`
  let detail=sync?`${r.blocks} 核同步`:interval(range)
  if (op.count && !compute) detail=`${integer(count)} 次读取`
  else if (compute && section==='tile' && p.rank)
    detail=program.ops.matches.duration?`命中 ${integer(block.hits/p.c)} 行`:`命中 ${integer(block.hits)} 项`
  else if (ordinal!=null) detail=`第 ${ordinal+1} / ${block.hits/p.c} 个命中行`
  else if (final!=null) detail=`收尾 ${final+1} / ${div(task.owned.size,r.tile)}`
  if (skip) detail='本核跳过此次搬运'
  const tone=compute || sync?'mint':port.tone
  const slot=op.slot??key
  const affected=[...(op.use??[]),...(op.fills??[]),slot].map(k=>program.ports[k]?.tone)
  if (ordinal!=null) {
    const row=Math.floor(ranges.sourceRow.start/p.c),dest=Math.floor(ranges.targetRow.start/p.c)
    return {op,range,count,volume,skip,tone,title,detail,affected,ranges,
      note:`输入第 ${row} 行 → 输出第 ${dest} 行。${note}`}
  }
  return {op,range,count,volume,skip,tone,title,detail,affected,ranges,note}
}
