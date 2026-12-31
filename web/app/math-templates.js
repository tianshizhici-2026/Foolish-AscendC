import {fusedMatmul,fusedBadge} from './math-fused-matmul.js'
import {scatterSimt,simtBadge} from './math-scatter-simt.js'
import {flashAttention,attentionBadge} from './math-flash-attention.js'
import {luFactor,luBadge} from './math-lu-factor.js'
import {luSolve,solveBadge} from './math-lu-solve.js'
import {snapshot} from './execution.js'
import {address} from './provenance.js'
import {escape} from './svg.js'
import {sheet,number,section,equation,tint,equal,glossary} from './math-primitives.js'
import {segment,segmentBadge} from './math-segment.js'
import {scatter,scatterBadge} from './math-scatter.js'
import {quantMatmul,quantBadge} from './math-quant.js'

function simple(plan,trace) {
  const {piece,value,line,finish}=sheet(trace)
  const result=snapshot(trace.cell)
  const rows=plan.events.map(e=>e.updates[0]).filter(u=>trace.revisions.has(u))
  const inputs=[...trace.revisions].filter(r=>!r.event && r.cell).sort((a,b)=>a.cell.bank.id-b.cell.bank.id)
  const math=rows.filter(u=>u.event.op!=='copy')
  const target=escape(address(trace.cell))
  // A custom flow need not have an arithmetic op, or even a write.
  const operations=math.length?math:rows.slice(-1)
  const path=operations.map((u,i)=>{
    const args=u.args.map(r=>escape(address(r.cell)))
    const op=escape(u.event.op)
    const expr=['+','−','×','÷','='].includes(op)?args.join(' '+op+' '):op+'('+args.join(', ')+')'
    return piece('op'+i,'mint',expr||op,u,'查看这一步的输入和结果。')
  })
  const rules=section('追踪当前位置',equation(
    piece('result',trace.cell.bank.color,target,result,'查看这个位置的最后一次写入。')+
    ' = '+(path.join(' → ')||'初值')))
  const known=inputs.map(r=>line(escape(address(r.cell)),'= '+number(r),rows.filter(u=>u.inputs.includes(r.cell)),'输入初值',r.cell)).join('')
  return finish(rules,known+line('结果',target+' = '+(result?.event?value(result):number(result)),rows,'追踪结果',trace.cell))
}

function elementwise(plan,trace) {
  const result=snapshot(trace.cell)
  const ops=[...trace.revisions].filter(r=>r.event && r.event.op!=='copy')
  if (!trace.cell.bank.output || ops.length!==1) return
  const [update]=ops, op=update.event.op
  const inputs=update.args
  if (!inputs.length || inputs.length>2) return
  const {piece,line,value,finish}=sheet(trace)
  const name=r=>escape(r.cell.bank.name)
  const loads=inputs.map(r=>{
    const copies=[]
    while (r.event?.op==='copy' && r.args.length===1) {
      copies.unshift(r)
      r=r.args[0]
    }
    return {r,steps:copies.length?copies:[update]}
  })
  const terms=loads.map(({r,steps})=>piece(r.cell.bank.name,r.cell.bank.color,name(r)+'[i]',steps,
    '读入 '+address(r.cell)+'，准备逐元素计算。'))
  const add=op==='+'
  const sign=piece(add?'add':'op','mint',escape(op),update,add?'向量单元只把相同位置的两个数相加。':'对同位置的输入执行 '+op)
  const combine=(symbol,args)=>args.length===2 && ['+','−','×','÷','='].includes(op)?
    args.join(' '+symbol+' '):symbol+'('+args.join(', ')+')'
  const rules=glossary(['i 元素位置下标',name(result)+'[i] 输出'],
    [loads.map(({r})=>name(r)+'[i]').join(', ')+' 同位置输入',add?'+ 相加，= 等于':escape(op)+' 逐元素运算'])+
    section(add?'对应位置相加':'逐元素计算',equation(
      piece(result.cell.bank.name,'gold',name(result)+'[i]',result,'把结果写回 GM 中相同的位置。')+equal+combine(sign,terms)))
  const known=loads.map(({r,steps})=>line(tint(r.cell.bank.color,escape(address(r.cell))),
    '= '+value(r,number(r),steps),steps,'读入同一位置的输入')).join('')
  const expr=combine(escape(op),inputs.map((r,i)=>i && r.value<0?'('+number(r)+')':number(r)))
  return finish(rules,known+line(tint('gold',escape(address(trace.cell))),
    '= '+expr+' = '+value(update,number(update),[update,result]),[update,result],'逐元素计算后写回'))
}

const templates=new Map(), families=new Map()
export function registerMathTemplate(id,builder,{names=[],badge}={}) {
  templates.set(id,{builder,badge})
  for (const name of names) families.set(name,id)
}
registerMathTemplate('flash-attention',flashAttention,{badge:attentionBadge})
registerMathTemplate('trace',simple)
registerMathTemplate('scatter-simt',scatterSimt,{badge:simtBadge})
registerMathTemplate('lu-factor',luFactor,{badge:luBadge})
registerMathTemplate('lu-solve',luSolve,{badge:solveBadge})
registerMathTemplate('elementwise',elementwise,{names:['Add'],badge:u=>
  u.dest?.bank.space==='gm'?'③ 写回':u.event.op==='copy'?'① 读入':u.event.op==='+'?'② X+Y':'② 计算'})
registerMathTemplate('scatter-reduce',scatter,{names:['ScatterReduce'],badge:scatterBadge})
registerMathTemplate('segment-softmax-aggregate',segment,{names:['SegmentSoftmaxAggregate'],badge:segmentBadge})
registerMathTemplate('quant-matmul-fused',quantMatmul,{names:['FusedQuantMatmul'],badge:quantBadge})
registerMathTemplate('fused-matmul',fusedMatmul,{badge:fusedBadge})

const template=plan=>templates.get(plan.mathTemplate??families.get(plan.name))
export function computation(plan,trace,projection) {
  const banks=Object.fromEntries(plan.global.map(b=>[b.name,b]))
  return template(plan)?.builder(plan,trace,banks,projection) ?? simple(plan,trace)
}

export function formulaBadge(plan,u) {
  if (!u) return ''
  return template(typeof plan==='string'?{name:plan}:plan)?.badge?.(u)??''
}
