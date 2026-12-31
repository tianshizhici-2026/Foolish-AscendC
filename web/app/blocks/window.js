import {firstHit,indexRange,indexEntries,span,whole} from './regions.js'

export function limit(v,max) {
  return Math.max(0,Math.min(max,Number.isSafeInteger(v)?v:0))
}

// Compute one interval of tile iterations in O(1), not one object per tile.
export function slice(plan,task,first,last=first+1) {
  if (!task || first>=task.tiles || first>=last) return null
  if (plan.slice) return plan.slice(task,first,last)
  const {p,r,map}=plan
  const end=Math.min(last,task.tiles)
  const sub=span(first*r.tile,Math.min(task.iterations,end*r.tile))
  let {input,output}=task
  if (r.split==='scan') output=span(task.range.start+sub.start,task.range.start+sub.end)
  else if (r.split==='rows') input=span(sub.start*p.c,sub.end*p.c)
  else {
    input=span(task.input.start+sub.start,task.input.start+sub.end)
    if (r.split==='balanced') output=input
  }
  const hits=map.hits(input,output)
  const indices=indexRange(p,input)
  const indexReads=r.split==='scan' ? BigInt(output.size)*BigInt(p.e) :
    BigInt(r.split==='rows'?sub.size:indexEntries(p,input,r.tile))
  const reads=r.split==='rows' || r.split==='scan' ? hits : input.size
  return {first,end,count:end-first,sub,input,output,hits,indices,indexReads,reads,task}
}

export function locate(plan,address,source) {
  const {p,r,map}=plan
  const out=limit(address,p.output-1)
  if (plan.locate) return plan.locate(out,source)
  const seq=map.contributors(out,whole(p.input))
  const src=source??(seq.count ? seq.first : 0)
  const id=r.split==='partial' ? Math.floor(src/r.chunk) :
    r.split==='balanced' ? plan.lanes.find(l=>out<l.first.range.end).id :
    Math.floor(out/(r.chunk*(plan.byRow?p.c:1)))
  const core=id%r.blocks,round=Math.floor(id/r.blocks)
  const task=plan.task(core,round)
  const offset=r.split==='scan' ? out-task.range.start :
    r.split==='rows' ? Math.floor(src/p.c) : src-task.input.start
  return {core,round,tile:Math.floor(offset/r.tile),out}
}
export function locateInput(plan,offset) {
  const src=limit(offset,plan.p.input-1)
  return locate(plan,plan.map.target(src),src)
}
export function representatives(count,core) {
  if (count<=3) return Array.from({length:count},(_,i)=>i)
  return [0,core===0 ? 1 : core===count-1 ? count-2 : core,count-1]
}
export function inspect(plan,requested={}) {
  const core=limit(requested.core,plan.activeCores-1)
  const round=limit(requested.round,plan.lanes[core].rounds-1)
  const focus=plan.task(core,round)
  const tile=limit(requested.tile,focus.tiles-1)
  const lanes=representatives(plan.segmented?plan.activeCores:plan.r.blocks,core).map(id=>{
    const task=plan.task(id,round)
    const block=slice(plan,task,tile)
    return {id,task,block,summary:plan.lanes[id]}
  })
  const selected=lanes.find(l=>l.id===core)
  const {input,output}=selected.block
  const source=plan.slice?null:firstHit(plan.map,input,output)
  const out=Number.isInteger(requested.out) && (plan.contains?plan.contains(selected.block,requested.out):
    requested.out>=output.start && requested.out<output.end) ?
    requested.out : source==null ? output.start : plan.map.target(source)
  const point={core,round,tile,out}
  if (plan.simt) {
    const {p}=plan
    const offset=(Math.floor(out/p.c)-(p.rank===1?0:out%p.c)%p.n+p.n)%p.n
    const count=Math.max(0,Math.ceil((p.e-offset)/p.n))
    return {lanes,selected,point,source,all:{count},local:{count},contributors:Number(!!count)}
  }
  if (plan.attention) return {lanes,selected,point,source,all:{count:plan.p.S2},local:{count:input.size},contributors:1}
  if (plan.linalg) return {lanes,selected,point,source,all:{count:plan.p.order},local:{count:input.size},contributors:plan.r.workers}
  return {lanes,selected,point,source,all:plan.map.contributors(out,whole(plan.p.input)),
    local:plan.map.contributors(out,input),contributors:plan.r.split==='partial' ?
    plan.lanes.filter(l=>l.first && plan.map.contributors(out,l.first.input).count>0).length :
    Number(!plan.p.rank || plan.map.contributors(out,whole(plan.p.input)).count>0)}
}
