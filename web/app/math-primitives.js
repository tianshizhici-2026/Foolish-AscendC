import { displayed, snapshot } from './execution.js'
import { address } from './provenance.js'
import { escape } from './svg.js'

function number(r) {
  if (Number.isNaN(r?.value)) return '非数值'
  if (r?.cell?.bank.decimals!=null && r.value && Math.abs(r.value)<.1) return String(+r.value.toPrecision(4))
  return displayed(r)
}
const vector=terms=>'['+terms.join(', ')+']'
const read=(rows,bank)=>rows.filter(u=>u.inputs.some(c=>c.bank===bank))
const tint=(tone,html)=>`<span class="${tone}">${html}</span>`
const equation=html=>`<div class="math-line">${html}</div>`
const note=html=>`<div class="math-note">${html}</div>`
const section=(title,html)=>`<section class="math-rule"><h3>${title}</h3>${html}</section>`
const hint=(html,tip)=>`<span title="${escape(tip)}">${html}</span>`
const equal=hint(' = ','等号两边的值相同')
const glossary=(...groups)=>'<div class="math-key">'+groups.map(group=>
  '<div>'+group.map(tag=>'<span>'+tag+'</span>').join('')+'</div>').join('')+'</div>'
const sum=(i,tip=`按组内边编号 ${i} 逐条相加`)=>hint(`<span class="math-sum">∑<sub>${i}</sub></span>`,tip)
const list=updates=>Array.isArray(updates)?updates:[updates]

// Keep playback revisions separate from the physical addresses. Several
// mathematical steps can read and overwrite the very same UB slot.
function sheet(trace) {
  const bindings=[]
  function bind(item) {
    const id=bindings.push(item)-1
    return `data-math="${id}"`
  }
  function link(steps,related=steps) {
    const cells=new Set()
    for (const u of related) {
      for (const c of [u.dest,...u.inputs,u.key,...u.controls]) if (c) cells.add(c.uid)
    }
    return {steps,cells}
  }
  function piece(key,tone,html,updates,why,jump,related) {
    const steps=list(updates)
    jump??=steps.at(-1)
    const event=jump?.event
    if (!event) return hint(tint(tone,html),why)
    const route=event.via.join(' → ').toUpperCase()
    const tip=escape(`${why}\n${event.core.label} · ${route} · ${event.op}`)
    const current=jump.dest===trace.cell?' aria-current="true"':''
    const data=bind({...link(steps,related),key,jump,at:jump.at})
    return `<button type="button" class="math-piece ${tone}" data-piece="${escape(key)}" ${data}${current} title="${tip}">${html}</button>`
  }
  function line(label,html,updates,why,initial) {
    const steps=list(updates)
    const item=link(steps)
    if (initial) item.cells.add(initial.uid)
    const data=bind({...item,row:true,at:steps.at(-1)?.at??0})
    return `<div class="math-row" tabindex="0" ${data} title="${escape(why)}"><b>${label}</b><div>${html}</div></div>`
  }
  function value(rev,text=number(rev),steps=[rev]) {
    return `<span class="math-value" ${bind({steps,cells:rev.cell?new Set([rev.cell.uid]):link([rev]).cells,at:rev.at,text})}>?</span>`
  }
  function finish(rules,work,title='代入当前位置 · '+address(trace.cell),summary) {
    const cores=[...new Set([...trace.revisions].map(r=>r.event?.core).filter(Boolean))]
    const last=snapshot(trace.cell)?.event?.core
    const owner=cores.some(c=>c.kind==='aic')?cores.reverse().map(c=>c.label).join(' → '):last?.label
    const label=escape(title+(owner?' · '+owner:''))
    const html=rules+`<section class="math-work"><h3 title="${escape(address(trace.cell))}">${label}</h3>${work}</section>`
    return {html,bindings,summary}
  }
  return {piece,value,line,finish}
}


const fraction=(top,bottom)=>`<span class="math-frac">${top}<span class="math-divider" title="分数线表示用上面的分子除以下面的分母"></span>${bottom}</span>`
const power=(base,exponent)=>`<span class="math-exp">${base}<sup>${exponent}</sup></span>`

export {number,vector,read,tint,equation,note,section,hint,equal,glossary,sum,fraction,power,sheet}
