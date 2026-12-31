import { bindTether } from './math-tether.js'
import { byId, setText } from './controls.js'
import {computation,formulaBadge} from './math-templates.js'
export {computation,formulaBadge} from './math-templates.js'

export function bindMath(plan,projection,scene,jump) {
  const panel=byId('math-panel'),tether=bindTether(scene)
  const badge=byId('math-badge'),help=byId('math-help')
  let page,items
  function select(trace) {
    page=computation(plan,trace,projection)
    panel.innerHTML=page.html
    items=Array.from(panel.querySelectorAll('[data-math]'),el=>{
      const item=page.bindings[el.dataset.math]
      if (item.jump || item.row && item.steps.length) {
        el.onclick=()=>jump(item.jump??item.steps.at(-1))
        if (item.row) el.setAttribute('role','button')
        if (item.row) el.onkeydown=e=>{
          if (['Enter',' '].includes(e.key)) { e.preventDefault(); el.click() }
        }
      }
      return {el,item}
    })
    tether.select(items)
  }
  function update(frame) {
    const {time,overview,operations}=frame
    const current=overview?null:operations.current?.u
    const label=formulaBadge(plan,current)
    setText(badge,label)
    setText(help,label||'悬停看连线 · 点击跳转')
    help.classList.toggle('has-badge',!!label)
    for (const {el,item} of items) {
      const live=current?item.steps.includes(current):
        !!(!overview && frame.step.barrier && item.jump?.event.step===frame.step)
      const ready=overview || time>=item.at
      const state=live?'live':ready?'done':'waiting'
      if (el.dataset.state!==state) el.dataset.state=state
      if (item.text!=null) setText(el,ready?item.text:'?')
      if (item.jump && live && label) {
        el.dataset.badge=label
        el.dataset.code=label[0]
      } else if (el.dataset.badge) {
        delete el.dataset.badge
        delete el.dataset.code
      }
    }
    tether.update(frame,current)
    return label
  }
  return {select,update,dispose:tether.dispose,get summary(){return page.summary}}
}
