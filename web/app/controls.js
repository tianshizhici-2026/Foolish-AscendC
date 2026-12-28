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

// Keep the distinguishing part of grouped path names in both selectors.
export const routeLabel = name => name.split(' · ').at(-1)

// Block loops and element traces share one clock and one transport.
export function playbackControls(plan,chooseStep) {
  const strips=createSteps(plan,chooseStep)
  const seek=byId('seek'), play=byId('toggle')
  seek.max=String(plan.duration)
  return (time,step,overview,playing,changed)=>{
    if (changed) {
      document.body.classList.toggle('playing',playing)
      byId('flow').classList.toggle('overview',overview)
      const finished=!overview && time>=plan.duration
      const action=playing?'暂停':finished?'重新播放':overview?'播放全程':'播放'
      play.title=`${action} · 空格`
      play.setAttribute('aria-label',action)
      byId('prev').disabled=overview || time===0
      byId('next').disabled=finished
      for (const s of strips) {
        if (!overview && s.step===step) s.button.setAttribute('aria-current','step')
        else s.button.removeAttribute('aria-current')
      }
      seek.setAttribute('aria-valuetext',overview?'全流程总览':finished?'写回完成':step.name)
    }
    seek.value=String(Math.round(time))
    for (const s of strips) {
      const progress=Math.max(0,Math.min(1,(time-s.step.begin)/s.step.duration))
      s.fill.style.transform=`scaleX(${progress})`
    }
  }
}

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

// Manual inspection stays open while paused. Following the playhead opens
// the Host panel on entry and restores the full device on kernel steps.
export function bindPlan() {
  const root=byId('scene'),toggle=byId('plan-toggle'),panel=byId('plan-panel')
  let expanded=false,wasHost=false,lastTime,lastOverview
  function expand(open) {
    expanded=open
    panel.inert=!open
    toggle.setAttribute('aria-expanded',String(open))
    setText(byId('plan-action'),open?'收起 ▴':'展开依据 ▾')
    root.classList.toggle('expanded',open)
    if (open) byId('viewport').scrollTop=0
  }
  expand(false)
  toggle.onclick=()=>expand(!expanded)
  return {
    get expanded(){return expanded},
    follow({command,time,overview,playing}) {
      const host=!!command
      if (host!==wasHost) expand(host)
      else if (expanded && !host && (playing || time!==lastTime || overview!==lastOverview)) expand(false)
      wasHost=host
      lastTime=time
      lastOverview=overview
    }
  }
}
