import {zoomButton,zoomHint} from '../zoom-bridge.js'
import {byId,setText,bindPlan} from '../controls.js'
import {rect,label,centerText,fitted,path,escape} from '../svg.js'
import {bindComparison} from './comparison.js'
import {bindInspector} from './inspector-view.js'
import {showCue} from './reading.js'
import {blockControls} from './playback.js'
import {inspect} from './window.js'
import {bytes,integer,shape,outputName,blockSummary} from './format.js'

const fit=(x,y,text,w)=>fitted(x,y,text,'la-note',w,10)
const button=(key,id,title,art,attrs='')=>`<g role="button" tabindex="0" data-${key}="${id}" ${attrs} aria-label="${escape(title)}"><title>${escape(title)}</title>${art}</g>`
const row=(x,y,w,title,items)=>rect(x,y,w,166,'la-panel',14)+label(x+20,y+32,title,'unit-title')+
  items.map((s,i)=>fit(x+20,y+66+i*27,s,w-40)).join('')

function planning(plan) {
  const {r,p,choice}=plan
  return row(12,6,478,'01　Host · '+choice.name,[shape(p)+' · FP32',p.rhs?'任务数 = batch × k':'n > 192 或 (n > 32 且 batch < 4)',
    p.rhs?`tasks = ${r.tasks} · transpose = ${!!p.transpose}`:`尝试分列 ${r.requested} · 实际协作 ${r.split}`,
    p.rhs?'各核按 blockDim 跨步取任务':`forDet = ${!!p.forDet} · accumulate = ${r.accumulate}`])+
    row(504,6,486,'02　UB · 峰值预算',[`pitch = Align8(${p.order}) = ${r.pitch}`,
      p.rhs?'4 × pitch × 4 B':`((${r.panels} × ${r.columns} + 2) × ${r.pitch} + 144) × 4 B`,
      `${integer(r.used)} B / 192 KiB · 已通过`,'尾核按实际列数分配，GM 不含补齐项'])+
    row(1004,6,504,'03　下发 · '+r.blocks+' 个 AIV',[
      p.rhs?`每个任务读 ${p.order} 行 × 1 列右端`:`groups = ${r.groups} · columns = ${r.columns}`,
      `每轮 ${r.parallel} 份任务 · 每份 ${r.workers} 核`,
      r.workspace?`Workspace = ${r.groups} × (${r.pitch} + 8) × 4 B`:'Workspace = 0 B',
      r.workspace?'另加平台 API 工作区，图中只计用户部分':'各核独立推进，无需全核屏障'])
}

function bankArt(plan,banks) {
  const h=420/banks.length
  return banks.map((bank,i)=>{
    const y=73+i*h,ws=bank.prop==='workspace'
    const width=420
    const blocks=Math.min(16,plan.p.order)
    const cells=Array.from({length:blocks},(_,k)=>{
      const start=Math.floor(k*plan.p.order/blocks),end=Math.floor((k+1)*plan.p.order/blocks)
      const title=`定位到列 ${start}（本格至列 ${end-1}） · 选中后${zoomHint}`
      const box=rect(42+k*width/blocks,y+38,width/blocks-4,Math.min(45,h-56),'la-cell',4)
      return button('column',start,title,box,`data-end="${end}"`)
    }).join('')
    const tag=ws?'GM Workspace · '+bank.name:bank.name
    const role=ws?'中转':bank.prop==='input'?'输入':'输出'
    const desc=bank.axes==='matrix'?cells:fit(43,y+56,ws?'乘子条　│　行下标　│　零主元标志':bank.axes==='status'?'首个零主元步骤号，0 表示成功':
      bank.axes==='vector'?'每一步的主元行号，从 1 开始数':'右端向量 · 每列单独调度',410)
    return `<g class="la-bank ${bank.tone}${ws?' la-shared':''}" data-port-key="${bank.key}">`+
      rect(28,y,444,h-10,'la-box',10)+label(42,y+25,role+'　'+tag,'la-bold')+
      fitted(456,y+25,bank.shape,'la-note',ws?160:240,10,'end')+desc+'</g>'
  }).join('')
}

export function linalgDiagram(plan,timeline) {
  const {r}=plan
  const banks=Object.values(plan.p.ports)
  const cores=timeline.visible.map(({id},i)=>({id,y:72+i*(423/timeline.visible.length),h:423/timeline.visible.length-10}))
  let art=rect(12,10,476,564,'la-panel',16)+label(32,45,'GM · 全局内存','large-title')+
    label(466,44,'按列连续存放','la-note','end')+bankArt(plan,banks)+
    label(34,521,'矩阵格按列分段 · 点击定位消元或代入步骤','la-note')+
    label(34,553,'','la-address')+
    rect(514,72,77,413,'la-cache',12)+centerText(552,49,'L2','unit-title')+
    label(626,45,'AIV · 核内计算','large-title')+
    label(883,44,`${r.blocks} 核 · 图示 ${cores.length} 核`,'la-note')+
    zoomButton(1278,16,220,43)
  cores.forEach(({id,y,h},i)=>{
    const selected=i===timeline.chosen
    const tone=selected?'la-selected':'la-panel'
    const w=545/r.parts.length
    const slots=r.parts.map(({name,tone},k)=>{
      const x=640+k*w
      return `<g class="la-slot ${tone}">`+rect(x,y+47,w-7,57,'la-box',7)+
        fitted(x+10,y+69,name,'la-bold',w-25,10)+label(x+10,y+92,'','la-note')+'</g>'
    }).join('')
    art+=`<g class="la-core" data-lane="${id}" ${selected?'data-zoom-core=""':''}>`+
      (selected?'<title>'+zoomHint+'</title>':'')+rect(620,y,888,h,tone,13)+button('core',id,'切换到 AIV '+id+(selected?' · '+zoomHint:''),
        rect(634,y+8,106,31,'la-cta',7)+centerText(687,y+30,'AIV '+id,'la-link'))+
      label(755,y+30,'','la-task')+label(1175,y+30,'','la-owner','end')+
      slots+label(640,y+124,'','la-used')+
      rect(1198,y+14,292,94,'la-engine',9)+centerText(1344,y+42,'Scalar  ·  Vector','la-note')+
      fitted(1344,y+76,'','la-code',275,10,'middle')+
      path(`M472 ${y+67} H620`,'la-bus')+
      `<circle class="la-packet" r="7" cx="480" cy="${y+67}"/>`+
      centerText(552,y+49,'','la-gate')+'</g>'
  })
  art+=rect(620,500,888,74,'la-panel',12)+label(642,530,'','la-step')+
    label(1488,530,r.split?'SyncAll ① 发布　→　② 步末':'独立任务 · 无屏障','la-status','end')+
    button('seek',0,'按进度定位到列',rect(640,541,850,24,'la-track',6)+rect(640,541,1,24,'la-progress',6))
  return {art,control:planning(plan),planning:{height:180},width:1520,height:590,cores,banks}
}

export function linalgView(timeline,context,handlers,scene) {
  const {plan,selection}=context,{p,r}=plan
  const root=byId('scene'),canvas=byId('flow'),drawing=byId('drawing')
  root.className='block-map la-map'
  canvas.classList.remove('op-highlight','computing')
  for (const [id,height] of [['hardware',scene.height],['planning-flow',scene.planning.height]])
    byId(id).setAttribute('viewBox',`0 0 ${scene.width} ${height}`)
  byId('planning-flow').innerHTML=scene.control
  drawing.innerHTML=scene.art
  const bar=bindPlan(),panel=byId('block-legend')
  const controls=blockControls(timeline,handlers.chooseStep,plan.loop)
  const compare=bindComparison(timeline,context,handlers.compare,handlers.remembered)
  const controller=new AbortController()
  let frame,last,anchor=selection.point,live=selection
  const inspector=bindInspector(canvas,scene,context,timeline,controller.signal,()=>{if(frame) inspector.draw(frame)})
  const legend={snapshot:()=>({open:!panel.hidden,subject:inspector.subject,scrollTop:byId('legend-scroll').scrollTop}),
    restore:s=>inspector.show(s.subject)}
  const nodes=Array.from(drawing.querySelectorAll('.la-core'))
  const find=cls=>drawing.querySelector('.la-'+cls)
  const set=(cls,v,node=drawing)=>setText(node.querySelector('.la-'+cls),v)
  setText(byId('plan-summary'),blockSummary(plan))
  setText(byId('flow-description'),plan.loop.why)
  byId('operation').onpointerover=byId('operation').onpointerleave=null
  byId('operation').classList.remove('op-highlight')
  byId('replay-op').title='慢放当前块的这条操作'
  byId('replay-op').onclick=()=>handlers.replayOne(frame.event)
  byId('replay-round').onclick=()=>handlers.replayRound(frame.event.roundStart,frame.event.roundEnd)
  canvas.onpointerover=canvas.onpointerleave=null
  function activate(e) {
    const node=e.target.closest('[role=button]')
    if (!node || !drawing.contains(node)) return
    e.preventDefault()
    e.stopPropagation()
    const d=node.dataset
    if (d.values!=null) return handlers.drill()
    if (d.core!=null) return handlers.focus({core:+d.core},'core')
    const {task,tile}=frame.event
    if (d.column!=null) {
      const col=+d.column
      if (p.rhs) return handlers.focus({core:task.core,round:task.round,tile:col})
      return handlers.focus(plan.locate((task.b*p.order+col)*p.order+col))
    }
    const box=node.getBoundingClientRect()
    const fraction=e.type==='keydown'?(tile+1)%task.tiles/task.tiles:(e.clientX-box.left)/box.width
    handlers.focus({core:task.core,round:task.round,tile:Math.floor(fraction*task.tiles)})
  }
  canvas.onclick=activate
  canvas.onkeydown=e=>{if (['Enter',' '].includes(e.key)) activate(e)}
  function draw(time,overview,playing) {
    frame={...timeline.at(time),playing,overview}
    if (overview) frame.command=null
    const {event:e,step}=frame,{block:b,task:t}=e
    const changed=!last || last.event.begin!==e.begin || last.overview!==overview ||
      last.playing!==playing || last.written!==frame.written
    bar.follow(frame)
    controls(frame,changed)
    compare(frame)
    if (changed) {
      const out=anchor.round===t.round && anchor.tile===e.tile?anchor.out:
        t.output.start+(p.rhs?b.step:Math.max(0,Math.min(t.count-1,b.step-t.first))*p.order+b.step)
      live=handlers.pinned(time,playing)??inspect(plan,{core:e.id,round:t.round,tile:e.tile,out})
      handlers.visit(live,playing)
      const address=outputName(p,live.point.out)
      setText(byId('flow-title'),plan.doc.name+' · '+address)
      set('address','追踪　'+address)
      set('step',`第 ${e.round+1} 轮　·　${b.reverse?'逆向':'正向'}　step = ${b.step}　/　${p.order} 列`)
      find('progress').setAttribute('width',850*(e.tile+1)/t.tiles)
      const active=overview?null:e.op
      find('status').classList.toggle('live',active?.kind==='sync')
      for (const el of drawing.querySelectorAll('[data-column]'))
        el.classList.toggle('current',+el.dataset.column<=b.step && b.step<+el.dataset.end)
      for (const el of drawing.querySelectorAll('[data-port-key]'))
        el.classList.toggle('live',!!active?.ports?.includes(el.dataset.portKey))
      frame.lanes.forEach((l,i)=>{
        const node=nodes[i],task=l.task
        const title=l.idle?'尾轮无任务':`批 ${task.b} · 列 ${task.first}`+(task.count>1?' – '+(task.first+task.count-1):'')
        set('task',title,node)
        set('owner',l.idle?'等待':r.split?(l.owner?'主元核':'主元核 '+l.block.owner):'独立',node)
        const used=task.parts.reduce((sum,part)=>sum+part.bytes,0)
        set('used',`UB　${bytes(used)} / 192 KiB　·　pitch ${r.pitch}`,node)
        const working=active && l.active
        const code=overview?plan.choice.name:working?l.op.code:l.idle?'等待':frame.command?'等待下发':step.who==='peers'?'已有主元条':'等待主元条'
        const text=node.querySelector('.la-code')
        setText(text,code)
        if (code.length>20) {text.setAttribute('textLength',262);text.setAttribute('lengthAdjust','spacingAndGlyphs')}
        else text.removeAttribute('textLength')
        node.querySelectorAll('.la-slot').forEach((el,k)=>{
          setText(el.querySelector('.la-note'),bytes(task.parts[k].bytes))
          el.classList.toggle('live',!!(working && step.slots?.includes(task.parts[k].name)))
        })
        const gate=working && (step.kind==='load'?'MTE2':step.kind==='write'?'MTE3':'')
        set('gate',gate||'',node)
        node.dataset.kind=working?step.kind:''
        node.querySelector('.la-packet').classList.toggle('off',!gate)
      })
      showCue(root,plan,timeline,frame)
      byId('la-guide').innerHTML=[['列主序','矩阵格从左向右表示列。列内按行连续存放。'],['当前任务',`AIV ${e.id} · 批 ${t.b} · 第 ${e.tile+1} 步`],
        ['核内暂存',t.parts.map(part=>part.name+'　'+integer(part.bytes)+' B').join('\n')],
        ['协作',r.split?`每组 ${r.workers} 核。当前组由 AIV ${b.owner} 发布主元条，所有核每步同步两次。`:'每个任务由一个核独立完成。'],
        ['当前指令',step.description]].map(([k,v])=>'<h3>'+k+'</h3><p>'+escape(v)+'</p>').join('')
      inspector.draw(frame)
    }
    nodes.forEach(node=>node.querySelector('.la-packet').setAttribute('cx',472+148*(node.dataset.kind==='write'?1-frame.fraction:frame.fraction)))
    last=frame
    return frame.command?0:scene.cores[timeline.chosen].y+64
  }
  return {draw,bar,legend,height:scene.height,activeBottom:scene.height,dispose:()=>controller.abort(),
    jump(w,where,instant){anchor=w.point;last=null;handlers.chooseStep(instant??timeline.seekPoint(anchor,where),'none')},
    playFrom:()=>bar.expanded?0n:timeline.launched+1n,lane:()=>live.point.core,
    shift:d=>handlers.focus({core:(live.point.core+d+r.blocks)%r.blocks},'core')}
}
