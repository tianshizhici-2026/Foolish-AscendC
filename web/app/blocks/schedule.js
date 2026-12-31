import {blockSpan,syncPoints} from '../timeline-sync.js'
import {simtClock} from './simt-clock.js'
import {attentionClock} from './attention-clock.js'
import {linalgClock} from './linalg-clock.js'
import {matrixClock} from './matmul-clock.js'
import {segmentClock} from './segment-clock.js'
import {hostClock} from './host-clock.js'
import {commandAt} from '../motion.js'
import {describeAction} from './program.js'
import {div,span} from './regions.js'
import {rowsBefore} from './traffic.js'
import {slice} from './window.js'
import {workClock} from './work-clock.js'

// Find the last boundary at or before time. No loop here is proportional
// to the requested iteration. Fixed-size loops use division directly.
function locate(count,time,prefix,unit) {
  if (unit) return Math.min(count,Number(time/unit))
  let lo=0,hi=count
  while (lo<hi) {
    const mid=Math.ceil((lo+hi)/2)
    if (prefix(mid)<=time) lo=mid
    else hi=mid-1
  }
  return lo
}
const max=(a,b)=>a>b?a:b
const clamp=(value,top)=>value<0n?0n:value>top?top:value
const asTime=t=>typeof t==='bigint'?t:BigInt(Math.max(0,Math.round(t)))
const preceding=t=>t>0n?t-1n:0n

// A core's timeline has a dense outer loop of tasks, an inner loop of
// tiles, and optionally a sparse loop over the matching rows in each tile.
// Prefix lengths are formulas. Even a seek to the final iteration creates
// just one block, one event and one address window per displayed core.
export function schedule(plan,selection) {
  if (plan.simt) return simtClock(plan,selection)
  if (plan.attention) return attentionClock(plan,selection)
  if (plan.linalg) return linalgClock(plan,selection)
  if (plan.matmul) return matrixClock(plan,selection)
  if (plan.segmented) return segmentClock(plan,selection)
  const {program}=plan
  const {ops,commit}=program
  const {p,r}=plan
  const {before,enter,tile,matches,leave,after,finish}=ops
  const host=hostClock(plan,selection)
  const {commands,duration:hostMs}=host
  const steps=[...host.steps,...program.steps]
  steps.forEach((s,i)=>{s.index=i})
  const launched=BigInt(hostMs),begin=launched+before.duration
  const machines=plan.lanes.map(lane=>{
    const {id,first,rounds}=lane
    const fixed=enter.duration+leave.duration+BigInt(first?.tiles??0)*tile.duration
    const roundAt=k=>BigInt(k)*fixed+
      (matches.duration?BigInt(rowsBefore(plan,id,k))*matches.duration:0n)
    const end=roundAt(rounds)
    const countFinal=finish.duration && first?div(first.owned.size,r.tile):0
    const outputs=commit.section==='finish'?countFinal:commit.section==='leave'?rounds:lane.cycles
    return {id,first,rounds,fixed,roundAt,end,countFinal,outputs,summary:lane}
  })
  const loopTime=machines.reduce((v,m)=>max(v,m.end),0n)
  const joined=begin+loopTime
  const finalStart=joined+after.duration
  const duration=finalStart+BigInt(Math.max(...machines.map(m=>m.countFinal)))*finish.duration
  const visible=selection.lanes.map(l=>machines[l.id])
  const chosen=visible.findIndex(m=>m.id===selection.point.core)
  // Keep a longest-running worker in view when the selected one has fewer
  // matches. The third lane still represents a real worker, never a sum.
  const longest=machines.reduce((a,b)=>b.end>a.end?b:a)
  if (!visible.includes(longest) && visible.every(m=>m.end<longest.end)) {
    const i=visible.findIndex((m,j)=>j!==chosen && m.id!==0)
    if (i>=0) visible[i]=longest
  }
  const writeCount=machines.reduce((n,m)=>n+m.outputs,0)
  const complete={start:duration,end:duration,n:writeCount,items:p.output,perCore:machines.map(m=>m.outputs)}
  const roundsAt=(m,t)=>locate(m.rounds,clamp(t-begin,m.end),m.roundAt,matches.duration?null:m.fixed)
  let previousCount
  function completed(t) {
    const time=asTime(t)
    if (time>=duration) return complete
    if (previousCount && time>=previousCount.start && time<previousCount.end) return previousCount
    const tasks=commit.section==='leave'
    const startAt=commit.section==='finish'?finalStart:begin+enter.duration
    const stride=commit.section==='finish'?finish.duration:tile.duration
    const fixed=tasks?0:Number(clamp(time-startAt,duration)/stride)
    let start=0n,end=duration,n=0,items=0
    const perCore=Array(machines.length).fill(0)
    // The next completion may belong to an off-screen worker. Cache only
    // the interval in which no worker can change the total, in either direction.
    for (const m of machines) {
      if (!m.outputs) continue
      const k=tasks?roundsAt(m,time):Math.min(fixed,m.outputs)
      perCore[m.id]=k
      n+=k
      const extent=commit.section==='finish'?m.first.owned.size:m.summary.elements
      items+=Math.min(extent,k*(tasks?m.first.range.size:r.tile))
      const boundary=i=>tasks?begin+m.roundAt(i):startAt+BigInt(i)*stride
      if (k) start=max(start,boundary(k))
      if (k<m.outputs) {
        const next=boundary(k+1)
        if (next<end) end=next
      }
    }
    previousCount={start,end,n,items,perCore}
    return previousCount
  }
  const writesAt=time=>completed(time).n

  // Resolve when an arbitrary output address has its final value. Used for
  // the persistent GM fill, including out-of-order completion on busy cores.
  function writtenAt(address) {
    if (commit.section==='finish') {
      const width=machines[0].first.owned.size
      return finalStart+BigInt(Math.floor((address%width)/r.tile)+1)*finish.duration
    }
    if (commit.section==='leave') {
      const index=Math.floor(address/(r.chunk*(plan.byRow?p.c:1)))
      return begin+machines[index%r.blocks].roundAt(Math.floor(index/r.blocks)+1)
    }
    const m=machines.find(v=>v.first && address<v.first.range.end)
    return begin+enter.duration+BigInt(Math.floor((address-m.first.range.start)/r.tile)+1)*tile.duration
  }
  function tileAt(task,k) {
    let length=BigInt(k)*tile.duration
    if (matches.duration && k) {
      const prefix=span(0,Math.min(k*r.tile,p.e)*p.c)
      length+=BigInt(plan.map.hits(prefix,task.output)/p.c)*matches.duration
    }
    return length
  }
  function bounds(m,task,block) {
    const roundStart=begin+m.roundAt(task.round)
    const tilesStart=roundStart+enter.duration
    const tileStart=tilesStart+tileAt(task,block?.first??0)
    const rows=matches.duration && block?block.hits/p.c:0
    const matchStart=tileStart+tile.duration
    const tileEnd=matchStart+BigInt(rows)*matches.duration
    const roundEnd=begin+m.roundAt(task.round+1)
    return {roundStart,tilesStart,tileStart,matchStart,tileEnd,roundEnd,rows}
  }
  function syncSpans({core,round,tile:index,out}) {
    const m=machines[core],task=plan.task(core,round)
    const b=bounds(m,task,slice(plan,task,index))
    const spans=[]
    function add(seq,start,extra) {
      for (const op of seq.sequence) spans.push(blockSpan(op,start+op.start,op.duration,extra))
    }
    add(before,launched)
    add(enter,b.roundStart)
    add(tile,b.tileStart,{local:true})
    if (b.rows) add(matches,b.matchStart,{local:true,count:b.rows,stride:matches.duration})
    add(leave,b.roundEnd-leave.duration)
    add(after,begin+m.end)
    if (after.sequence.at(-1)?.kind==='sync') spans.at(-1).end=finalStart
    if (m.countFinal) {
      const offset=(out??task.owned.start)-task.owned.start
      const final=Math.max(0,Math.min(m.countFinal-1,Math.floor(offset/r.tile)))
      add(finish,finalStart+BigInt(final)*finish.duration)
    }
    return spans
  }
  function seekPoint(point,where='block') {
    const m=machines[point.core],task=plan.task(point.core,point.round)
    const b=slice(plan,task,point.tile)
    const span=bounds(m,task,b)
    if (where==='compute') {
      const seq=span.rows?matches:tile
      const calc=seq.sequence.find(op=>op.kind==='compute')??seq.sequence.at(-1)
      return (span.rows?span.matchStart:span.tileStart)+calc.stop
    }
    return (point.tile===0?span.roundStart:span.tileStart)+1n
  }
  // Locate a specific transfer, including a single hit inside a sparse
  // row loop. No preceding row actions are generated during this seek.
  function loadTime(point,op,offset) {
    const m=machines[point.core],task=plan.task(point.core,point.round)
    const b=slice(plan,task,point.tile)
    const clock=bounds(m,task,b)
    const at=op.start+op.duration/2n
    if (op.section==='enter') return clock.roundStart+at
    if (op.section==='tile') return clock.tileStart+at
    if (op.section==='matches') {
      const rows=plan.map.hits(span(b.input.start,offset),task.output)/p.c
      return clock.matchStart+BigInt(rows)*matches.duration+at
    }
    if (op.section==='finish') {
      const k=Math.floor((offset-task.owned.start)/r.tile)
      return finalStart+BigInt(k)*finish.duration+at
    }
    return seekPoint(point)
  }
  function sectionAt(m,pos) {
    const task0=m.first
    if (!task0) return {section:'idle'}
    if (pos<begin)
      return {section:pos<launched?'host':'before',start:launched,task:task0,tile:0}
    const last=m.summary.last
    const tail={task:last,tile:Math.max(0,last.tiles-1)}
    if (pos>=finalStart) {
      if (!finish.duration) return {...tail,section:'idle'}
      const final=Number((pos-finalStart)/finish.duration)
      if (final>=m.countFinal) return {...tail,section:'idle',final:m.countFinal-1}
      return {...tail,section:'finish',final,start:finalStart+BigInt(final)*finish.duration}
    }
    const localEnd=begin+m.end
    if (pos>=localEnd) {
      // A worker submits its partials as soon as its own loop ends.
      // Only the explicit barrier waits for the last worker.
      if (after.duration) {
        const barrier=after.sequence.at(-1)
        const waiting=barrier.kind==='sync' && pos>=localEnd+barrier.start
        if (waiting || pos<localEnd+after.duration)
          return {...tail,section:'after',start:localEnd,barrier:waiting?barrier:null}
      }
      return {...tail,section:'idle'}
    }
    const round=roundsAt(m,pos)
    const task=round?plan.task(m.id,round):task0
    const start=begin+m.roundAt(round)
    if (pos<start+enter.duration) return {section:'enter',start,task,tile:0}
    const stop=begin+m.roundAt(round+1)-leave.duration
    if (pos>=stop) return {section:'leave',start:stop,task,tile:task.tiles-1}
    const offset=pos-start-enter.duration
    const n=locate(task.tiles,offset,k=>tileAt(task,k),matches.duration?null:tile.duration)
    const tileStart=start+enter.duration+tileAt(task,n)
    const inMatches=pos-tileStart-tile.duration
    if (inMatches<0n) return {section:'tile',start:tileStart,task,tile:n}
    const ordinal=Number(inMatches/matches.duration)
    return {section:'matches',task,tile:n,ordinal,start:tileStart+tile.duration+BigInt(ordinal)*matches.duration}
  }
  function resolve(m,pos) {
    const c=sectionAt(m,pos)
    const {section,start,task}=c
    const block=task?slice(plan,task,c.tile):null
    const cursor={...c,block,id:m.id,summary:m.summary}
    if (task) Object.assign(cursor,bounds(m,task,block))
    if (section==='idle' || section==='host') {
      const idleStart=task?finish.duration && pos>=finalStart?
        finalStart+BigInt(m.countFinal)*finish.duration:begin+m.end:0n
      return {...cursor,begin:section==='host'?0n:idleStart,
        end:section==='host'?launched:pos<joined?joined:duration}
    }
    const op=c.barrier??ops[section].sequence.find(o=>pos-start<o.stop)
    const item=describeAction(plan,program,op,cursor)
    return {...cursor,item,op,begin:start+op.start,end:c.barrier?finalStart:start+op.stop,
      phaseBegin:start+op.phaseStart,phaseEnd:c.barrier?finalStart:start+op.phaseEnd}
  }
  const cache=[]
  function worker(m,pos) {
    const prior=cache[m.id]
    if (prior && pos>=prior.begin && pos<prior.end) return prior
    return cache[m.id]=resolve(m,pos)
  }
  // The drawing has three core lanes. GM is shared by all workers, so
  // any core's operation boundary can change a cell, even when off screen.
  // Keep exact endpoints separate: the operation is still visible then,
  // but its data has arrived.
  let snapshot
  function memoryAt(value) {
    const time=clamp(asTime(value),duration)
    if (snapshot && time>=snapshot.from && time<=snapshot.to) return snapshot
    const pos=preceding(time)
    const lanes=machines.map(m=>worker(m,pos))
    let from=0n,to=duration
    for (const l of lanes) {
      if (time===l.end) { from=to=time;break }
      from=max(from,l.begin?l.begin+1n:0n)
      if (l.end<=to) to=l.end-1n
    }
    snapshot={lanes,from,to,completed:completed(time)}
    return snapshot
  }
  function at(value) {
    const time=clamp(asTime(value),duration)
    const pos=preceding(time)
    const lanes=visible.map(m=>worker(m,pos))
    const command=time<=launched?commandAt({commands},Number(time)):null
    const driver=lanes[chosen].op?chosen:Math.max(0,lanes.findIndex(l=>l.op))
    const event=lanes[driver]
    const step=event.op?.stage??command?.hostStep??host.steps[0]
    const note=event.item?.note??command?.note??step.description
    return {time,lanes,driver,event,step,command,written:writesAt(time),moving:[{note}]}
  }
  function boundary(time,dir,granular) {
    const t=asTime(time)
    if (dir<0 && t===0n || dir>0 && t===duration) return t
    if (dir>0?t<launched:t<=launched) {
      if (!granular) {
        const at=dir>0?host.boundaries.find(n=>n>t):host.boundaries.findLast(n=>n<t)
        return BigInt(at??0)
      }
      const marker=dir>0?commands.find(c=>c.finish>t):commands.findLast(c=>c.finish<t)
      return BigInt(marker?.finish??0)
    }
    const {event}=at(dir>0?t+1n:t)
    if (granular) return dir>0?event.end:event.begin
    return dir>0?event.phaseEnd:event.phaseBegin
  }
  function stageTime(frame,stage) {
    if (stage.host) return BigInt(stage.finish)
    const lane=frame.event.task?frame.event:frame.lanes[chosen]
    switch (stage.section) {
      case 'before': return begin
      case 'enter': return lane.tilesStart
      case 'tile': return lane.tileStart+stage.stop
      case 'matches': return lane.rows ? lane.matchStart+BigInt(lane.ordinal??0)*matches.duration+stage.stop:null
      case 'leave': return lane.roundEnd
      case 'after': return finalStart
      case 'finish': return duration
    }
  }
  const scale=Number(duration>10000000n?10000000n:duration)
  const fromRail=q=>BigInt(Math.round(Math.max(0,Math.min(1,q))*scale))*duration/BigInt(scale)
  const work=workClock({plan,program,machines,launched,begin,joined,finalStart,duration,sectionAt,completed})
  return {program,duration,commands,steps,visible,chosen,host,launched,begin,joined,finalStart,writeCount,
    scale,fromRail,at,boundary,
    ...syncPoints(selection.point,launched,syncSpans,seekPoint),loadTime,stageTime,writesAt,writtenAt,work,memoryAt}
}
