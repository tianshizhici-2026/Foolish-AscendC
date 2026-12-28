import {partitionRef,tileRef} from './identities.js'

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
          const source=key===action.slot && key!==plan.loop.output.key?action.port:port
          if (count) slots.set(key,{port:source,bytes:count*port.bytes,count,range})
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

// A physical slot can receive a different tensor in a later loop. Keep
// the load's logical port for labels and the slot key for capacity/lifetime.
export function bufferGroups(plan,final) {
  if (plan.program.groups) return plan.program.groups.map(g=>({...g}))
  const {program,loop,r}=plan
  const {ops,ports,aux,auxPurpose}=program
  const groups=[]
  function loads(body) {
    for (const op of ops[body].sequence) {
      const key=op.slot??op.key
      if (op.kind!=='load' || key===loop.output.key || groups.some(g=>g.keys.includes(key))) continue
      groups.push({keys:[key],port:op.port,range:op.range})
    }
  }
  if (final) loads('finish')
  else if (program.gate!=='dcache') {
    loads('tile')
    const local=aux.filter(p=>!groups.some(g=>g.keys.includes(p.key)))
    if (local.length) groups.push({keys:local.map(p=>p.key),port:local[0],auxiliary:true,purpose:auxPurpose})
    loads('matches')
  }
  // Keep a bounded layout for programs with more than three input groups.
  if (groups.length>3) {
    const keys=groups.splice(2).flatMap(g=>g.keys)
    groups.push({keys,port:{key:keys[0],name:'输入 × '+keys.length,tone:'slate'}})
  }
  groups.push({keys:[loop.output.key],port:loop.output,result:true})
  for (const group of groups) {
    const {keys,port}=group
    group.key=keys[0]
    group.tone=port.tone
    group.explanation=keys.map(k=>ports[k].detail).filter(Boolean).join('\n')
    group.parts=[]
    group.capacity=0
  }
  // Legacy descriptors group allocations by color. An explicit slot can
  // separate same-color buffers, including independently loaded auxiliaries.
  for (const part of r.parts) {
    const owners=groups.filter(g=>g.keys.some(k=>part.slot?part.slot===k:ports[k].tone===part.color))
    for (const group of owners) {
      group.parts.push(part)
      group.capacity+=part.bytes/owners.length
    }
  }
  return groups
}

export function bufferSnapshot(plan,lane,overview,time) {
  const {task,op,item,section,block}=lane
  const {loop,program}=plan
  if (plan.program.groups) return declaredSnapshot(plan,lane,overview,time)
  const final=section==='finish'
  const local=loop.merge && !final
  const arrived=op && time===lane.end
  const written=!!(op?.commit && arrived)
  const slots=resident(plan,lane,arrived)
  const held=slots.get(loop.output.key)
  const running=op && !item.skip && !arrived
  const updating=!!(running && op.kind==='compute' && op.key===loop.output.key &&
    !(loop.whole && !block.hits))
  const draining=!!(running && op.commit)
  const persistent=loop.whole || local
  const tile=task && tileRef(plan,task,final?lane.final:lane.tile,undefined,final)
  const ref=loop.whole && task?partitionRef(plan,task.index):local?null:tile
  const range=final?item.ranges.final:persistent?task?.output:block?.output
  const id=local?'局部累加':ref?.tag??'—'
  const idle=section==='idle' || !task
  const waiting=!overview && section==='host'
  const state=idle?'空闲':waiting?'等待下发':overview?loop.whole?'整区暂存':local?'局部累加':'按块暂存':
    written?'已写回':draining?'写回中':
    section==='after'?op.kind==='sync'?'等待同步':'合并中':
    section==='before'?!held?'初始化':'已初始化':
    updating?persistent?'更新中':'计算中':
    held?persistent?'驻留':op.kind==='compute'?'待写回':'已暂存':
    section==='enter'?'取初值':final?'读回中':'待计算'
  const result={held,ref:idle || waiting?null:ref,id:idle || waiting?'—':id,range,
    state,updating,draining,written,locked:!!held && persistent && !draining,local}
  const note=idle?'本核无在用数据':waiting?'等待下发':
    program.gate==='dcache'?'逐点读入 Scalar · 不经 UB':
    section==='enter'?'先搬入整区初值':section==='before'?'先初始化局部累加结果':
    section==='leave' || section==='after'?'本轮输入已处理完':written?'本块已写回':''
  const feed={ref:note?null:tile,note}
  return {slots,result,feed}
}

// Replay at most one copy of each declared action preceding the cursor.
// Persistent slots survive tile changes. Streaming slots follow the last
// load, including an in-place overwrite during a later pass.
function declaredSnapshot(plan,lane,overview,time) {
  const {program}=plan,{op,task,block}=lane
  const slots=new Map()
  const arrived=time===lane.end,written=!!op?.commit && arrived
  const draining=!!op?.commit && !arrived
  if (op && !written && !overview) {
    for (const action of program.sequence) {
      if (!task.degree && action.pass && !action.commit) continue
      if (action.when==='stream' && task.resident || action.when==='resident' && !task.resident) continue
      const current=op.index===action.index
      if (current && !arrived) break
      for (const key of action.fills??[]) {
        const group=program.groups.find(b=>b.key===key)
        const {port,capacity}=group
        const count=group.result?task.range.size:group.auxiliary?capacity/4:
          port.unit*(action.eachEdge?1:block.input.size)
        slots.set(key,{port,count,bytes:count*(port.size??4),pass:action.pass})
      }
      if (current) break
    }
  }
  if (op?.commit) for (const group of program.groups)
    if (!op.use.includes(group.key)) slots.delete(group.key)
  const held=slots.has(plan.loop.output.key)
  const result={held,ref:partitionRef(plan,task.index),id:'段 '+task.segment,range:task.output,
    state:written?'已写回':draining?'写回中':held?'锁定留存':'待初始化',written,locked:held && !draining}
  return {slots,result,feed:{ref:tileRef(plan,task,lane.tile)}}
}
