import {blockSpan,syncPoints} from '../timeline-sync.js'
// Random access by wave / sweep / step. Even a very large batch only
// allocates the instruction templates and the currently visible cores.
export function linalgClock(plan,selection) {
  const {program,p,r}=plan
  const visible=selection.lanes,chosen=visible.indexOf(selection.selected)
  const launched=1700n,unit=900n
  const host={section:'host',host:true,name:'分核与切分',description:r.summary,begin:0,finish:Number(launched)}
  const steps=[host],groups=[]
  let length=0,volume=0
  for (const [phase,ops] of Object.entries(program)) {
    if (!ops.length) continue
    const count=['forward','reverse'].includes(phase)?p.order:1
    const stride=ops.length,bytes=ops.reduce((sum,op)=>sum+op.bytes,0)
    groups.push({phase,ops,count,stride,bytes,start:length,volume})
    steps.push(...ops)
    length+=count*stride
    volume+=count*bytes
  }
  const rounds=plan.lanes[0].rounds,span=BigInt(length)*unit
  const duration=launched+BigInt(rounds)*span
  function position(time) {
    const elapsed=time>launched?time-launched-1n:0n
    const round=Number(elapsed/span)
    const start=launched+BigInt(round)*span
    const index=Number(elapsed%span/unit)
    const g=groups.findLast(g=>g.start<=index)
    const local=index-g.start,i=local%g.stride,j=Math.floor(local/g.stride)
    const op=g.ops[i],begin=start+BigInt(index)*unit,end=begin+unit
    const tile=g.phase==='leave'?plan.lanes[0].first.tiles-1:g.phase==='reverse'?p.order+j:j
    const tileStart=begin-BigInt(i)*unit,tileEnd=tileStart+BigInt(g.stride)*unit
    const before=round*r.parallel,active=Math.min(r.tasks-before,r.parallel)
    const done=time===duration?r.tasks:before
    const cost=g.volume+g.bytes*j+g.ops.slice(0,i+Number(time===end)).reduce((s,o)=>s+o.bytes,0)
    const spent=BigInt(before)*BigInt(volume)+BigInt(active)*BigInt(cost)
    return {round,tile,op,begin,end,tileStart,tileEnd,roundStart:start,roundEnd:start+span,done,spent}
  }
  function at(time) {
    const pos=position(time),onHost=time<=launched
    const step=onHost?host:pos.op
    const lanes=visible.map(({id,summary})=>{
      // Idle groups still participate in both barriers of a partial wave.
      const idle=pos.round>=summary.rounds
      const task=plan.task(id,Math.min(pos.round,summary.rounds-1))
      const block=plan.slice(task,pos.tile,pos.tile+1)
      const owner=id===block.owner
      const active=!onHost && (step.kind==='sync' || !idle && (step.who==='owner'?owner:step.who==='peers'?!owner:true))
      const op=onHost?null:step.lastCode && block.step===p.order-1?{...step,code:step.lastCode}:step
      return {...pos,id,task,block,idle,active,owner,item:op,op,section:step.section,
        begin:onHost?0n:pos.begin,end:onHost?launched:pos.end,note:step.description}
    })
    const event=lanes[chosen]
    return {time,event,lanes,step,written:pos.done,driver:chosen,moving:[event],
      command:onHost?{hostStep:host}:null,fraction:Number(time-event.begin)/Number(event.end-event.begin)}
  }
  function syncSpans({round,tile}) {
    const start=launched+BigInt(round)*span
    return groups.flatMap(g=>{
      const cycle=g.count===1?0:tile%p.order
      const local=g.phase===(tile>=p.order?'reverse':'forward')
      return g.ops.map((op,i)=>blockSpan(op,start+BigInt(g.start+cycle*g.stride+i)*unit,
        unit,{cycle,cycles:g.count,local}))
    })
  }
  function seekPoint(point,where) {
    const {round,tile}=point
    const target=tile>=p.order?'reverse':'forward'
    const g=groups.find(g=>typeof where==='object'?g.ops.includes(where):
      where==='write'?g.phase==='leave':where==='load'?g.phase==='enter':g.phase===target)
    if (!g) return null
    const i=typeof where==='object'?g.ops.indexOf(where):Math.max(0,g.ops.findIndex(op=>op.kind==='compute' && g.phase===target))
    return launched+BigInt(round)*span+BigInt(g.start+(g.count===1?0:tile%p.order)*g.stride+i)*unit+unit/2n
  }
  function boundary(time,dir,fine) {
    if (dir>0 && time>=duration || dir<0 && !time) return time
    if (dir>0?time<launched:time<=launched) return dir>0?launched:0n
    const pos=position(dir>0?time+1n:time)
    return dir>0?fine?pos.end:pos.tileEnd:fine?pos.begin:pos.tileStart
  }
  const scale=Number(duration>10000000n?10000000n:duration)
  const fromRail=f=>BigInt(Math.round(Math.max(0,Math.min(1,f))*scale))*duration/BigInt(scale)
  return {program,steps,at,visible,chosen,duration,launched,scale,fromRail,boundary,
    ...syncPoints(selection.point,launched,syncSpans,seekPoint),
    host:{model:{}},writeCount:r.tasks,
    stageTime:(frame,stage)=>stage.host?launched:seekPoint(frame.event,stage),
    work:{spent:t=>position(t).spent,committed:t=>position(t).done*(p.rhs?p.order:p.order**2)}}
}
