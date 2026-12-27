import {bankRange,coreRef,identityOf,isSameTile,overlaps,partitionRef,stateRef,tileRef} from './identities.js'
import {states} from './gm-grid.js'

const all=(root,q)=>Array.from(root.querySelectorAll(q))
const crosses=(x,y,a,b)=>x<b && a<y

// Test whole groups arithmetically. A compressed bucket may represent many
// nonadjacent rounds belonging to a core that isn't one of the three shown.
function hasTask(ref,first,end,blocks) {
  if (ref.kind==='core')
    return first+(ref.core-first%blocks+blocks)%blocks<end
  if (ref.kind==='round') return crosses(first,end,ref.round*blocks,(ref.round+1)*blocks)
  if (ref.kind==='part') return crosses(first,end,ref.first,ref.end)
  return !ref.shared && !ref.final && first<=ref.task.index && ref.task.index<end
}

function bufferTones(program,ref) {
  const tones=new Set()
  for (const body of Object.values(program.ops)) for (const op of body.sequence) {
    if (op.kind!=='compute' && op.kind!=='load') continue
    const port=program.ports[op.slot??op.key]
    const partition=op.range==='partition' || op.range==='targetRow' ||
      (port.prop==='output' && program.commit.section==='leave')
    const tile=op.section==='tile' || op.section==='matches'
    const local=program.commit.section==='finish' && port.prop==='output'
    if (ref.final) {
      if (op.section==='finish') tones.add(port.tone)
    } else if (ref.kind==='part') {
      if (partition || tile && !local && program.commit.section!=='leave') tones.add(port.tone)
    } else if (tile && !partition && !local) tones.add(port.tone)
  }
  return tones
}

export function bindLinks(canvas,scene,plan,timeline) {
  const blocks=plan.r.blocks
  const top=all(canvas,'[data-part]')
  const grid=scene.banks.map(t=>{
    const bank=canvas.querySelector(`[data-bank="${t.key}"]`)
    return {t,bank,cells:all(bank,'[data-slot]'),empty:all(bank,'.gm-empty')}
  })
  const totals=all(canvas,'[data-total],[data-share]')
  const workers=timeline.visible.map((m,i)=>{
    const lane=canvas.querySelector(`[data-lane="${m.id}"]`)
    return {id:m.id,index:i,head:lane.querySelector('.b-core-label'),
      rack:canvas.querySelector(`[data-rack="${m.id}"]`),groups:all(lane,'[data-allocation]'),
      stream:canvas.querySelector(`[data-stream="${i}"]`),compute:lane.querySelector('.b-engine')}
  })

  function inspect(node,base) {
    if (!node) return null
    const d=node.dataset
    if (d.loopItem!=null) return identityOf(node)
    if (d.part!=null) return partitionRef(plan,+d.first,+d.end)
    if (d.task!=null) return partitionRef(plan,+d.task)
    if (d.slice!=null) return tileRef(plan,base.task,+d.first,+d.end,base.final)
    if (d.core!=null || d.rack!=null) return coreRef(+(d.core??d.rack))
    if (d.slot!=null) {
      const t=scene.banks.find(t=>t.key===d.bankKey)
      return t.grid.cells[+d.slot]?.ref??null
    }
    const key=d.total??d.share
    if (key) return stateRef(key,states.find(([k])=>k===key)[1])
    return null
  }

  // An overlay is only a set of paint attributes. Never change the program
  // counter, GM status classes, playback selection or the physical layout.
  let previous=new Map()
  function paint(ref,frame,base,output) {
    if (!ref && !previous.size) return
    const marks=new Map()
    const mark=(node,hit)=>marks.set(node,hit?'on':'dim')
    const group=(nodes,predicate)=>{
      const hits=nodes.map(predicate)
      if (hits.some(Boolean)) nodes.forEach((el,i)=>mark(el,hits[i]))
    }
    if (ref?.kind==='state') {
      for (const row of grid) {
        if (!row.t.grid.output) continue
        if (ref.state==='empty') row.empty.forEach(el=>mark(el,true))
        else {
          group(row.cells,(_,i)=>output.cells[i][ref.state]>0)
          group(totals,el=>(el.dataset.total??el.dataset.share)===ref.state)
        }
      }
    } else if (ref) {
      const tile=ref.kind==='tile'
      const part=ref.kind==='part'
      const tones=tile || part?bufferTones(timeline.program,ref):null
      const related=(first,end)=>hasTask(ref,first,end,blocks)
      for (const node of all(canvas,'[data-loop-item]')) {
        const item=identityOf(node)
        if (!item) continue
        const index=item.task.index
        const hit=item.kind==='part'?related(item.first,item.end):
          tile?isSameTile(ref,item):part?(!item.shared && !item.final && related(index,index+1)):
          related(index,index+1)
        if (hit) mark(node,true)
      }
      group(top,el=>related(+el.dataset.first,+el.dataset.end))
      group(all(canvas,'[data-task]'),el=>related(+el.dataset.task,+el.dataset.task+1))
      if (tile && ref.final===base.final && (ref.shared || ref.task.index===base.task.index))
        group(all(canvas,'[data-slice]'),el=>crosses(+el.dataset.first,+el.dataset.end,ref.first,ref.end))
      for (const {t,cells} of grid) {
        const range=bankRange(plan,t,ref)
        const {axis}=t.grid
        // Rows in a sparse source are touched only when the row was matched.
        const rows=tile && plan.byRow && t.prop==='input'?frame.lanes.flatMap(lane=>{
          const row=lane.item?.ranges.sourceRow
          return row && overlaps(ref.range,lane.block.sub)?[row]:[]
        }):[]
        group(cells,(_,i)=>{
          const slot=t.grid.cells[i]
          if (range) return overlaps(range,slot.range)
          if (part || tile) return rows.some(r=>overlaps(r,slot.range))
          if (slot.ref?.kind==='part') return related(slot.first,slot.end)
          if (!axis.scope) return false
          const a=axis.scope(slot.first).task,b=axis.scope(slot.end-1).task
          if (ref.kind==='core') return ref.core>=a.core && ref.core<=b.core
          return plan.program.commit.section!=='finish' && related(a.index,b.index+1)
        })
      }
      for (const w of workers) {
        const lane=frame.lanes[w.index]
        if (!lane.task) continue
        const k=lane.task.index
        const liveTile=tile && isSameTile(ref,tileRef(plan,lane.task,
          lane.section==='finish'?lane.final:lane.tile,undefined,lane.section==='finish'))
        const owns=part?hasTask(coreRef(w.id),ref.first,ref.end,blocks):
          ref.kind==='core'?ref.core===w.id:ref.kind==='round'?plan.lanes[w.id].rounds>ref.round:
          ref.shared?liveTile:ref.task.core===w.id
        if (owns) {
          mark(w.head,true)
          mark(w.rack,true)
        }
        const live=tile?liveTile:related(k,k+1)
        if (live || frame.overview && owns) {
          for (const el of w.groups) {
            if (tones && !tones.has(el.dataset.allocation)) continue
            if (frame.overview || el.classList.contains('b-occupied')) mark(el,true)
          }
          if (live && lane.op?.kind==='compute') mark(w.compute,true)
          if (live && lane.op && !lane.item?.skip &&
            (!tones || lane.op.kind==='compute' || lane.item.affected.some(tone=>tones.has(tone))))
            mark(w.stream,true)
        }
      }
    }
    for (const [el] of previous) if (!marks.has(el)) el.removeAttribute('data-association')
    for (const [el,value] of marks) if (previous.get(el)!==value) el.setAttribute('data-association',value)
    previous=marks
  }
  return {inspect,paint}
}
