import {bytes,integer as n,interval} from './format.js'
import {segments,tileDomain,axisDescription,primaryDescription} from './tiling.js'
import {partitionId,tileId} from './identities.js'
import {track,capacity,rack,apiPositions,binX,binPlan,binsArt,rulerArt,colorFor,xOf} from './tiling-art.js'

const list=(root,q)=>Array.from(root.querySelectorAll(q))
const show=(node,yes)=>node.classList.toggle('off',!yes)
const move=(node,x,y=0)=>node.setAttribute('transform',`translate(${x} ${y})`)
const extent=(node,x,w)=>{
  node.setAttribute('x',x)
  node.setAttribute('width',Math.max(0,w))
}
function fit(node,value,width) {
  if (node.textContent===value) return
  node.textContent=value
  const length=[...value].reduce((sum,c)=>sum+(c.codePointAt(0)>255?16.5:9.6),0)
  if (length<=width) node.removeAttribute('textLength')
  else {
    node.setAttribute('textLength',width)
    node.setAttribute('lengthAdjust','spacingAndGlyphs')
  }
}

// Replay the sizing decisions made by the planner, including failed trials.
// The reserved end of the bar is never available to the working buffers.
function budget(root,plan,host) {
  const {sizing}=host.model
  const {p,r}=plan
  const bar=root.querySelector('.tl-limit')
  const node=key=>bar.querySelector('.tl-'+key)
  const {x,w}=capacity
  const width=v=>v*w/(p.ub*1024)
  const cap=x+width(p.usable)
  extent(node('reserved'),cap,x+w-cap)
  move(node('cap'),cap)
  const fixed=r.sizing.fixed
  return (now,c)=>{
    const before=now<=host.sections.budget.begin
    const probe=r.sizing.probes[c?.probe]
    const need=before?0:probe?probe.need:r.used
    const over=need>p.usable
    const ready=!before && (c?.phase!=='budget' || c.finalFit)
    const trial=probe && `试 ${n(probe.amount)} ${r.unit} → ${n(probe.need)} B`
    const base=before?0:Math.min(fixed,need)
    const variable=before || !ready && !probe?0:Math.min(p.usable,need)-base
    extent(node('fixed'),x,width(base))
    extent(node('variable'),x+width(base),width(variable))
    bar.classList.toggle('oversize',over)
    fit(node('usage'),before?'等待选路':`固定 ${bytes(base)}`,164)
    fit(node('demand'),over?'超出 '+bytes(need-p.usable):before?'预留 '+bytes(p.versionInfo.reserve):
      !ready && !probe?'可分配 '+bytes(p.usable-base):'占用 '+bytes(need),150)
    fit(node('proposed'),before?'扣除预留空间后计算每核预算':trial||sizing.raw,326)
    fit(node('fit'),before?'':probe?.low!=null?`候选区间 [${n(probe.low)}, ${n(probe.high)}] 行`:sizing.fit,326)
    const next=probe?.nextLow!=null?`${over?'超限':'可用'} → [${n(probe.nextLow)}, ${n(probe.nextHigh)}] 行`:
      over?'超出 UB，缩小分区':'均分方案可放入 UB'
    fit(node('result'),ready?sizing.result:probe?next:
      before?'':'计算分区上限…',326)
  }
}

function ruler(root,plan,timeline,outer) {
  const {host:{model}}=timeline
  const g=root.querySelector(outer?'[data-ruler="primary"]':'[data-ruler="inner"]')
  const strip=g.querySelector('.tl-strip')
  const heading=g.querySelector('.tl-heading'),equation=g.querySelector('.tl-equation')
  const desc=g.querySelector('.tl-description')
  const jump=g.querySelector('.tl-jump'),jumpText=g.querySelector('.tl-jump-text')
  let lastKey='',parts,axis,pieces,knife,whole,rest
  function configure(next) {
    const key=[next.name,next.begin,next.end,next.count].join('/')
    if (lastKey===key) return
    if (lastKey) strip.innerHTML=rulerArt(model,plan,timeline,next,outer)
    lastKey=key
    axis=next
    parts=outer?model.parts:segments(axis)
    pieces=list(strip,'.tl-piece')
    knife=strip.querySelector('.tl-knife')
    whole=strip.querySelector('.tl-whole')
    rest=strip.querySelector('.tl-rest')
    fit(heading,(outer?'P':'T')+' · '+axis.name+' '+axis.tensors+' · '+n(axis.count)+(outer?' 区':' 块'),303)
    fit(equation,outer?primaryDescription(plan,axis):axisDescription(axis),470)
    const end=(axis.tail?outer?'尾区 ':'尾块 ':outer?'末区 ':'末块 ')+n(axis.last.size)+' '+axis.unit+' ↗'
    fit(jumpText,end,156)
    jump.setAttribute('aria-label',end+' '+interval(axis.last))
  }
  function update({started,cut,issued,current,note}) {
    show(equation,started)
    show(whole,!started)
    show(jump,started)
    show(knife,!!cut)
    show(rest,!!cut)
    for (const [i,el] of pieces.entries()) {
      const part=parts[i]
      show(el,started && (!cut || i<=cut.part))
      el.classList.toggle('assigned',!outer || part.end<=issued)
      el.classList.toggle('cutting',cut?.part===i)
      el.classList.toggle('watch',part.first<=current && current<part.end)
    }
    if (cut) {
      const b=parts[cut.part],end=b.end
      const name=outer?partitionId(b.first,end):tileId(b.first,end)
      note=`${name}   ${interval(b.range)}  ·  ${n(b.range.size)} ${axis.unit}  ·  右边界 ${n(b.range.end)}`
    }
    fit(desc,note,600)
  }
  function sweep(c) {
    const b=parts[c.part]
    const f=b.left+b.fraction*c.ratio
    const x=track.x+track.w*f
    move(knife,x)
    extent(rest,x,track.x+track.w-x)
    return f
  }
  function index(i,fraction) {
    if (i==null) return axis.count-1
    const b=parts[+i]
    const address=b.range.start+fraction*b.range.size
    let left=b.first,right=b.end-1
    while (left<right) {
      const mid=Math.floor((left+right)/2)
      if (axis.at(mid).end>address) right=mid
      else left=mid+1
    }
    return left
  }
  return {configure,update,sweep,index,axis:()=>axis}
}

function assignment(root,plan,timeline) {
  const {visible,host:{model}}=timeline
  const {r}=plan
  const racks=visible.map(m=>{
    const node=root.querySelector(`[data-rack="${m.id}"]`)
    const bins=node.querySelector('.tl-bins')
    return {m,node,bins,keys:binPlan(m).join(),chips:list(bins,'[data-task]')}
  })
  const note=root.querySelector('.tl-assign-note')
  const flights=list(root,'.tl-flight').map(node=>({
    node,route:node.querySelector('.tl-flight-route'),chip:node.querySelector('.tl-flying'),
    label:node.querySelector('.tl-flight-id')
  }))
  const travel=[]
  function send(part,id,index,slot) {
    const {node,route,chip,label}=flights[travel.length]
    const direct=slot>=0
    const axis=model.primary
    const range=axis.at(id)
    const x=direct?track.x+track.w*((range.start+range.size/2-axis.begin)/axis.total):xOf(part)
    const y=track.outer+track.h/2
    const tx=direct?binX(slot)+26:rack.x+36,ty=direct?rack.y+rack.pitch*index+rack.h/2:207
    const cx=x+(tx-x)*.75,cy=Math.max(23,Math.min(y,ty)-36)+index*13
    node.setAttribute('class','tl-flight '+(direct?colorFor(timeline,id%r.blocks):'remote'))
    route.setAttribute('d',`M${x} ${y}Q${cx} ${cy} ${tx} ${ty}`)
    fit(label,direct?partitionId(id):partitionId(part.first,part.end),43)
    travel.push(t=>{
      const a=(1-t)**2,b=2*t*(1-t),c=t*t
      move(chip,x*a+cx*b+tx*c,y*a+cy*b+ty*c)
      show(node,t<1)
    })
  }
  function update(frame,issued,assign) {
    const part=assign && model.parts[assign.part]
    const id=part?.first
    const active=!frame.command && !frame.overview
    travel.length=0
    for (const [i,row] of racks.entries()) {
      const {m,node,bins}=row,lane=frame.lanes[i]
      // In a grouped cut, show the last actual partition received by each
      // visible lane. The identities are independent of the display grouping.
      const k=part?Math.max(0,Math.floor((part.end-1-m.id)/r.blocks)):lane.task?.round??0
      const received=m.id+k*r.blocks
      const belongs=part && id<=received && received<part.end
      const keys=binPlan(m,k).join()
      if (keys!==row.keys) {
        bins.innerHTML=binsArt(plan,timeline,m,k)
        row.chips=list(bins,'[data-task]')
        row.keys=keys
      }
      node.classList.toggle('receiving',!!belongs)
      if (belongs) send(part,received,i,binPlan(m,k).indexOf(k))
      node.classList.toggle('observed',!frame.command && i===timeline.chosen)
      for (const el of row.chips) {
        const task=+el.dataset.task
        const selected=lane.task?.index===task
        const done=active && (task<lane.task?.index || (selected && frame.time>=lane.roundEnd))
        el.classList.toggle('issued',task<issued)
        el.classList.toggle('watch',selected && !frame.command && !done && (active || i===timeline.chosen))
        el.classList.toggle('finished',!!done)
      }
    }
    const leftover=r.blocks-visible.length
    const hidden=leftover>0?' · 另 '+n(leftover)+' 核省略':''
    const txt=part?`分配 ${n(part.end)} / ${n(model.primary.count)} 区${hidden}`:
      !issued?'等待切分 · 按核号分配':leftover>0?`仅展示 ${visible.length} 核${hidden}`:
        '点击分区可定位到对应轮次'
    fit(note,txt,388)
    if (part && !travel.length) send(part,id,0,-1)
    for (let i=travel.length;i<flights.length;i++) show(flights[i].node,false)
  }
  return {update,fly:c=>travel.forEach(move=>move(c.ratio))}
}

// The Host reveals address boundaries, not transferred data. GM keeps its
// normal tally and read/write colors once the addressing plan is complete.
function prepareMemory(canvas,scene,plan,timeline) {
  const {host}=timeline
  const device=canvas.querySelector('.b-device')
  const banks=scene.banks.map(t=>{
    const bank=canvas.querySelector(`[data-bank="${t.key}"]`)
    const phase=t.prop!=='output'?'tiles':plan.program.commit.section==='leave'?'cut':
      host.sections.finalTiles?'finalTiles':'tiles'
    const {grid}=t
    const groups=list(bank,'.gm-parent')
    for (const [i,el] of groups.entries()) el.classList.add(colorFor(timeline,grid.headings[i].task.core))
    const markers=list(bank,'.gm-owner').map((node,i)=>{
      const offset=grid.cells[i].range.start
      const id=phase==='cut'?i:plan.lanes.findIndex(lane=>lane.first?.owned.end>offset)
      node.classList.add(colorFor(timeline,id%plan.r.blocks))
      return {node,id}
    })
    return {bank,phase,raw:bank.querySelector('.gm-raw'),cells:list(bank,'[data-slot]'),grid,t,markers,groups}
  })
  let wasPlanning
  return (now,c,primary,inner,issued,overview)=>{
    const planning=now<=host.sections.assign.finish
    if (planning!==wasPlanning) {
      device.classList.toggle('awaiting',planning)
      wasPlanning=planning
    }
    for (const entry of banks) {
      const {bank,phase,raw,cells,grid,t,markers}=entry
      const section=host.sections[phase]
      const cutting=c?.phase===phase
      const axis=phase==='cut'?primary:inner
      const factor=plan.byRow && t.prop!=='indices'?plan.p.c:1
      // A local window and the full tensor can use different units.
      const compact=t.prop==='indices' && plan.p.rank===1 && !plan.byRow
      const unit=compact?1/plan.p.c:factor
      const matches=axis.begin===0 && Math.ceil(axis.end*unit)===t.count
      const addressable=phase==='cut' || matches ||
        (t.prop==='output' || plan.byInput) && axis.end*unit<=t.count
      const empty=now<=section.begin || !addressable && now<section.finish
      bank.classList.toggle('unplanned',empty)
      show(raw,empty)
      for (const {node,id} of markers) show(node,id>=0 && id<issued)
      // Only the worker being demonstrated is tiled so far. Reveal the
      // other workers' intervals together at the end of this chapter.
      const showWindow=cutting && addressable && now<section.finish
      const begin=showWindow?Math.floor(axis.begin*unit):0
      const end=showWindow?Math.ceil(segments(axis)[c.part].range.end*unit):Infinity
      for (const [i,el] of entry.groups.entries()) {
        const range=grid.headings[i].task.range
        show(el,range.start<end && range.end>begin)
      }
      if (entry.end===end && entry.begin===begin) continue
      entry.begin=begin
      entry.end=end
      for (const [i,node] of cells.entries()) {
        const {range}=grid.cells[i]
        const hidden=range.start>=end || range.end<=begin
        node.style.visibility=hidden?'hidden':''
      }
    }
  }
}

function localTrack(root,host) {
  const rows=host.chapters.map(chapter=>{
    const node=root.querySelector(`[data-planning-phase="${chapter.id}"]`)
    const live=node.querySelector('.tl-axis-live')
    return {...chapter,node,live,index:node.querySelector('.tl-axis-index')}
  })
  let active
  function draw(c,now,changed,overview) {
    if (changed) {
      active=null
      for (const row of rows) {
        const {id,actions,node,index,live}=row
        const selected=c?.phase===id
        const done=now>=row.finish
        if (selected) active=row
        node.classList.toggle('here',selected)
        node.classList.toggle('passed',done)
        if (!selected) live.setAttribute('transform',done?'scale(1 1)':'scale(0 1)')
        const k=selected?c.stage-actions[0].stage+1:done?actions.length:0
        fit(index,selected?`${k} / ${actions.length}`:'',76)
      }
    }
    if (active) {
      const {live,actions}=active
      const f=(c.stage-actions[0].stage+c.ratio)/actions.length
      live.setAttribute('transform',`scale(${f} 1)`)
    }
  }
  function locate(id,fraction) {
    const {actions}=rows.find(r=>r.id===id)
    const k=Math.min(actions.length-1,Math.floor(fraction*actions.length))
    return BigInt(actions[k].finish)
  }
  return {draw,locate}
}

export function bindTiling(canvas,scene,plan,timeline,handlers) {
  const {host,chosen}=timeline
  const {sections,model}=host
  const {primary,parts}=model
  const api=list(canvas,'[data-api]')
  const progress=canvas.querySelector('.api-progress')
  const root=canvas.querySelector('.tl-board')
  const phases=localTrack(root,host)
  const fitBudget=budget(root,plan,host)
  const assign=assignment(root,plan,timeline)
  const outer=ruler(root,plan,timeline,true)
  const inner=ruler(root,plan,timeline,false)
  const enlarge=root.querySelector('.tl-enlarge')
  const memory=prepareMemory(canvas,scene,plan,timeline)
  outer.configure(primary)
  inner.configure(tileDomain(plan,timeline.visible[chosen].first))
  let finalTask,lastBoundary,lastPhase,lastOverview
  function draw(frame,changed) {
    const {command:c}=frame
    const phase=c?.phase
    const boundary=c?.ratio===1
    const refresh=changed || boundary!==lastBoundary || phase!==lastPhase
    const lane=frame.lanes[chosen],task=lane.task
    const now=c?Number(frame.time):host.duration+1
    phases.draw(c,now,refresh,frame.overview)
    if (refresh) {
      if (progress) {
        for (const [i,node] of api.entries()) {
          node.classList.toggle('hot',i===c?.api)
          node.classList.toggle('passed',i<(c?.api??3) || i===c?.api && boundary)
        }
        if (phase!=='api') progress.setAttribute('width',apiPositions.at(-1)-apiPositions[0])
      }
      if (c || lastPhase || lastBoundary===undefined) fitBudget(now,c)
      const distributing=phase==='assign'?c:null
      const issuing=distributing && parts[c.part]
      const issued=issuing?(boundary?issuing.end:issuing.first):now>=sections.assign.finish?primary.count:0
      const primaryReady=now>sections.cut.begin
      const k=issuing?issuing.first:task.index
      const region=primary.at(k)
      const {blocks}=plan.r
      const owner=`AIV ${k%blocks} · 第 ${n(Math.floor(k/blocks)+1)} 轮`
      const outerNote=!primaryReady?primary.description:
        issuing && issuing.first+1<issuing.end?partitionId(issuing.first,issuing.end)+' · 按核号轮转分配':
        `${partitionId(k)}   ${interval(region)}  ·  ${n(region.size)} ${primary.unit}  →  ${owner}`
      outer.update({started:primaryReady,cut:phase==='cut'?c:null,issued,
        current:issuing || issued?k:-1,note:outerNote})
      assign.update(frame,issued,distributing)
      finalTask=phase==='finalTiles'?host.finalTask:lane.section==='finish'?task:null
      const axis=finalTask?tileDomain(plan,finalTask,true):tileDomain(plan,task)
      inner.configure(axis)
      const j=finalTask?lane.final??0:lane.tile
      const pos=axis.at(j)
      const before=now<=sections.tiles.begin
      const nested=!plan.loop.whole && !finalTask && !before
      show(enlarge,nested)
      if (nested) {
        const {x,w,h,outer,inner}=track
        const a=x+w*(region.start-primary.begin)/primary.total
        const b=x+w*(region.end-primary.begin)/primary.total
        enlarge.setAttribute('d',`M${a} ${outer+h}H${b}L${x+w} ${inner}H${x}Z`)
      }
      const note=before?axis.description:
        `${plan.loop.setting}   ·   ${finalTask?'收尾 ':nested?partitionId(task.index)+' 内 ':''}${tileId(j)}   ${interval(pos)}  ·  ${n(pos.size)} ${axis.unit}`
      inner.update({started:!before,cut:['tiles','finalTiles'].includes(phase)?c:null,
        current:c?-1:j,note,issued:Infinity})
      if (c || lastPhase || frame.overview!==lastOverview) memory(now,c,primary,axis,issued,frame.overview)
      lastOverview=frame.overview
      lastBoundary=boundary
      lastPhase=phase
    }
    if (phase==='api') {
      const i=c.api
      const x=apiPositions[i]+(apiPositions[i+1]-apiPositions[i])*c.ratio
      progress.setAttribute('width',x-apiPositions[0])
    } else if (phase==='cut') outer.sweep(c)
    else if (phase==='tiles' || phase==='finalTiles') inner.sweep(c)
    else if (phase==='assign') assign.fly(c)
  }
  function activate(event,keyboard,frame) {
    const node=event.target.closest('[data-api],[data-part],[data-task],[data-slice],[data-last],[data-replay-cuts],[data-planning-phase]')
    if (!node) return false
    event.preventDefault()
    event.stopPropagation()
    const {api,part,task,slice,last,replayCuts,planningPhase}=node.dataset
    if (replayCuts!=null) handlers.replayCuts()
    else if (api!=null) handlers.chooseStep(BigInt(host.commands.find(c=>c.api===+api).finish))
    else {
      const bounds=(planningPhase?node.querySelector('.tl-axis-bg'):node).getBoundingClientRect()
      const ratio=keyboard || !bounds.width?0:Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width))
      if (planningPhase) handlers.chooseStep(phases.locate(planningPhase,keyboard?1:ratio))
      else if (task!=null || part!=null || last==='primary') {
        const k=task!=null?+task:outer.index(part,ratio)
        const core=k%plan.r.blocks
        if (core<plan.activeCores) handlers.focus({core,round:Math.floor(k/plan.r.blocks),tile:0})
      } else {
        const lane=frame.lanes[chosen],round=lane.task.round
        const tile=inner.index(slice,ratio)
        if (finalTask) {
          const out=inner.axis().at(tile).start
          handlers.focus({core:finalTask.core,round:finalTask.round,tile:finalTask.tiles-1,out},'write',timeline.writtenAt(out))
        } else handlers.focus({core:lane.id,round,tile})
      }
    }
    return true
  }
  return {draw,activate}
}
