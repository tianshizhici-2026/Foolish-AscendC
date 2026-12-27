import {byId} from '../controls.js'
import {gm} from './gm-grid.js'
import {track,rack,binX,binPlan} from './tiling-art.js'
import {roundBand,roundWindow,roundCenter} from './round.js'
import {ubGeometry} from './ub-art.js'
import {bankRange,partitionRef,tileRef,isSameTile} from './identities.js'
import {tileDomain} from './tiling.js'

// A pause is a map of relationships, never a second playback clock.
// This projection uses model coordinates. It needs no layout reads and
// remains stable when the viewport is scrolled or the inspector opens.
function resolve(plan,timeline,frame,ref,worker) {
  if (ref?.group || ref?.kind==='state') return null
  const want=ref?.kind==='core'?ref.core:ref?.kind==='part' || ref?.kind==='tile' && !ref.shared?
    ref.task.core:worker??frame.lanes[timeline.chosen].id
  const i=frame.lanes.findIndex(l=>l.id===want)
  const lane=frame.lanes[i]
  const task=ref?.kind==='round'?plan.task(want,ref.round):
    ref?.task && !ref.shared?ref.task:lane?.task
  if (!task?.tiles) return null
  const same=lane?.task?.index===task.index
  const final=lane?.section==='finish' || lane?.section==='idle' && lane.final>=0
  const current=same?tileRef(plan,task,final?lane.final:lane.tile,undefined,final):null
  // After a merge, P still denotes input ownership. Never turn an
  // inspected input partition into the same worker's output tile.
  const tile=ref?.kind==='tile'?ref:final && ref?.kind==='part'?null:current
  const part=partitionRef(plan,task.index)
  const exact=!!tile && isSameTile(tile,current)
  // A shared input can be examined in the context of any visible core.
  // The output path only belongs to the task that actually holds it.
  const traceTile=ref?.kind==='tile' || !plan.loop.whole
  const live=same && (!traceTile || exact) && !(final && ref?.kind==='part')
  return {i,lane,task,part,tile,traceTile,exact,live,final}
}
const center=(axis,k)=>track.x+track.w*(axis.at(k).start-axis.begin+axis.at(k).size/2)/axis.total

export function pauseRoute(plan,scene,timeline,frame,ref,worker) {
  if (frame.playing) return null
  const selected=resolve(plan,timeline,frame,ref,worker)
  if (!selected) return null
  const {part,tile,i,lane,task,traceTile,final}=selected
  const {top,roundTop,offset}=scene.planning
  const {host,chosen}=timeline
  const {loop,program}=plan
  const {command}=frame
  const live=selected.live && !command
  const issued=!command || frame.time>=BigInt(host.sections.assign.finish)
  const drawn=!command || frame.time>=BigInt(host.sections.tiles.finish)
  if (!issued) return null
  const lines=[],marks=[]
  const line=(kind,points)=>lines.push({kind,points})
  const relation=(...points)=>line('relation',points)
  const sameRound=i===chosen && lane?.task?.index===task.index
  const {left,width}=roundBand
  const spanY=roundTop+(loop.whole?63:25)
  const primary=host.model.primary
  const partition=!tile?.final && (!traceTile || !tile?.shared)
  let from
  if (partition) {
    const x=center(primary,task.index),y=top+track.outer+track.h
    marks.push(`[data-part="${host.model.parts.findIndex(p=>p.first<=task.index && task.index<p.end)}"]`)
    if (i>=0) {
      const bin=binPlan(timeline.visible[i],lane.task?.round??0).indexOf(task.round)
      const y0=top+rack.y+i*rack.pitch
      const mid=bin<0?rack.x+42:binX(bin)+26
      relation([x,y],[x,y+5],[1231,y+5],[1231,y0+1],[mid,y0+1],[mid,y0+7])
      if (bin>=0) marks.push(`[data-rack="${task.core}"] [data-task="${task.index}"]`)
      if (drawn && sameRound && !final && !loop.merge) {
        relation([mid,y0+36],[mid,y0+42],[1647,y0+42],[1647,roundTop-6],
          [1210,roundTop-6],[1210,spanY],[left+width,spanY])
        marks.push('.round-span')
        from=[left,spanY]
      } else if (drawn && live && !command) {
        const head=offset+scene.cores[i].y
        relation([mid,y0+36],[mid,y0+42],[1667,y0+42],[1667,head-6],[988,head-6],[988,head+14])
      }
    }
    if (drawn && !live && !from) {
      // A different round has no live UB address. Connect only the
      // assignment and its real data ranges, bypassing all core slots.
      relation([x,y],[x,y+5],[395,y+5],[395,top+218],[22,top+218],[22,roundTop+92])
      from=[22,roundTop+92]
    }
  }
  if (traceTile && tile && drawn) {
    const watch=frame.lanes[chosen]
    const last=watch.section==='finish'
    const inner=tileDomain(plan,watch.task,last)
    if (inner && tile.final===last && (tile.shared || sameRound) && tile.first<inner.count) {
      const x=center(inner,tile.first)
      const y=top+track.inner+track.h
      const windows=roundWindow(inner.count,last?watch.final:watch.tile)
      const slot=windows.findIndex(s=>s.first<=tile.first && tile.first<s.end)
      const tx=roundCenter(slot,windows.length)
      const firstRow=loop.whole || loop.merge && !last
      const ty=roundTop+(firstRow?10:48)
      const bend=firstRow?roundTop-6:roundTop+88
      const target=firstRow?ty:ty+30
      // Route around the chapter buttons, not across them.
      relation([x,y],[x,y+4],[395,y+4],[395,top+218],[22,top+218],[22,roundTop-6],
        ...(firstRow?[]:[[393,roundTop-6],[393,bend]]),[tx,bend],[tx,target])
      marks.push(`[data-round-step="${slot}"]`)
      if (!firstRow && partition && !loop.merge) relation([tx,roundTop+40],[tx,ty])
      from=[tx,ty+30]
    }
  }
  const model={lines,marks,ref:traceTile && tile?tile:part}
  if (!drawn) return model
  const effective=traceTile?tile:part
  const hit=(t,range)=>{
    const cell=t.grid.address(range.start)
    const x=cell.cx,bottom=offset+cell.y+cell.h
    marks.push(`[data-bank="${t.key}"] [data-slot="${cell.i}"]`)
    if (t.grid.headings.some(h=>h.task.index===task.index))
      marks.push(`[data-bank="${t.key}"] [data-task="${task.index}"]`)
    return {x,bottom}
  }
  if (!live) {
    const focus=effective??part
    const covered=scene.banks.flatMap(t=>{
      const range=bankRange(plan,t,focus)
      return range?.size && t.grid.address(range.start)===t.grid.address(range.end-1)?[hit(t,range)]:[]
    })
    if (from && covered.length) {
      const [sx,sy]=from
      const lead=sx===22?[from]:[from,[sx,sy+4],[493,sy+4],[493,roundTop+92],[22,roundTop+92]]
      const last=covered.at(-1)
      line('relation',[...lead,[22,last.bottom+2.5],[last.x,last.bottom+2.5],[last.x,last.bottom-4]])
      for (const {x,bottom} of covered.slice(0,-1)) relation([22,bottom+2.5],[x,bottom+2.5],[x,bottom-4])
    }
    return model
  }
  marks.push(`[data-lane="${task.core}"] .b-core-label`)
  const geo=scene.cores[i]
  const y=offset+geo.y
  const dx=gm.extra
  const ubX=dx+ubGeometry.x
  const readY=y+118,writeY=y+192
  const inGate=y+(scene.scan?148:92),outGate=y+204
  const resultY=y+ubGeometry.output,feedY=y+ubGeometry.input
  const bank=key=>scene.banks.find(t=>t.key===key)
  const result=bank(program.commit.at)
  const prior=loop.merge && !final
  const self=loop.initial
  const actions=traceTile?(final?program.ops.finish:program.ops.tile).sequence:[self]
  const matched=traceTile && lane.section==='matches'?program.ops.matches.sequence:[]
  const sources=[]
  for (const op of [...actions,...matched]) {
    if (op?.kind!=='load') continue
    const t=bank(op.key)
    if (!t) continue
    const range=op.section==='matches'?lane.item.ranges[op.range]:bankRange(plan,t,effective)
    if (!range?.size) continue
    sources.push({t,range,result:(op.slot??op.key)===loop.output.key})
  }
  // A partition in the output-owner loop is loaded from its initial
  // tensor. Never draw an unrelated P as a subrange of a shared input.
  for (const [index,{t,range}] of sources.entries()) {
    const {x,bottom}=hit(t,range)
    if (from && !index) {
      const [sx,sy]=from
      const lead=traceTile?[[sx,sy],[sx,sy+4],[493,sy+4]]:[[sx,sy],[493,sy]]
      relation(...lead,[493,roundTop+92],[23,roundTop+92],[23,bottom+2.3],[x-6,bottom+2.3],[x-6,bottom-3])
    }
    line('read',[[x+5,bottom],[x+5,bottom+2.5],[589,bottom+2.5],[589,readY],[dx+432,readY]])
  }
  if (sources.length) {
    line('read',[[dx+542,readY],[dx+584,readY],[dx+584,inGate],[dx+624,inGate]])
    if (scene.scan) line('read',[[dx+752,inGate],[dx+773,inGate],[dx+773,y+50],[dx+1103,y+50],
      [dx+1103,y+108],[dx+1127,y+108]])
    else {
      const landings=new Set(sources.map(s=>s.result?resultY-7:feedY))
      for (const landing of landings)
        line('read',[[dx+752,inGate],[ubX-6,inGate],[ubX-6,landing],[ubX,landing]])
    }
  }
  const isHit=!loop.whole || !!lane.block?.hits
  if (sources.some(s=>!s.result) && !scene.scan) {
    line('read',[[ubX+260,feedY],[dx+1073,feedY],[dx+1073,y+111],[dx+1127,y+111]])
    marks.push(`[data-lane="${task.core}"] .ub-feed`)
  }
  if (!traceTile || isHit) {
    const end=loop.whole?part.flat:tile?.range
    if (!scene.scan && sources.some(s=>s.result))
      line('read',[[ubX+260,resultY-8],[dx+1086,resultY-8],[dx+1086,y+111],[dx+1127,y+111]])
    line('read',[[dx+1127,y+170],[dx+1095,y+170],[dx+1095,resultY+7],[ubX+260,resultY+7]])
    marks.push(`[data-lane="${task.core}"] .ub-result`)
    if (!prior && end?.size) {
      const {x,bottom}=hit(result,end)
      line('write',[[ubX,resultY+7],[dx+790,resultY+7],[dx+790,outGate],[dx+752,outGate]])
      line('write',[[dx+624,outGate],[dx+592,outGate],[dx+592,writeY],[dx+542,writeY]])
      line('write',[[dx+432,writeY],[609,writeY],[609,bottom+2.5],[x,bottom+2.5],[x,bottom-4]])
    }
  }
  return model
}

function edge({kind,points}) {
  const [x,y]=points.at(-1),[a,b]=points.at(-2)
  const angle=Math.atan2(y-b,x-a)*180/Math.PI
  const d='M'+points.join('L')
  return `<g class="pause-${kind}"><path class="pause-halo" d="${d}"/><path class="pause-line" d="${d}"/>`+
    `<path class="pause-run" d="${d}"/><path class="pause-tip" transform="translate(${x} ${y}) rotate(${angle})" d="M-6-3 0 0-6 3"/></g>`
}

export function bindPauseLinks(canvas,scene,plan,timeline,signal,refresh) {
  const layer=canvas.querySelector('.pause-links')
  const parent=canvas.querySelector('.block-map')
  const button=byId('trace-toggle'),key=byId('trace-key')
  let previous='',marked=[],subject
  function draw(frame,ref,worker) {
    const enabled=button.getAttribute('aria-pressed')==='true'
    const stamp=!enabled || frame.playing?'off':[frame.time,frame.overview,ref?.key,worker].join('/')
    if (stamp===previous) return subject
    previous=stamp
    const model=enabled?pauseRoute(plan,scene,timeline,frame,ref,worker):null
    for (const el of marked) el.removeAttribute('data-traced')
    marked=[]
    const visible=!!model?.lines.length
    subject=visible?model.ref:null
    key.hidden=!visible
    button.title=!enabled?'开启暂停时的全程连线':visible?
      `${subject.tag} 全程路径 · 蓝色虚线表示分配，青色读入，橙色写回。箭头表示流转方向，格子颜色表示当前状态。点击关闭。`:
      '暂停后显示当前分区或块的全程路径。点击关闭。'
    parent.classList.toggle('tracing',visible)
    if (!visible) {
      layer.removeAttribute('data-subject')
      layer.replaceChildren()
      return
    }
    layer.dataset.subject=subject.tag
    marked=Array.from(new Set(model.marks),q=>canvas.querySelector(q)).filter(Boolean)
    for (const el of marked) el.setAttribute('data-traced','')
    layer.innerHTML=model.lines.map(edge).join('')
    return subject
  }
  button.addEventListener('click',()=>{
    const enabled=button.getAttribute('aria-pressed')!=='true'
    button.setAttribute('aria-pressed',String(enabled))
    refresh()
  },{signal})
  return draw
}
