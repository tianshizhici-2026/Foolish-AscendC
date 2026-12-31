import { hardware } from './architecture.js'
import { displayed } from './execution.js'
import { address, dotProduct } from './provenance.js'
import { operandAt, resultAt } from './motion.js'

// Describe one recorded write (or read-only decision). Both the diagram and
// the formula strip use the same revision, including pre-overwrite operands.
const symbols=new Map([['mmad','Σ×'],['dequant','×'],['cast','转型'],['gelu','GELU'],['erf','erf'],
  ['expDiff','eᵃ⁻ᵇ'],['exp','eˣ'],['scale','×'],['inc','+1'],['poly','P'],['clamp','限幅']])
const verbs = new Map([
  ['mmad','矩阵乘加'],['dequant','反量化'],['cast','转精度'],['gelu','激活'],['erf','误差函数'],
  ['scale','乘系数'],['inc','加一'],['poly','多项式'],['clamp','限幅'],
  ['expDiff','差取指数'],['exp','求指数'], ['ln','自然对数'], ['+', '相加'], ['−', '相减'], ['×', '相乘'], ['÷', '相除'], ['=', '判等'],
  ['max', '取最大值'], ['min', '取最小值'], ['mask', '筛选'], ['fill', '填充'],
])
const infix = new Set(['+', '−', '×', '÷', '='])
const operator=op=>op==='dequant' || op==='scale'?'×':op==='inc'?'+':op
const unitName = id => hardware.get(id)?.label ?? id
const space = cell => unitName(cell.bank.space)
const same = (a,b) => Object.is(a?.value,b?.value)

export function symbolFor(u) {
  if (!u.dest) return '?'
  if (u.event.op==='copy') return '←'
  if (u.event.op==='fill' || u.event.op==='mask') return verbs.get(u.event.op)
  return symbols.get(u.event.op)??u.event.op
}

function action(u) {
  if (u.receiver) return '片上直通'
  if (!u.dest) return '检查'
  if (u.event.op!=='copy') return verbs.get(u.event.op) ?? u.event.op
  const from = u.inputs[0]
  if (!from) return '赋值'
  if (from===u.dest && same(u.previous,u)) return '保留'
  if (u.dest.bank.space==='gm' && from.bank.space!=='gm') return '写回'
  if (from.bank.space==='gm' && u.dest.bank.space!=='gm') return '搬入'
  if (u.key || u.previous) return u.previous ? '替换' : '写入'
  return '复制'
}

function processor(u) {
  const via = u.event.via
  if (u.dest?.bank.space==='gm' && u.inputs.includes(u.dest)) return 'GM'
  const transport = via.find(id=>hardware.get(id)?.role==='transfer')
  const compute = via.find(id=>hardware.get(id)?.role==='compute' || id==='scalar')
  return unitName(transport ?? compute ?? via.at(-1))
}

function compact(u) {
  const {event:{op},args,value,dest,previous} = u
  const values = args.map(a=>displayed(a)), result = displayed(u)
  if (!dest) return [displayed(u.selector ?? u.parents[0]),'不写入'].join(' · ')
  if (op==='fill' || !args.length) return `${space(dest)} ← ${result}`
  if (op==='copy') {
    const from = args[0].cell
    if (from===dest && same(previous,u)) return result
    if (from.bank.space!==dest.bank.space && !u.key)
      return `${space(from)}→${space(dest)} · ${result}`
    if (previous) return `${displayed(previous)} → ${result}`
    return `${values[0]} → ${space(dest)}`
  }
  if (op==='expDiff') return 'exp('+values.join('−')+')='+result
  if (op==='mask') return `${values.join(',')} → ${result}`
  if (op==='Muls' && args.length===2 && u.event.scalar===1/args[1].value) return values[0]+' ÷ '+values[1]+' = '+result
  if (op==='Axpy' && args.length>=3) {
    const scale=values.length===4?'('+values[2]+' + '+values[3]+')':values[2]
    return values[0]+' − '+values[1]+' × '+scale+' = '+result
  }
  const sign=operator(op)
  if (u.event.scalar!=null) values.push(String(u.event.scalar))
  const eq = op==='mmad'?dotProduct(values):infix.has(sign) ? values.join(sign) : `${op}(${values.join(',')})`
  return `${eq}${op==='='?'→':'='}${result}`
}

// Tokens preserve addresses and revisions, not just their string values.
// Index and predicate reads select the destination and never enter the math.
function terms(u) {
  const {event:{op},args,selector,dest,controls} = u
  const tokens=[]
  const mark = (text,kind='sign') => tokens.push({text,kind})
  const value = (rev,kind='input') => tokens.push({
    name:address(rev.cell),text:displayed(rev),rev,kind,
  })
  if (selector) value(selector,'key')
  controls.forEach((_,i)=>value(u.parents[args.length+i],'guard'))
  if (selector || controls.length) mark('→','arrow')
  if (op==='fill' && !args.length && dest) {
    mark(displayed(u),'literal')
  } else if (op==='expDiff' && args.length===2) {
    mark('exp(')
    value(args[0])
    mark('−')
    value(args[1])
    mark(')')
  } else if (op==='Axpy' && args.length>=3) {
    value(args[0])
    mark('−')
    value(args[1])
    mark('×')
    if (args[3]) mark('(')
    value(args[2])
    if (args[3]) { mark('+');value(args[3]);mark(')') }
  } else if (op==='Muls' && args.length===2 && u.event.scalar===1/args[1].value) {
    value(args[0])
    mark('÷')
    value(args[1])
  } else if (args.length) {
    const sign=operator(op)
    const call = op!=='mmad' && !infix.has(sign) && op!=='copy' && op!=='mask' && dest
    if (call) mark(op+'(')
    args.forEach((rev,i)=>{
      if (i) mark(op==='mmad'?(i%2?'×':'+'):infix.has(sign) ? sign : ',')
      value(rev)
    })
    if (u.event.scalar!=null) {
      mark(call?',':sign)
      mark(String(u.event.scalar),'literal')
    }
    if (call) mark(')')
  }
  if (!dest) {
    if (args.length) mark('→','arrow')
    mark('只读，不写入','decision')
  } else {
    if (args.length || op==='fill') {
      const arrow=['copy','fill','mask','='].includes(op)
      mark(arrow?'→':'=',arrow?'arrow':'sign')
    }
    value(u,'result')
  }
  return tokens
}

export function operation(u) {
  const {core,op,via} = u.event
  const label=action(u), short=compact(u), tokens=terms(u)
  const effect = !u.dest ? '' : op==='mask' && [0,1].includes(u.value) ? (u.value?'通过':'过滤') :
    !u.previous ? '' : same(u.previous,u) ? `保留 ${displayed(u)}` :
    `${displayed(u.previous)} → ${displayed(u)}`
  const detail = tokens.map(t=>t.rev ? `${t.name} ${t.text}` : t.text).join(' ')
  const title=`${core.label} · ${via.map(unitName).join(' → ')} · ${label}  ${detail}`
  return {u,core:core.id,unit:processor(u),symbol:symbolFor(u),label,short,tokens,effect,title}
}

// A parallel event can cover many cells. Prefer the exact clicked row, then
// a dependency of the tracked output, then a representative active lane.
// At stage boundaries keep a completed operation visible until the next one.
function best(rows,trace,pin,executing) {
  if (pin && rows.includes(pin)) return pin
  const computing=rows.filter(u=>executing.has(u))
  if (computing.length) rows=computing
  return rows.find(u=>trace.revisions.has(u)) ??
    rows.find(u=>u.dest===trace.cell) ??
    rows.find(u=>trace.owners.has(u.event.core.id)) ?? rows[0]
}

function phaseOf(scene,frame,u) {
  if (!u) return 'idle'
  if (frame.overview) return 'example'
  const {time}=frame, {event}=u
  if (time>=event.end) return 'done'
  if (!u.dest) return 'check'
  if (scene.panelFor.has(u)) {
    if (time<operandAt(event)) return 'read'
    if (time>=resultAt(event)) return 'return'
    return event.op==='copy' || !u.args.length ? 'assign' : 'compute'
  }
  if (scene.mergeAt.has(u) && time>=scene.mergeAt.get(u)) return 'merge'
  return 'transfer'
}

export function operationState(scene,frame,trace,pin) {
  const {overview,command,step,time,moving,committed=[]}=frame
  // Track the actual operand revisions at the execution site. The UB copy,
  // a later overwrite and a routing index can share a value, but only the
  // operand in this panel is taking part in this calculation.
  const executing=new Set(), operands=new Map()
  for (const event of moving) for (const u of event.updates) {
    const phase=phaseOf(scene,frame,u)
    if (phase!=='compute' && phase!=='merge') continue
    executing.add(u)
    const panel=scene.panelFor.get(u)
    if (!operands.has(panel)) operands.set(panel,new Set())
    for (const rev of u.args) operands.get(panel).add(rev)
  }
  const byCore=scene.cores.map(core=>{
    if (core.idle || command) return null
    let rows
    if (overview) {
      const main = (core.calc?.parallel && core.calc.output.shape
        ? core.panels.filter(p=>p.edges[0].u.event.batch===core.calc.edges[0].u.event.batch).flatMap(p=>p.edges)
        : core.calc?.edges??[]).map(e=>e.u).reverse()
      const visible = main.filter(u=>trace.revisions.has(u))
      // A pass-through output may have no corresponding compute edge.
      rows = visible.length ? visible :
        core.events.slice().reverse().flatMap(e=>e.updates).filter(u=>trace.revisions.has(u))
      if (!rows.length) rows=main.length ? main : core.events.at(-1)?.updates ?? []
    } else if (moving.length || committed.length) {
      const landed=committed.filter(e=>e.core.id===core.id)
      const active=landed.length ? landed : moving.filter(e=>e.core.id===core.id)
      rows=active.flatMap(e=>e.updates)
    } else {
      rows=core.events.filter(e=>e.step===step && e.end<=time).reverse().flatMap(e=>e.updates)
    }
    const u=best(rows,trace,pin,executing)
    return u ? operation(u) : null
  })
  const options=byCore.filter(Boolean)
  // On a barrier two cores can report the same GM address. Prefer the most
  // recent contributing write, unless an explicit click selected an earlier one.
  if (!overview && !moving.length) options.sort((a,b)=>b.u.at-a.u.at)
  const arrived=options.filter(o=>committed.includes(o.u.event))
  const selected=best((arrived.length ? arrived : options).map(o=>o.u),trace,pin,executing)
  const current=options.find(o=>o.u===selected)
  return {byCore,current,phase:phaseOf(scene,frame,selected),executing,operands}
}
