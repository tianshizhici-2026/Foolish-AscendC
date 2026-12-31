import { displayed, format, lineage, snapshot } from './execution.js'

export const sourceAddress = cell => `${cell.bank.name}[${cell.coordinate??cell.index}]`
const localNames=new Map([['acc','累加'],['mask','命中'],['xLocal','X'],['yLocal','Y'],['zLocal','Z']])
export const slotLabel=cell=>cell.label
export function address(cell) {
  const {name,owner}=cell.bank
  if (owner==null) return sourceAddress(cell)
  const index=cell.coordinate??cell.index
  if (slotLabel(cell)) return slotLabel(cell)
  return `${localNames.get(name)??name}[${index}]`
}
const neutral = new Map([['max',-Infinity],['min',Infinity],['+',0],['×',1]])
const infix = new Set(['+', '−', '×', '÷', '='])

export function dotProduct(terms) {
  const factor=x=>x.startsWith('-')?'('+x+')':x
  return terms.map((x,i)=>i%2?'':i===terms.length-1?factor(x):factor(x)+'×'+factor(terms[i+1])).filter(Boolean).join(' + ')
}

function join(op, terms) {
  if (op==='expDiff') return 'exp('+terms.join(' − ')+')'
  if (op==='mmad') return dotProduct(terms)
  if (op === 'copy') return terms[0]
  if (infix.has(op)) return terms.join(` ${op} `)
  return `${op}(${terms.join(', ')})`
}

// Collapse only chains of copies and the same associative primitive. Keep
// mixed calculations as intermediate values, and never treat a key as data.
export function formula(rev) {
  if (!rev) return '—'
  const result = displayed(rev)
  while (rev.event?.op === 'copy' && rev.args.length === 1 && Object.is(rev.value, rev.args[0].value)) rev = rev.args[0]
  if (!rev.event) return `${address(rev.cell)} → ${result}`
  const op = rev.event.op
  if (!rev.args.length) return result
  const terms = [], pending = [...rev.args].reverse()
  let work = 0
  while (pending.length && ++work <= 256 && terms.length <= 8) {
    const r = pending.pop()
    if (r.event?.op === 'copy' && r.args.length === 1 && Object.is(r.value,r.args[0].value)) {
      pending.push(r.args[0])
    } else if (neutral.has(op) && r.event?.op === op && r.args.length) {
      for (let k=r.args.length-1; k>=0; k--) pending.push(r.args[k])
    } else if (!(neutral.has(op) && r.event?.op === 'fill' && Object.is(r.value,neutral.get(op)))) {
      terms.push(displayed(r))
    }
  }
  if (!terms.length) return result
  if (pending.length || terms.length>8) terms.splice(5,Infinity,'…')
  return `${join(op,terms)} = ${result}`
}

export function describe(update) {
  const { dest, event, key, selector, args, value } = update
  const target = dest ? address(dest) : ''
  const expression = args.length ? join(event.op,args.map(r=>displayed(r))) : displayed(update)
  const prefix = key ? `${address(key)} = ${displayed(selector)}  →  ` : ''
  if (!dest) return prefix + (event.note || expression)
  const outcome = !args.length || event.op==='copy' ? '' : ` = ${displayed(update)}`
  return `${prefix}${target} ← ${expression}${outcome}`
}

export function traceTarget(cell) {
  const trace = lineage(cell)
  const owners = new Set()
  for (const rev of trace.revisions) {
    if (rev.event) owners.add(rev.event.core.id)
  }
  return { ...trace, cell, owners, equation:formula(snapshot(cell)) }
}

// Show a summary of a shared write at the GM port. This discovers the
// contributing cores from the actual writes to the selected address.
export function mergeSummary(trace, time) {
  const writes = []
  for (const rev of trace.cell.changes) {
    if (rev.at>time || !trace.revisions.has(rev) || !rev.inputs?.includes(trace.cell)) continue
    const local = rev.args.find(r=>r.cell.bank.owner!=null)
    if (local) writes.push({ core:rev.event.core.number, value:local.value, op:rev.event.op, rev })
  }
  if (!writes.length || writes.length > 3) return ''
  const last = writes.at(-1)
  if (!writes.every(w=>w.op===last.op)) return ''
  const terms = writes.map(w=>`核${w.core}·${format(w.value)}`)
  const final = snapshot(trace.cell,time)
  const suffix = final && !Object.is(final.value,last.rev.value) ? ` → ${format(final.value)}` : ''
  return `${join(last.op,terms)} = ${format(last.rev.value)}${suffix}`
}
