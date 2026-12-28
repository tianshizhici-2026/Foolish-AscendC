import {setText} from '../controls.js'
import {identify,tileId} from './identities.js'
import {bytes,integer} from './format.js'
import {bufferSnapshot} from './storage.js'
import {slotsArt} from './ub-art.js'
import {operands} from './operands.js'

export function fit(el,text,space,pitch=9.4) {
  setText(el,text)
  const units=[...text].reduce((n,c)=>n+(c.codePointAt(0)>255?1.75:1),0)
  if (units*pitch>space) {
    el.setAttribute('textLength',space)
    el.setAttribute('lengthAdjust','spacingAndGlyphs')
  } else el.removeAttribute('textLength')
}

function accumulation(el,box,lane,time) {
  const track=el.querySelector('.acc-track')
  if (!track) return
  if (lane.pass!=null) {
    const n=lane.task.degree
    const done=lane.accumulated+(lane.reducing && time===lane.end?(lane.edge==null?lane.block.input.size:1):0)
    el.querySelector('.acc-done').setAttribute('width',n?(box.w-24)*done/n:0)
    return n?'已累加 '+integer(done)+'/'+integer(n)+' 边':'空段 · 保留零值'
  }
  const n=lane.task?.tiles??0
  const done=n && lane.section!=='idle'?lane.tile+Number(time>=lane.tileEnd):0
  const width=box.w-24
  el.querySelector('.acc-done').setAttribute('width',n?width*done/n:0)
  const ticks=el.querySelector('.acc-ticks')
  if (ticks.dataset.blocks!==String(n)) {
    let d=''
    if (n<=32) for (let i=1;i<n;i++) d+=`M${box.x+12+width*i/n} ${box.y+box.h-10}v5`
    ticks.setAttribute('d',d)
    ticks.dataset.blocks=n
  }
  return '已扫 '+integer(done)+'/'+integer(n)+' 块'
}

function caption(plan,lane,frame,state,box,snapshot,progress) {
  if (plan.program.groups) return declaredCaption(plan,lane,frame,state,box,snapshot,progress)
  const {op,section,item}=lane
  const {loop,byRow,p}=plan
  const {result,slots}=snapshot
  const {transfer,kind,end,reads,writes}=state
  const {auxiliary,port,purpose}=box
  const held=box.keys.some(k=>slots.has(k))
  const loading=transfer===box && kind==='load' && !end
  const draining=transfer===box && kind==='write' && !end
  const read=reads.includes(box),update=writes.includes(box)
  const tile=tileId(section==='finish'?lane.final:lane.tile)
  const released=section==='idle' || result.written ||
    (!held && (section==='leave' || section==='after'))
  const row=box.range==='sourceRow'
  const rowIndex=byRow && port.prop==='indices'
  const tag=box.result?result.id:tile
  const lock=box.result && result.locked
  let name=box.name
  if (box.result && loop.whole) name=tag+' '+name
  else if (box.result && !result.local) name+=' '+tag
  else if (row && item?.ranges.sourceRow) name=port.name+'[行 '+item.ranges.sourceRow.start/p.c+']'
  let status=released?'已释放':frame.command?'等待下发':row?'等待命中':auxiliary?'空槽':box.result?'待写入':'待搬入'
  if (held) {
    status=lock?'锁定留存':box.result?'待写回':auxiliary?'已就位':tag+' · 就位'
    if (rowIndex) status=tile+' · 行索引就位'
    if (auxiliary && section==='after') {
      const pending=plan.program.ops.after.sequence.some(action=>action.atomic &&
        box.keys.includes(action.key) && action.index>=op.index+Number(end))
      status=pending?'待合并':'已提交'
    }
  }
  if (box.result && result.local && section==='after')
    status=op.kind==='sync'?'等待同步':op.key===box.key && !end?'原子合并中':'已提交'
  if (state.address===box) status=tile+' · 寻址'
  if (read) status=auxiliary?'读取中':row?'读 · 整行':tag+(rowIndex?' · 读行索引':' · 读')
  if (update) status=(read?'读 / ':'')+(end?'已更新':'更新中')
  if (loading) {
    const rotate=!box.result && !auxiliary && !row && lane.tile>0 && section==='tile'
    status=op===loop.initial?'搬入 '+op.port.name:rotate?tileId(lane.tile-1)+' → '+tile:row?'搬入命中行':tile+' · 搬入中'
  }
  if (draining) status=op.atomic?'原子合并中':'写回中'
  if (rowIndex && !held && !loading && !released && !frame.command) status='待搬入行号'
  let detail=''
  if (box.result) {
    detail=progress??(result.local?'局部累加，待原子合并':loop.merge?'合并后收尾':'按块暂存后写回')
    if (frame.overview && loop.whole) detail='锁定至本轮结束'
    if (result.local && section==='tile' && !update) status='局部累加'
    if (result.local && section==='after') detail=op.kind==='sync'?'等各核完成合并':'提交到 GM'
    if (result.local && (frame.overview || section==='before')) detail='局部累加，待原子合并'
    if (released) detail=result.written?'已写回 GM':''
  } else if (auxiliary) {
    detail=purpose??'临时存储'
    if (box.w<=200 && !released && !frame.command) status=detail
    if (byRow && update) status=end?'已筛出 '+integer(lane.rows)+' 行':'筛选行号中'
  } else if (row) detail=item?.ranges.targetRow?'目标行 '+item.ranges.targetRow.start/p.c:'仅搬命中行'
  else if (section==='finish') detail='未命中时保留'
  return {name,status,detail,held,lock,read,update,loading,draining}
}

export function bindBuffer(node,plan,scene,compact) {
  const list=node.querySelector('.slot-list')
  const total=node.querySelector('.b-num')
  const mini=node.querySelector('.mini-used')
  let layout=scene.normal
  const fills=[]
  function update(lane,frame) {
    const next=lane.section==='finish'?scene.final:scene.normal
    if (layout!==next) {
      layout=next
      list.innerHTML=slotsArt(plan,layout,compact)
    }
    const snapshot=bufferSnapshot(plan,lane,frame.overview,frame.time)
    const {slots,result,feed}=snapshot
    const state=operands(plan,lane,frame,layout,slots)
    const used=plan.program.groups?plan.r.used:[...slots.values()].reduce((n,s)=>n+s.bytes,0)
    // The title ends at x=1164. Reserve the rightmost 148 units for
    // both amounts, sharing the suffix only when the units match.
    const available=bytes(plan.p.usable)
    const [amount,unit]=bytes(used).split(' ')
    const value=!used || available.endsWith(' '+unit)?amount:bytes(used)
    fit(total,(plan.program.groups?'分配 ':'已用 ')+value+' / '+available,compact?181:148,9)
    if (mini) mini.setAttribute('width',147*used/plan.p.usable)
    fills.length=0
    for (const [i,box] of layout.boxes.entries()) {
      const el=list.children[i]
      const progress=compact?null:accumulation(el,box,lane,frame.time)
      const info=caption(plan,lane,frame,state,box,snapshot,progress)
      const {name,status,detail,held,lock,loading,draining,read,update}=info
      const size=box.keys.reduce((n,k)=>n+(slots.get(k)?.bytes??0),0)
      const allocation=box.parts.map(b=>b.name+' '+bytes(b.bytes)).join('、')
      setText(el.querySelector('title'),[name+' · '+status,box.explanation,
        (plan.program.groups && box.auxiliary?'':'有效 '+bytes(size)+' · ')+'分配 '+bytes(box.capacity),allocation].filter(Boolean).join('\n'))
      for (const [key,value] of Object.entries({occupied:held,locked:lock,loading,draining,reading:read,updating:update}))
        el.classList.toggle(key,!!value)
      if (compact) continue
      identify(el,box.result?result.ref:held || loading?feed.ref:null)
      const title=el.querySelector('.zone-name')
      title.setAttribute('x',box.x+(lock?36:12))
      const cap=bytes(plan.program.groups?box.capacity:held?size:loading?lane.item.volume:box.capacity)
      const digits=Math.max(46,cap.length*9.1)
      fit(title,name,box.w-digits-(lock?55:32),10.3)
      setText(el.querySelector('.zone-bytes'),cap)
      fit(el.querySelector('.zone-status'),status,box.w>200?145:box.w-23,9.4)
      if (box.w>200) fit(el.querySelector('.zone-detail'),detail,167,9.2)
      const bar=el.querySelector('.zone-fill')
      if (loading || (update && !held)) fills.push({bar,width:box.w})
      else bar.setAttribute('width',0)
    }
    return state
  }
  return {update,draw(fraction){
    for (const {bar,width} of fills) bar.setAttribute('width',width*fraction)
  }}
}

function declaredCaption(plan,lane,frame,state,box,snapshot,progress) {
  const {op,task}=lane
  const {result,slots}=snapshot
  const {key,name}=box
  const held=slots.has(key)
  const loading=state.kind==='load' && state.transfer===box && !state.end
  const draining=state.kind==='write' && state.reads.includes(box) && !state.end
  const read=state.reads.includes(box) && state.kind==='compute'
  const update=state.writes.includes(box)
  const lock=box.result && result.locked
  const pass=op?.pass
  const input=box.port.prop==='input'
  const repeated=input && plan.program.sequence.some(a=>a.load===key && a.pass<pass)
  const reused=task.resident && repeated && !op.commit
  let status=held?'已就位':input?'待搬入':'待初始化'
  let detail=box.purpose
  if (box.result) {
    status=result.state
    detail=op?progress:box.purpose
  } else if (input) {
    if (loading) status=(repeated?'重读覆盖':'搬入中')+' · '+bytes(lane.item.volume)
    else if (op?.gate==='scalar' && op.key===key && !op.fills?.length) status='直送 Scalar'
    else if (op?.commit) status='已释放'
    else if (held) status=reused?'驻留复用 · UB':repeated?'重读 · 已覆盖':read?'读取中':'已就位'
    else if (!held) {
      const next=plan.program.sequence.find(a=>a.load===key && a.fills?.includes(key))
      if (next?.pass>1) status='Pass '+next.pass+' 搬入'
    }
  } else if (held) status=update?'更新中':'核内留存'
  if (draining) status='写回中'
  if (result.written || lane.section==='idle') status=box.result?'已写回 GM':'已释放'
  return {name,status,detail,held,lock,read,update,loading,draining}
}
