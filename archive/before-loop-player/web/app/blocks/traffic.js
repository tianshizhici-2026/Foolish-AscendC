import {indexEntries,whole} from './regions.js'

// Count an interleaved worker's share of a prefix of equally sized tasks.
function striped(count,chunk,blocks,id) {
  const stride=blocks*chunk
  return Math.floor(count/stride)*chunk+Math.min(chunk,Math.max(0,count%stride-id*chunk))
}

// Restrict the strided output partitions to a half-open range of rounds.
// For a 2-D index the right-hand band moves the remainder one row down.
export function roundStats(plan,id,first,last) {
  const {p,r,map}=plan
  const rows=r.split==='rows'
  const chunk=r.chunk*(rows?p.c:1)
  const owned=length=>{
    const n=striped(length,chunk,r.blocks,id)
    return Math.max(0,Math.min(n,last*chunk)-first*chunk)
  }
  const rem=p.e%map.period
  let hits=Math.floor(p.e/map.period)*owned(map.period*p.c)+owned(rem*p.c)
  if (rem && p.rank===2 && !p.broadcast) {
    const right=row=>owned((row+1)*p.c)-owned(row*p.c+Math.ceil(p.c/2))
    hits+=right(rem)-right(0)
  }
  const count=BigInt(last-first)
  const indexReads=BigInt(rows?p.e:indexEntries(p,whole(p.input),r.tile))*count
  return {first,end:last,count:last-first,hits,outputs:owned(p.output),indexReads,
    reads:rows ? BigInt(hits) : BigInt(p.input)*count}
}

export function traffic({p,r,model,lanes,map}) {
  const I=BigInt(p.input), O=BigInt(p.output), B=BigInt(p.bytes), T=BigInt(r.tasks)
  const indexBytes=BigInt(model.indexBytes??0)
  const payload=I*B
  const once=BigInt(indexEntries(p,whole(p.input),r.tile))
  let entries=0n, data=payload, extraRead=0n, extraWrite=0n, atomic=0n, aux=0n
  const base=p.rank ? O*B : 0n
  if (r.split==='balanced') data*=2n
  if (r.split==='scan') entries=O*BigInt(p.e)
  if (r.split==='partial') {
    for (const lane of lanes) if (lane.first)
      entries+=BigInt(indexEntries(p,lane.first.input,r.tile))
    // InitGlobal, full partial/state/zero writes from each worker, Finalize.
    // Out-of-place execution. Atomic traffic counts the submitted stores.
    const region=O*(B+BigInt(r.auxBytes))
    aux=region
    atomic=region*BigInt(r.blocks)
    extraWrite=region+atomic
    extraRead=region
  }
  if (r.split==='sweep') {
    data*=T
    entries=once*T
  }
  if (r.split==='rows') entries=BigInt(p.e)*T
  const reads=base+data+extraRead+entries*indexBytes, writes=O*B+extraWrite
  // Load strip is a per-core count of logical values actually requested.
  const work=lanes.map(l=>{
    if (!l.first) return 0n
    if (r.split==='scan') return BigInt(l.elements)*BigInt(p.e)
    if (r.split==='sweep') return I*BigInt(l.rounds)
    if (r.split==='rows') return roundStats({p,r,map},l.id,0,l.rounds).reads
    return BigInt(l.elements)
  })
  return {reads,writes,total:reads+writes,entries,indices:entries*indexBytes,data,base,extraRead,extraWrite,
    atomic,aux,work,workLabel:r.split==='scan'?'索引检查':'源数据读取'}
}
