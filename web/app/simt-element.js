import {byId,setText,playbackControls} from './controls.js'
import {rect,label,centerText,fitted,escape} from './svg.js'
import {grid} from './grid.js'
import {snapshot,displayed} from './execution.js'
import {traceTarget,address} from './provenance.js'
import {bindMath} from './math-panel.js'
import {commandAt} from './motion.js'
import {simtControl,simtScene,simtStatus} from './simt-scene.js'

const width=1500
const cellBox=(c,x,y,w,h,kind)=>{
  const action=c.bank.output?'role="button" tabindex="0" aria-label="追踪 '+escape(address(c))+'"':''
  return `<g class="s-cell ${kind} ${c.bank.color}" data-cell="${c.uid}" ${action}><title></title>`+
    rect(x-w/2,y-h/2,w,h,'cell-frame',6)+centerText(x,y+7,'','s-val')+'</g>'
}
function memory(plan,h,ports) {
  let art=rect(10,8,408,h-16,'s-panel',16)+label(32,45,'GM · 全局内存','s-title')+
    label(393,45,'点 out 追踪','s-small','end')
  const dy=(h-108)/Math.ceil(plan.global.length/2)
  for (const [i,b] of plan.global.entries()) {
    const x=28+(i%2)*193,y=78+Math.floor(i/2)*dy
    const [rows,cols]=b.shape??[b.size,1]
    const m=grid({shape:[rows,cols],major:b.major},x+36,y+36,140,dy-52,5)
    art+=label(x,y,b.name,'s-title')+label(x+175,y,b.dtype??'', 's-small','end')
    for (let j=0;j<cols;j++) art+=centerText(m.pos(j)[0],y+25,'c'+j,'s-small')
    for (let j=0;j<rows;j++) art+=label(x+33,m.pos(j*cols)[1]+6,Math.floor(b.cells[j*cols].offset/cols),'s-small','end')
    for (const cell of b.cells) {
      const [cx,cy]=m.pos(cell.i)
      ports.set(cell,[cx,cy+m.h/2])
      art+=cellBox(cell,cx,cy,m.w,m.h,'global-cell')
    }
  }
  return art+centerText(214,h-26,'self 为起始快照 · out 原地更新','s-small')+
    rect(432,8,69,h-16,'s-cache',16)+centerText(466,46,'L2','s-title')+
    centerText(466,76,'LSU','s-small')+centerText(466,h-38,'↔','s-title')
}

function coreArt(core,cfg,y,h) {
  const regs=core.banks.filter(b=>b.space==='reg')
  const shared=core.banks.filter(b=>b.space==='ub')
  const slots=shared.flatMap(b=>b.cells)
  const left=606,right=slots.length?1150:1436
  const weights=regs.map(b=>b.key==='key'?1.65:1)
  const unit=(right-left-148)/weights.reduce((a,b)=>a+b,0)
  const centers=weights.map((w,i)=>left+unit*(weights.slice(0,i).reduce((a,b)=>a+b,0)+w/2))
  const pitch=(h-116)/cfg.lanes
  const header=`显示 ${cfg.lanes} 线程 · 每块 ${cfg.threads} 线程 / ${cfg.threads/cfg.warp} Warp`
  let art=rect(515,y,975,h-8,'s-panel',16)+label(534,y+32,core.label+' · SIMT Block','s-title')+
    fitted(780,y+32,core.note,'s-accent',240,11)+fitted(1468,y+32,header,'s-small',425,11,'end')+
    label(566,y+64,'Reg','s-accent')+centerText(right-75,y+64,'线程状态','s-small')
  regs.forEach((r,i)=>{art+=centerText(centers[i],y+64,r.name,'s-small')})
  if (slots.length) art+=centerText(1366,y+64,'__ubuf__ · 共享 UB','s-accent')
  const rows=[]
  for (let t=0;t<cfg.lanes;t++) {
    const cy=y+75+(t+.5)*pitch
    rows.push(cy)
    const rh=Math.min(54,pitch-7)
    if (t%2===0) {
      const mid=cy+pitch/2
      art+=centerText(535,mid+6,'W'+t/2,'s-warp-label')+rect(550,cy-rh/2,4,pitch+rh,'s-warp-bar',2)
    }
    art+=`<g class="s-lane" data-thread="${t}">`+rect(560,cy-rh/2,right-560,rh,'s-track')+
      centerText(583,cy+7,'T'+t,'s-thread')+centerText(583,cy+19,'','s-column')+
      regs.map((b,j)=>cellBox(b.cells[t],centers[j],cy,weights[j]*unit-8,rh-5,'s-reg')).join('')+
      centerText(right-75,cy+6,'','s-state')+'</g>'
  }
  const slotY=[]
  const dh=pitch*cfg.lanes/Math.max(1,slots.length)
  slots.forEach((cell,i)=>{
    const cy=y+75+(i+.5)*dh
    slotY.push(cy)
    art+=label(1255,cy+6,cell.bank.name+'['+cell.i+']','s-small')+
      cellBox(cell,1412,cy,102,Math.min(46,dh-9),'s-shared')
  })
  art+='<g class="s-arrows"></g><g class="s-fence">'+
    rect(right+6,y+70,7,pitch*cfg.lanes,'s-gate',3)+
    rect(535,y+h-43,932,30,'s-gate')+centerText(1001,y+h-21,'','s-sync')+'</g>'+
    centerText(1001,y+h-21,'','s-step')
  return {art:`<g data-simt-core="${core.id}">${art}</g>`,rows,slotY,right,y,h}
}

export function simtElementDiagram(plan) {
  const cfg=plan.simt
  const h=Math.max(plan.cores.length===1?510:325,120+cfg.lanes*50)
  const cores=plan.cores.map(c=>coreArt(c,cfg,57+c.id*h,h))
  const height=65+h*cores.length
  const intro=cfg.kernel+' · Key '+cfg.key
  const ports=new Map()
  const art=memory(plan,height,ports)+fitted(525,40,'SIMT · 同一段代码，各线程独立寻址','s-title',468,12)+
    fitted(1470,40,cfg.summary,'s-accent',464,11,'end')+cores.map(c=>c.art).join('')+
    '<g class="s-traffic"></g>'
  return {width,height,art,ports,cores,intro,viewBox:`0 0 ${width} ${height}`,...simtControl(plan)}
}

export function simtElementView(plan,chooseStep,initialLane,selectRun,replayOne,onTrace) {
  const diagram=simtElementDiagram(plan)
  const {height,ports,cores,intro}=diagram
  const scene=simtScene(plan,diagram,selectRun)
  const {canvas,drawHost}=scene,root=byId('drawing')
  const cards=cores.map((geom,i)=>{
    const node=root.querySelector('[data-simt-core="'+i+'"]')
    return {...geom,node,rowsEl:[...node.querySelectorAll('.s-lane')]}
  })
  const lookup=new Map(plan.banks.flatMap(b=>b.cells.map(c=>[c.uid,c])))
  const cells=[...root.querySelectorAll('[data-cell]')].map(el=>({
    el,cell:lookup.get(el.dataset.cell),title:el.querySelector('title'),num:el.querySelector('.s-val')
  }))
  const traces=plan.targets.map(traceTarget)
  const playback=playbackControls(plan,chooseStep)
  let lane,trace,latest,last,pin
  const math=bindMath(plan,null,{edges:[]},u=>{pin=u;last=null;chooseStep(u.at)})
  const traffic=root.querySelector('.s-traffic')
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
  let focusStep,packets=[]
  setText(byId('metadata'),plan.meta)
  function select(idx) {
    lane=(idx+traces.length)%traces.length
    trace=traces[lane]
    const own=plan.events.filter(e=>e.updates.some(u=>trace.revisions.has(u)))
    focusStep=own.findLast(e=>['atomic','direct'].includes(e.step.phase))?.step??
      plan.events.find(e=>e.op==='readKey' && e.updates[0].inputs[0].offset===trace.cell.offset)?.step??
      plan.steps.at(-1)
    math.select(trace)
    onTrace?.(address(trace.cell))
    pin=last=null
    setText(byId('trace-owner'),address(trace.cell)+' =')
    setText(byId('formula'),displayed(snapshot(trace.cell)))
    byId('formula').title=math.summary??plan.hint
    if (latest) draw(...latest)
  }
  select(traces[initialLane]?initialLane:plan.focus)
  function pick(e) {
    const el=e.target.closest('[data-cell]')
    if (!el) return
    const id=el.dataset.cell
    const cell=lookup.get(id)
    const idx=cell.bank.key==='self'?cell.i:cell.bank.space==='ub'?traces.findIndex(t=>t.cell.offset===cell.offset):
      traces.findIndex(t=>t.cell===cell || t.ids.has(id) && !cell.bank.output)
    if (traces[idx]) {e.preventDefault();select(idx)}
  }
  canvas.onclick=pick
  canvas.onkeydown=e=>{if (['Enter',' '].includes(e.key)) pick(e)}
  let currentEvent
  function draw(time,overview,playing) {
    latest=[time,overview,playing]
    const frame=plan.at(overview?plan.duration:time)
    const step=overview?focusStep:frame.step
    const moment=overview?step.finish:time
    const events=plan.events.filter(e=>e.step===step && e.begin<moment && moment<=e.end)
    const committed=moment===step.finish
    frame.overview=overview
    frame.playing=playing
    frame.command=overview?null:commandAt(plan,time)
    const {command}=frame
    const key=[step.index,overview,playing,committed,command?.stage,command?.ready,command?.examined,...events.map(e=>e.id+':'+Number(e.end===moment))].join('/')
    drawHost(frame,key!==last)
    playback(time,step,overview,playing,key!==last)
    if (key!==last) {
      last=key
      if (!events.includes(pin?.event)) pin=null
      const updates=events.flatMap(e=>e.updates)
      const current=pin??updates.find(u=>trace.revisions.has(u))??updates[0]
      const active=new Set(updates.flatMap(u=>[u.dest,...u.inputs,...u.controls]))
      const running=cores.map(()=>new Map())
      root.querySelector('.s-cache').classList.toggle('lit',events.some(e=>e.via.includes('lsu')))
      // Connect only the active GM ports. The small pulse uses the replay
      // clock so reverse scrubbing also reverses its travel.
      const wires=[]
      for (const u of updates) {
        const write=u.dest?.bank.space==='gm'
        // Atomic writes belong to the source register's lane, not the UB slot.
        const reg=u.dest.bank.space==='reg'?u.dest:u.inputs.find(c=>c.bank.space==='reg')
        running[u.event.core.id].set(reg?.i??u.dest.i,u.event)
        const gm=write?u.dest:u.inputs.find(c=>c.bank.space==='gm')
        if (!gm || !reg) continue
        const [x,y]=ports.get(gm)
        const end=cores[u.event.core.id].rows[reg.i]
        const d=`M${x} ${y} v2.5 H423 C442 ${y+2.5} 447 ${end} 550 ${end}`
        wires.push(`<path class="s-wire" d="${d}"/><path class="s-pulse${write?' store':''}" pathLength="100" d="${d}"/>`)
      }
      traffic.innerHTML=wires.join('')
      packets=[...traffic.querySelectorAll('.s-pulse')]
      for (const {el,cell,title,num} of cells) {
        const shared=cell.bank.space==='ub'
        const reg=cell.bank.space==='reg'
        const rev=snapshot(cell,overview && !reg?Infinity:moment)
        const valid=!reg || rev?.event.step===step ||
          ['atomic','write'].includes(step.phase) && rev?.event.step.index===step.index-1
        let text=valid && rev?displayed(rev):'·'
        if (shared && rev) text=rev.value===0?'空 · 0':rev.event?.rows[0].decoded??text
        if (reg && valid && rev && cell.bank.key==='key') text='0x'+rev.value.toString(16).padStart(8,'0')
        setText(num,text)
        setText(title,address(cell)+' = '+text+(valid && rev && (shared || cell.bank.key==='key')?' · key = '+rev.value:''))
        el.classList.toggle('selected',trace.cell===cell)
        el.classList.toggle('related',trace.ids.has(cell.uid) && valid || cell.bank.key==='self' && cell.i===lane)
        el.classList.toggle('lit',active.has(cell))
      }
      cards.forEach(({node,rowsEl,rows,slotY,right},i)=>{
        const lanes=step.lanes[i]??[]
        const arrows=[]
        rowsEl.forEach((row,t)=>{
          const state=lanes[t],event=running[i].get(t)
          const reading=event?.op==='index' && moment<event.end && step.phase==='scan'
          const masked=!!state?.masked && !reading
          const live=!!event && !masked
          row.classList.toggle('active',live)
          row.classList.toggle('waiting',!!state?.waiting)
          row.classList.toggle('idle',!!state?.idle)
          row.classList.toggle('masked',masked)
          const column=Number.isInteger(state?.column)
          row.querySelector('.s-thread').setAttribute('y',rows[t]+(column?-1:7))
          setText(row.querySelector('.s-column'),column?'c'+state.column:'')
          setText(row.querySelector('.s-state'),reading?'读行号':event?.end===moment && state?.winner?'胜出 → 槽'+state.slot:
            state?.text??(step.barrier?'已到齐':'等待启动'))
          if (step.phase!=='atomic' || !live || !Number.isInteger(state?.slot)) return
          const end=slotY[state.slot]
          if (end==null) return
          const win=state.winner
          arrows.push(`<path class="s-arrow${win?' win':''}" d="M${right} ${rows[t]} C1200 ${rows[t]} 1190 ${end} 1244 ${end} l-9 -5 m9 5 l-9 5"/>`)
        })
        node.querySelector('.s-arrows').innerHTML=arrows.join('')
        node.classList.toggle('syncing',!!step.barrier)
        setText(node.querySelector('.s-sync'),step.barrier+' · 全块到齐')
        setText(node.querySelector('.s-step'),step.code)
      })
      // The overview pairs a representative wave with the final GM snapshot.
      frame.step=step
      currentEvent=current?.event
      frame.operations={current:{u:current}}
      math.update(frame)
      simtStatus(address(trace.cell),overview?'全程总览':step.name,overview?intro:step.code,
        overview?'总览显示最终 GM 值与代表线程轮次。'+plan.hint:step.description,step.phase,step.barrier)
      byId('replay-op').hidden=!current
      byId('replay-op').onclick=()=>current && replayOne(current.event,cores[current.event.core.id])
    }
    if (packets.length) {
      const {begin,end}=events[0]
      const f=reduced.matches ? .5 : (moment-begin)/(end-begin)
      for (const dot of packets) dot.setAttribute('stroke-dashoffset',-96*(dot.classList.contains('store')?1-f:f))
    }
    return step.phase==='host'?0:height/2
  }
  function pinSource(event) {
    pin=event?.updates.find(u=>trace.revisions.has(u))??event?.updates[0]
    last=null
  }
  return {...scene,draw,pinSource,current:()=>currentEvent,dispose:math.dispose,lane:()=>lane,shift:d=>select(lane+d)}
}
