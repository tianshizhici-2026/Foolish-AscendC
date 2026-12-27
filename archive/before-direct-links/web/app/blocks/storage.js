import {partitionRef,tileRef} from './identities.js'
import {ubGeometry} from './ub-art.js'

// Replay just the bounded loop bodies that can own a live slot. Changing
// T drops its operands, entering a new P also drops the preceding result.
// The logical output from an outer scope survives an inner compute even
// if that compute visits a much smaller (or different) address interval.
function resident(plan,lane,arrived) {
  const slots=new Map()
  if (!lane.op) return slots
  const {ops,ports,gate}=plan.program
  const {section,op,item}=lane
  function replay(name) {
    for (const action of ops[name].sequence) {
      if (action===op && !arrived) return
      if (action.kind==='compute' || (action.kind==='load' && gate!=='dcache')) {
        const range=item.ranges[action.range]
        for (const key of [action.slot??action.key,...(action.fills??[])]) {
          const port=ports[key]
          if (action.kind==='compute' && slots.has(key)) continue
          const n=action.count?Number(lane.block[action.count]):range?.size??0
          const count=port.per==='row'?n/plan.p.c:n
          if (count) slots.set(key,{tone:port.tone,bytes:count*port.bytes,count,range})
        }
      }
      if (action.commit) slots.clear()
      if (action===op) return
    }
  }
  if (section==='finish') replay('finish')
  else {
    replay('before')
    if (section!=='before') {
      replay('enter')
      if (section==='tile' || section==='matches') replay('tile')
      if (section==='matches') replay('matches')
      if (section==='leave' || section==='after') replay(section)
    }
  }
  return slots
}

const slot=op=>op.slot??op.key
// Group related operands by their physical buffer family. A load into
// the result itself (the initial value or merged output) uses the lower
// area, never a second copy in the streaming input area.
export function feedGroups(plan,final=false) {
  const {program,loop}=plan
  if (program.gate==='dcache') return []
  const groups=[]
  for (const body of final?['finish']:['tile','matches']) {
    for (const op of program.ops[body].sequence) {
      if (op.kind!=='load' || slot(op)===loop.output.key) continue
      const tone=program.ports[slot(op)].tone
      let group=groups.find(g=>g.tone===tone)
      if (!group) {
        group={tone,ops:[]}
        groups.push(group)
      }
      group.ops.push(op)
    }
  }
  // With more than two families, keep all remaining operands in a
  // single counted slot. The tooltip still enumerates every operand.
  if (groups.length>2) groups.splice(1,groups.length-1,{tone:'slate',ops:groups.slice(1).flatMap(g=>g.ops)})
  return groups
}

export function bufferSnapshot(plan,lane,overview,time,groups=feedGroups(plan,lane.section==='finish')) {
  const {task,op,item,section,block}=lane
  const {loop,program}=plan
  const final=section==='finish'
  const local=loop.merge && !final
  const arrived=op && time===lane.end
  const written=!!(op?.commit && arrived)
  const slots=resident(plan,lane,arrived)
  const occupancy=new Map()
  for (const {tone,bytes} of slots.values()) occupancy.set(tone,(occupancy.get(tone)??0)+bytes)
  const held=slots.get(loop.output.key)
  const running=op && !item.skip && !arrived
  const updating=!!(running && op.kind==='compute' && op.key===loop.output.key &&
    !(loop.whole && !block.hits))
  const draining=!!(running && op.commit)
  const persistent=loop.whole || local
  const tile=task && tileRef(plan,task,final?lane.final:lane.tile,undefined,final)
  const ref=loop.whole && task?partitionRef(plan,task.index):local?null:tile
  const range=final?item.ranges.final:persistent?task?.output:block?.output
  const id=local?'局部':ref?.tag??'—'
  const idle=section==='idle' || !task
  const waiting=!overview && section==='host'
  const state=idle?'空闲':waiting?'等待下发':overview?loop.whole?'整区暂存':local?'局部副本':'按块暂存':
    written?'已写回':draining?'写回中':
    section==='after'?op.kind==='sync'?'等待同步':'合并中':
    section==='before'?!held?'初始化':'局部副本':
    updating?persistent?'更新中':'计算中':
    held?persistent?'驻留':op.kind==='compute'?'待写回':'已暂存':
    section==='enter'?'取初值':final?'读回中':'待计算'
  const result={held,ref:idle || waiting?null:ref,id:idle || waiting?'—':id,range,
    state,updating,draining,written,locked:!!held && persistent && !draining,local}
  const operands=groups.map(g=>{
    const {tone,ops}=g
    const values=ops.map(action=>slots.get(slot(action))).filter(Boolean)
    const reading=!!(running && ops.includes(op))
    const size=values.reduce((n,v)=>n+v.bytes,0)
    const name=ops.length===1?ops[0].range==='sourceRow' && item?.ranges.sourceRow?
      '行 '+item.ranges.sourceRow.start/plan.p.c:ops[0].port.name:
      (plan.model.legend?.[tone]??'输入')+' '+values.length+'/'+ops.length
    return {name,tone,size,reading,ready:values.length===ops.length,
      detail:ops.map(o=>o.port.name).join('、')}
  })
  const note=idle?'本核无在用数据':waiting?'等待下发':
    program.gate==='dcache'?'逐点读入 Scalar · 不经 UB':
    section==='enter'?'先搬入整区初值':section==='before'?'先初始化局部副本':
    section==='leave' || section==='after'?'本轮输入已处理完':written?'本块已写回':''
  const feed={ref:note?null:tile,note,operands}
  return {slots,occupancy,result,feed}
}

export function bufferPoint(geo,plan,op,groups) {
  const {x,input,output,first,width}=ubGeometry
  if (slot(op)===plan.loop.output.key) return [x+(op.kind==='compute'?240:36),geo.y+output]
  const index=groups.findIndex(g=>g.ops.includes(op) || g.ops.some(a=>slot(a)===slot(op)))
  if (index>=0) return [first+index*(width+4)+width/2,geo.y+input]
  const tone=plan.program.ports[slot(op)]?.tone
  const cell=geo.buffers[tone]?.cells[0]
  return cell?[cell.left+Math.min(65,cell.width/2),cell.top+5]:null
}
