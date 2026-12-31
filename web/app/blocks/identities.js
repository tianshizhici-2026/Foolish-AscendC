import {span,indexRange} from './regions.js'
import {tileDomain,segments} from './tiling.js'

// Display numbers start at one. Addresses and the underlying half-open
// intervals stay zero-based. A Tile id belongs to its loop, not to a GM slot.
const name=(prefix,i)=>prefix+String(i+1).padStart(2,'0')
// Dynamic UB slots and the single-round diagram share the same identity
// objects as GM. Dropping a drawing releases all its transient bindings.
const linked=new WeakMap()
export const identify=(node,ref)=>linked.set(node,ref)
export const identityOf=node=>linked.get(node)
const sequence=(prefix,first,end)=>name(prefix,first)+(end>first+1?'–'+name(prefix,end-1):'')
export const partitionId=(first,end=first+1)=>sequence('P',first,end)
export const tileId=(first,end=first+1)=>sequence('T',first,end)
export const overlaps=(a,b)=>a && b && a.start<b.end && b.start<a.end

export function partitionRef(plan,first,end=first+1) {
  const {r}=plan
  const core=first%r.blocks,round=Math.floor(first/r.blocks)
  const task=plan.task(core,round)
  if (!task?.range.size) return null
  const flat=span(task.range.start,plan.taskSpan(end-1).end)
  const range=plan.byRow?span(flat.start/plan.p.c,flat.end/plan.p.c):flat
  return {kind:'part',first,end,flat,range,unit:r.unit,title:r.owner+'分区',tag:partitionId(first,end),
    task,group:end-first>1,key:`p/${first}/${end}`}
}

export function tileRef(plan,task,first,end=first+1,final=false) {
  if (!task) return null
  const domain=tileDomain(plan,task,final)
  if (!domain || first<0 || end>domain.count) return null
  const range=span(domain.at(first).start,domain.at(end-1).end)
  // For a full scan every output owner reuses the same input Tile. Local
  // tiles, including the finalization loop, keep their own address scope.
  const shared=!plan.matmul && !plan.segmented && !final && !plan.byInput && plan.r.split!=='scan'
  return {kind:'tile',first,end,range,task,final,shared,unit:domain.unit,group:end-first>1,
    title:domain.name+' Tile',tag:tileId(first,end),key:`t/${final?'f':shared?'s':'l'}/${range.start}/${range.end}`}
}

export function coreRef(id) { return {kind:'core',core:id,tag:'AIV '+id,key:'core/'+id} }
export function roundRef(i) { return {kind:'round',round:i,tag:`第 ${i+1} 轮`,key:'round/'+i} }
export function stateRef(key,label) { return {kind:'state',state:key,tag:label,key:'state/'+key} }

// Convert an address range to a single reference only within one Tile
// domain. Aggregated cells spanning multiple workers have no single T id.
export function gridRef(plan,t,first,end) {
  const {axis}=t.grid
  if (plan.matmul) return t.prop==='output'?partitionRef(plan,first,end):null
  if (axis.unit!=='块') return null
  if (t.prop==='output' && plan.program.commit.section==='leave')
    return partitionRef(plan,first,end)
  if (plan.segmented && axis.group) {
    const g=axis.group(first)
    if (g!==axis.group(end-1)) return null
    const id=g.segment*(plan.r.perHead?plan.p.h:1)
    return tileRef(plan,plan.task(id%plan.r.blocks,Math.floor(id/plan.r.blocks)),first-g.first,end-g.first)
  }
  if (axis.scope) {
    const s=axis.scope(first)
    if (axis.scope(end-1)!==s) return null
    const final=t.prop==='output' && plan.program.commit.section==='finish'
    return tileRef(plan,s.task,first-s.first,end-s.first,final)
  }
  return tileRef(plan,plan.task(0),first,end)
}

// A bank may use row ids, compact indices, or flat element addresses.
// Only link real projections of the selected range. In particular, an
// atomic input partition has no exclusive output region.
export function bankRange(plan,t,ref) {
  const output=t.prop==='output'
  if (plan.matmul) {
    if (ref.kind==='part' && output) return span(ref.first,ref.end)
    if (!['part','tile'].includes(ref.kind) || ref.group) return null
    if (ref.kind==='part' && t.axes.includes('k')) return null
    if (ref.kind==='tile' && t.axes.includes('k') && ref.first>=plan.r.depth) return null
    const k=t.grid.axis.at(ref.task,ref.kind==='part'?0:ref.first)
    return span(k,k+1)
  }
  if (plan.segmented) {
    if (ref.kind==='part') {
      if (output) return span(ref.first*t.unit,ref.end*t.unit)
      const a=ref.task.segment,b=Math.floor((ref.end-1)/(plan.r.perHead?plan.p.h:1))
      return t.prop==='indices'?span(a,b+2):span(plan.p.ptr[a]*t.stride,plan.p.ptr[b+1]*t.stride)
    }
    return ref.kind==='tile' && t.prop==='input'?span(ref.range.start*t.stride,ref.range.end*t.stride):null
  }
  if (ref.kind==='part') {
    if (plan.r.split!=='balanced' && output===plan.byInput) return null
    return t.prop==='indices'?indexRange(plan.p,ref.flat):ref.flat
  }
  if (ref.kind!=='tile') return null
  if (ref.final || plan.r.split==='scan') return output?ref.range:null
  if (output && plan.r.split!=='balanced') return null
  if (plan.byRow) return t.prop==='indices'?ref.range:null
  return t.prop==='indices'?indexRange(plan.p,ref.range):ref.range
}

export function isSameTile(ref,other) {
  return other && ref.final===other.final && (ref.shared || ref.task.index===other.task.index) &&
    overlaps(ref.range,other.range)
}

export function currentRefs(plan,timeline,frame) {
  const lane=frame.lanes[timeline.chosen]
  const c=frame.command
  const {host}=timeline
  const phase=c?.phase
  const final=phase==='finalTiles' || lane.section==='finish'
  let task=phase==='finalTiles'?host.finalTask:lane.task
  let part=partitionRef(plan,task.index)
  let tile=tileRef(plan,task,final?lane.final??0:lane.tile,undefined,final)
  if (phase==='cut' || phase==='assign') {
    const group=host.model.parts[c.part]
    part=partitionRef(plan,group.first,group.end)
    task=part.task
    tile=null
  } else if (phase==='tiles' || phase==='finalTiles') {
    const group=segments(tileDomain(plan,task,final))[c.part]
    tile=tileRef(plan,task,group.first,group.end,final)
  } else if (c && c.finish<=host.sections.budget.finish) {
    part=tile=null
  }
  return {part,tile,task,final}
}
