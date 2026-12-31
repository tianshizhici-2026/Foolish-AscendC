import {snapshot} from './execution.js'
import {address} from './provenance.js'
import {escape} from './svg.js'
import {sheet,number,read,vector,equation,hint,section,tint,note,equal,glossary as key} from './math-primitives.js'

const scatterKey=key(['r 目标行号','c 列号','i 输入行号','out 输出'],
  ['S 命中源项集合','∪ 并入一起比','∅ 0 命中（空集）'],
  ['index 目标行','src 源值','self 原值','max 取最大'])
export function scatter(plan,trace,{index,src,self,out},projection) {
  const cell=trace.cell,base=self?.cells.find(c=>c.offset===cell.offset)
  const final=snapshot(cell)
  if (!index || !src || !base || cell.bank!==out || !final?.args?.length) return
  const merges=cell.changes.filter(u=>u.event?.op==='max' && u.inputs.includes(cell))
  const atomic=merges.length>0
  const locals=merges.map(u=>u.args.find(r=>r.cell!==cell))
  if (locals.some(u=>!u?.event)) return
  // Use keyed reads, not every src in the window. A detail projection can
  // include a different column routed to the very same destination row.
  const rows=plan.events.map(e=>e.updates[0])
  const hits=rows.filter(u=>u.key && u.dest && trace.revisions.has(u))
  const sources=hits.map(u=>u.args.find(a=>a.args?.some(r=>r.cell.bank===src))?.args[0])
  if (sources.some(r=>!r)) return
  const baseReads=rows.filter(u=>u.inputs.includes(base))
  const scan=baseReads.some(u=>u.event.via.includes('dcache'))
  const sameStep=scan && read(rows,index).some(u=>u.event.step===baseReads[0].event.step)
  const local=rows.filter(u=>atomic || u.event.core===final.event.core &&
    (!sameStep || u.event.step===baseReads[0].event.step))
  const indices=read(local,index)
  const checks=local.filter(u=>['check','mask'].includes(u.event.op))
  const tests=hits.map(u=>u.parents.find(p=>p.event?.op==='mask')??u)
  const filter=tests.length?tests:checks.length?checks:indices
  const missed=!hits.length
  const include=projection?.plan.p.self??plan.dispatch.facts?.includeSelf??(!missed && trace.ids.has(base.uid))
  const total=projection?.selection.all.count??hits.length
  const reduce=missed?filter:hits
  const result=atomic?final.args[0]:hits.at(-1)??filter.at(-1)
  if (!filter.length || !result?.event) return
  const {piece,value,line,finish}=sheet(trace)
  const byRow=plan.dispatch.facts?.rank===1
  const idx=byRow?'index[i]':'index[i, c]'
  const set=hint('S','命中的源项集合')+equal+hint('{ ','花括号里的数构成一个集合')+hint(tint('cyan','src[i, c]'),'输入第 i 行、第 c 列的数')+
    hint(' | ','只保留符合右侧条件的数')+hint(tint('violet',idx),'输入行 i 指向的目标行号')+equal+hint('r','目标行号')+hint(' }','集合到这里结束')
  const loads=hits.flatMap(u=>u.args.filter(r=>r.args?.some(a=>a.cell.bank===src)))
  const selectors=hits.map(u=>u.selector).filter(r=>r?.event)
  const matches=[...new Set([...filter,...(missed?indices:selectors),...loads])]
  const init=atomic?rows.filter(u=>trace.revisions.has(u) &&
    (u.event.op==='fill' || u.dest===cell && u.at<merges[0].at)):[]
  const merged=atomic?rows.filter(u=>u.event.op==='copy' && u.inputs.includes(cell)):[]
  const staging=final.args[0]
  const writes=staging.event?.via[0]==='scalar' && staging.event.op==='copy'?[staging,final]:[final]
  const why=missed?'没有命中，保留这个位置的原值。':include?
    '原始底值也参与比较，取这些数中最大的一个。':'首次命中替换底值，后续只保留较大的数。'
  const write=piece('out','gold','out[r, c]',writes,'把最终值写回第 r 行、第 c 列的 GM 输出格。')
  const original=piece('self','slate','self[r, c]',baseReads,include?'读取原始底值，让它也参与取最大值。':'未命中时保留第 r 行、第 c 列的原值。')
  const max=include?
    piece('max','mint','max(',atomic?result:reduce,'max 表示取最大值。'+why)+
    piece('set','mint','S',reduce,'把同列、同行号的命中项放在一起比较。')+hint(' ∪ { ','把原值并入集合，一起取最大值')+
    original+hint(' } )','取并集中的最大值'):
    piece('max','mint','max(S)',reduce,'从命中源项集合 S 里取最大值。'+why)
  const route=atomic?'<div class="math-route">'+
    piece('local','mint','各核先算局部 max',missed?locals:hits,'每个核只比较自己的源项，未命中的核保留负无穷。')+hint(' → ','接着执行下一步')+
    piece('merge','gold','GM 原子 max 合并',merges,'各核依次与同一 GM 位置的值取最大值。')+hint(' → ','接着执行下一步')+
    piece('finish','slate','收尾写回',[...merged,result,final],why,result)+'</div>':''
  const prepare=init.length?piece('init','slate','初值',init,'各核的局部最大值和 GM 输出先设为极小值。'):''
  const rules=scatterKey+section('① 按 index 筛出目标行 r 的源项'+prepare,
    equation(piece('match','mint',set,matches,'只取行号等于 r 的源项，列 c 保持不变。',filter.at(-1)))+
    (byRow?note('整行共用 index[i]，列 c 保持不变。'):''))+
    section('② 取最大值',equation(write+equal+max)+
      (!include?note('若 S 为空则保留 '+original):'')+route)

  const initial=number(snapshot(base,0))
  const terms=sources.map((r,i)=>value(tests[i],number(r)))
  const sourceRows=sources.map((r,i)=>value(tests[i],r.cell.coordinate.split(',')[0]))
  const matched=missed?value(filter.at(-1),'S = ∅（0 命中）',filter):'源行 '+sourceRows.join(', ')+hint(' → ','接着执行下一步')+vector(terms)
  const partial=atomic?line('各核局部 max',locals.map(u=>'核 '+u.event.core.number+' '+value(u)).join('，'),locals,'各核分别取最大值')+
    line('原子合并结果',value(merges.at(-1),number(merges.at(-1)),merges),merges,'各核的结果依次并入 GM'):''
  const comparison=missed?'保留 self = '+value(result,initial):
    'max('+[...terms,...(include?[initial]:[])].join(', ')+') = '+value(result)
  const work=line(tint('slate',escape(address(base))),'= '+initial,baseReads,'目标位置的原始值',base)+
    line('命中源项',matched,matches,'满足行号条件的源项，∅ 表示没有命中')+(total>hits.length?note(`共命中 ${total} 项，展开 ${hits.length} 项，包含最大值`):'')+
    partial+line('最终比较',comparison,[...reduce,result],why)+line(tint('gold',escape(address(cell))),'= '+value(final),writes,'写回目标位置')
  return finish(rules,work,undefined,`${address(cell)} 命中 ${total} 项。${why} 最终写回 ${number(final)}。`)
}

export function scatterBadge(u) {
  const {dest,event:{op}}=u
  const store=dest?.bank.space==='gm'
  if (op==='fill' || store && u.args[0]?.event?.op==='fill') return '⓪ 初值'
  if (op==='copy' && !u.key && u.inputs[0]?.bank.space==='scalar') return '④ 暂存'
  if (store) return op==='max'?'③ 原子合并':'④ 写回'
  return u.key || op==='max'?'② 取 max':'① 筛选 S'
}
