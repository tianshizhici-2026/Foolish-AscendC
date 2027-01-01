import {zoomButton,zoomHint} from '../zoom-bridge.js'
import {byId,setText,bindPlan} from '../controls.js'
import {rect,label,centerText,fitted,escape,path} from '../svg.js'
import {bindComparison} from './comparison.js'
import {bindInspector} from './inspector-view.js'
import {blockControls} from './playback.js'
import {showCue} from './reading.js'
import {inspect} from './window.js'
import {bytes,shape,outputName,blockSummary,interval} from './format.js'

const fit=(x,y,text,w)=>fitted(x,y,text,'la-note',w,10)
const action=(attr,text,body)=>`<g role="button" tabindex="0" ${attr} aria-label="${escape(text)}"><title>${escape(text)}</title>${body}</g>`
const panel=(x,title,lines)=>rect(x,8,488,184,'la-panel',12)+label(x+18,40,title,'unit-title')+
  lines.map((s,i)=>fit(x+18,73+i*26,s,452)).join('')

function planning({p,r,choice,model}) {
  const {short,kvTile,l1,scoreLimit}=model.attention
  return panel(12,'01　Host · '+choice.name,[
    `S2 > ${kvTile} → S1S2，沿 KV 方向切分`,
    `${short} < S2 ≤ ${kvTile} → S1，整行处理`,
    `更短且两次输入均 < ${bytes(l1)}、打分 ≤ ${scoreLimit} 项 → B`,
    `否则 S1 · 当前 ${bytes(r.mm1)} / ${bytes(r.mm2)} · ${r.score} 项`])+
    panel(516,'02　核间分工 · S2 留在组内',[
      `B = ${p.B}　N1 = ${p.N2} × ${p.G} = ${p.N1}　D = ${p.D}`,
      r.batch?'B.i × N2 × G 合并 · 本版 B.i = 1':`B × N2 × G × S1.o = ${r.tasks} 份任务`,
      `可用 ${p.cores} AIC + ${p.cores*2} AIV · 启动 ${r.blocks} 组`,
      `每份扫 ${r.depth} 块 · 共 ${r.tasks*r.depth} 个 CV 块`])+
    panel(1020,'03　CV 分离 · Cube 大块 / Vector 小块',[
      `S1.i × S2.i = ${r.height} × ${r.width}`+(r.batch?' · 合并 '+r.pack+' 头':''),
      `AIV 一次最多 ${r.vectorRows} 行 · 单片 UB ${bytes(r.used)}`,
      'Bmm1Out + P + Bmm2Out · 单轮逻辑载荷',
      Object.values(r.slots).map(bytes).join(' + ')+' / 组'])
}

export function attentionDiagram(plan,timeline) {
  const {p,r}=plan,banks=Object.values(p.ports)
  const cores=timeline.visible.map(({id},i)=>({id,y:94+i*152,h:140}))
  let art=label(18,38,'GM · 全局内存','unit-title')+label(466,38,'','la-address','end')+
    fit(513,38,shape(p)+' · '+p.type,750)+
    zoomButton(1282,7,220,43)
  for (const [i,bank] of banks.entries()) {
    const y=65+60*i,ws=bank.prop==='workspace'
    art+=`<g class="${bank.tone}${ws?' la-shared':''}" data-bank="${bank.key}" data-inspect="gm">`+
      rect(16,y,450,50,'la-box',9)+label(32,y+32,bank.name,'la-bold')+
      fitted(450,y+32,(ws?'Workspace · ':'')+bank.shape,'la-note',256,10,'end')+'</g>'
  }
  art+=label(519,77,'','la-step')+label(1493,77,'','la-status','end')
  for (const [i,{id,y,h}] of cores.entries()) {
    const selected=i===timeline.chosen
    const cards=['AIC '+id,'AIV '+2*id,'AIV '+(2*id+1)]
    art+=`<g class="attention-group" data-group="${id}" ${selected?'data-zoom-core=""':''}>`+
      (selected?'<title>'+zoomHint+'</title>':'')+rect(516,y,986,h,selected?'la-selected':'la-panel',12)+
      action('data-core="'+id+'"','观察核组 '+id+(selected?' · '+zoomHint:''),rect(532,y+9,115,31,'la-cta',6)+centerText(590,y+31,'CV 组 '+id,'la-link'))+
      label(667,y+31,'','la-task')+path(`M466 ${y+84}H516`,'la-bus')+
      `<circle cx="491" cy="${y+84}" r="6" class="att-dot"/>`
    for (const [k,name] of cards.entries()) {
      const x=532+320*k
      art+=`<g data-engine="${k}" data-inspect="compute">`+rect(x,y+50,307,76,'la-engine',9)+
        label(x+14,y+79,name,'la-bold')+label(x+290,y+79,k?'UB · Vector':'L0 · Cube','la-note','end')+
        label(x+14,y+110,'','la-code')+'</g>'
    }
    art+='</g>'
  }
  const count=Math.min(28,r.depth),dx=973/count
  for (let i=0;i<count;i++) {
    const first=Math.floor(i*r.depth/count),end=Math.floor((i+1)*r.depth/count)
    art+=action(`data-first="${first}" data-end="${end}"`,'定位到 KV 块 '+(first+1)+' · 选中后'+zoomHint,
      rect(520+i*dx,556,dx-6,44,'att-tile',7)+centerText(520+(i+.5)*dx-3,584,
        end===first+1?'T'+(first+1):'⋯','la-bold'))
  }
  art+=label(519,639,'','la-used')+label(18,639,'虚线框 · 两侧通过 GM Workspace 接力','la-note')
  return {art,control:planning(plan),planning:{height:202},width:1520,height:660,cores,banks}
}

export function attentionView(timeline,context,handlers,scene) {
  const {plan,selection}=context,{p,r}=plan
  const root=byId('scene'),canvas=byId('flow'),drawing=byId('drawing')
  root.className='block-map la-map attention-map'
  canvas.classList.remove('op-highlight','computing')
  for (const [id,h] of [['hardware',scene.height],['planning-flow',scene.planning.height]])
    byId(id).setAttribute('viewBox',`0 0 ${scene.width} ${h}`)
  byId('planning-flow').innerHTML=scene.control
  drawing.innerHTML=scene.art
  const bar=bindPlan(),panel=byId('block-legend'),controller=new AbortController()
  const controls=blockControls(timeline,handlers.chooseStep,plan.loop)
  const compare=bindComparison(timeline,context,handlers.compare,handlers.remembered)
  let frame,last,anchor=selection.point,live=selection
  const inspector=bindInspector(canvas,scene,context,timeline,controller.signal,()=>{if(frame) inspector.draw(frame)})
  const legend={snapshot:()=>({open:!panel.hidden,subject:inspector.subject,scrollTop:byId('legend-scroll').scrollTop}),
    restore:s=>inspector.show(s.subject)}
  const groups=[...drawing.querySelectorAll('[data-group]')]
  const set=(cls,v,node=drawing)=>setText(node.querySelector('.la-'+cls),v)
  setText(byId('plan-summary'),blockSummary(plan))
  setText(byId('flow-description'),plan.loop.why)
  byId('operation').onpointerover=byId('operation').onpointerleave=null
  byId('operation').classList.remove('op-highlight')
  byId('replay-op').title='慢放当前阶段'
  byId('replay-op').onclick=()=>handlers.replayOne(frame.event)
  byId('replay-round').onclick=()=>handlers.replayRound(frame.event.roundStart,frame.event.roundEnd)
  canvas.onpointerover=canvas.onpointerleave=null
  function activate(e) {
    const node=e.target.closest('[role=button]')
    if (!node || !drawing.contains(node)) return inspector.activate(e)
    e.preventDefault()
    const d=node.dataset
    if (d.values!=null) return handlers.drill()
    if (d.core!=null) return handlers.focus({core:+d.core},'core')
    if (d.first!=null) {
      const box=node.getBoundingClientRect()
      const f=e.type==='keydown'?0:Math.max(0,Math.min(.999999,(e.clientX-box.left)/box.width))
      return handlers.focus({...live.point,tile:+d.first+Math.floor(f*(d.end-d.first))})
    }
  }
  canvas.onclick=activate
  canvas.onkeydown=e=>{if (['Enter',' '].includes(e.key)) activate(e)}
  function draw(time,overview,playing) {
    frame={...timeline.at(time),playing,overview}
    if (overview) frame.command=null
    const {event:e,step}=frame
    const changed=!last || last.event.begin!==e.begin || last.overview!==overview ||
      last.playing!==playing || last.written!==frame.written
    bar.follow(frame)
    controls(frame,changed)
    compare(frame)
    if (changed) {
      live=handlers.pinned(time,playing)??inspect(plan,{core:e.id,round:e.task.round,tile:e.tile,out:anchor.out})
      handlers.visit(live,playing)
      const address=outputName(p,live.point.out)
      setText(byId('flow-title'),plan.doc.name+' · '+address)
      set('address',address)
      set('step',`第 ${e.round+1} 轮　·　KV 块 ${e.tile+1} / ${r.depth}　·　Keys ${interval(e.block.input)}`)
      const active=!overview && e.op
      const transfer=['C→V · S_ws','V→C · P_ws','C→V · O_ws','UB 累加','UB → GM']
      set('status',active?step.name+'　'+transfer[e.i]:'1 AIC : 2 AIV')
      set('used',overview?plan.loop.why:e.note)
      for (const el of drawing.querySelectorAll('[data-first]'))
        el.classList.toggle('current',+el.dataset.first<=e.tile && e.tile<+el.dataset.end)
      for (const el of drawing.querySelectorAll('[data-bank]')) {
        const bank=p.ports[el.dataset.bank]
        el.classList.toggle('live',!!active && step.ports.includes(bank.axes))
      }
      frame.lanes.forEach((lane,i)=>{
        const node=groups[i],t=lane.task,q=t.q,mid=q.start+Math.ceil(q.size/2)
        const head=r.batch?'全部 '+p.N1+' 个 Q 头':`KV 头 ${t.kv} · 组内 Q 头 ${t.g}`
        set('task',lane.idle?'尾轮空闲':`批 ${t.b} · ${head} · Q 行 ${interval(q)}`,node)
        node.classList.toggle('idle',lane.idle)
        node.querySelectorAll('[data-engine]').forEach((el,k)=>{
          const start=k===1?q.start:mid,end=k===1?mid:q.end
          const on=active && !lane.idle && (k?step.who==='AIV' && start<end:step.who==='AIC')
          el.classList.toggle('running',!!on)
          const op=e.i===1?(e.tile?'更新 m、l、P':'算 m、l、P'):e.i===3?(e.tile?'乘系数再加':'取回 O'):'除 l 写回'
          const code=k?start===end?'无行':`[${start}, ${end}) · ${on?op:'行统计 / 累加'}`:on?(e.i?'P × V → O_ws':'Q Kᵀ → S_ws'):'① Q Kᵀ　→　③ P V'
          set('code',code,el)
        })
      })
      showCue(root,plan,timeline,frame)
      byId('attention-guide').innerHTML=[['核间分配',plan.loop.why],['当前块',e.note],
        ['两种基本块',`Cube 按 ${r.height} × ${r.width} 交接，AIV 分行处理，一片最多 ${r.vectorRows} 行。`],
        ['读图提示','点击核组、KV 条带或底栏阶段定位。点击虚线框查看中转量。']].map(([k,v])=>'<h3>'+k+'</h3><p>'+escape(v)+'</p>').join('')
      inspector.draw(frame)
    }
    groups.forEach((node,i)=>{
      const dot=node.querySelector('circle')
      dot.classList.toggle('off',overview || !frame.lanes[i].active)
      const f=frame.fraction
      const progress=e.i===4?1-f:e.i===3?f:1-Math.abs(2*f-1)
      dot.setAttribute('cx',472+38*progress)
    })
    last=frame
    return frame.command?0:scene.cores[timeline.chosen].y+70
  }
  return {draw,bar,legend,height:scene.height,activeBottom:scene.height,dispose:()=>controller.abort(),
    jump(w,where,instant){anchor=w.point;last=null;handlers.chooseStep(instant??timeline.seekPoint(anchor,where),'none')},
    playFrom:()=>bar.expanded?0n:timeline.launched+1n,lane:()=>live.point.core,
    shift:d=>handlers.focus({core:(live.point.core+d+r.blocks)%r.blocks},'core')}
}
