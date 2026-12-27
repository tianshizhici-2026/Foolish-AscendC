import {byId} from '../controls.js'

// Both the height available to the player and the width of the window
// affect the diagram's scale. Spend only the space it actually leaves free.
export function placement(width,drawing) {
  const free=Math.max(0,width-drawing)
  const panel=Math.max(220,Math.min(286,Math.round(width*.141),free-26))
  const fits=free>=panel+26
  const shift=fits?Math.max(0,Math.round(panel+18-free/2)):0
  return {fits,shift,panel:fits?panel:288,right:fits?Math.max(8,Math.round(free/2+shift-panel-10)):10}
}

export function legendLayout(viewport) {
  const board=byId('workbench'),stage=viewport.querySelector('.stage')
  const toggle=byId('legend-toggle'),panel=byId('block-legend')
  let active=false,hidden=false,popover=false,wide=false
  function layout() {
    const {offsetWidth:width}=board
    const bounds=placement(width,stage.offsetWidth)
    if (bounds.fits!==wide) popover=!bounds.fits && !panel.hidden && panel.classList.contains('inspecting')
    wide=bounds.fits
    const open=active && (wide?!hidden:popover)
    board.classList.toggle('legend-docked',open && wide)
    if (!open && !panel.hidden) panel.dispatchEvent(new Event('legendclose'))
    panel.hidden=!open
    toggle.hidden=!active
    toggle.setAttribute('aria-expanded',String(open))
    toggle.title=open?'收起图例与详情':'查看图例和组件详情'
    panel.classList.toggle('overlay',!wide)
    board.style.setProperty('--legend-shift',(open?bounds.shift:0)+'px')
    panel.style.width=bounds.panel+'px'
    panel.style.right=bounds.right+'px'
  }
  function close(returnFocus) {
    if (wide) hidden=true
    popover=false
    layout()
    if (returnFocus) toggle.focus({preventScroll:true})
  }
  function open() {
    if (wide) hidden=false
    else popover=true
    layout()
  }
  toggle.onclick=()=>panel.hidden?open():close(false)
  panel.addEventListener('legendopen',open)
  byId('legend-close').onclick=()=>close(true)
  document.addEventListener('pointerdown',event=>{
    if (popover && !panel.contains(event.target) && !toggle.contains(event.target) &&
      !event.target.closest('#flow,#inspect-step,#trace-toggle,.budget-label')) close(false)
  })
  document.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || panel.hidden || byId('parameters').open) return
    const unlock=byId('legend-unlock')
    if (panel.classList.contains('inspecting')) byId('inspect-clear').click()
    else if (!unlock.hidden) unlock.click()
    else if (popover || panel.contains(document.activeElement)) close(true)
  })
  if (typeof ResizeObserver==='function') {
    const observer=new ResizeObserver(layout)
    observer.observe(board)
    observer.observe(stage)
  } else window.addEventListener('resize',layout)
  return enabled=>{
    active=enabled
    if (!active) popover=false
    layout()
  }
}
