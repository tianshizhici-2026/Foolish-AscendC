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
  // Each edge connects two stage boundaries. The pause overlay may cross
  // other components, so it needs neither routing gutters nor waypoints.
  const line=(kind,start,end)=>lines.push({kind,points:[start,end]})
  const relation=(start,end)=>line('relation',start,end)
  const read=(start,end)=>line('read',start,end)
  const write=(start,end)=>line('write',start,end)
  const sameRound=i===chosen && lane?.task?.index===task.index
  const {left,width}=roundBand
  const spanX=left+width/2,spanTop=roundTop+(loop.whole?48:10)
  const primary=host.model.primary
  const partition=!tile?.final && (!traceTile || !tile?.shared)
  let from
  if (partition) {
    from=[center(primary,task.index),top+track.outer+track.h]
    marks.push(`[data-part="${host.model.parts.findIndex(p=>p.first<=task.index && task.index<p.end)}"]`)
    if (i>=0) {
      const bin=binPlan(timeline.visible[i],lane.task?.round??0).indexOf(task.round)
      const y0=top+rack.y+i*rack.pitch
      const bx=bin<0?rack.x:binX(bin)
      relation(from,[bx,y0+29])
      from=[bx+(bin<0?42:26),y0+36]
      if (bin>=0) marks.push(`[data-rack="${task.core}"] [data-task="${task.index}"]`)
      if (drawn && sameRound && !final && !loop.merge) {
        relation(from,[spanX+92,spanTop])
        marks.push('.round-span')
        from=[spanX-92,spanTop+30]
      } else if (drawn && live) {
        const head=offset+scene.cores[i].y
        relation(from,[gm.extra+816,head+13])
        from=[gm.extra+752,head+41]
      }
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
      relation([x,y],[tx,ty])
      marks.push(`[data-round-step="${slot}"]`)
      from=[tx,ty+30]
    }
  }
  const model={lines,marks,ref:traceTile && tile?tile:part}
  if (!drawn) return model
  const effective=traceTile?tile:part
  const hit=(t,range)=>{
    const cell=t.grid.address(range.start)
    marks.push(`[data-bank="${t.key}"] [data-slot="${cell.i}"]`)
    if (t.grid.headings.some(h=>h.task.index===task.index))
      marks.push(`[data-bank="${t.key}"] [data-task="${task.index}"]`)
    // Keep incoming allocation and outgoing transfers on different edges
    // of the slot. An in-place finalization also reads its output bank.
    const side=cell.x+cell.w,mid=offset+cell.cy
    return {top:[cell.cx,offset+cell.y],
      read:[side,mid-(t.grid.output?cell.h*.22:0)],write:[side,mid+cell.h*.22]}
  }
  if (!live) {
    // Other rounds have an allocation and addresses but no live UB slot.
    const focus=effective??part
    for (const t of scene.banks) {
      const range=bankRange(plan,t,focus)
      if (!range?.size || t.grid.address(range.start)!==t.grid.address(range.end-1)) continue
      const cell=hit(t,range)
      if (from) relation(from,cell.top)
    }
    return model
  }
  marks.push(`[data-lane="${task.core}"] .b-core-label`)
  const geo=scene.cores[i]
  const y=offset+geo.y
  const dx=gm.extra
  const ubX=dx+ubGeometry.x,ubRight=ubX+ubGeometry.w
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
  // Separate simultaneous inputs on the same L2 port. Their arrowheads
  // must remain distinct even when the two GM blocks are in one column.
  sources.sort((a,b)=>a.t.y-b.t.y)
  for (const [j,{t,range}] of sources.entries()) {
    const cell=hit(t,range)
    if (from) relation(from,cell.top)
    const shift=sources.length===1?0:16*(j/(sources.length-1)-.5)
    read(cell.read,[dx+432,readY+shift])
  }
  if (sources.length) {
    read([dx+542,readY],[dx+624,inGate])
    if (scene.scan) read([dx+752,inGate],[dx+1127,y+108])
    else {
      const landings=new Set(sources.map(s=>s.result?resultY-7:feedY))
      for (const landing of landings) read([dx+752,inGate],[ubX,landing])
    }
  }
  const isHit=!loop.whole || !!lane.block?.hits
  const feed=sources.some(s=>!s.result) && !scene.scan
  if (feed) {
    read([ubRight,feedY],[dx+1127,y+111])
    marks.push(`[data-lane="${task.core}"] .ub-feed`)
  }
  if (!traceTile || isHit) {
    const end=loop.whole?part.flat:tile?.range
    if (!scene.scan && sources.some(s=>s.result))
      read([ubRight,resultY-8],[dx+1127,y+(feed?134:111)])
    read([dx+1127,y+170],[ubRight,resultY+7])
    marks.push(`[data-lane="${task.core}"] .ub-result`)
    if (!prior && end?.size) {
      const cell=hit(result,end)
      write([ubX,resultY+7],[dx+752,outGate])
      write([dx+624,outGate],[dx+542,writeY])
      write([dx+432,writeY],cell.write)
    }
  }
  return model
}

function edge({kind,points:[[a,b],[x,y]]}) {
  const angle=Math.atan2(y-b,x-a)*180/Math.PI
  const length=Math.hypot(x-a,y-b)
  // Keep at least one pulse on short links. An integral number of evenly
  // spaced pulses fits long ones, with a seamless one-pitch animation.
  const pitch=Math.round(length/Math.max(1,Math.round(length/144)))
  const duration=Math.max(560,Math.round(pitch*6.8))
  const d=`M${a} ${b}L${x} ${y}`
  return `<g class="pause-${kind}"><path class="pause-halo" d="${d}"/><path class="pause-line" d="${d}"/>`+
    `<g class="pause-pulses" stroke-dasharray="1 ${pitch-1}" style="--shift:-${pitch}px;--period:${duration}ms">`+
      `<path class="pulse-aura" d="${d}"/><path class="pulse-ring" d="${d}"/><path class="pulse-light" d="${d}"/></g>`+
    `<circle class="pause-start" cx="${a}" cy="${b}" r="3.6"/>`+
    `<path class="pause-tip" transform="translate(${x} ${y}) rotate(${angle})" d="M0 0-13-6.5-10 0-13 6.5Z"/></g>`
}

export function bindPauseLinks(canvas,scene,plan,timeline,signal,refresh) {
  const layer=canvas.querySelector('.pause-links')
  const parent=canvas.querySelector('.block-map')
  const button=byId('trace-toggle'),key=byId('trace-key')
  let previous='',painted='',marked=[],subject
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
      painted=''
      layer.removeAttribute('data-subject')
      layer.replaceChildren()
      return
    }
    layer.dataset.subject=subject.tag
    marked=Array.from(new Set(model.marks),q=>canvas.querySelector(q)).filter(Boolean)
    for (const el of marked) el.setAttribute('data-traced','')
    const art=model.lines.map(edge).join('')
    if (art!==painted) {
      painted=art
      layer.innerHTML=art
    }
    return subject
  }
  button.addEventListener('click',()=>{
    const enabled=button.getAttribute('aria-pressed')!=='true'
    button.setAttribute('aria-pressed',String(enabled))
    refresh()
  },{signal})
  return draw
}
