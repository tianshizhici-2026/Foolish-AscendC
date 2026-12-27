import { participation } from './architecture.js'
import { diagram } from './diagram.js'
import { clamp, slotKey } from './execution.js'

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
    progress.append(bar)
    return { step, button, fill }
  })
}

function createTrace(canvas, program, initialLane) {
  const cells = Array.from(canvas.querySelectorAll('[data-lane]'))
  const blocks = Array.from(canvas.querySelectorAll('[data-owner]'))
  const formula = byId('formula')
  const owner = byId('trace-owner')
  formula.replaceChildren()
  const terms = program.tensors.map((tensor, i) => {
    if (i !== 0) {
      const symbol = document.createElement('i')
      symbol.textContent = tensor.input ? program.operation : '='
      formula.append(symbol)
    }
    const term = document.createElement('span')
    term.className = tensor.color
    const name = document.createElement('small')
    const value = document.createElement('b')
    term.append(name, value)
    formula.append(term)
    return { tensor, name, value }
  })
  let lane = initialLane
  let latest
  function update(frame) {
    latest = frame
    const block = program.tiling.owners[lane]
    setText(owner, `追踪 AIV ${block.id}`)
    for (const {tensor, name, value} of terms) {
      setText(name, `${tensor.id}[${lane}]`)
      const known = tensor.input || frame.present(slotKey('vector', tensor.id, block.id))
      setText(value, known ? String(tensor.values[lane]) : '—')
    }
  }
  function select(index) {
    lane = (index + program.count) % program.count
    for (const cell of cells) cell.classList.toggle('focus', Number(cell.dataset.lane) === lane)
    for (const b of blocks) b.classList.toggle('selected', Number(b.dataset.owner) === program.tiling.owners[lane].id)
    if (latest) update(latest)
  }
  select(initialLane)
  canvas.onclick = event => {
    const item = event.target.closest('.cell, .lane-index, .equation')
    if (item && !item.closest('.slot:not(.present)')) select(Number(item.dataset.lane))
  }
  return { update, lane: () => lane, shift: delta => select(lane + delta) }
}

export function createView(program, timeline, chooseStep, initialLane = program.focus) {
  const usage = participation(program)
  const { art, wires, layout, viewBox } = diagram(program, usage, timeline)
  const canvas = byId('flow')
  canvas.setAttribute('viewBox', viewBox)
  canvas.parentElement.dataset.cores = program.tiling.blockDim
  byId('drawing').innerHTML = art
  byId('operator').textContent = program.name
  byId('metadata').textContent = `${program.type} · ${program.count} 个元素`
  byId('flow-description').textContent = program.tiling.blocks
    .map(b => `AIV ${b.id} 起点 ${b.offset}、长度 ${b.length}`).join('。') +
    '。' + program.tensors.map(t => t.id + ' 为 ' + t.values.join('，')).join('。') +
    '。上下键切换追踪下标，左右键逐步查看，空格播放或暂停。'

  const trace = createTrace(canvas, program, initialLane)
  const strips = createSteps(timeline, chooseStep)
  const units = Array.from(canvas.querySelectorAll('[data-unit]'))
  const slots = Array.from(canvas.querySelectorAll('[data-slot]'))
  const assignments = Array.from(canvas.querySelectorAll('.allocation'))
  const gmSlots = slots.filter(slot => slot.dataset.slot.startsWith('gm/'))
  const compute = timeline.steps.find(step => step.phase === 'compute')
  const addStart = Math.max(...compute.paths.filter(p => p.to === 'vector').map(p => p.end))
  const resultStart = Math.min(...compute.paths.filter(p => p.from === 'vector').map(p => p.begin))
  for (const item of canvas.querySelectorAll('[data-wire]')) {
    const wire = wires[Number(item.dataset.wire)]
    wire.item = item
    wire.packet = item.querySelector('.packet')
    wire.pieces = Array.from(item.querySelectorAll('.piece'), node => ({
      node, index: Number(node.dataset.lane),
    }))
  }
  const seek = byId('seek')
  seek.max = String(timeline.duration)
  const instruction = byId('instruction')
  const caption = byId('caption')
  const toggle = byId('toggle')
  let lastState = ''
  let lastTransition = ''
  let lastAllocation = null
  let inFlight = []

  function draw(time, overview, playing) {
    const frame = timeline.at(overview ? timeline.duration : time)
    const { step } = frame
    const finished = !overview && time >= timeline.duration
    const stateKey = [overview, playing, step.index, finished, time === 0].join('/')
    if (stateKey !== lastState) {
      lastState = stateKey
      document.body.classList.toggle('playing', playing)
      canvas.classList.toggle('overview', overview)
      const action = playing ? '暂停' : finished ? '重新播放' : overview ? '播放全程' : '播放'
      toggle.title = `${action} · 空格`
      toggle.setAttribute('aria-label', action)
      byId('prev').disabled = overview || time === 0
      byId('next').disabled = finished
      for (const { step: s, button } of strips) {
        if (!overview && s === step) button.setAttribute('aria-current', 'step')
        else button.removeAttribute('aria-current')
      }
      const summary = '点击数值追踪数据，播放查看搬入、计算和写回'
      setText(instruction, overview ? program.expression : step.code)
      setText(caption, overview ? summary : finished ? '各核写回完成，Z 已按原下标存入 GM' : step.description)
      seek.setAttribute('aria-valuetext', overview ? '全流程总览' : finished ? '写回完成' : step.name)
    }
    seek.value = String(Math.round(time))
    const assigning = !overview && step.phase === 'split'
    const count = program.tiling.blockDim
    const allocation = assigning ? Math.floor(clamp((frame.fraction - .13) / .78) * count) : count
    if (allocation !== lastAllocation) {
      lastAllocation = allocation
      for (const tag of assignments) {
        const index = Number(tag.dataset.owner)
        tag.classList.toggle('allocating', index === allocation)
        tag.classList.toggle('waiting', index > allocation)
      }
      for (const slot of gmSlots) slot.classList.toggle('allocating', Number(slot.dataset.block) === allocation)
    }
    const arithmetic = clamp((time - addStart) / (resultStart - addStart))
    canvas.classList.toggle('summing', !overview && arithmetic > 0 && arithmetic < .5)
    canvas.classList.toggle('storing', !overview && arithmetic >= .5 && arithmetic < 1)
    for (const { step: s, fill } of strips) {
      const progress = clamp((time - s.begin) / s.duration)
      const transform = `scaleX(${progress})`
      if (fill.style.transform !== transform) fill.style.transform = transform
    }

    // Change only the affected attributes on a transfer boundary. Scrubbing
    // backwards uses the same snapshot as playing forward to that position.
    const transition = stateKey + step.paths.map(edge =>
      frame.time < edge.begin ? 'a' : frame.time >= edge.end ? 'c' : 'b').join('')
    if (transition !== lastTransition) {
      lastTransition = transition
      trace.update(frame)
      for (const slot of slots) {
        slot.classList.toggle('present', frame.present(slot.dataset.slot))
      }
      for (const unit of units) {
        const id = unit.dataset.unit
        const active = !overview && !finished && step.units.has(id)
        unit.classList.toggle('current', active)
        unit.classList.toggle('receiving', active && frame.moving.some(e => e.to === unit.dataset.node))
        unit.classList.toggle('computing', active && id === 'vector' &&
          step.phase === 'compute' && !frame.moving.length && frame.fraction < 1)
      }
      inFlight = []
      for (const wire of wires) {
        const { edge, item } = wire
        const moving = !overview && frame.moving.includes(edge)
        if (moving) inFlight.push(wire)
        item.classList.toggle('moving', moving)
        item.classList.toggle('finished', !overview && edge.step === step.index && time >= edge.end)
        item.classList.toggle('future', !overview && time < edge.end && !moving)
      }
    }
    const lane = trace.lane()
    const owner = program.tiling.owners[lane].id
    let focus = step.phase === 'split' || overview ? 0 : layout.cores[owner].local
    for (const {edge, pieces, packet, paths, position, groupPosition} of inFlight) {
      const ratio = clamp((time - edge.begin) / (edge.end - edge.begin))
      if (edge.tensor === 'control') {
        const point = position(ratio)
        packet.setAttribute('transform', `translate(${point})`)
        if (!edge.block || edge.block.id === owner) focus = point[1]
        continue
      }
      for (const { index, node } of pieces) {
        const point = groupPosition ? groupPosition(ratio, index) : paths.get(index)(ratio)
        node.setAttribute('transform', `translate(${point})`)
        if (index === lane) focus = point[1]
      }
    }
    if (finished) focus = layout.gmY(program.tensors.at(-1))
    return focus
  }
  return { draw, shift: trace.shift, lane: trace.lane, height: layout.height, activeBottom: layout.idleY - 10 }
}
