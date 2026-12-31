import {zoomHint} from '../zoom-bridge.js'
import {setText} from '../controls.js'
import {bytes,integer,interval} from './format.js'
import {states} from './gm-grid.js'
import {inputState,outputState} from './gm-state.js'
import {partitionId} from './identities.js'

const names={...Object.fromEntries(states),read:'已读',reading:'搬入中',partial:'部分完成'}
const toggle=(el,key,flag)=>el.classList.toggle(key,!!flag)
const textFit=(el,text,width,pitch=8.8)=>{
  setText(el,text)
  const n=[...text].reduce((n,c)=>n+(c.codePointAt(0)>255?1.72:1),0)
  if (n*pitch>width) {
    el.setAttribute('textLength',width)
    el.setAttribute('lengthAdjust','spacingAndGlyphs')
  } else el.removeAttribute('textLength')
}
function blockLabel(grid,s) {
  if (s.ref) {
    const {tag,task,kind,shared,final}=s.ref
    if (kind==='part' || shared) return tag
    return `AIV ${task.core} · ${final?'收尾 ':partitionId(task.index)+' / '}${tag}`
  }
  if (grid.axis.unit!=='块')
    return grid.axis.unit+' '+s.first+(s.n>1?'–'+(s.end-1):'')
  const index=grid.per===1?integer(s.first+1):`${integer(s.first+1)}–${integer(s.end)}`
  return '全局块 '+index
}
function cellInfo(t,slot,cell) {
  const {grid}=t
  if (grid.axis.describe) {
    const range=grid.axis.describe(slot.first)+(slot.n>1?' … '+grid.axis.describe(slot.end-1):'')
    return {title:[t.name,range,names[cell.kind],grid.output?'Shift + 点击定位写回':'点击定位读取'].join(' · ')}
  }
  const counts=grid.output?states.filter(([key])=>cell[key]).map(([key,v])=>v+' '+integer(cell[key])).join(' · '):
    cell.touched?'本块命中':`已读 ${integer(cell.done)} / ${integer(slot.n)} ${grid.axis.unit}`
  const cores=cell.cores.length?`AIV ${cell.cores.slice(0,5).join('、')}${cell.cores.length>5?' 等 '+cell.cores.length+' 核':''}`:''
  const state=cell.resident?(cell.kind==='compute'?'UB 内计算':'驻留 UB'):
    slot.n===1?names[cell.kind]:grid.output?counts:cell.kind==='pending' || cell.kind==='read'?
    counts:`${names[cell.kind]} · ${counts}`
  const header=`${t.name} · ${blockLabel(grid,slot)} · ${interval(slot.range)}`
  const size=`${integer(slot.range.size)} 项 · ${bytes(slot.range.size*t.size)}`
  const hint=grid.output?'点击定位，Shift + 点击查看写回时刻':'点击定位到此处的搬入动作'
  const progress=cell.progress
  const counter=progress?`已处理${progress.label} ${integer(progress.done)} / ${integer(progress.total)}`:''
  const focus=cell.cores.length?`核${cell.cores[0]}${cell.cores.length>1?' 等 '+cell.cores.length+' 核':''}`:''
  const detail=progress?.total>1?`${integer(progress.done)} / ${integer(progress.total)} ${progress.label}`:
    `${integer(slot.range.size)} 项`
  const left=slot.n===1?[focus,state,detail].filter(Boolean).join(' · '):state
  return {title:[header,size,state,cores,counter,t.role?.why,hint].filter(Boolean).join('\n'),
    left,right:`${blockLabel(grid,slot)}  ${interval(slot.range)}`}
}

function bindBank(canvas,t,plan) {
  const node=canvas.querySelector(`[data-bank="${t.key}"]`)
  const {grid}=t
  const left=node.querySelector('.gm-info'),right=node.querySelector('.gm-range')
  let hover,focused,caption,region
  function line() {
    if (t.compact) {
      textFit(node.querySelector('.gm-scale'),caption,194)
      return
    }
    const info=(hover??focused)?.info
    textFit(left,info?.left??caption,239)
    textFit(right,info?.right??region,248)
  }
  const bindings=Array.from(node.querySelectorAll('[data-slot]'),(el,i)=>{
    const b={el,s:grid.cells[i],title:el.querySelector('title'),portion:el.querySelector('.gm-portion'),
      slices:Array.from(el.querySelectorAll('.gm-slice')),
      progress:el.querySelector('.gm-inner-done')}
    el.onpointerenter=()=>{hover=b;line()}
    el.onpointerleave=()=>{hover=null;line()}
    el.onfocus=()=>{if (el.matches(':focus-visible')) { focused=b;line() }}
    el.onblur=()=>{focused=null;line()}
    return b
  })
  const counters=Array.from(node.querySelectorAll('[data-total]'),el=>({
    el,key:el.dataset.total,title:el.querySelector('title')
  }))
  const complete=node.querySelector('.gm-complete'),inflight=node.querySelector('.gm-inflight')
  const mini=node.querySelector('.gm-mini')
  const shares=Array.from(node.querySelectorAll('[data-share]'),el=>({
    key:el.dataset.share,rect:el.querySelector('rect'),title:el.querySelector('title')
  }))
  return (frame,selected,state)=>{
    t.snapshot=state
    const {cells}=state
    const position=plan.segmented?Math.floor(selected.point.out/plan.r.chunk)*t.unit:selected.point.out
    const pointer=plan.matmul?grid.at(grid.axis.at(selected.task,selected.tile)).i:t.prop==='output'?grid.address(position).i:-1
    for (const b of bindings) {
      const {s,el}=b
      const cell=cells[s.i]
      const pin=pointer===s.i
      const id=[cell.kind,pin,cell.done,cell.compute,cell.writing,cell.held,cell.touched,cell.resident,
        cell.progress?.done,cell.progress?.total,...cell.cores].join('/')
      const {op,item}=frame.event
      const moving=(plan.matmul?op?.key===t.key:op?.targets?.includes(t.key)) && !item.skip && (op.kind==='load' || op.kind==='write')
      const lit=moving && (plan.matmul?grid.at(grid.axis.at(frame.event.task,frame.event.tile))===s:plan.segmented && grid.output?s.first<=frame.event.task.index && frame.event.task.index<s.end:op.count==='hits'?plan.map.hits(s.range,frame.event.block.output)>0:
        s.range.start<item.range.end && item.range.start<s.range.end)
      if (lit) el.dataset.transfer=op.kind
      else delete el.dataset.transfer
      if (b.id===id) continue
      b.id=id
      el.setAttribute('class',`gm-cell ${cell.kind}${pin?' located':''}${s.n>1?' grouped':''}`)
      el.setAttribute('data-state',cell.kind)
      toggle(el,'resident',cell.resident)
      el.setAttribute('data-done',cell.done)
      el.setAttribute('tabindex',s.i===Math.max(0,pointer)?'0':'-1')
      const width=cell.done>0 && cell.done<s.n?s.w*cell.done/s.n:0
      b.portion.setAttribute('width',width)
      if (b.progress) {
        const v=cell.progress
        b.progress.setAttribute('width',v && v.total>1?(s.w-10)*v.done/v.total:0)
      }
      let start=s.x+width
      for (const slice of b.slices) {
        const kind=slice.classList.item(1)
        const size=s.w*cell[kind]/s.n
        slice.setAttribute('x',start)
        slice.setAttribute('width',size)
        start+=size
      }
      b.info=cellInfo(t,s,cell)
      const zoomable=pin && grid.output
      el.toggleAttribute('data-zoom-tile',zoomable)
      setText(b.title,b.info.title+(zoomable?' · '+zoomHint:''))
      el.setAttribute('aria-label',b.info.title)
    }
    const active=frame.memory.lanes.filter(l=>l.item && !l.item.skip && (plan.matmul?l.op.key===t.key:l.op.targets.includes(t.key)) &&
      ['load','write'].includes(l.op.kind))
    const current=active.find(l=>l.id===selected.id)??active[0]
    toggle(node,'b-active',current?.id===frame.event.id && !!current)
    if (grid.output) {
      const {done,compute,writing}=state.totals
      const mark=t.role.symbol
      const unit=plan.loop.progressUnit
      const progress=`已完成 ${integer(done)} / ${integer(grid.axis.n)} ${unit}`
      if (t.compact) {
        caption=plan.directToUb && writing?'MTE3 分行写回 · '+integer(writing)+' '+unit:
          writing?'写回中 · '+integer(writing)+' '+unit:progress
        return line()
      }
      textFit(mini,progress,153,8.1)
      textFit(complete,progress,245)
      textFit(inflight,[compute && `计算中 ${integer(compute)}`,writing && `写回中 ${integer(writing)}`].filter(Boolean).join('  ·  '),238)
      let x=44
      for (const {key,rect,title} of shares) {
        const count=state.totals[key],width=count*498/grid.axis.n
        rect.setAttribute('x',x)
        rect.setAttribute('width',width)
        setText(title,`${names[key]} · ${integer(count)} 个 ${mark}`)
        x+=width
      }
      for (const {el,key,title} of counters) {
        const n=state.totals[key]
        const msg=`${names[key]} ${integer(n)} / ${integer(grid.axis.n)} 个 ${mark}`
        setText(title,msg)
        el.setAttribute('aria-label',msg)
        toggle(el,'present',n>0)
      }
      const slot=grid.cells[pointer]
      const live=current?.op.commit?grid.address(current.item.range.start).ref:null
      caption=state.local?'局部累加结果，等待收尾':cells[pointer].resident?
        `${blockLabel(grid,slot)} · 驻留在 AIV ${cells[pointer].cores[0]} 的 UB`:''
      region=current?`AIV ${current.id} · ${current.op.kind==='load'?'读入':'写回'}${live && !live.group?' '+live.tag:''}`:''
    } else {
      if (t.compact) {
        if (plan.matmul && t.prop==='workspace') {
          caption=(plan.r.buffers===2?'Ping/Pong':'中转')+' · '+(current?(current.op.kind==='load'?'读 ':'写 ')+current.task.buffer:bytes(plan.r.workspace))
          return line()
        }
        caption=current?(current.op.gate==='scalar'?'逐点读':'搬入')+' · '+bytes(current.item.volume):
          plan.segmented && t.prop==='indices'?'每格 '+grid.per+' 项':
          (grid.per===1?'每格 1':'每格 ≤ '+grid.per)+' 小块(T) · '+bytes(plan.traffic.volumes?.[t.key]??t.count*t.size)
        return line()
      }
      caption=state.scan?'逐列标量访问':state.shared?'本轮共享输入':''
      const range=current?.item.range
      const same=current && active.length>1 && active.every(l=>l.item.range.start===range.start && l.item.range.end===range.end)
      const action=current && current.end===frame.time?'已搬入':same?`${active.length} 核同读`:current?`核${current.id} 搬入`:
        cells.some(c=>c.kind==='compute')?'参与计算':''
      region=action || (state.done===grid.axis.n?'读取完成':'')
    }
    line()
  }
}

export function bindGlobalMemory(canvas,scene,plan,timeline) {
  const bindings=scene.banks.map(t=>({t,draw:bindBank(canvas,t,plan)}))
  const output=scene.banks.find(t=>t.grid.output)
  return (frame,selected)=>{
    const state=outputState(plan,output.grid,timeline,frame,frame.memory)
    for (const {t,draw} of bindings)
      draw(frame,selected,t.grid.output?(t===output?state:{...state,items:frame.written*(t.unit??plan.r.chunk)}):
        plan.matmul?matrixInput(t,frame):plan.segmented?segmentInput(plan,t,frame):inputState(plan,t,frame,frame.memory))
    return state
  }
}

// All heads share the same physical CSR boundaries. Project edge intervals
// onto the displayed GM cells, including reads by off-screen workers.
function segmentInput(plan,t,frame) {
  const {grid}=t,ptr=t.prop==='indices'
  let done=0
  const heads=plan.r.perHead?plan.p.h:1
  // A grid bucket is complete when all heads of each segment in it
  // have passed the first load. Completed owner stripes need no replay.
  const passed=(segment,tile)=>{
    const first=segment*heads
    for (let k=0;k<Math.min(heads,plan.r.blocks);k++) {
      const index=first+k+Math.floor((heads-k-1)/plan.r.blocks)*plan.r.blocks
      const l=frame.memory.lanes[index%plan.r.blocks]
      if (l.task.index<index || l.section==='host') return false
      if (l.task.index>index || l.section==='idle' || l.op.commit) continue
      const load=t.read
      if (l.pass<load.pass) return false
      if (l.pass===load.pass) {
        if (l.tile<tile || l.tile===tile && (l.op.index<load.index ||
          l.op.index===load.index && frame.time!==l.end)) return false
        if (l.tile===tile && load.eachEdge && l.edge<l.block.input.size-1) return false
      }
    }
    return true
  }
  const cells=grid.cells.map(s=>{
    const cell={cores:[],kind:'pending',done:0}
    for (const l of frame.memory.lanes) {
      if (!l.op) continue
      const {op,block,task}=l
      const a=ptr?task.segment:block.input.start*t.stride
      const b=ptr?a+2:block.input.end*t.stride
      if (a>=s.range.end || b<=s.range.start) continue
      const loading=op.kind==='load' && op.key===t.key
      const using=op.use?.includes(t.key)
      if (loading || using) {
        cell.cores.push(l.id)
        cell.kind=loading?(frame.time===l.end?'read':'reading'):'compute'
      }
    }
    for (let k=s.first;k<s.end;) {
      const g=ptr?null:grid.axis.group(k)
      const segment=ptr?Math.min(k,plan.p.n-1):g.segment
      const end=ptr?k+1:Math.min(s.end,g.first+Math.ceil((plan.p.ptr[segment+1]-plan.p.ptr[segment])/plan.r.tile))
      if (passed(segment,ptr?0:end-g.first-1)) cell.done+=end-k
      else if (!ptr && end-k>1) {
        let a=k,b=end
        while (a<b) {
          const mid=Math.floor((a+b)/2)
          if (passed(segment,mid-g.first)) a=mid+1
          else b=mid
        }
        cell.done+=a-k
      }
      k=end
    }
    if (cell.kind==='pending' && cell.done) cell.kind=cell.done===s.n?'read':'partial'
    done+=cell.done
    return cell
  })
  return {cells,done}
}

// Shared operands can be reread by another core. Only mark live accesses.
// Workspace stays owned from FixPipe completion through the return signal.
function matrixInput(t,frame) {
  const {grid}=t
  const cells=grid.cells.map(()=>({kind:'pending',done:0,cores:[]}))
  for (const l of frame.memory.lanes) {
    const {op}=l
    if (!op) continue
    const current=op.key===t.key
    const held=t.prop==='workspace' && (op.sync==='C→V' || op.section==='ubLoop' ||
      op.sync==='V→C' && frame.time<l.end)
    if (!current && !held) continue
    const cell=cells[grid.at(grid.axis.at(l.task,l.tile)).i]
    cell.kind=current && frame.time<l.end?op.kind==='write'?'writing':'reading':held || op.kind==='write'?'held':'read'
    cell.cores.push(l.id)
  }
  return {cells}
}
