import {byId,setText} from '../controls.js'
import {mathPreference} from '../view-memory.js'

// The inspector always owns a grid column. Its width is deducted before
// fitting either SVG, including when opened from a hardware component.
export function legendLayout() {
  const board=byId('workbench'),panel=byId('block-legend'),toggle=byId('legend-toggle')
  let math=false
  function display(open) {
    const closing=!open && !panel.hidden
    panel.hidden=!open
    board.classList.toggle('legend-docked',open)
    toggle.setAttribute('aria-expanded',String(open))
    toggle.title=(open?'收起':'查看')+(math?'数学公式':'图例与详情')
    if (closing && !math) panel.dispatchEvent(new Event('legendclose'))
  }
  function change(open) {
    if (!open) panel.dispatchEvent(new Event('legendcollapse'))
    if (math) mathPreference.open=open
    display(open)
  }
  toggle.onclick=()=>change(panel.hidden)
  panel.addEventListener('legendopen',()=>display(true))
  function close() {
    change(false)
    toggle.focus({preventScroll:true})
  }
  byId('legend-close').onclick=close
  document.addEventListener('keydown',event=>{
    if (event.key!=='Escape' || panel.hidden || byId('parameters').open) return
    if (math) return close()
    const unlock=byId('legend-unlock')
    if (panel.classList.contains('inspecting')) byId('inspect-clear').click()
    else if (!unlock.hidden) unlock.click()
    else close()
  })
  return (blocks,open=false)=>{
    math=!blocks
    const title=math?'数学公式':'图例与详情'
    toggle.hidden=false
    setText(byId('legend-label'),title)
    panel.setAttribute('aria-label',title)
    panel.classList.toggle('math-docked',math)
    byId('math-heading').hidden=byId('math-panel').hidden=blocks
    if (blocks) byId('math-panel').replaceChildren()
    const button=byId('legend-close')
    button.title='收起'+title
    button.setAttribute('aria-label',button.title)
    byId('legend-scroll').scrollTop=0
    display(math?mathPreference.open:open)
  }
}
