import { lowest } from './copy.js'
import { hardware } from './architecture.js'
import { gridProfile } from './grid.js'
import { commandSequence, dispatchFor } from './dispatch.js'

export const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(v, max))
export const range = n => Array.from({ length: n }, (_, i) => i)
export const format = v => v == null ? '·' : v === -Infinity ? '−∞' :
  v === Infinity ? '+∞' : Object.is(v, -0) ? '−0' : String(v)
export const displayed = rev => {
  const v=rev?.value
  if (rev?.cell?.bank.decimals!=null && Number.isFinite(v)) {
    if (v===lowest) return rev.cell.bank.key==='logsumexp'?'-∞(空)':'极小值'
    return String(+v.toFixed(rev.cell.bank.decimals))
  }
  return format(v)
}
const constants = new Map([['-inf', -Infinity], ['+inf', Infinity], ['nan', NaN], ['-0', -0]])
const arithmetic = new Map([
  ['copy', a => a[0]], ['+', a => a.reduce((x,y) => x+y)], ['−', a => a[0]-a[1]],
  ['×', a => a.reduce((x,y) => x*y)], ['÷', a => a[0]/a[1]],
  ['max', a => a.reduce((x,y) => Number.isNaN(y) || y > x ? y : x)],
  ['min', a => a.reduce((x,y) => Number.isNaN(y) || y < x ? y : x)],
  ['=', a => Number(a[0] === a[1])],
])
const colors = ['cyan', 'violet', 'slate', 'gold', 'mint', 'rose']
function check(ok, message) { if (!ok) throw Error(message) }
function literal(x) {
  if (constants.has(x)) return constants.get(x)
  check(typeof x === 'number' && Number.isFinite(x), '数值必须是数字或约定的特殊值')
  return x
}
function word(x, max = 72) {
  check(typeof x === 'string' && x.length > 0 && x.length <= max, '文本缺失或过长')
  return x
}
function list(items, max, min = 1) {
  check(Array.isArray(items) && items.length >= min && items.length <= max, `记录数组长度应在 ${min} 到 ${max} 之间`)
  return items
}
export function inspectRecord(doc) {
  check(doc?.schema === 'ascendc-flow/1', '需要 ascendc-flow/1 格式的 JSON 记录')
  word(doc.name, 40)
  if (doc.selector) word(doc.selector,12)
  if (doc.sampleLabel) word(doc.sampleLabel,12)
  list(doc.runs, 16).forEach(run => {
    word(run.label, 32)
    if (run.windows) {
      check(doc.samples && run.windows.length===doc.samples.length, '各路径的投影数应与样例数一致')
      list(run.windows,24)
    }
  })
  if (doc.samples) {
    list(doc.samples, 24).forEach(sample => word(sample.label, 28))
    check(Number.isInteger(doc.defaultSample ?? 0) && doc.samples[doc.defaultSample ?? 0], '默认样例不存在')
  }
  check(Number.isInteger(doc.default ?? 0) && doc.runs[doc.default ?? 0], '默认路径不存在')
  return doc
}

// A bank describes a finite window on a tensor. Physical offsets and logical
// labels come from the trace; the renderer never infers them from screen order.
function makeBank(raw, owner, id) {
  const n = raw.values?.length ?? raw.size
  check(Number.isInteger(n) && n >= 1 && n <= 8, '每组展示 1 到 8 个位置，请先投影大张量')
  check(/^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(word(raw.id)), '缓冲区标识无效')
  const space = owner == null ? 'gm' : (raw.space ?? 'ub')
  check(hardware.has(space) && (owner == null || space !== 'gm'), '未知的存储组件')
  if (raw.values) list(raw.values, 8)
  if (raw.indices) list(raw.indices, n, n)
  if (raw.offsets) list(raw.offsets, n, n)
  if (raw.coordinates) list(raw.coordinates,n,n)
  const bank = {
    id, key: raw.id, role:raw.role, caption:raw.caption?word(raw.caption,18):null, name: word(raw.name || raw.id, 18), space, owner,
    detail: raw.detail ? word(raw.detail, 50) : '',
    color: colors.includes(raw.color) ? raw.color : colors[id % colors.length],
    output: !!raw.output, size: n,
  }
  bank.cells = range(n).map(i => {
    const index = word(String(raw.indices?.[i] ?? i), 16)
    const offset = raw.offsets?.[i] ?? i
    check(Number.isSafeInteger(offset) && offset >= 0, '非法元素偏移')
    const coordinate=raw.coordinates ? word(raw.coordinates[i],28) : index
    const cell = { i, bank, index, coordinate, offset, uid: id + ':' + i, changes: [] }
    if (raw.values) cell.changes.push({ at: 0, value: literal(raw.values[i]), cell, parents: [] })
    return cell
  })
  return bank
}
export function snapshot(cell, time = Infinity) {
  for (let k = cell.changes.length - 1; k >= 0; k--) {
    if (cell.changes[k].at <= time) return cell.changes[k]
  }
  return null
}

// First resolve all reads and validate overlapping writes at the recorded
// instruction boundaries. A later overwrite cannot change an earlier read.
function apply(event, row, resolve) {
  const inputs = list(row.read || [], 8, 0).map(resolve)
  const key = row.key ? resolve(row.key) : null
  const dest = row.to ? resolve(row.to) : null
  const get = cell => {
    const version = snapshot(cell, event.begin)
    check(version, `${cell.bank.key}:${cell.i} 尚未写入`)
    return version
  }
  const args = inputs.map(get)
  const selector = key && get(key)
  const controls = list(row.controls || [],8,0).map(resolve)
  const parents = [...args, ...controls.map(get)]
  if (selector) parents.push(selector)
  const previous = dest && snapshot(dest, event.end)
  const update = { event, inputs, key, dest, previous, parents, selector, controls, args, at: event.end }
  if (!dest) {
    check(parents.length, '只读事件需要读取位置')
    return update
  }
  check(!previous || previous.at<=event.begin, `${row.to} 存在重叠写入，请展开成有序事件`)
  const fn = arithmetic.get(event.op)
  if (row.value !== undefined) update.value = literal(row.value)
  else {
    check(fn && args.length, `${event.op} 缺少实测值或输入`)
    if (event.op==='copy') check(args.length===1, '搬运需要一个输入')
    if (['−','÷','='].includes(event.op)) check(args.length===2, '此操作需要两个输入')
    update.value = fn(args.map(a => a.value))
    check(typeof update.value === 'number', '操作数数量错误')
  }
  update.cell = dest
  dest.changes.push(update)
  return update
}

// Give each displayed number its own trip inside the recorded instruction.
// The next number leaves after a quarter of the preceding trip. This is a
// visual pacing rule, not a measurement of instruction or memory latency.
// Finalize timestamps only AFTER resolving every dependency at batch scope.
function playbackEvents(batches) {
  const events=[]
  for (const {id,begin,end,rows,updates,...instruction} of batches) {
    const count=updates.length
    const batch={id,begin,end,count}
    const gap=(end-begin)/(count+3)
    for (const [index,u] of updates.entries()) {
      const event={
        ...instruction, id:events.length, batch, index,
        begin:begin+gap*index, end:index===count-1 ? end : begin+gap*(index+4),
        rows:[rows[index]], updates:[u],
      }
      u.event=event
      u.at=event.end
      events.push(event)
    }
  }
  return events.sort((a,b)=>a.end-b.end || a.id-b.id)
}

export function compile(record, runIndex = record.default ?? 0, sample = record.defaultSample ?? 0) {
  const base = inspectRecord(record).runs[runIndex]
  check(base, '不存在的执行路径')
  check(!record.samples || (Number.isInteger(sample) && record.samples[sample]), '不存在的样例')
  const run = { ...base, ...base.windows?.[sample] }
  const banks = []
  const register = (raw, owner) => {
    const b = makeBank(raw, owner, banks.length)
    check(!banks.some(a => a.key === b.key && (a.owner === owner || a.owner == null)), '缓冲区重名')
    if (Number.isInteger(run.decimals) && run.decimals>=0 && run.decimals<=8) b.decimals=run.decimals
    banks.push(b)
    return b
  }
  const global = list(run.tensors || record.samples?.[sample]?.tensors || record.tensors, 8).map(b => register(b, null))
  const output = global.find(b => b.output)
  check(output, '请标明输出张量')
  const cores = list(run.cores, 3).map((c,id) => ({
    id, dynamic:!!run.dynamic, primary:run.primary, number:c.number??id, note: word(c.note, 35), banks: list(c.banks, 8).map(b => register(b,id)),
  }))
  for (const core of cores) {
    check(Number.isInteger(core.number) && core.number>=0 && core.number<=999,'显示核号应为 0 至 999 的整数')
    for (const bank of core.banks) bank.coreNumber=core.number
  }
  check(new Set(cores.map(c=>c.number)).size===cores.length,'显示核号重复')
  let elapsed = 0, total = 0
  const active = new Set(['host','pcie','ts','aiv','icache','scalar','queue','gm'])
  const batches = []
  const steps = list(run.steps, 10).map((s,index) => {
    check(Number.isInteger(s.ms) && s.ms >= 100 && s.ms <= 60000, '阶段时长无效')
    const begin = elapsed
    elapsed += s.ms
    const step = { index, begin, finish: elapsed, duration: s.ms, name: word(s.name, 14),
      code: word(s.code, 82), description: word(s.note, 110), barrier: s.barrier ? word(s.barrier, 32) : '' }
    for (const item of list(s.events || [], 180, 0)) {
      const core = cores[item.core]
      check(Number.isInteger(item.core) && core, '引用了不存在的逻辑核')
      const [a,b] = list(item.time ?? [0,100], 2, 2)
      check(Number.isFinite(a) && Number.isFinite(b) && 0 <= a && a < b && b <= 100, '事件时间应在阶段的 0–100 范围内')
      const via = list(item.via, 12)
      for (const unit of via) {
        check(hardware.has(unit), `未知组件 ${String(unit)}`)
        active.add(unit)
      }
      const rows = list(item.rows, 128)
      total += rows.length
      check(total <= 2048, '请将记录投影到 2048 次以内的读写')
      batches.push({ id: batches.length, step, core, via, op: word(item.op, 20), rows,
        begin: begin + s.ms * a / 100, end: begin + s.ms * b / 100,
        note: item.note ? word(item.note,100) : '', code: item.code ? word(item.code,82) : '' })
    }
    return step
  })
  batches.sort((a,b) => a.end - b.end || a.id - b.id)
  for (const event of batches) {
    const resolve = ref => {
      const [key, index,rest] = word(ref, 32).split(':')
      const bank = [...global, ...event.core.banks].find(b => b.key === key)
      check(rest==null && bank && /^\d+$/.test(index) && bank.cells[+index], `无效的地址 ${ref}`)
      active.add(bank.space)
      return bank.cells[+index]
    }
    event.updates = event.rows.map(row => apply(event, row, resolve))
  }
  const events=playbackEvents(batches)
  const targets = global.filter(b => b.output).flatMap(b => b.cells)
  check(targets.every(c => snapshot(c)), '部分输出在回放结束时仍然未定义')
  const focus = record.focus ?? 0
  check(Number.isInteger(focus) && targets[focus], '追踪位置越界')
  const route = run.dispatch ? null : list(run.host,3,3).map(pair=>list(pair,2,2).map(s=>word(s,36)))
  const dispatch=dispatchFor(record,run,route,cores.length,sample)
  const commands=commandSequence(dispatch,steps,Math.min(elapsed,...events.map(e=>e.step.begin)))
  const sources = list(run.sources || [],16,0).map(s=>word(s,180))
  for (const core of cores) {
    core.events = events.filter(e => e.core === core)
    core.units = new Set(core.events.flatMap(e => e.via))
    core.units.add('scalar')
  }
  // Keep the physical AIV number even when a trace contains empty lanes.
  const workers=cores.filter(core=>core.events.length)
  workers.forEach((core,id)=>{
    core.id=id
    for (const bank of core.banks) bank.owner=id
  })
  function at(time) {
    const t = clamp(time,0,elapsed)
    const step = steps.find(s => t <= s.finish) ?? steps.at(-1)
    return { time: t, step, fraction: (t-step.begin)/step.duration,
      moving: events.filter(e => e.step === step && e.begin <= t && e.end > t) }
  }
  return { name: record.name, label: word(run.label,32), meta: word(run.meta, 48), route, sources,
    hint: word(run.hint, 110), expression: word(run.expression, 78),
    banks, global, cores:workers, targets, steps, duration: elapsed, at, events, active, focus,
    grid:gridProfile(record),dispatch,commands }
}

export function lineage(target) {
  const revisions = new Set(), ids = new Set()
  const queue = [snapshot(target)]
  while (queue.length) {
    const rev = queue.pop()
    if (!rev || revisions.has(rev)) continue
    revisions.add(rev)
    if (rev.cell) ids.add(rev.cell.uid)
    queue.push(...rev.parents)
  }
  return { revisions, ids }
}
