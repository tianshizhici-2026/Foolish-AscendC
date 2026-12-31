import {byId,setText} from './controls.js'
import {rect,centerText} from './svg.js'

export const zoomHint='双击放大看内部数值'
const label='放大看内部数值'
const tiles='[data-zoom-tile],[data-column].current,[data-first].current,.tl-piece.watch,.observed .tl-bin.watch'
function zoomable(e) {
  return !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey &&
    !e.target.closest('[data-values],[data-rail]') && e.target.closest('[data-zoom-core],'+tiles)
}

// All four SVG layouts share the same symbol, hit area and keyboard affordance.
export function zoomButton(x,y,w,h,id=0) {
  const cx=x+w/2,cy=y+h/2
  return `<g data-values="${id}" tabindex="0" role="button" aria-label="${label}"><title>${label} · Alt + →</title>`+
    rect(x,y,w,h,'values-bg',h/2)+
    `<use href="#zoom-lens" x="${cx-84}" y="${cy-11}" width="22" height="22"/>`+
    centerText(cx+15,cy+7,label,'values-label')+'</g>'
}

function position({plan,selection}) {
  const {point:{core,round,tile},selected:{task,block}}=selection
  const unit=plan.cv?'CV 组':plan.label??'AIV'
  const prefix=`${unit} ${core} · 第 ${round+1} 轮 · `
  if (plan.directToUb) {
    const row=Math.floor(selection.point.out/plan.p.n)
    const owner=core*plan.r.ratio+Math.floor((row-task.m.start)/task.half)
    return prefix+'块 '+(tile+1)+' · AIC '+core+' → AIV '+owner
  }
  if (plan.simt) return prefix+`块 ${task.index}（行 ${task.y.start}–${task.y.end-1}）`
  if (plan.linalg) return prefix+`列 ${block.step} · 块 ${tile+1}`
  return prefix+(plan.attention?'KV ':'')+'块 '+(tile+1)
}

export function zoomShortcut(event,dir) {
  const action=byId('zoom-action')
  if (!dir || event.ctrlKey || event.shiftKey || action.hidden ||
      event.target.isContentEditable || event.target.closest('input,textarea,select,dialog,#operator-menu')) return
  if (!event.repeat && (dir>0)!==(document.body.dataset.mode==='blocks')) return
  event.preventDefault()
  if (!event.repeat) action.click()
}

export function zoomBridge() {
  const scene=byId('scene'),bar=byId('zoom-bridge'),action=byId('zoom-action'),back=byId('zoom-back')
  const source=byId('element-source')
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  let pending,cleanup,flashTimer,flashed=[]
  function clearFlash() {
    for (const el of flashed) el.classList.remove('return-flash')
    flashed=[]
  }
  function finish() {
    clearTimeout(cleanup)
    scene.classList.remove('zoom-in','zoom-out')
    scene.dispatchEvent(new Event('zoomsettled'))
  }
  scene.addEventListener('animationend',event=>{
    if (event.target===scene && scene.classList.contains(event.animationName)) finish()
  })
  function transition(previous,s) {
    clearTimeout(cleanup)
    clearTimeout(flashTimer)
    clearFlash()
    const blocks=s.mode==='blocks'
    if (!s.model || !previous || previous.id!==s.id || blocks===(previous.mode==='blocks') || reduced.matches) return
    scene.classList.add(blocks?'zoom-out':'zoom-in')
    cleanup=setTimeout(finish,260)
    if (blocks) {
      flashed=scene.querySelectorAll('[data-zoom-core], [data-zoom-tile] > .s-chosen')
      for (const el of flashed) el.classList.add('return-flash')
      flashTimer=setTimeout(clearFlash,900)
    }
  }
  function visit(context) {
    action.title='放大查看 '+position(context)+' 的内部数值 · Alt + →'
  }
  function track(address) {
    const target=byId('zoom-target')
    setText(target,address)
    target.title=address
  }
  function bind(s,{open,drill}) {
    const {model,context,mode}=s
    const blocks=mode==='blocks'
    bar.hidden=!model || blocks
    action.hidden=!model
    source.hidden=bar.hidden || !!context?.plan.simt
    clearTimeout(pending)
    scene.onclick=scene.ondblclick=null
    action.onclick=back.onclick=null
    if (!model) return
    const goBack=()=>open('blocks')
    action.onclick=blocks?drill:goBack
    action.setAttribute('aria-keyshortcuts',blocks?'Alt+ArrowRight':'Alt+ArrowLeft')
    setText(byId('zoom-label'),blocks?'看这一步的数字':'← 回到数据块')
    if (blocks) {
      visit(context)
      // A seek can replace the SVG node, and opening an inspector can move it.
      // Let dblclick win on the selected surface. Other clicks stay immediate.
      const activate=byId('flow').onclick
      scene.onclick=e=>{
        clearTimeout(pending)
        if (!e.detail || !zoomable(e) || e.target.closest('[data-core]')) return
        e.stopPropagation()
        if (e.detail===1) pending=setTimeout(()=>{
          if (scene.contains(e.target)) activate(e)
        },280)
      }
      scene.ondblclick=e=>{
        if (!zoomable(e)) return
        clearTimeout(pending)
        e.preventDefault()
        drill()
      }
      return
    }
    back.onclick=goBack
    back.title=action.title='返回数据块，保留回放位置 · Alt + ←'
    const detail=mode==='detail' || s.origin==='block'
    const origin=byId('zoom-origin')
    const path=detail?'数据块 · '+position(context):'数据块总览（'+context.plan.choice.name+'）'
    setText(origin,path)
    origin.title=s.origin==='block'?path+' · 使用同一路径的代表窗口演示数值':path
    setText(byId('zoom-level'),detail?'内部数值':'教学小样例')
    for (const btn of source.children) {
      const selected=btn.dataset.source===mode
      btn.setAttribute('aria-pressed',String(selected))
      btn.onclick=()=>{if (!selected) open(btn.dataset.source)}
    }
  }
  return {bind,visit,track,transition}
}
