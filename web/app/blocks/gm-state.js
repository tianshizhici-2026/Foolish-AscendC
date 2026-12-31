import {span} from './regions.js'
import {rowsBefore} from './traffic.js'
import {states} from './gm-grid.js'

// Number of elements of the arithmetic progression start + k*stride
// inside [first,end), for 0 <= k < length. Bins may cross many rounds.
function addPrefix(grid,result,start,stride,length) {
  if (!length) return
  const last=grid.at(start+(length-1)*stride).i
  for (let i=grid.at(start).i;i<=last;i++) {
    const {first,end}=grid.cells[i]
    const a=Math.max(0,Math.ceil((first-start)/stride))
    const b=Math.min(length,Math.ceil((end-start)/stride))
    result[i].done+=Math.max(0,b-a)
  }
}

// Active partials can share a destination. Count the union, never the
// number of submissions to that destination. This only visits the blocks
// of a local replica that fits in one UB, not the full input domain.
function partialTargets(plan,grid,lanes,cells) {
  const actors=lanes.filter(l=>l.section==='tile' && l.op?.kind==='compute' &&
    l.op.port.at===plan.program.commit.at && l.block)
  if (!actors.length) return
  const hits=(l,range)=>plan.map.hits(l.block.input,range)>0
  for (const s of grid.cells) {
    const active=actors.filter(l=>hits(l,s.range))
    if (!active.length) continue
    const cell=cells[s.i]
    cell.cores=active.map(l=>l.id)
    if (s.n===1) cell.compute=1
    else for (let k=s.first;k<s.end;k++) {
      const range=span(grid.axis.address(k),grid.axis.address(k+1))
      if (active.some(l=>hits(l,range))) cell.compute++
    }
  }
}

// The small line inside an open output cell counts completed iterations.
// It stays blue while the value still belongs to the running reduction.
function progress(plan,lane,time) {
  const {task,block,section,op}=lane
  const arrived=time===lane.end && op.kind==='compute'
  if (plan.segmented) return {done:lane.accumulated+(arrived && lane.reducing?lane.edge==null?block.input.size:1:0),total:task.degree,label:'累加边'}
  if (plan.program.ops.matches.duration) {
    const {map,p}=plan
    const total=map.hits(task.input,task.output)/p.c
    if (total) {
      const prior=map.hits(span(0,block.input.start),task.output)/p.c
      const done=prior+(section==='matches'?lane.ordinal+Number(arrived):0)
      return {done,total,label:'命中行'}
    }
  }
  return {done:lane.tile+Number(arrived),total:task.tiles,label:'输入块'}
}

export function outputState(plan,grid,timeline,frame,memory) {
  const {time}=frame
  const {lanes,completed}=memory
  const {program}=timeline
  const {axis}=grid
  const cells=grid.cells.map(()=>({done:0,held:0,compute:0,writing:0,cores:[]}))
  const phase=program.commit.section
  const local=phase==='finish' && time>timeline.launched && time<=timeline.finalStart
  for (const lane of lanes) {
    const {id,op,section}=lane
    const start=axis.start(id),k=completed.perCore[id]
    addPrefix(grid,cells,start,axis.stride,k)
    if (plan.matmul && k>lane.task.round) continue
    if (!op || !plan.matmul && op.commit && lane.end===time || phase==='finish' && section!=='finish') continue
    if (section==='before' || section==='after') continue
    const code=start+k*axis.stride
    if (code>=axis.n) continue
    const current=cells[grid.at(code).i]
    const kind=op.commit?'writing':op.kind==='compute' && (plan.matmul || plan.segmented || op.port.at===program.commit.at)?'compute':'held'
    current[kind]++
    current.cores.push(id)
    if (plan.matmul && grid.per===1) {
      current.progress={done:lane.block.m.start-lane.task.m.start+
        (op.commit && lane.end===time?lane.block.m.size:0),total:lane.task.m.size,label:'写回行'}
    } else if (phase==='leave' && grid.per===1 && !op.commit) {
      current.progress=progress(plan,lane,time)
      current.resident=section!=='enter' || time===lane.end
    }
  }
  if (local) partialTargets(plan,grid,lanes,cells)
  const totals=Object.fromEntries(states.map(([id])=>[id,0]))
  const started=phase==='finish' && time>timeline.launched
  cells.forEach((cell,i)=>{
    // Until Finalize, partials and workspace stores belong to an open
    // reduction. They must never turn the final result green.
    const n=grid.cells[i].n
    if (started) cell.held=n-cell.done-cell.compute-cell.writing
    cell.pending=n-cell.done-cell.held-cell.compute-cell.writing
    cell.kind=cell.compute?'compute':cell.writing?'writing':cell.held?'held':
      cell.done===n?'done':cell.done?'partial':'pending'
    for (const [key] of states) totals[key]+=cell[key]
  })
  return {cells,totals,local,items:completed.items}
}

function loaded(lane,key,time) {
  if (lane.op?.kind==='load' && lane.op.key===key) return time>=lane.end && !lane.item.skip
  return false
}

function passed(lane,read,time) {
  if (!read || !lane.op) return false
  if (read.section===lane.section)
    return lane.op.index>read.index || loaded(lane,read.key,time)
  if (read.section==='enter') return ['tile','matches','leave'].includes(lane.section)
  if (read.section==='tile') return ['matches','leave','after','finish'].includes(lane.section)
  return false
}

// The row stream is sparse. Earlier rounds cover a striped set of target
// rows. Within the current round, only rows up to the last actual load
// can be resident or consumed. Count both prefixes without visiting rows.
function rowHistory(plan,grid,result,memory,read,time) {
  const c=plan.p.c
  for (const lane of memory.lanes) {
    const {task,section,block,item,id}=lane
    if (!task) continue
    const rounds=memory.completed.perCore[id]
    let stop=0
    if (task.round===rounds) {
      if (section==='leave') stop=plan.p.e
      if (section==='matches') {
        const row=item.ranges.sourceRow
        stop=(passed(lane,read,time)?row.end:row.start)/c
      } else if (section==='tile') stop=block.sub.start
    }
    if (!rounds && !stop) continue
    let previous=0
    for (const slot of grid.cells) {
      const end=slot.end
      const count=rowsBefore(plan,id,rounds,end)+(stop?
        plan.map.hits(span(0,Math.min(stop,end)*c),task.output)/c:0)
      result[slot.i].done+=count-previous
      previous=count
    }
  }
}

function tileHistory(plan,t,result,actors,read,time) {
  const {grid,prop}=t
  const indices=prop==='indices'
  // A compact index at a core or tile boundary can be read twice.
  // Count distinct GM addresses by taking the union of ordered prefixes.
  let frontier=0
  for (const lane of actors) {
    const {task,block,section}=lane
    if (!block || !task || ['before','host','enter'].includes(section)) continue
    const all=['leave','idle','after','finish'].includes(section)
    const input=all || passed(lane,read,time)?block.input.end:block.input.start
    if (input<=task.input.start) continue
    const divisor=indices && plan.p.rank===1?plan.p.c:1
    const first=Math.floor(task.input.start/divisor)
    const last=Math.ceil(input/divisor)
    const begin=Math.max(frontier,grid.axis.at(first))
    const end=grid.axis.at(last-1)+1
    if (end>begin) addPrefix(grid,result,begin,1,end-begin)
    frontier=end
  }
}

function markRange(t,result,range,state,id) {
  if (!range?.size) return
  const a=t.grid.address(range.start).i,b=t.grid.address(range.end-1).i
  for (let i=a;i<=b;i++) {
    const current=result[i]
    if (current.kind!=='compute') current.kind=state
    current.cores.push(id)
  }
}

export function inputState(plan,t,frame,memory) {
  const {grid,key,read}=t
  const {time,event}=frame
  const cells=grid.cells.map(()=>({done:0,kind:'pending',cores:[]}))
  const paired=t.prop==='output'
  const rows=read?.section==='matches'
  const scan=!paired && plan.program.gate==='dcache'
  const shared=!paired && !plan.byInput && !rows
  const actors=shared?[event]:memory.lanes
  if (paired) {
    // An input bank has fewer drawing rows than the result bank. It has
    // the same block IDs, but a different number of blocks per cell.
    for (const lane of actors) {
      addPrefix(grid,cells,grid.axis.start(lane.id),grid.axis.stride,memory.completed.perCore[lane.id])
      if (!passed(lane,read,time) || lane.op?.commit && time===lane.end) continue
      const range=lane.item.ranges[read.range]
      if (range?.size) cells[grid.address(range.start).i].done++
    }
  } else if (rows) rowHistory(plan,grid,cells,memory,read,time)
  else if (scan) {
    // Point reads are strided. These cells show the rows touched by the
    // selected output Tile. They do not imply a contiguous DMA transfer.
    if (event.block && passed(event,read,time) && read.count!=='hits')
      for (const s of grid.cells) cells[s.i].done=s.n
  } else tileHistory(plan,t,cells,actors,read,time)
  for (const lane of actors) {
    const {op,item,block,id}=lane
    if (!op || item.skip) continue
    const loading=op.kind==='load' && op.key===key && time<lane.end
    const computing=op.kind==='compute' && (op.use?.includes(key) || op.key===key)
    const kind=computing?'compute':loading?'reading':null
    if (scan && read.count==='hits') {
      if (kind || passed(lane,read,time)) for (const s of grid.cells) {
        if (!plan.map.hits(s.range,block.output)) continue
        if (kind) { cells[s.i].kind=kind; cells[s.i].cores.push(id) }
        if (passed(lane,read,time)) cells[s.i].touched=true
      }
      continue
    }
    if (!kind) continue
    let range=loading?item.range:item.ranges[read?.range]
    if (t.prop==='indices' && item.ranges.sourceRow) {
      const row=item.ranges.sourceRow.start/plan.p.c
      range=span(row,row+1)
    }
    markRange(t,cells,range,kind,id)
  }
  let done=0
  for (const [i,c] of cells.entries()) {
    if (c.kind==='pending') c.kind=c.touched || c.done===grid.cells[i].n?'read':c.done?'partial':'pending'
    done+=c.done
  }
  return {cells,done,shared,scan}
}
