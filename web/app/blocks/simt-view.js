import {zoomButton,zoomHint} from '../zoom-bridge.js'
import {byId,setText} from '../controls.js'
import {rect,label,centerText,escape,fitted} from '../svg.js'
import {simtControl,simtScene,simtStatus} from '../simt-scene.js'
import {inspect} from './window.js'
import {preset} from './plan.js'
import {bytes,integer,interval,outputName} from './format.js'
import {blockControls} from './playback.js'

const button=(attr,title,art)=>`<g role="button" tabindex="0" ${attr} aria-label="${escape(title)}"><title>${escape(title)}</title>${art}</g>`
const caption=t=>`行 ${interval(t.y)} · 列 ${interval(t.x)}`
const line=(x,y,text,w)=>fitted(x,y,text,'s-small',w,11)

function diagram(plan,frame,live) {
  const {r,p,simt:cfg}=plan
  const {event,overview,step}=frame
  const selected=live.selected.task,active=!overview && !step.host
  let art=rect(10,8,522,625,'s-panel',16)+label(32,47,'GM · 离散读写','s-title')+
    label(510,45,p.type+' · INT64 索引','s-small','end')+
    line(32,89,`index [${p.e}${p.rank===2?', '+p.c:''}]　src [${p.e}, ${p.c}]`,460)+
    line(32,125,`out [${p.n}, ${p.c}]　·　原地更新　·　self ${p.self?'参与':'排除'}`,470)+
    label(32,182,'输出块 · 点击定位','s-title')+label(510,182,integer(r.tasks)+' 块','s-small','end')
  // A paged row-major strip keeps every drawn tile individually clickable.
  const size=32,start=Math.floor(selected.index/size)*size,end=Math.min(start+size,r.tasks)
  const cols=Math.min(8,end-start),dx=480/cols,dy=202/Math.ceil((end-start)/cols)
  for (let k=start;k<end;k++) {
    const t=plan.task(k%r.blocks,Math.floor(k/r.blocks))
    const x=31+(k-start)%cols*dx,y=205+Math.floor((k-start)/cols)*dy
    const cls=k===selected.index?'s-chosen':!overview && k<frame.written?'s-finished':
      t.round===event.round?'s-current':'s-track'
    art+=button(`data-task="${k}" ${k===selected.index?'data-zoom-tile=""':''}`,
      `块 ${k} · AIV ${t.core} · ${caption(t)}`+(k===selected.index?' · '+zoomHint:''),
      rect(x,y,dx-5,dy-5,cls)+fitted(x+dx/2-2,y+dy/2+4,k,'s-thread',dx-12,11,'middle'))
  }
  art+=line(34,443,`块 ${selected.index} · ${caption(selected)}`,470)+
    line(34,480,outputName(p,live.point.out)+' · '+live.local.count+' 条来源',465)+
    zoomButton(138,544,262,50)
  if (r.tasks>size) {
    for (const [where,x,text] of [[start-size,35,'上一页'],[start+size,200,'下一页'],[r.tasks-1,360,'尾块']]) {
      if (where>=0 && where<r.tasks) art+=button(`data-task="${where}"`,text,label(x,518,text,'s-accent'))
    }
  }
  art+=rect(547,10,72,621,'s-cache'+(active && ['seed','load','write'].includes(step.kind)?' lit':''),14)+
    centerText(583,60,'L2','s-title')+centerText(583,98,'LSU','s-small')+
    label(641,44,`${r.blocks} 个 SIMT Block · 每块 ${cfg.threads} 线程`,'s-title')+
    label(1470,43,`第 ${event.round+1} / ${plan.lanes[0].rounds} 轮`,'s-accent','end')
  const count=frame.lanes.length,dh=342/count
  frame.lanes.forEach(({id,task:t,idle},i)=>{
    const y=62+i*dh,cy=y+(dh-12)/2
    let card=rect(638,y,850,dh-12,id===event.id?'s-current':'s-panel',13)+
      label(659,cy-10,'AIV '+id,'s-title')+label(659,cy+25,idle?'空闲':'块 '+t.index,'s-small')+
      line(820,cy-11,idle?'尾轮无任务':caption(t),416)+
      line(820,cy+25,idle?'等待其他块完成':active?step.name+' · '+step.code:r.method,410)
    const warps=cfg.threads/cfg.warp
    for (let j=0;j<warps;j++) {
      const dx=205/warps
      card+=rect(1258+j*dx,cy-35,dx-5,35,active && !idle?'s-warp on':'s-warp')+
        centerText(1258+(j+.5)*dx-3,cy-10,'W'+j,'s-thread')
    }
    card+=centerText(1358,cy+28,warps+' Warp × '+cfg.warp,'s-small')
    art+=button(`data-core="${id}" ${id===event.id?'data-zoom-core=""':''}`,
      '查看 AIV '+id+(id===event.id?' · '+zoomHint:''),card)
  })
  art+=rect(638,410,850,221,'s-panel',15)+label(662,448,r.tiled?'__ubuf__ · 每块静态 '+bytes(r.used):'独占列 · 共享 UB 0 B','s-title')+
    label(1464,448,`每块 ${r.barriers} 次同步 · 共 ${integer(r.barriers*r.tasks)} 次`,'s-accent','end')
  if (r.tiled) {
    const dx=800/cfg.buffers.length
    cfg.buffers.forEach((b,i)=>{
      art+=rect(662+dx*i,470,dx-6,49,active && step.kind==='sync'?'s-syncing':'s-current')+
        centerText(659+dx*(i+.5),502,b+' · '+bytes(r.used/cfg.buffers.length),'s-thread')
    })
    art+=line(662,555,`本块活跃 ${selected.y.size} × ${selected.x.size} 槽 / 表 · 合计 ${bytes(selected.used)} · 每表固定 ${cfg.tileRows} × ${cfg.tileCols} 槽`,795)
  } else {
    art+=line(662,501,'c = blockIdx.x × blockDim.x + threadIdx.x　·　下一列加 '+r.blocks*cfg.threads,790)+
      line(662,555,'每条线程顺序扫描同一列的边，直接读写 GM，无原子操作。',790)
  }
  return art+line(662,603,`GM 读 ${bytes(r.traffic.reads)}　写 ${bytes(r.traffic.writes)}　·　${r.blocks>count?'仅画代表核，↑↓ 换核':'点击线程块或 ↑↓ 换核'}`,795)
}

function guide(plan,frame,live) {
  const {p,r,traffic:t}=plan
  const rows=[
    [r.method,frame.overview?plan.loop.why:frame.step.description],
    ['当前输出块',caption(live.selected.task)+'。蓝色为本轮，深蓝为选中，绿色为已完成。'],
    ['逻辑访存 · '+bytes(t.total),`索引 ${bytes(t.indices)}，来源 ${bytes(t.src)}，原值读取 ${bytes(t.previous)}，原地写回 ${bytes(t.writes)}。`],
    ['估算前提',`索引按 ${p.rank===1?'e':'(e+c)'} % N 循环。假设源为非零有限数。按线程累计，未推断 L2 命中或合并。`],
    ...plan.variants.map(v=>[v.name+(v===r?' ✓':' · 假设同输入'),`Key ${v.key} · GM ${bytes(v.traffic.total)} · 共享 UB ${bytes(v.used)}`]),
    ['核内分工',r.tiled?'每个行块重新读索引。best 留最大键，firstZero 和 firstNan 保留最早边号。三个栅栏只等本块线程。':'每条线程独占一列。排除 self 时反向播种，再按原顺序比较。'],
    ['源码',r.source]
  ]
  return rows.map(([k,v])=>'<h3>'+escape(k)+'</h3><p>'+escape(v)+'</p>').join('')
}

export function simtDiagram(plan,timeline) {
  const frame={...timeline.at(0n),overview:true}
  const live=inspect(plan,{core:frame.event.id})
  return {width:1500,height:642,art:diagram(plan,frame,live),...simtControl(plan)}
}

export function simtView(timeline,context,handlers,initial) {
  const {plan,selection}=context,{p,r}=plan
  function changeRoute(v) {
    if (v===r) return
    const index=plan.model.presets.findIndex(x=>x.route===v.id)
    handlers.change(handlers.remembered(v.id)??preset(plan.model,index))
  }
  const scene=simtScene(plan,initial,i=>changeRoute(plan.variants.find(v=>v.example===i)),true)
  const {canvas,drawHost,summary}=scene,drawing=byId('drawing'),panel=byId('block-legend')
  const controls=blockControls(timeline,handlers.chooseStep,plan.loop)
  const strip=byId('work-compare'),routes=byId('routes')
  byId('legend-body').hidden=false
  panel.classList.remove('inspecting')
  byId('legend-unlock').hidden=true
  strip.title='查看同输入的两路估算和当前块详情'
  setText(strip.querySelector('.budget-spent'),'GM 估算 '+bytes(r.traffic.total))
  const details=()=>panel.dispatchEvent(new Event('legendopen'))
  strip.onclick=byId('inspect-step').onclick=details
  routes.replaceChildren()
  for (const v of plan.variants) {
    const btn=document.createElement('button')
    btn.className='route'
    btn.setAttribute('aria-pressed',String(v===r))
    btn.textContent=v.name+' · '+v.key
    btn.title=v===r?r.method:'切换至该路径的样例或上次参数'
    btn.onclick=()=>changeRoute(v)
    routes.append(btn)
  }
  let frame,last,anchor=selection.point,live=selection
  function activate(e) {
    const el=e.target.closest('[role=button]')
    if (!el || !drawing.contains(el)) return
    e.preventDefault()
    const d=el.dataset
    if (d.values!=null) return handlers.drill()
    if (d.core!=null) return handlers.focus({core:+d.core},'core')
    const index=+d.task
    handlers.focus({core:index%r.blocks,round:Math.floor(index/r.blocks),tile:0},e.shiftKey?'write':'load')
  }
  canvas.onclick=activate
  canvas.onkeydown=e=>{if (['Enter',' '].includes(e.key)) activate(e)}
  byId('replay-op').hidden=false
  byId('replay-op').title='慢放当前阶段'
  byId('replay-op').onclick=()=>handlers.replayOne(frame.event)
  byId('replay-round').onclick=()=>handlers.replayRound(frame.event.roundStart,frame.event.roundEnd)
  function draw(time,overview,playing) {
    frame={...timeline.at(time),overview,playing}
    if (overview) frame.command=null
    const {event:e,step,command}=frame
    const key=[overview,playing,e.begin,frame.written,command?.stage,command?.examined,command?.ready].join('/')
    drawHost(frame,key!==last)
    controls(frame,key!==last)
    if (key!==last) {
      last=key
      live=handlers.pinned(time,playing)??inspect(plan,{core:e.id,round:e.task.round,out:anchor.out})
      handlers.visit(live,playing)
      setText(byId('flow-title'),summary+' · '+outputName(p,live.point.out))
      drawing.innerHTML=diagram(plan,frame,live)
      byId('simt-guide').innerHTML=guide(plan,frame,live)
      simtStatus('Block '+e.id,overview?'全程总览':step.name,
        overview?r.summary+' · '+plan.loop.why:step.description,step.code??summary,step.kind??'host')
    }
    return frame.command?0:300
  }
  const legend={snapshot:()=>({open:!panel.hidden,scrollTop:byId('legend-scroll').scrollTop}),restore:s=>{byId('legend-scroll').scrollTop=s.scrollTop}}
  return {...scene,draw,legend,lane:()=>live.point.core,
    dispose(){if (strip.onclick===details) strip.onclick=byId('inspect-step').onclick=null},
    jump(w,where,instant){anchor=w.point;last=null;handlers.chooseStep(instant??timeline.seekPoint(anchor,where),'none')},
    shift:d=>handlers.focus({core:(live.point.core+d+r.blocks)%r.blocks},'core')}
}
