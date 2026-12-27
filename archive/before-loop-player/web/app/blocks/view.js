import {byId,setText,playbackControls} from '../controls.js'
import {bindHost} from '../host.js'
import {instruction} from '../operation-ui.js'
import {commandAt} from '../motion.js'
import {motion} from '../layout.js'
import {diagram,railWidth} from './diagram.js'
import {ribbon} from './memory.js'
import {locate,locateInput} from './window.js'
import {bytes,integer,short,interval,outputName} from './format.js'

const all=(el,q)=>Array.from(el.querySelectorAll(q))
const toggle=(el,key,value)=>el.classList.toggle(key,!!value)
const frac=v=>Math.max(0,Math.min(1,v))
function sampleText(plan,b) {
  if (!b) return ['本核无此块','空闲']
  const {r}=plan
  const tail=b.sub.size<r.tile?'尾块 · ':''
  if (r.split==='scan') return [tail+`${short(b.output.size)} 项输出`,`同列检查 ${short(b.indexReads)} 次`]
  if (r.split==='rows') return [tail+`检查 ${short(b.indexReads)} 行`,`搬入 ${short(b.hits/plan.p.c)} 行`]
  if (r.split==='balanced') return [tail+`${short(b.reads)} 项 / 路`,`两路输入 · 同址写回`]
  return [tail+`读取 ${short(b.reads)} 项`,`命中 ${short(b.hits)} 项`]
}
function status(plan,selection,frame,item) {
  const {point,selected}=selection
  const {overview,command,event}=frame
  const {p,r,choice}=plan
  const b=selected.block
  let lines,code=choice.name,note=r.summary
  if (overview) {
    const mode=plan.experimental?'实验参数':'自动选路'
    const qty=r.split==='rows'?'行号':r.split==='scan'?'项输出':'项输入'
    lines=[choice.name,mode,`${r.blocks} 核 · ${integer(r.tasks)} 个${r.owner}分区 · 每块 ${integer(r.tile)} ${qty}`,
      `AIV ${point.core} · ${sampleText(plan,b).join(' · ')}`,`读写 ${bytes(plan.traffic.total)}`]
    code=p.versionInfo.name+(plan.key==null?'':' · Key '+plan.key)
  } else if (command) {
    lines=instruction(plan,frame)
    code='Host · '+(plan.dispatch.choices[command.choice]?.name??'Tiling')
    const test=plan.dispatch.choices[command.choice]?.checks[command.test]
    note=test && !test.pass ? test.expected+'，继续检查下一策略。' : plan.dispatch.note
  } else {
    const {kind}=event
    const tag=item?.group??(kind==='sync'?'全部核心':`第 ${point.round+1} 轮`)
    const action=item?.skip?'跳过':!item?'空闲':event.verb
    const unit=kind==='load'? (r.split==='scan'?'DCache':'MTE2') : kind==='write'?'MTE3':''
    const scope=item?.labels.join(' + ')
    const path=kind==='load'?`${scope} → L2 → ${unit} → ${r.split==='scan'?'Scalar':'UB'}` :
      kind==='write'?`UB → MTE3 → L2 → ${scope}`:''
    const detail=!item?'当前核未分配这项工作':item.skip?item.detail:
      [path || item.detail,item.caption].filter(Boolean).join(' · ')
    lines=[`AIV ${point.core} · ${tag}`,action,detail,item?.bytes?bytes(item.bytes):'',frame.time===event.end?'已完成':'']
    code=event.code
    note=event.note
  }
  const ids=['op-context','op-verb','op-expression','op-effect','op-phase']
  for (const [i,id] of ids.entries()) {
    const el=byId(id),value=lines[i]??''
    setText(el,value)
    el.title=i===3 && item?.bytes ? `${integer(item.bytes)} B` : value
  }
  byId('replay-op').hidden=overview || !!command || !item
  byId('op-verb').disabled=byId('replay-op').hidden
  byId('operation').dataset.phase=event.kind
  const barrier=byId('barrier')
  barrier.hidden=event.kind!=='sync' || overview
  setText(barrier,barrier.hidden?'':'全核屏障')
  setText(byId('instruction'),code)
  byId('instruction').title=[code,r.source,choice.source].filter(Boolean).join('\n')
  setText(byId('caption'),note)
  byId('caption').title=note
}

function tileProgress(node,lane,timeline,i) {
  const n=lane.task?.tiles
  if (!n) return ()=>{}
  const done=node.querySelector('.b-rail-done')
  const current=node.querySelector('.b-rail-span')
  const cursor=node.querySelector('.b-rail-pointer')
  const events=timeline.events.filter(e=>e.kind==='compute' && e.items[i]?.window)
  const last=events.at(-1)
  let previous
  return (frame,t)=>{
    const {event,overview}=frame
    const b=event.items[i]?.window
    const active=b && !overview
    const from=active?railWidth*b.first/n:0
    const to=active?railWidth*b.end/n:0
    if (previous!==event || overview) {
      previous=overview?undefined:event
      current.setAttribute('x',from)
      current.setAttribute('width',to-from)
      toggle(cursor,'off',!active)
    }
    const advancing=active && event.kind==='compute' &&
      !events.some(e=>e.id>event.id && e.items[i].window===b)
    const x=!active ? (overview || !last || event.id<=last.id?0:railWidth) :
      event.kind==='write'?to:advancing ? from+(to-from)*t : from
    done.setAttribute('width',x)
    cursor.setAttribute('cx',x)
  }
}
function bankBinding(canvas,t) {
  const el=canvas.querySelector(`[data-bank="${t.key}"]`)
  const overlay=el.querySelector('.b-live-range')
  const label=el.querySelector('.b-range'),normal=label.textContent
  return (active,item)=>{
    toggle(el,'b-active',active.has(t.key))
    const referenced=active.has(t.key) && item?.keys.includes(t.key) && !item.skip
    const s=referenced && item[t.prop]
    const width=s?.size?Math.max(3,ribbon.w*s.size/t.count):0
    overlay.setAttribute('width',width)
    if (width) overlay.setAttribute('x',Math.min(ribbon.w-width,ribbon.w*s.start/t.count))
    setText(label,s?interval(s):referenced && item.group?item.group:normal)
  }
}
function laneBinding(canvas,scene,plan,lane,i,timeline) {
  const node=canvas.querySelector(`[data-lane="${lane.id}"]`)
  const stream=canvas.querySelector(`[data-stream="${i}"]`)
  const packet=stream.querySelector('.b-moving')
  const trail=stream.querySelector('.b-trail')
  const processor=node.querySelector('.b-engine')
  const port=canvas.querySelector(`[data-port="${i}"]`)
  const legs=canvas.querySelector(`[data-legs="${i}"]`)
  const title=port.querySelector('.b-port-act')
  const inLabel=port.querySelector('.b-port-in'),outLabel=port.querySelector('.b-port-out')
  const ub=node.querySelector('.b-ub'),gates=all(node,'.b-gate')
  const buffers=all(node,'[data-allocation]')
  const core=scene.cores[i]
  const progress=tileProgress(node,lane,timeline,i)
  const overviewText=sampleText(plan,lane.block)
  const scan=scene.scan
  const calc=plan.r.split==='rows'?'筛选与更新':'块内计算'
  let travel=null
  function update(frame) {
    const {event,overview,command}=frame
    const item=event.items[i]
    const active=!overview && !command && !!item && !item.skip
    const compute=active && event.kind==='compute'
    const load=active && event.kind==='load'
    const write=active && event.kind==='write'
    const sync=active && event.kind==='sync'
    const gate=write?'mte3':load?(scan?'dcache':'mte2'):''
    toggle(legs,'b-loading',load)
    toggle(legs,'b-writing',write)
    toggle(legs,'b-operating',compute)
    toggle(processor,'b-active',compute)
    toggle(processor,'b-sync',sync)
    toggle(ub,'b-active',compute||write||load&&!scan)
    toggle(port,'b-loading',load)
    toggle(port,'b-writing',write)
    for (const el of gates) toggle(el,'b-active',el.dataset.unit===gate)
    for (const el of buffers) toggle(el,'b-lit',active && (compute || item.tone===el.dataset.allocation))
    const info=overview ? overviewText : command?['等待下发',`${lane.summary.rounds} 轮任务`] :
      !item?['本核无此任务','空闲'] : item.skip?['0 项命中',item.detail] :
      [item.caption,item.group && !compute ? item.group : item.detail]
    setText(node.querySelector('.b-action'),info[0])
    setText(node.querySelector('.b-detail'),info[1])
    setText(node.querySelector('.b-compute'),sync?'SyncAll':'Compute')
    setText(inLabel,load?bytes(item.bytes):'读入 →')
    setText(outLabel,write?bytes(item.bytes):'← 写回')
    setText(title,overview ? (lane.block?`块 ${lane.block.first+1}`:'—') :
      load || write ? item.keys.length===1 ? item.labels[0] : '多路' : sync?'同步':compute?'核内':'—')
    const move=load || write || compute
    toggle(stream,'off',!move)
    travel=null
    if (!move) return
    const points=core.routes[compute?'compute':event.kind+item.keys[0]]
    travel=motion(points)
    stream.setAttribute('class','b-anim '+item.tone)
    trail.setAttribute('d','M'+points.join('L'))
    setText(packet.querySelector('text'),compute?(item.repeat>1?'×'+short(item.repeat):'块内'):bytes(item.bytes))
  }
  processor.setAttribute('aria-label',`在 AIV ${lane.id} 查看${calc}`)
  processor.setAttribute('role','button')
  processor.setAttribute('tabindex','0')
  processor.dataset.compute=String(i)
  return {update,progress,move(ratio){
    if (!travel) return
    toggle(packet,'off',ratio===0 || ratio===1)
    if (ratio===0 || ratio===1) return
    const [x,y]=travel(ratio)
    packet.setAttribute('transform',`translate(${x.toFixed(2)} ${y.toFixed(2)})`)
  }}
}

export function createBlockView(timeline,context,handlers) {
  const {plan,selection,alternative,reason,peer}=context
  const {chooseStep,replayOne,focus,selectPreset}=handlers
  const scene=diagram(plan,selection,alternative,reason,peer)
  const canvas=byId('flow')
  canvas.classList.remove('op-highlight','computing')
  canvas.setAttribute('viewBox',`0 0 ${scene.width} ${scene.height}`)
  canvas.parentElement.style.setProperty('--fit',String(scene.width/(scene.activeBottom-scene.host.offset)))
  byId('drawing').innerHTML=scene.art
  const {point}=selection
  setText(byId('flow-description'),[plan.doc.name,plan.choice.name,plan.r.summary,
    `本核负责 ${interval(selection.selected.task.range)}，观察 ${outputName(plan.p,point.out)}`,
    '点击 GM 张量条定位。上下键切换核心，左右键慢放，Ctrl 加左右键跳阶段，Shift 加左右键逐条。'].join('。'))
  const play=playbackControls(timeline,chooseStep)
  const host=bindHost(canvas,plan,selectPreset)
  const lanes=selection.lanes.map((l,i)=>laneBinding(canvas,scene,plan,l,i,timeline))
  const banks=scene.banks.map(t=>bankBinding(canvas,t)), signals=all(canvas,'.b-signal')
  const chosen=selection.lanes.indexOf(selection.selected)
  const operation=byId('operation')
  operation.onpointerover=operation.onpointerleave=null
  operation.classList.remove('op-highlight')
  byId('op-expression').replaceChildren()
  byId('replay-op').title='慢放本次块操作'
  let current,previous,links=[]
  byId('replay-op').onclick=()=>replayOne(current,scene.cores[chosen])
  byId('op-verb').onclick=()=>chooseStep(current.end)
  function activate(event,keyboard) {
    const node=event.target.closest('[data-core],[data-strip],[data-compute],[data-rail],[data-equivalent]')
    if (!node) return
    event.preventDefault()
    event.stopPropagation()
    if (node.hasAttribute('data-equivalent')) return handlers.equivalent()
    if (node.dataset.core!=null) return focus({core:+node.dataset.core,round:point.round,tile:point.tile})
    if (node.dataset.compute!=null) {
      const i=+node.dataset.compute
      const evt=timeline.events.find(e=>e.kind==='compute' && e.items[i]?.focused && !e.items[i].skip)
        ?? timeline.events.find(e=>e.kind==='compute' && e.items[i]?.focused)
      if (!evt) return
      if (i!==chosen) return focus({core:selection.lanes[i].id,round:point.round,tile:point.tile},'compute')
      return chooseStep(evt.end)
    }
    const box=node.getBoundingClientRect()
    const fraction=keyboard ? .5 : frac((event.clientX-box.left)/box.width)
    if (node.dataset.rail!=null) {
      const core=+node.dataset.rail
      const {tiles}=plan.task(core,point.round)
      return focus({core,round:point.round,tile:Math.min(tiles-1,Math.floor(tiles*fraction))})
    }
    const t=scene.banks.find(b=>b.key===node.dataset.strip)
    const offset=Math.min(t.count-1,Math.floor(t.count*fraction))
    const input=t.prop==='indices' && plan.p.rank===1 ? offset*plan.p.c : offset
    focus(t.prop==='output'?locate(plan,offset):locateInput(plan,input))
  }
  canvas.onclick=e=>activate(e,false)
  canvas.onkeydown=e=>{ if (['Enter',' '].includes(e.key)) activate(e,true) }
  canvas.onpointerover=canvas.onpointerleave=null
  function draw(time,overview,playing) {
    const frame=timeline.at(time)
    const {event,step}=frame
    const command=overview?null:commandAt(timeline,time)
    Object.assign(frame,{command,overview})
    current=event
    const key=[overview,playing,event.id,time===0,time===event.end,command?.stage,command?.ready].join('/')
    play(time,step,overview,playing,key!==previous)
    if (key!==previous) {
      previous=key
      host(frame)
      links=command?scene.controls.filter(link=>link.stage===command.link):[]
      signals.forEach((node,i)=>toggle(node,'off',!links[i]))
      const active=new Set(event.items.flatMap(item=>item && !item.skip ? item.keys : []))
      for (const update of banks) update(active,event.items[chosen])
      for (const lane of lanes) lane.update(frame)
      status(plan,selection,frame,event.items[chosen])
    }
    const t=frac((time-event.begin)/(event.end-event.begin))
    for (const lane of lanes) lane.progress(frame,t)
    if (command) {
      links.forEach((link,i)=>{
        const [x,y]=link.travel(command.ratio)
        signals[i].setAttribute('cx',x)
        signals[i].setAttribute('cy',y)
      })
      return scene.host.center
    }
    lanes.forEach((lane,i)=>lane.move(frac((t-.038*i)/.924)))
    return scene.cores[chosen].y+129
  }
  return {draw,lane:()=>point.core,shift:d=>focus({core:(point.core+d+plan.activeCores)%plan.activeCores,
    round:point.round,tile:point.tile}),height:scene.height,activeBottom:scene.activeBottom}
}
