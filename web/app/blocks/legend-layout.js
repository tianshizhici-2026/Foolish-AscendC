import {byId} from '../controls.js'

// The inspector always owns a grid column. Its width is deducted before
// fitting either SVG, including when opened from a hardware component.
export function legendLayout() {
  const board=byId('workbench'),panel=byId('block-legend'),toggle=byId('legend-toggle')
  function display(open) {
    const closing=!open && !panel.hidden
    panel.hidden=!open
    board.classList.toggle('legend-docked',open)
    toggle.setAttribute('aria-expanded',String(open))
    toggle.title=open?'收起图例与详情':'查看图例和组件详情'
    if (closing) panel.dispatchEvent(new Event('legendclose'))
  }
  toggle.onclick=()=>display(panel.hidden)
  panel.addEventListener('legendopen',()=>display(true))
  function close() {
    display(false)
    toggle.focus({preventScroll:true})
  }
  byId('legend-close').onclick=close
  document.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || panel.hidden || byId('parameters').open) return
    const unlock=byId('legend-unlock')
    if (panel.classList.contains('inspecting')) byId('inspect-clear').click()
    else if (!unlock.hidden) unlock.click()
    else close()
  })
  return (enabled,open=false)=>{
    toggle.hidden=!enabled
    display(enabled && open)
  }
}
