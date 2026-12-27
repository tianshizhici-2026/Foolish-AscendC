import { clamp } from './execution.js'
import { explorer } from './explorer.js'
import { library } from './library.js'
import { legendLayout } from './blocks/legend-layout.js'

const el = id => document.getElementById(id)
const viewport = el('viewport')
const setLegend=legendLayout(viewport)
const follow = el('follow')
const rates = [0.25, 0.5, 1, 1.5, 2]
const elementSpeed = { steps: rates, value: 1 }
const blockSpeed = { steps: [...rates, 4, 8], value: 1 }
const scrubRate = 0.5
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
let repeat=false, residue=0, restartAt=0
let time = 0
let overview = true
let playing = false
let review = null
let scrub = null
let lastTick = 0
let animation = 0
let following = false
let fine = false
let timeline, view
let scale = 1
let windowHeight = 1
let inPlanning, manualScroll=false

function measure() {
  if (!view) return
  scale = el('flow').getBoundingClientRect().height / view.height
  windowHeight = viewport.clientHeight
}
function workerTop() {
  return Math.max(0,view.deviceTop*scale-12,view.workerBottom*scale-windowHeight+10)
}
function paint(scroll = 'none') {
  if (!view) return
  const y = view.draw(time, overview, playing)
  if (timeline.program) {
    const planning=overview || time<=timeline.launched
    // Move between the two ends of the same drawing once at launch. Don't
    // fight a viewer who has chosen their own scroll position.
    if (planning!==inPlanning && !following && !manualScroll) {
      const target=planning?0:workerTop()
      if (planning || view.workerBottom*scale>windowHeight)
        viewport.scrollTo({top:target,behavior:!reduced.matches && scroll!=='auto'?'smooth':'auto'})
    }
    inPlanning=planning
  }
  if (!following || scroll === 'none') return
  const goal = clamp(y * scale - windowHeight * 0.5, 0,
    Math.max(0, view.activeBottom * scale - windowHeight))
  if (scroll === 'track' && !reduced.matches) {
    // Follow the same drawing continuously. Ease back in if playback starts
    // while the operator is looking at a different section of the canvas.
    const delta = goal - viewport.scrollTop
    viewport.scrollTop += Math.abs(delta) < 8 ? delta : delta * 0.22
  } else {
    viewport.scrollTo({top: goal, behavior: reduced.matches ? 'auto' : scroll === 'smooth' ? 'smooth' : 'auto'})
  }
}
function setFollowing(value) {
  following = value
  follow.setAttribute('aria-pressed', String(following))
  follow.title = following ? '关闭自动跟随' : '回到当前步骤并跟随数据'
  if (following) paint('smooth')
}
function releaseFollow() {
  manualScroll=true
  if (playing && following) setFollowing(false)
}
follow.onclick = () => setFollowing(!following)
viewport.addEventListener('wheel', releaseFollow, { passive: true })
viewport.addEventListener('touchstart', releaseFollow, { passive: true })
viewport.addEventListener('pointerdown', event => {
  if (event.target === viewport && event.clientX >= viewport.clientWidth) releaseFollow()
})
window.addEventListener('resize', () => {
  measure()
  if (!overview) paint('auto')
})

function clock() {
  return {time,overview,lane:view?.lane(),scrollTop:viewport.scrollTop}
}
function origin() { return timeline.program?0n:0 }
function bounded(value,end=timeline.duration) {
  const t=timeline.program && typeof value!=='bigint'?BigInt(Math.round(value)):value
  return t<origin()?origin():t>end?end:t
}
function install(next,nextView,{same,preserve:preserveTime,saved,top,initial}) {
  if (same && next.steps.length === timeline.steps.length &&
      next.steps.every((s,i) => s.name===timeline.steps[i].name && s.duration===timeline.steps[i].duration))
    preserveTime = true
  pause()
  view?.dispose?.()
  view = nextView
  timeline = next
  setLegend(!!timeline.program)
  el('repeat').hidden=!timeline.program
  showRate()
  if (saved) {
    overview=saved.overview
    time=bounded(saved.time)
  } else if (initial!=null) {
    overview=false
    time=bounded(initial)
  } else if (!preserveTime) {
    overview = true
    time = origin()
  } else time = bounded(time)
  el('toggle').disabled=false
  el('seek').disabled=false
  measure()
  inPlanning=initial!=null || overview || !next.program || time<=next.launched
  manualScroll=!!saved
  if (!saved && top) viewport.scrollTop=0
  paint()
  if (saved) viewport.scrollTop=saved.scrollTop
}
function pause() {
  cancelAnimationFrame(animation)
  playing = false
  review = null
  residue=0
  restartAt=0
  if (scrub) {
    scrub = null
    delete document.body.dataset.scrub
    showRate()
  }
}
function speedSetting() { return timeline?.program ? blockSpeed : elementSpeed }
function showRate() {
  const {steps,value} = speedSetting()
  const index = steps.indexOf(value)
  const speed = el('speed')
  speed.textContent = `${scrub ? scrubRate : value}×`
  speed.disabled = !!scrub
  speed.title = scrub ? '临时慢移，松开方向键恢复播放倍速' :
    `当前 ${value}×，点击切到 ${steps[(index+1)%steps.length]}× · 左右箭头逐档调速`
  speed.setAttribute('aria-label',speed.title)
  for (const [id,dir,label] of [['speed-down',-1,'减速'],['speed-up',1,'加速']]) {
    const button = el(id)
    const next = steps[index+dir]
    button.disabled = !!scrub || next == null
    button.title = next == null ? (dir<0?'已是最低速':'已是最高速') : `${label}到 ${next}×`
  }
}
function changeRate(dir,cycle=false) {
  if (scrub) return
  const setting = speedSetting()
  const {steps,value} = setting
  const next = steps.indexOf(value)+dir
  setting.value = steps[cycle ? next%steps.length : clamp(next,0,steps.length-1)]
  showRate()
}
function scrubTime(now) {
  const delta=(now-scrub.start)*scrub.dir*scrubRate
  return bounded(scrub.origin + (timeline.program?BigInt(Math.round(delta)):delta))
}
function beginScrub(dir) {
  if (scrub?.dir === dir) return
  const now = performance.now()
  if (scrub) time = scrubTime(now)
  pause()
  if ((dir < 0 && time === origin()) || (dir > 0 && time === timeline.duration)) {
    paint()
    return
  }
  overview = false
  scrub = {dir, start: now, origin: time}
  document.body.dataset.scrub = dir < 0 ? 'back' : 'forward'
  showRate()
  playing = true
  lastTick = now
  paint()
  animation = requestAnimationFrame(tick)
}
function endScrub(dir) {
  if (scrub?.dir !== dir) return
  // Include the fraction of time after the last animation frame, even if
  // the entire tap was shorter than one frame.
  time = scrubTime(performance.now())
  pause()
  paint('track')
}
function replayOne(event,core) {
  pause()
  overview = false
  // A stage boundary belongs to the stage that just finished. Start just
  // inside the requested event, preserving all simultaneous work.
  const duration=Number(event.end-event.begin)
  time=event.begin+(timeline.program?1n:Math.min(.001,duration/2))
  review={end:event.end,rate:Math.min(1,duration/1900)}
  if (!following) {
    const top=core.y*scale, bottom=(core.y+core.h)*scale
    if (top<viewport.scrollTop || bottom>viewport.scrollTop+windowHeight) {
      viewport.scrollTo({top:Math.max(0,top-(windowHeight-core.h*scale)/2),
        behavior:reduced.matches?'auto':'smooth'})
    }
  }
  playing=true
  lastTick=performance.now()
  paint('smooth')
  animation=requestAnimationFrame(tick)
}
function replayCuts() {
  if (!timeline.host?.sections) return
  pause()
  const {budget,packet}=timeline.host.sections
  overview=false
  time=BigInt(budget.begin)+1n
  review={end:BigInt(packet.finish),rate:1}
  manualScroll=false
  viewport.scrollTop=0
  playing=true
  lastTick=performance.now()
  paint('smooth')
  animation=requestAnimationFrame(tick)
}
function replayRound(begin,end) {
  if (!timeline.program || begin>=end) return
  pause()
  overview=false
  time=begin+1n
  review={end,rate:1}
  manualScroll=false
  inPlanning=false
  if (!following) viewport.scrollTo({top:workerTop(),behavior:reduced.matches?'auto':'smooth'})
  playing=true
  lastTick=performance.now()
  paint('smooth')
  animation=requestAnimationFrame(tick)
}
function tick(now) {
  if (!playing) return
  const delta = now - lastTick
  if (delta >= 1000 / 32) {
    const end=review?.end ?? timeline.duration
    if (scrub) time=scrubTime(now)
    else if (timeline.program && repeat && !review && time===end) {
      if (now>=restartAt) { time=origin();restartAt=0 }
    }
    else {
      const elapsed=delta * speedSetting().value * (review?.rate ?? 1)
      if (timeline.program) {
        // Keep a visible transfer on slow displays even at the fastest rate.
        const step=Math.min(270,elapsed)+residue
        residue=step-Math.floor(step)
        time=bounded(time+BigInt(Math.floor(step)),end)
      } else time=bounded(time+elapsed,end)
    }
    lastTick = now
    if (time===end && timeline.program && repeat && !scrub && !review) {
      if (!restartAt) restartAt=now+820
    } else if (time===end || (scrub && time===origin())) pause()
    paint('track')
  }
  if (playing) animation = requestAnimationFrame(tick)
}
function toggle() {
  if (playing) {
    pause()
  } else {
    if (overview || time >= timeline.duration) {
      time = origin()
      manualScroll=false
      if (timeline.program) viewport.scrollTop=0
    }
    overview = false
    playing = true
    lastTick = performance.now()
    animation = requestAnimationFrame(tick)
  }
  paint()
}
function seekTo(ms, scroll = 'smooth') {
  pause()
  overview = false
  time = bounded(ms)
  if (timeline.program && scroll==='smooth' && time<=timeline.launched) {
    manualScroll=false
    if (inPlanning && !following && viewport.scrollTop>0)
      viewport.scrollTo({top:0,behavior:reduced.matches?'auto':'smooth'})
  }
  paint(scroll)
}
function reset() {
  pause()
  overview = true
  time = origin()
  manualScroll=false
  paint()
  if (following || timeline.program) viewport.scrollTo({top: 0, behavior: reduced.matches ? 'auto' : 'smooth'})
}
function stepBy(dir, granular=fine) {
  if (timeline.boundary) return seekTo(timeline.boundary(time,dir,granular))
  let markers = timeline.steps.map(s => s.finish)
  if (granular) markers = [...new Set([...markers,...timeline.commands.map(c=>c.finish),
    ...timeline.events.map(e=>e.end)])].sort((a,b)=>a-b)
  if (dir < 0 && !overview) seekTo(markers.reverse().find(ms => ms < time) ?? 0)
  if (dir > 0) seekTo(markers.find(ms => ms > time) ?? timeline.duration)
}

el('reset').onclick = reset
el('toggle').onclick = toggle
el('prev').onclick = () => stepBy(-1)
el('next').onclick = () => stepBy(1)
el('fine').onclick = () => {
  fine = !fine
  document.body.classList.toggle('fine',fine)
  el('fine').setAttribute('aria-pressed', String(fine))
  el('prev').title = fine ? '上一条读写 · Shift + ←' : '上一阶段 · Ctrl + ←'
  el('next').title = fine ? '下一条读写 · Shift + →' : '下一阶段 · Ctrl + →'
}
el('seek').oninput = event => {
  const n=event.target.valueAsNumber
  seekTo(timeline.fromRail?timeline.fromRail(n/timeline.scale):n,'auto')
}
el('seek').onpointermove = event => {
  if (!timeline) return
  const bounds=event.currentTarget.getBoundingClientRect()
  const fraction=(event.clientX-bounds.left)/bounds.width
  const frame=timeline.at(timeline.fromRail?timeline.fromRail(fraction):timeline.duration*fraction)
  const action=frame.moving.find(e=>e.note)
  const pos=frame.event?.op?`第 ${frame.event.task.round+1} 轮 / 第 ${frame.event.tile+1} 块  `:''
  event.currentTarget.title=pos+[frame.step.name,action?.note ?? frame.step.description].join(' · ')+
    '\n按住 ← / → 以 0.5× 前后移动，Ctrl + ← / → 跳阶段'
}
for (const id of ['speed-down','speed','speed-up']) {
  el(id).onclick = event => {
    // A mouse adjustment leaves the global timeline shortcuts available.
    if (event.detail) event.currentTarget.blur()
    changeRate(id==='speed-down' ? -1 : 1,id==='speed')
    if (!event.detail && event.currentTarget.disabled) el('speed').focus({preventScroll:true})
  }
}
el('repeat').onclick=()=>{
  repeat=!repeat
  el('repeat').setAttribute('aria-pressed',String(repeat))
  el('repeat').title=repeat?'结束时保留最终结果':'全程写回结束后从 Host 重新播放'
}
const full = el('fullscreen')
if (!document.fullscreenEnabled) full.hidden = true
full.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    full.title = '当前窗口无法全屏'
  }
}
document.addEventListener('fullscreenchange', () => {
  full.title = document.fullscreenElement ? '退出全屏' : '全屏'
  full.setAttribute('aria-label', full.title)
  measure()
})
function cancelKeys() {
  if (scrub || (document.hidden && playing)) {
    pause()
    paint()
  }
}
window.addEventListener('blur', cancelKeys)
document.addEventListener('visibilitychange', cancelKeys)
document.addEventListener('keyup', event => {
  if (event.key === 'ArrowLeft') endScrub(-1)
  if (event.key === 'ArrowRight') endScrub(1)
})
document.addEventListener('keydown', event => {
  if (!view || event.defaultPrevented || event.isComposing || el('parameters').open) return
  const dir = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  if (event.metaKey || event.altKey || (event.ctrlKey && event.shiftKey)) return
  if (event.target.isContentEditable || event.target.matches('select,textarea,input:not([type="range"])')) return
  if (dir) {
    event.preventDefault()
    if (event.repeat) return
    if (event.ctrlKey) stepBy(dir,false)
    else if (event.shiftKey) stepBy(dir,true)
    else if (event.target.closest('#speed-controls')) {
      el('speed').focus({preventScroll:true})
      changeRate(dir)
    }
    else beginScrub(dir)
    return
  }
  if (event.ctrlKey || event.shiftKey) return
  if (event.key === ' ' && event.target.closest('button')) return
  if (['PageUp', 'PageDown'].includes(event.key)) releaseFollow()
  const actions = {
    ' ': toggle,
    ArrowUp: () => view.shift(-1),
    ArrowDown: () => view.shift(1),
    Home: reset,
    End: () => seekTo(timeline.duration),
  }
  if (!Object.hasOwn(actions, event.key)) return
  event.preventDefault()
  actions[event.key]()
})
for (const id of ['toggle','seek','prev','next']) el(id).disabled=true
el('block-tools').onfocusin=e=>{
  if (playing && e.target.matches('input,select')) { pause();paint() }
}
const targetToggle=el('target-toggle')
targetToggle.onclick=()=>{
  const open=targetToggle.getAttribute('aria-expanded')!=='true'
  targetToggle.setAttribute('aria-expanded',String(open))
  if (open) el('out-offset').focus()
}
library(explorer({install,clock,pause:()=>{pause();paint()},chooseStep:seekTo,replayOne,replayCuts,replayRound}))
