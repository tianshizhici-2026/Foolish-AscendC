const byId = id => document.getElementById(id)
const setText = (element, next) => {
  if (element.textContent !== next) element.textContent = next
}

function createSteps(timeline, chooseStep) {
  const group = byId('steps')
  const progress = byId('progress')
  group.replaceChildren()
  progress.replaceChildren()
  return timeline.steps.map((step, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'step'
    button.style.flexGrow = step.duration / 1000
    button.title = [step.name,step.barrier,step.description].filter(Boolean).join(' · ')
    button.setAttribute('aria-label',button.title)
    const number = document.createElement('span')
    number.textContent = String(index + 1).padStart(2, '0')
    button.append(number, step.name)
    button.onclick = () => chooseStep(step.finish)
    group.append(button)
    const bar = document.createElement('div')
    bar.className = 'segment'
    bar.style.flexGrow = button.style.flexGrow
    const fill = document.createElement('i')
    bar.append(fill)
    const marked = new Set(timeline.events.filter(e=>e.step===step).map(e=>e.end))
    for (const c of timeline.commands) {
      if (c.finish>step.begin && c.finish<step.finish) marked.add(c.finish)
    }
    for (const end of marked) {
      if (end===step.finish) continue
      const mark=document.createElement('b')
      mark.style.left=`${(end-step.begin)/step.duration*100}%`
      bar.append(mark)
    }
    progress.append(bar)
    return { step, button, fill }
  })
}


export { byId, setText, createSteps }

export function picker(parent, name, entries, current, select) {
  parent.replaceChildren()
  parent.removeAttribute('role')
  parent.removeAttribute('aria-label')
  parent.hidden = !entries || entries.length < 2
  if (parent.hidden) return
  const caption = document.createElement('span')
  caption.textContent = name
  parent.append(caption)
  if (entries.length>5 || entries.some(e=>e.label.length>2)) {
    const menu = document.createElement('select')
    menu.setAttribute('aria-label',name)
    menu.name = parent.id
    entries.forEach((e,i)=>menu.add(new Option(e.label,String(i),false,i===current)))
    menu.onchange = ()=>select(menu.selectedIndex)
    parent.append(menu)
    return
  }
  parent.setAttribute('role','radiogroup')
  parent.setAttribute('aria-label',name)
  const strip = document.createElement('div')
  strip.className = 'options'
  entries.forEach((e,i)=>{
    const label = document.createElement('label')
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = parent.id
    radio.checked = i===current
    radio.onchange = ()=>{ if (radio.checked) select(i) }
    const text = document.createElement('span')
    text.textContent = e.label
    label.append(radio,text)
    strip.append(label)
  })
  parent.append(strip)
}
