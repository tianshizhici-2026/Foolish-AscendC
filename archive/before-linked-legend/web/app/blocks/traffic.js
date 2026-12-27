import {indexEntries} from './regions.js'

// Count an interleaved worker's share of a prefix of equally sized tasks.
function striped(count,chunk,blocks,id) {
  const stride=blocks*chunk
  return Math.floor(count/stride)*chunk+Math.min(chunk,Math.max(0,count%stride-id*chunk))
}

// Sum floor((step*i + shift)/period) over 0 <= i < count. The transposed
// lattice shrinks each iteration. Only used for the bounded 1-D row axis.
function floorSum(count,period,step,shift) {
  let total=0
  for (;;) {
    total+=count*(count-1)/2*Math.floor(step/period)+count*Math.floor(shift/period)
    step%=period
    shift%=period
    const end=count*step+shift
    if (end<period) return total
    count=Math.floor(end/period)
    shift=end%period
    ;[period,step]=[step,period]
  }
}

// Number of row transfers already performed by this worker before a round.
// This prefix function lets the player seek into a sparse, nested loop.
export function rowsBefore({p,r,map},id,round,rows=p.e) {
  if (!round || !rows) return 0
  const {chunk,blocks}=r
  if (map.spacing>1) {
    const stride=blocks*chunk
    const hits=n=>{
      if (!n) return 0
      const count=Math.min(n,Math.ceil(round*stride/map.spacing))
      const offset=i=>floorSum(count,stride,map.spacing,stride-i*chunk)
      return offset(id)-offset(id+1)
    }
    return Math.floor(rows/map.period)*hits(map.period)+hits(rows%map.period)
  }
  const owned=n=>Math.min(round*chunk,striped(n,chunk,blocks,id))
  return Math.floor(rows/map.period)*owned(map.period)+owned(rows%map.period)
}

// Count visits to each range once per worker. An instruction using that
// range contributes its own width. No algorithm-specific byte multipliers.
function extents(plan,lane) {
  const {p,r,map,byRow}=plan
  const {id,first,rounds,elements}=lane
  const visits=BigInt(rounds)
  const matched=byRow?BigInt(rowsBefore(plan,id,rounds))*BigInt(p.c):0n
  const global={full:BigInt(p.output),owned:BigInt(first.owned.size)}
  const owned={partition:BigInt(elements)}
  const input=BigInt(first.input.size)*visits
  const indices=BigInt(byRow?p.e:indexEntries(p,first.input,r.tile))*visits
  const hits=r.split==='scan'?BigInt(map.hits(first.input,first.output)):matched
  return {
    before:global,enter:owned,
    tile:{input,indices,output:owned.partition,hits,reads:hits,indexReads:owned.partition*BigInt(p.e)},
    matches:{sourceRow:matched,targetRow:matched},
    leave:owned,after:global,finish:{final:global.owned}
  }
}

export function traffic(plan) {
  const {program,lanes}=plan
  const moves=Object.values(program.ops).flatMap(body=>body.sequence)
    .filter(op=>op.kind==='load' || op.kind==='write')
  const checkIndices=program.gate==='dcache'
  let entries=0n,indices=0n,data=0n,base=0n,extraRead=0n,extraWrite=0n,atomic=0n,output=0n
  const work=lanes.map(lane=>{
    if (!lane.first) return 0n
    const counts=extents(plan,lane)
    let loads=0n
    for (const op of moves) {
      const count=counts[op.section][op.count??op.range]
      const bytes=count*BigInt(op.port.bytes)
      if (op.kind==='write') {
        if (op.commit) output+=bytes
        else extraWrite+=bytes
        if (op.atomic) atomic+=bytes
      } else if (op.port.prop==='indices') {
        entries+=count
        indices+=bytes
        if (checkIndices) loads+=count
      } else if (op.port.prop==='input') {
        data+=bytes
        if (!checkIndices) loads+=count
      } else if (op.port.prop==='output' && op.key!==program.commit.key) base+=bytes
      else extraRead+=bytes
    }
    return loads
  })
  const reads=base+data+extraRead+indices,writes=output+extraWrite
  return {reads,writes,total:reads+writes,entries,indices,data,base,extraRead,extraWrite,
    atomic,aux:extraRead,work,workLabel:checkIndices?'索引检查':'源数据读取',workUnit:checkIndices?'次':'项'}
}
