import {blockSpan,syncPoints} from '../timeline-sync.js'
import {commandSequence} from '../dispatch.js'
import {commandAt} from '../motion.js'

// One logical round illustrates the per-lane loop body. Index every stage
// directly so that a tail tile never requires walking the preceding grid.
export function simtClock(plan,selection) {
  const {r,lanes}=plan,visible=selection.lanes,chosen=visible.indexOf(selection.selected)
  // Keep quarter-wave commits and the instruction boundaries on whole ticks.
  const launched=4800n,unit=1600n
  const host={section:'host',host:true,name:'Host 选路',description:plan.dispatch.note,begin:0,finish:Number(launched)}
  const commands=commandSequence(plan.dispatch,[host],host.finish)
  for (const command of commands) command.hostStep=host
  const ops=r.stages.map(([name,kind,code,description])=>({name,kind,code,description,section:'tile'}))
  const span=BigInt(ops.length)*unit,duration=launched+span*BigInt(lanes[0].rounds)
  function at(time) {
    const start=time<=launched,elapsed=start?0n:time-launched-1n
    const round=Number(elapsed/span),i=Number(elapsed%span/unit)
    const roundStart=launched+span*BigInt(round),roundEnd=roundStart+span
    const step=start?host:ops[i],begin=start?0n:roundStart+unit*BigInt(i),end=start?launched:begin+unit
    const group=visible.map(({id,summary})=>({
      id,i,round,task:plan.task(id,Math.min(round,summary.rounds-1)),idle:round>=summary.rounds,
      begin,end,roundStart,roundEnd,tileStart:roundStart,tileEnd:roundEnd,tile:0,
      note:step.description,section:step.section,op:start?null:step
    }))
    const event=group[chosen],written=Math.min(r.tasks,(round+Number(time===roundEnd))*r.blocks)
    return {time,step,event,lanes:group,moving:[event],written,command:start?commandAt({commands},Number(time)):null,
      fraction:Number(time-begin)/Number(end-begin)}
  }
  function syncSpans({round}) {
    const start=launched+BigInt(round)*span
    // These block stages cover several instructions (index/load/encode and
    // readKey/decode/store). Seek by the entire stage, not just load or store.
    return ops.map((op,i)=>blockSpan(op,start+BigInt(i)*unit,unit,
      op.kind==='load' || op.kind==='write'?{substage:undefined}:{}))
  }
  function seekPoint({round},where) {
    const index=where==='write'?ops.findIndex(s=>s.kind==='write'):Math.max(0,ops.indexOf(where))
    return launched+BigInt(round)*span+BigInt(index)*unit+unit/2n
  }
  function boundary(time,dir,fine) {
    if ((dir>0 && time>=duration)||(dir<0 && !time)) return time
    if (dir>0?time<launched:time<=launched) {
      if (!fine) return dir>0?launched:0n
      const cmd=commandAt({commands},Number(time)+(dir>0?1:0))
      return BigInt(dir>0?cmd.finish:cmd.begin)
    }
    const {event}=at(dir>0?time+1n:time)
    return dir>0?(fine?event.end:event.roundEnd):(fine?event.begin:event.roundStart)
  }
  const scale=Math.min(1e7,Number(duration))
  return {commands,program:ops,visible,chosen,steps:[host,...ops],at,duration,launched,scale,writeCount:r.tasks,
    boundary,
    ...syncPoints(selection.point,launched,syncSpans,seekPoint),stageTime:(frame,stage)=>stage.host?launched:seekPoint(frame.event,stage),
    fromRail:f=>BigInt(Math.round(Math.max(0,Math.min(1,f))*scale))*duration/BigInt(scale)}
}
