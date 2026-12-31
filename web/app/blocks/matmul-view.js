import {fitted} from '../svg.js'
import {setText} from '../controls.js'
import {bytes,interval} from './format.js'
import {fit} from './ub-view.js'
import {identify,partitionRef,tileRef} from './identities.js'

// Slot lifetimes follow the program. The accumulator survives K iterations,
// whereas Vector queues are recycled on every output stripe.
export function matrixBuffer(node,plan,scene,compact) {
  const {r,p,program}=plan
  const {slots,boxes}=scene.normal
  const buffer=node.querySelector('.b-ub')
  const cap=buffer.querySelector('.b-num')
  fit(cap,plan.directToUb && !compact?'每核 UB '+bytes(r.used)+' / '+bytes(p.usable)+' · '+r.stageNum+' 份暂存':compact?bytes(r.used)+' / '+bytes(p.usable):
    'L1 '+bytes(r.cube.l1)+' · L0C '+bytes(r.cube.l0c)+(plan.cv?' · UB '+bytes(r.used):''),compact?175:342,8.9)
  if (compact) buffer.querySelector('.mini-used').setAttribute('width',147*r.used/p.usable)
  const zones=boxes.map(box=>{
    const el=buffer.querySelector('[data-zone="'+box.key+'"]')
    const name=box.name.replace('{type}',p.type)
    setText(el.querySelector('title'),box.unit+' · '+name)
    if (!compact) fit(el.querySelector('.zone-name'),name,box.w-24,10)
    return {box,el}
  })
  function update(lane,frame) {
    const {op,tile,task,block}=lane
    const kind=op?.kind??'',end=frame.time===lane.end
    const used=op?.use??[],target=slots.get(op?.slot)
    const compute=kind==='compute'
    const unit=compute?op.unit==='AIC'?'cube':'vector':''
    for (const {box,el} of zones) {
      const hit=box===target
      const read=used.includes(box.key)
      const acc=program.ops.kLoop.sequence.some(o=>o.engine==='CUBE' && o.slot===box.key)
      const active=op && op.unit===box.unit
      const local=active && program.ops[op.section].sequence
      const filled=active && local.slice(0,local.indexOf(op)).some(o=>o.slot===box.key)
      const stored=active && (filled || acc && (tile>0 || op.section==='handoff'))
      const draining=hit && kind==='write'
      const directInput=plan.directToUb && program.ops.handoff.sequence.some(o=>o.direct===box.key)
      const resident=directInput && (op?.sync==='C→V' || kind==='direct' ||
        op?.section==='ubLoop' && (kind!=='write' || !end || tile<task.tiles-1))
      const released=draining && end || op?.sync || op?.section==='handoff' && !hit ||
        op?.section==='ubLoop' && kind==='write' && !hit
      const held=resident || kind==='direct' && read || !!(stored || hit || read) && !released
      el.classList.toggle('occupied',held)
      el.classList.toggle('loading',hit && (kind==='load' || kind==='direct'))
      el.classList.toggle('draining',draining)
      el.classList.toggle('reading',read && !hit)
      el.classList.toggle('updating',hit && compute)
      identify(el,acc?partitionRef(plan,task.index):tileRef(plan,task,tile))
      if (compact) continue
      const status=hit && kind==='direct'?'FixPipe 直写':!held?'空闲':draining?'写回中':hit && kind==='load'?op.port.name+' 搬入':
        hit && compute?op.engine:acc?'锁存 · '+(tile+Number(op.engine==='CUBE' && end))+' / '+r.depth:read?'读取中':'已就绪'
      fit(el.querySelector('.zone-status'),status,box.w>200?147:box.w-24)
      if (box.w>200) fit(el.querySelector('.zone-detail'),plan.directToUb?(block.stripes??task.halves).map(s=>s.size).join(' + ')+' 行':
        held?block.m.size+' × '+block.n.size:box.unit,160)
    }
    return {kind,end,unit,transfer:target,reads:boxes.filter(b=>used.includes(b.key)),writes:compute?[target]:[]}
  }
  return {update,draw(){}}
}

export function matrixFormula(plan,lane) {
  const {op,item,task}=lane
  const title=op?op.engine+' · '+(op.sync??item.label):lane.section==='idle'?'本核完成':plan.choice.name
  const lines=plan.directToUb && !op?task.halves.map((h,i)=>'AIV '+(task.core*plan.r.ratio+i)+' · M'+interval(h)):
    item?.lines??['M'+interval(task.m),'N'+interval(task.n)]
  return [title,...lines].map((s,i)=>fitted(1517,219+31*i,s,i?'matrix-line':'math-title',222,10,'middle')).join('')
}
