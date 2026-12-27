import {slice} from './window.js'
import {rowsBefore} from './traffic.js'

// A completed load or store spends its logical GM payload once. No cost
// is assigned to elapsed animation time, a compute symbol, or a cache hit.
// Only the finite program body is compiled. Counts may exceed 2^53.
function prices(program) {
  const costs={}
  for (const [name,ops] of Object.entries(program.ops)) {
    const moves=ops.sequence.filter(op=>op.kind==='load' || op.kind==='write')
      .map(op=>({key:op.count??op.range,bytes:BigInt(op.port.bytes),stop:op.stop}))
    costs[name]=(counts,elapsed=ops.duration)=>{
      let sum=0n
      for (const move of moves) {
        if (move.stop>elapsed) break
        sum+=BigInt(counts[move.key])*move.bytes
      }
      return sum
    }
  }
  return costs
}

function workerCost(plan,m,price) {
  const {p,r}=plan
  const {first,rounds,summary,id}=m
  if (!first) return ()=>0n
  const setup={owned:first.owned.size,full:p.output}
  const init=price.before(setup)
  const merge=price.after(setup)
  const perResult=price.finish({final:1})
  const perPartition=price.enter({partition:1})+price.leave({partition:1})
  const row={sourceRow:p.c,targetRow:p.c}
  const perHit=price.matches(row)
  const tileCost=(b,t)=>b?price.tile({input:b.input.size,output:b.output.size,
    indices:b.indexReads,indexReads:b.indexReads,reads:b.reads,hits:b.hits},t):0n
  const scan=tileCost(slice(plan,first,0,first.tiles))
  // Multiple outer iterations share a single input domain. Charge only
  // valid partition items and each worker's own number of sparse matches.
  function outer(k) {
    if (!k) return 0n
    const owned=k===rounds?summary.elements:k*first.range.size
    return BigInt(owned)*perPartition+BigInt(k)*scan+
      (perHit?BigInt(rowsBefore(plan,id,k))*perHit:0n)
  }
  const loops=init+outer(rounds)
  const merged=loops+merge
  const done=merged+BigInt(first.owned.size)*perResult
  return (cursor,t,joined)=>{
    const {section,start,task,tile,ordinal,final}=cursor
    if (section==='host') return 0n
    if (section==='idle') return t<joined?loops:done
    const elapsed=t-start
    if (section==='before') return price.before(setup,elapsed)
    if (section==='after') return loops+price.after(setup,elapsed)
    if (section==='finish') {
      const prior=final*r.tile
      const n=Math.min(r.tile,task.owned.size-prior)
      return merged+BigInt(prior)*perResult+price.finish({final:n},elapsed)
    }
    const partition={partition:task.range.size}
    if (section==='leave') return init+outer(task.round+1)-price.leave(partition)+price.leave(partition,elapsed)
    const previous=init+outer(task.round)
    if (section==='enter') return previous+price.enter(partition,elapsed)
    const prefix=tile?slice(plan,task,0,tile):null
    const current=slice(plan,task,tile)
    const partial=previous+price.enter(partition)+tileCost(prefix)+
      (perHit && prefix?BigInt(prefix.hits/p.c)*perHit:0n)
    if (section==='matches')
      return partial+tileCost(current)+BigInt(ordinal)*perHit+price.matches(row,elapsed)
    return partial+tileCost(current,elapsed)
  }
}

// Align strategies by the cumulative GM bytes spent, not by the number
// of visual stages. Concurrent stores that finish together form one batch.
// The inverse is a binary search over batches, without replaying earlier
// tiles. Forward playback most often stays in a cached budget interval.
export function workClock({plan,program,machines,launched,begin,joined,finalStart,duration,sectionAt,completed}) {
  const price=prices(program)
  const workers=machines.map(m=>workerCost(plan,m,price))
  const total=plan.traffic.total
  let interval,budget
  function spent(t) {
    if (t<=launched) return 0n
    if (interval && t>=interval.from && t<interval.to) return interval.value
    let value=0n,from=launched,to=duration+1n
    for (const m of machines) {
      const cursor=sectionAt(m,t)
      value+=workers[m.id](cursor,t,joined)
      let a,b
      if (cursor.section==='idle') {
        a=!m.first ? 0n : t<joined ? begin+m.end :
          finalStart+BigInt(m.countFinal)*program.ops.finish.duration
        b=t<joined?joined:duration+1n
      } else if (cursor.barrier) {
        a=cursor.start+cursor.barrier.start
        b=finalStart
      } else {
        const elapsed=t-cursor.start
        const action=program.ops[cursor.section].sequence.find(op=>op.stop>elapsed)
        a=cursor.start+action.start
        b=cursor.start+action.stop
      }
      if (a>from) from=a
      if (b<to) to=b
    }
    interval={value,from,to}
    return value
  }
  function atBudget(bytes) {
    if (bytes>=total) return plan.p.output
    if (bytes<=0n) return 0
    if (budget && bytes>=budget.low && bytes<budget.high) return budget.items
    let lo=0n,hi=duration-1n
    let t=bytes*duration/total
    if (budget && bytes>=budget.high) {
      lo=budget.next
      t=lo
    } else if (budget && bytes<budget.low) {
      hi=budget.start-1n
      t=hi
    }
    while (lo<=hi) {
      const {start,end,items}=completed(t)
      const low=spent(start)
      if (low>bytes) hi=start-1n
      else {
        const high=spent(end)
        if (high>bytes) {
          budget={low,high,items,start,next:end}
          return items
        }
        lo=end
      }
      t=(lo+hi)/2n
    }
    throw Error('无法定位读写量，请检查块程序与分区计数')
  }
  return {spent,atBudget,committed:t=>completed(t).items}
}
