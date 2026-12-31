import {blockSpan,syncPoints} from '../timeline-sync.js'
import {commandAt} from '../motion.js'
import {hostClock} from './host-clock.js'
import {bytes,interval} from './format.js'
import {span} from './regions.js'

// Invert a monotone prefix of stripes. The same prefixes are used for
// playback time, the rail, seeking to a task and counting transferred bytes.
function stripe(lane,key,value) {
  let lo=0,hi=lane.runs.length-1
  while (lo<hi) {
    const m=Math.ceil((lo+hi)/2)
    if (lane.runs[m][key]<=value) lo=m
    else hi=m-1
  }
  return lane.runs[lo]
}

function location(plan,task,block,op,edge) {
  const port=op.port
  if (op.kind==='write') return task.output
  if (op.kind==='compute') return block.input
  if (port.prop==='indices') return span(task.segment,task.segment+2)
  const first=block.input.start+(edge??0)
  const last=edge==null?block.input.end:first+1
  const start=first*port.stride+(task.head??0)*port.unit
  return span(start,start+(last-first-1)*port.stride+port.unit)
}

export function segmentClock(plan,selection) {
  const {program,lanes:workers,r,p}=plan
  const host=hostClock(plan,selection),{commands}=host
  const launched=BigInt(host.duration)
  const steps=[...host.steps,...program.steps]
  steps.forEach((s,i)=>{s.index=i})
  const longest=workers.reduce((a,b)=>a.duration>b.duration?a:b)
  const duration=launched+longest.duration
  const visible=selection.lanes.map(({id})=>({...workers[id],summary:workers[id]}))
  const chosen=visible.findIndex(m=>m.id===selection.point.core)
  if (visible.every(m=>m.duration<longest.duration)) {
    const i=visible.findIndex((_,i)=>i!==chosen)
    if (i>=0) visible[i]={...longest,summary:longest}
  }
  const atRound=(s,round)=>launched+s.duration+BigInt(round-s.rounds)*s.t.duration
  function cursor(m,pos) {
    const {id}=m
    if (!m.rounds) return {id,section:'idle',begin:0n,end:duration,spent:0n,done:0}
    const offset=pos-launched
    const idle=offset>=m.duration,waiting=offset<0n
    const s=stripe(m,'duration',offset),t=s.t
    const round=waiting?0:idle?m.rounds-1:s.rounds+Number((offset-s.duration)/t.duration)
    const task=plan.task(id,round)
    const roundStart=atRound(s,round),roundEnd=roundStart+t.duration
    const base={task,id,roundStart,roundEnd,summary:m,cycle:s.cycles+(round-s.rounds)*s.tiles}
    if (idle || waiting) {
      const tile=idle?task.tiles-1:0
      return {...base,section:idle?'idle':'host',begin:idle?roundEnd:0n,end:idle?duration:launched,
        tile,block:plan.slice(task,tile),spent:idle?m.cost:0n,done:idle?m.rounds:0}
    }
    const elapsed=pos-roundStart
    const g=t.groups.findLast(g=>g.start<=elapsed)
    const repeat=(elapsed-g.start)/g.stride
    const tile=g.first+Number(repeat),block=plan.slice(task,tile)
    const tileStart=roundStart+g.start+repeat*g.stride
    const inner=pos-tileStart-g.once
    const edge=inner<0n?null:Number(inner/g.per)
    const start=edge==null?tileStart:tileStart+g.once+BigInt(edge)*g.per
    const actions=edge==null?g.prefix:g.edge
    const entry=actions.findLast(a=>a.start<=pos-start)
    const {volume,scale}=entry
    const op=task.degree?entry.op:{...entry.op,...entry.op.empty}
    const begin=start+entry.start,end=begin+op.duration
    const spent=s.cost+BigInt(round-s.rounds)*t.cost+g.cost+repeat*g.price+entry.before+
      (edge==null?0n:g.base+BigInt(edge)*g.extra)
    const range=location(plan,task,block,op,edge)
    const count=op.kind==='compute'?edge==null?block.input.size:1:op.kind==='write'?
      op.targets.reduce((a,k)=>a+p.ports[k].unit,0):op.port.unit*scale
    const step=op.kind==='load' && task.head!=null && op.port.prop==='input' && scale>1
    const detail=step?`间隔 ${op.port.stride} 项 · ${scale} 次读取`:interval(range)
    const item={op,range,ranges:{},volume,count,detail,note:op.note,title:op.label+' '+bytes(volume)}
    const reducing=program.reduction===op
    const accumulated=op.commit?task.degree:op.pass===program.reduction?.pass?
      block.input.start-task.input.start+(edge??0):0
    return {...base,accumulated,reducing,section:!op.pass?'pointer':op.commit?'leave':'tile',op,item,block,tile,edge,
      begin,end,start,tileStart,tileEnd:tileStart+g.stride,spent,done:round,pass:op.pass}
  }
  let cached
  function memoryAt(time) {
    if (cached && time>=cached.from && time<=cached.to) return cached
    const pos=time>0n?time-1n:0n
    const lanes=workers.map(m=>cursor(m,pos))
    let from=0n,to=duration,spent=0n
    const perCore=lanes.map(l=>{
      const arrived=time===l.end
      if (arrived) from=to=time
      else {
        if (l.begin>=from && l.begin) from=l.begin+1n
        if (l.end<=to) to=l.end-1n
      }
      spent+=l.spent+(arrived && l.item?l.item.volume:0n)
      return l.done+Number(arrived && !!l.op?.commit)
    })
    const n=perCore.reduce((a,b)=>a+b,0)
    return cached={from,to,lanes,spent,completed:{n,items:n*r.chunk,perCore}}
  }
  function at(time) {
    const memory=memoryAt(time)
    const lanes=visible.map(m=>memory.lanes[m.id])
    const driver=lanes[chosen].op?chosen:Math.max(0,lanes.findIndex(l=>l.op))
    const event=lanes[driver]
    const command=time<=launched?commandAt(host,Number(time)):null
    const step=event.op?.stage??command?.hostStep??steps[0]
    return {time,lanes,driver,event,command,step,written:memory.completed.n,moving:[{note:event.item?.note}]}
  }
  function syncSpans({core,round,tile}) {
    const s=stripe(workers[core],'rounds',round),origin=atRound(s,round)
    return s.t.groups.flatMap(g=>{
      const first=(g.prefix[0]??g.edge[0]).op
      const local=first.pass && !first.commit
      if (local && (tile<g.first || tile>=g.first+g.repeats)) return []
      const start=origin+g.start+(local?BigInt(tile-g.first)*g.stride:0n)
      return [...g.prefix.map(a=>blockSpan(a.op,start+a.start,a.op.duration,{local})),
        ...g.edge.map(a=>blockSpan(a.op,start+g.once+a.start,a.op.duration,
          {local,count:g.count,stride:g.per}))]
    })
  }
  function seekPoint(point,where) {
    const {core,round,tile}=point
    const lane=workers[core],s=stripe(lane,'rounds',round)
    const origin=atRound(s,round)
    const stage=typeof where==='object'
    for (const g of stage?s.t.groups.toReversed():s.t.groups) {
      if (tile<g.first || tile>=g.first+g.repeats) {
        const first=(g.prefix[0]??g.edge[0]).op
        if (first.pass && !first.commit) continue
      }
      const actions=[...g.prefix,...g.edge]
      for (const a of stage?actions.reverse():actions) {
        const {op}=a
        const match=typeof where==='object'?op.stage===where:where==='compute'?op.kind==='compute':
          where==='write'?op.commit:where?op.key===where:op.kind==='load' && op.pass
        if (match) {
          const block=op.commit || !op.pass?0:tile-g.first
          const edge=stage && op.eachEdge && op.kind==='compute'?Math.floor(g.count/2):0
          return origin+g.start+BigInt(block)*g.stride+
            (op.eachEdge?g.once+BigInt(edge)*g.per:0n)+a.start+op.duration/2n
        }
      }
    }
    return where && typeof where==='object'?null:origin+s.t.duration-1n
  }
  function stageTime(frame,stage) {
    if (stage.host) return BigInt(stage.finish)
    const l=frame.lanes[chosen]
    const point={core:l.id,round:l.task.round,tile:l.tile}
    // Stage buttons land on the arithmetic, even if a reread precedes it.
    return seekPoint(point,stage)
  }
  function rail(core,fraction) {
    const m=workers[core]
    const k=Math.min(m.cycles-1,Math.floor(m.cycles*fraction))
    const s=stripe(m,'cycles',k)
    return {core,round:s.rounds+Math.floor((k-s.cycles)/s.tiles),tile:(k-s.cycles)%s.tiles}
  }
  function boundary(time,dir,fine) {
    if (dir<0 && !time || dir>0 && time===duration) return time
    if (dir>0?time<launched:time<=launched) {
      const stops=fine?commands.map(c=>c.finish):host.boundaries
      return BigInt((dir>0?stops.find(n=>n>time):stops.findLast(n=>n<time))??0)
    }
    const {event}=at(dir>0?time+1n:time)
    return dir>0?event.end:event.begin
  }
  const work={spent:t=>memoryAt(t).spent,committed:t=>memoryAt(t).completed.items}
  const scale=Number(duration>10000000n?10000000n:duration)
  const fromRail=q=>BigInt(Math.round(Math.max(0,Math.min(1,q))*scale))*duration/BigInt(scale)
  return {program,duration,visible,chosen,host,commands,steps,launched,at,work,memoryAt,scale,fromRail,
    rail,stageTime,
    ...syncPoints(selection.point,launched,syncSpans,seekPoint),boundary,writeCount:r.tasks}
}
