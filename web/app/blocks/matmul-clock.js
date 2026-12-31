import {blockSpan,syncPoints} from '../timeline-sync.js'
import {commandAt} from '../motion.js'
import {hostClock} from './host-clock.js'
import {bytes,interval} from './format.js'
import {div} from './regions.js'

const sections=['enter','kLoop','handoff','ubLoop','leave']
const add=(a,b)=>a+b
const zero={duration:0n,cost:0n,cycles:0,items:0}
const sum=(counts,types,key)=>counts.reduce((v,n,i)=>v+types[i][key]*(typeof v==='bigint'?BigInt(n):n),zero[key])
const replace=(text,fields)=>text.replace(/\{(\w+)\}/g,(_,key)=>fields[key])

// Compile the five sections into constant-stride groups. The last K and
// UB iterations are priced separately, with no GM charge for alignment.
export function matrixProgram(plan,raw) {
  const {p,r,lanes}=plan
  const steps=raw.stages.map(name=>({section:'tile',name,description:name}))
  const ops={}
  let commit
  for (const section of sections) {
    const sequence=raw[section].map(spec=>{
      const kind=spec.direct?'direct':spec.load?'load':spec.write?'write':spec.sync?'sync':'compute'
      const key=spec.load??spec.write,port=p.ports[key]
      const unit=section==='ubLoop'||section==='leave'?'AIV':'AIC'
      const op={...spec,kind,unit,section,stage:steps[spec.stage],duration:BigInt(spec.ms??(kind==='compute'?850:580)),
        key,port:port && {...port,at:key},targets:spec.write?[key]:[],slot:spec.direct??spec.slot??spec.compute}
      if (spec.commit) commit=op
      return op
    })
    ops[section]={sequence}
  }
  ops.finish={duration:0n,sequence:[]}
  plan.program={steps,ops,commit,groups:true}
  const {baseM,baseN,baseK}=p
  function template(m,n) {
    const groups=[],volumes={}
    let duration=0n,cost=0n,reads=0n,writes=0n
    const loops=plan.cuts(m,n),batch=r.ratio*plan.rowLimit(n)
    function group(section,first,repeats,height=m,k=p.k) {
      const {sequence}=ops[section]
      if (!sequence.length || !repeats) return
      const dims={m:height,n,k,ws:height*n}
      const start=duration,before=cost
      let stride=0n,price=0n
      const actions=sequence.map(op=>{
        const {port,kind}=op
        const count=port?port.axes.reduce((v,k)=>v*dims[k],1):0
        const volume=BigInt(count*(port?.size??0))
        const entry={op,volume,start:stride,before:price,count}
        if (port) {
          const key=port.key+(port.prop==='workspace'?kind==='write'?' · 写':' · 读':'')
          const amount=volume*BigInt(repeats)
          volumes[key]=(volumes[key]??0n)+amount
          if (kind==='write') writes+=amount
          else reads+=amount
        }
        price+=volume
        stride+=op.duration
        return entry
      })
      groups.push({start,before,first,repeats,actions,section,stride,price,height})
      cost+=price*BigInt(repeats)
      duration+=stride*BigInt(repeats)
    }
    group('enter',0,1)
    group('kLoop',0,r.depth-1,m,baseK)
    group('kLoop',r.depth-1,1,m,p.k-(r.depth-1)*baseK)
    group('handoff',r.depth-1,1)
    if (loops) {
      group('ubLoop',r.depth,loops-1,batch)
      group('ubLoop',r.depth+loops-1,1,m-(loops-1)*batch)
    }
    group('leave',r.depth+loops-1,1)
    return {groups,duration,cost,volumes,reads,writes,cycles:r.depth+loops,items:m*n}
  }
  const tailM=p.m-(r.rows-1)*baseM,tailN=p.n-(r.cols-1)*baseN
  const types=[template(baseM,baseN),template(baseM,tailN),template(tailM,baseN),template(tailM,tailN)]
  plan.program.template=t=>types[2*Number(t.row===r.rows-1)+Number(t.col===r.cols-1)]
  const volumes={}
  let reads=0n,writes=0n
  for (const lane of lanes) {
    lane.before=(round,key)=>sum(lane.prefix(round),types,key)
    for (const key in zero) lane[key]=lane.before(lane.rounds,key)
    lane.prefix(lane.rounds).forEach((n,i)=>{
      const t=types[i]
      reads+=t.reads*BigInt(n)
      writes+=t.writes*BigInt(n)
      for (const [k,v] of Object.entries(t.volumes)) volumes[k]=(volumes[k]??0n)+v*BigInt(n)
    })
  }
  const relay=Object.values(p.ports).filter(t=>t.prop==='workspace').reduce((sum,t)=>
    sum+(volumes[t.key+' · 写']??0n)+(volumes[t.key+' · 读']??0n),0n)
  plan.traffic={volumes,reads,writes,relay,total:reads+writes,output:BigInt(p.output*p.primary.size),
    work:lanes.map(l=>l.cost),workLabel:'读写',workUnit:'B'}
}

function findRound(lane,value,key) {
  let lo=0,hi=lane.rounds-1
  while (lo<hi) {
    const mid=div(lo+hi,2)
    if (lane.before(mid,key)<=value) lo=mid
    else hi=mid-1
  }
  return lo
}

export function matrixClock(plan,selection) {
  const {p,r,lanes:workers,program}=plan
  const host=hostClock(plan,selection),{commands}=host,launched=BigInt(host.duration)
  const steps=[...host.steps,...program.steps]
  steps.forEach((s,i)=>{s.index=i})
  const longest=workers.reduce((a,b)=>a.duration>b.duration?a:b)
  const duration=launched+longest.duration
  const visible=selection.lanes.map(({summary})=>({...summary,summary}))
  const chosen=visible.findIndex(m=>m.id===selection.point.core)
  // Earlier M rows are full, so worker zero always has a longest program.
  function cursor(lane,pos) {
    const {id}=lane
    const elapsed=pos-launched
    const idle=elapsed>=lane.duration,waiting=elapsed<0n
    const round=findRound(lane,elapsed,'duration')
    const task=plan.task(id,round),t=program.template(task)
    const roundStart=launched+lane.before(round,'duration'),roundEnd=roundStart+t.duration
    const base={id,summary:lane,task,roundStart,roundEnd,cycle:lane.before(round,'cycles')}
    if (idle || waiting) {
      const tile=idle?task.tiles-1:0
      return {...base,tile,block:plan.slice(task,tile),section:idle?'idle':'host',
        begin:idle?roundEnd:0n,end:idle?duration:launched,spent:idle?lane.cost:0n,
        items:idle?lane.items:0,done:idle?lane.rounds:0}
    }
    const g=t.groups.findLast(g=>roundStart+g.start<=pos)
    const repeat=(pos-roundStart-g.start)/g.stride
    const tile=g.first+Number(repeat),block=plan.slice(task,tile)
    const tileStart=roundStart+g.start+repeat*g.stride
    const a=g.actions.findLast(a=>tileStart+a.start<=pos)
    const {op,volume,count}=a,begin=tileStart+a.start,end=begin+op.duration
    const spent=lane.before(round,'cost')+g.before+repeat*g.price+a.before
    const fields={activation:plan.choice.id,scratch:r.scratchNote,type:p.type,buffer:task.buffer}
    const lines=op.lines.map(line=>replace(line,fields))
    const detail=block.vector?block.stripes.map((s,i)=>
      (r.ratio>1?'AIV '+(id*r.ratio+i)+' ':'')+'M'+interval(s)).join(' · ')+' × N'+interval(block.n):'K'+interval(block.input)
    const label=replace(op.label,fields)
    const item={op,ranges:{m:block.m,n:block.n,k:block.input,stripes:block.stripes},volume,count,detail,label,lines,note:lines.join(' · '),title:label+' · '+bytes(volume)}
    const released=g.section==='leave' && program.commit.section!=='leave'
    const done=round+Number(released)
    const items=lane.before(done,'items')+(g.section==='ubLoop'?block.completedRows*task.n.size:0)
    // A handoff belongs to the final K cut. The release belongs to the
    // final UB cut. The clickable lane rail has exactly one tick per cut.
    const main=t.groups.find(group=>group.section===(block.vector?'ubLoop':'kLoop') &&
      group.first<=tile && tile<group.first+group.repeats)
    const cut=roundStart+main.start+BigInt(tile-main.first)*main.stride
    const tileEnd=tile===task.tiles-1?roundEnd:tile===r.depth-1?
      roundStart+t.groups.find(group=>group.section==='ubLoop').start:cut+main.stride
    return {...base,tile,block,section:'tile',tileStart:tile?cut:roundStart,tileEnd,begin,end,op,item,
      spent,items,done,last:tile===task.tiles-1}
  }
  let cached
  function memoryAt(time) {
    if (cached && cached.from<=time && time<=cached.to) return cached
    const lanes=workers.map(l=>cursor(l,time>0n?time-1n:0n))
    let spent=0n,items=0,from=0n,to=duration
    const perCore=lanes.map(l=>{
      const arrived=time===l.end
      if (arrived) from=to=time
      else {
        if (l.begin && l.begin>=from) from=l.begin+1n
        if (l.end<=to) to=l.end-1n
      }
      spent+=l.spent+(arrived && l.item?l.item.volume:0n)
      const write=arrived && l.op?.commit
      items+=l.items+(write?l.item.count:0)
      return l.done+Number(!!write && l.last)
    })
    return cached={from,to,spent,lanes,completed:{perCore,items,n:perCore.reduce(add,0)}}
  }
  function at(time) {
    const memory=memoryAt(time),lanes=visible.map(v=>memory.lanes[v.id])
    const driver=lanes[chosen].op?chosen:Math.max(0,lanes.findIndex(l=>l.op))
    const event=lanes[driver],command=time<=launched?commandAt(host,Number(time)):null
    const step=event.op?.stage??command?.hostStep??steps[0]
    return {time,lanes,driver,event,command,step,written:memory.completed.n,moving:[{note:event.item?.note}]}
  }
  function rail(core,fraction) {
    const lane=workers[core],k=Math.min(lane.cycles-1,Math.floor(lane.cycles*fraction))
    const round=findRound(lane,k,'cycles')
    return {core,round,tile:k-lane.before(round,'cycles')}
  }
  function syncSpans({core,round,tile,out}) {
    const task=plan.task(core,round),t=program.template(task)
    const origin=launched+workers[core].before(round,'duration')
    // The last K cut hands the accumulator to the UB cut owning this row.
    const row=out==null?0:Math.floor(out/p.n)-task.m.start
    const ub=!task.loops?0:tile>=r.depth?tile-r.depth:Math.max(0,Math.min(task.loops-1,Math.floor(row%task.half/task.limit)))
    return t.groups.flatMap(g=>{
      const vector=g.section==='ubLoop',k=g.section==='kLoop'
      const index=vector?r.depth+ub:k?Math.min(tile,r.depth-1):g.first
      if (index<g.first || index>=g.first+g.repeats) return []
      const start=origin+g.start+BigInt(index-g.first)*g.stride
      return g.actions.map(({op,start:offset})=>blockSpan(op,start+offset,op.duration,
        {local:index===tile,cycle:vector?ub:index,cycles:vector?task.loops:k?r.depth:0}))
    })
  }
  function seekPoint({core,round,tile,out},where) {
    const task=plan.task(core,round),t=program.template(task)
    const origin=launched+workers[core].before(round,'duration')
    const target=where==='write' && task.loops && out!=null?r.depth+Math.floor((Math.floor(out/p.n)-task.m.start)%task.half/task.limit):tile
    const section=target<r.depth?'kLoop':'ubLoop'
    const candidates=t.groups.flatMap(g=>g.actions.map(a=>({g,a})))
    const matches=candidates.filter(({a:{op}})=>typeof where==='object'?op.stage===where:
      where==='compute'?op.kind==='compute' && op.engine!=='MTE1':where==='write'?op.commit:
      where?op.kind==='load' && (where==='load' || op.key===where):op.section===section)
    const sync=typeof where==='object' && matches.find(({a})=>a.op.sync)
    const direct=matches.find(({a})=>a.op.direct)
    const hit=direct || sync || matches.find(({g})=>g.first<=target && target<g.first+g.repeats) || matches[0]
    if (!hit) return typeof where==='object'?null:origin+1n
    const {g,a}=hit
    return origin+g.start+BigInt(Math.min(g.repeats-1,Math.max(0,target-g.first)))*g.stride+a.start+a.op.duration/2n
  }
  function stageTime(frame,stage) {
    if (stage.host) return BigInt(stage.finish)
    const l=frame.lanes[chosen]
    return seekPoint({core:l.id,round:l.task.round,tile:l.tile},stage)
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
  const work={spent:t=>memoryAt(t).spent,committed:t=>memoryAt(t).completed.items,
    atBudget(amount) {
      if (amount>=plan.traffic.total) return p.output
      let lo=launched,hi=duration
      while (lo<hi) {
        const mid=(lo+hi+1n)/2n
        if (memoryAt(mid).spent<=amount) lo=mid
        else hi=mid-1n
      }
      return memoryAt(lo).completed.items
    }}
  const scale=Number(duration>10000000n?10000000n:duration)
  const fromRail=q=>BigInt(Math.round(Math.max(0,Math.min(1,q))*scale))*duration/BigInt(scale)
  return {program,duration,visible,chosen,host,commands,steps,launched,at,work,memoryAt,scale,fromRail,
    rail,stageTime,
    ...syncPoints(selection.point,launched,syncSpans,seekPoint),boundary,writeCount:r.tasks}
}
