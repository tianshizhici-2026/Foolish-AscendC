import { compile, clamp } from './execution.js'
import { createView } from './view.js'
import { library } from './library.js'

const el = id => document.getElementById(id)
const viewport = el('viewport')
const follow = el('follow')
const rates = [1, 1.5, 2, 0.5]
const scrubRate = 0.5
const doublePressMs = 300
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
let rate = 0
let time = 0
let overview = true
let playing = false
let review = null
let scrub = null
let lastTap = null
let lastTick = 0
let animation = 0
let following = false
let fine = false
let timeline, view
let scale = 1
let windowHeight = 1

function measure() {
  if (!view) return
  scale = el('flow').getBoundingClientRect().height / view.height
  windowHeight = viewport.clientHeight
}
function paint(scroll = 'none') {
  if (!view) return
  const y = view.draw(time, overview, playing)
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

function configure(record, run, sample, same, preserveTime, selectRun) {
  const next = compile(record,run,sample)
  const nextView = createView(next, seekTo, same ? view.lane() : undefined,selectRun, replayOne)
  if (same && next.steps.length === timeline.steps.length &&
      next.steps.every((s,i) => s.name===timeline.steps[i].name && s.duration===timeline.steps[i].duration))
    preserveTime = true
  pause()
  view = nextView
  timeline = next
  if (!preserveTime) {
    overview = true
    time = 0
  } else time = Math.min(time,timeline.duration)
  el('toggle').disabled=false
  el('seek').disabled=false
  measure()
  paint()
}
function pause() {
  cancelAnimationFrame(animation)
  playing = false
  review = null
  lastTap = null
  if (scrub) {
    scrub = null
    delete document.body.dataset.scrub
    showRate()
  }
}
function showRate() {
  el('speed').textContent = `${scrub ? scrubRate : rates[rate]}×`
}
function scrubTime(now) {
  return clamp(scrub.origin + (now - scrub.start) * scrub.dir * scrubRate, 0, timeline.duration)
}
function beginScrub(dir) {
  if (scrub?.dir === dir) return
  const now = performance.now()
  // A first tap may have crossed a boundary. Jump from its starting point,
  // so even two presses right next to a boundary advance only one marker.
  if (lastTap?.dir === dir && now - lastTap.start <= doublePressMs) {
    return stepBy(dir, false, lastTap.origin)
  }
  if (scrub) time = scrubTime(now)
  pause()
  if ((dir < 0 && time === 0) || (dir > 0 && time === timeline.duration)) {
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
  const press = scrub
  const now = performance.now()
  // Include the fraction of time after the last animation frame, even if
  // the entire tap was shorter than one frame.
  time = scrubTime(now)
  pause()
  if (now - press.start <= doublePressMs) lastTap = press
  paint('track')
}
function replayOne(event,core) {
  pause()
  overview = false
  // A stage boundary belongs to the stage that just finished. Start just
  // inside the requested event, preserving all simultaneous work.
  const duration=event.end-event.begin
  time=event.begin+Math.min(.001,duration/2)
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
function tick(now) {
  if (!playing) return
  const delta = now - lastTick
  if (delta >= 1000 / 32) {
    const end=review?.end ?? timeline.duration
    time = scrub ? scrubTime(now) : clamp(time + delta * rates[rate] * (review?.rate ?? 1), 0, end)
    lastTick = now
    if (time === end || (scrub && time === 0)) pause()
    paint('track')
  }
  if (playing) animation = requestAnimationFrame(tick)
}
function toggle() {
  lastTap = null
  if (playing) {
    pause()
  } else {
    if (overview || time >= timeline.duration) time = 0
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
  time = clamp(ms, 0, timeline.duration)
  paint(scroll)
}
function reset() {
  pause()
  overview = true
  time = 0
  paint()
  if (following) viewport.scrollTo({top: 0, behavior: reduced.matches ? 'auto' : 'smooth'})
}
function stepBy(dir, granular=fine, origin=time) {
  let markers = timeline.steps.map(s => s.finish)
  if (granular) markers = [...new Set([...markers,...timeline.commands.map(c=>c.finish),
    ...timeline.events.map(e=>e.end)])].sort((a,b)=>a-b)
  if (dir < 0 && !overview) seekTo(markers.reverse().find(ms => ms < origin) ?? 0)
  if (dir > 0) seekTo(markers.find(ms => ms > origin) ?? timeline.duration)
}

el('reset').onclick = reset
el('toggle').onclick = toggle
el('prev').onclick = () => stepBy(-1)
el('next').onclick = () => stepBy(1)
el('fine').onclick = () => {
  fine = !fine
  document.body.classList.toggle('fine',fine)
  el('fine').setAttribute('aria-pressed', String(fine))
  el('prev').title = fine ? '上一条读写 · Shift + ←' : '上一阶段 · 双击 ←'
  el('next').title = fine ? '下一条读写 · Shift + →' : '下一阶段 · 双击 →'
}
el('seek').oninput = event => seekTo(event.target.valueAsNumber, 'auto')
el('seek').onpointermove = event => {
  if (!timeline) return
  const bounds=event.currentTarget.getBoundingClientRect()
  const frame=timeline.at(timeline.duration*(event.clientX-bounds.left)/bounds.width)
  const action=frame.moving.find(e=>e.note)
  event.currentTarget.title=[frame.step.name,action?.note ?? frame.step.description].join(' · ')+
    '\n按住 ← / → 以 0.5× 前后移动，双击同一方向键跳阶段'
}
el('speed').onclick = () => {
  rate = (rate + 1) % rates.length
  showRate()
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
  lastTap = null
  if (scrub || (document.hidden && playing)) {
    pause()
    paint()
  }
}
window.addEventListener('blur', cancelKeys)
document.addEventListener('visibilitychange', cancelKeys)
document.addEventListener('pointerdown', () => { lastTap = null })
document.addEventListener('keyup', event => {
  if (event.key === 'ArrowLeft') endScrub(-1)
  if (event.key === 'ArrowRight') endScrub(1)
})
document.addEventListener('keydown', event => {
  if (!view || event.defaultPrevented || event.isComposing) return
  const dir = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  if (!dir) lastTap = null
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (event.target.isContentEditable || event.target.matches('select,textarea,input:not([type="range"])')) return
  if (dir) {
    event.preventDefault()
    if (event.repeat) return
    if (event.shiftKey) stepBy(dir,true)
    else beginScrub(dir)
    return
  }
  if (event.shiftKey) return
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
library(configure)
