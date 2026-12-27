import {setText} from '../controls.js'
import {bytes,integer,interval,percent} from './format.js'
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

function bindBank(canvas,t) {
  const node=canvas.querySelector(`[data-bank="${t.key}"]`)
  const {grid}=t
  const left=node.querySelector('.gm-info'),right=node.querySelector('.gm-range')
  let hover,focused,caption,region
  function line() {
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
    el,key:el.dataset.total,title:el.querySelector('title'),label:el.querySelector('.gm-state-count')
  }))
  const complete=node.querySelector('.gm-complete'),inflight=node.querySelector('.gm-inflight')
  const shares=Array.from(node.querySelectorAll('[data-share]'),el=>({
    key:el.dataset.share,rect:el.querySelector('rect'),title:el.querySelector('title')
  }))
  return (frame,selected,state)=>{
    const {event}=frame
    const {cells}=state
    const pointer=t.prop==='output'?grid.address(selected.point.out).i:-1
    for (const b of bindings) {
      const {s,el}=b
      const cell=cells[s.i]
      const pin=pointer===s.i
      const id=[cell.kind,pin,cell.done,cell.compute,cell.writing,cell.held,cell.touched,cell.resident,
        cell.progress?.done,cell.progress?.total,...cell.cores].join('/')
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
      setText(b.title,b.info.title)
      el.setAttribute('aria-label',b.info.title)
    }
    const active=frame.memory.lanes.filter(l=>l.item && !l.item.skip && l.op.port?.at===t.key &&
      ['load','write'].includes(l.op.kind))
    const current=active.find(l=>l.id===selected.id)??active[0]
    toggle(node,'b-active',!!current)
    if (grid.output) {
      const {done,compute,writing}=state.totals
      const mark=t.role.symbol
      textFit(complete,`已写回 ${integer(done)} / ${integer(grid.axis.n)} 个 ${mark}`,245)
      textFit(inflight,`计算中 ${integer(compute)}   ·   写回中 ${integer(writing)}`,238)
      let x=44
      for (const {key,rect,title} of shares) {
        const count=state.totals[key],width=count*498/grid.axis.n
        rect.setAttribute('x',x)
        rect.setAttribute('width',width)
        setText(title,`${names[key]} · ${integer(count)} 个 ${mark}`)
        x+=width
      }
      for (const {el,key,title,label} of counters) {
        const n=state.totals[key]
        textFit(label,integer(n),82,12.5)
        const msg=`${names[key]} ${integer(n)} / ${integer(grid.axis.n)} 个 ${mark}`
        setText(title,msg)
        el.setAttribute('aria-label',msg)
        toggle(el,'present',n>0)
      }
      caption=`${integer(state.items)} / ${integer(t.count)} 项 · ${percent(state.items,t.count)}`
      const slot=grid.cells[pointer]
      const address=current?.item.range??slot.range
      const live=current?.op.commit?grid.address(address.start).ref:null
      const stored=cells[pointer].resident?'AIV '+cells[pointer].cores[0]+' UB · ':''
      region=current?`AIV ${current.id}  ${live && !live.group?live.tag+' ':''}${interval(address)}`:
        state.local?'局部结果，等待收尾':`${stored}${blockLabel(grid,slot)}  ${interval(address)}`
    } else {
      const scope=state.shared?`核${event.id} · 第 ${event.task.round+1} 轮 `:''
      caption=state.scan?`核${event.id} · 逐列标量访问`:
        `${scope}已读 ${integer(state.done)} / ${integer(grid.axis.n)} ${t.role?.symbol??grid.axis.unit}`
      const ref=current??event
      const range=current?.item.range??ref.item?.ranges[t.read?.range]??ref.block?.[t.prop]
      const same=current && active.length>1 && active.every(l=>l.item.range.start===range.start && l.item.range.end===range.end)
      const action=current && current.end===frame.time?'已搬入':same?`${active.length} 核同读`:current?`核${current.id} 搬入`:
        cells.some(c=>c.kind==='compute')?'参与计算':''
      region=state.scan && current?`${integer(current.item.count)} 次读取`:
        state.done===grid.axis.n && !action?'读取完成':`${action}  ${interval(range)}`
    }
    line()
  }
}

export function bindGlobalMemory(canvas,scene,plan,timeline) {
  const bindings=scene.banks.map(t=>({t,draw:bindBank(canvas,t)}))
  const output=scene.banks.find(t=>t.grid.output)
  return (frame,selected)=>{
    const state=outputState(plan,output.grid,timeline,frame,frame.memory)
    for (const {t,draw} of bindings)
      draw(frame,selected,t===output?state:inputState(plan,t,frame,frame.memory))
    return state
  }
}
