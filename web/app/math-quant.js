import {snapshot,displayed} from './execution.js'
import {address} from './provenance.js'
import {escape} from './svg.js'
import {sheet,glossary,section,equation,note,sum,fraction,power,tint} from './math-primitives.js'

// Activation builders consume semantic event tags. No step numbers, buffer
// offsets or physical core numbers are part of the mathematical template.
const activations=new Map()
export function registerActivation(name,builder) {
  activations.set(name,builder)
}

// GELU variants share the sigmoid-like division. Other post-ops can
// supply their own expression and numeric rows without a denominator.
function geluFormula({part,tag,line,result,known},{numerator,symbols,rule,rows}) {
  if (!['u','exp','den','gelu'].every(tag)) return
  const z=tag('z'),gelu=tag('gelu'),den=tag('den')
  const expression=fraction(part('gelu',numerator,'mint'),
    '<span>'+part('den','1 +','mint')+' '+power(part('exp','e'),'u')+'</span>')
  rows+=
    line('指数',power('e',known(tag('u')))+' ≈ '+result(tag('exp')),tag('exp'),'以 e 为底求指数。')+
    line('分母','1 + '+known(tag('exp'))+' ≈ '+result(den),den,'给指数加一。')+
    line('GELU','GELU('+known(z)+') ≈ '+known(gelu.args[0])+' ÷ '+known(den)+' ≈ '+result(gelu),gelu,'除以分母。')
  return {symbols,rule,rows,expression}
}

registerActivation('GELU_TANH',ctx=>{
  const {math,part,work}=ctx
  const {alpha,beta}=math
  if (![alpha,beta].every(Number.isFinite)) return
  return geluFormula(ctx,{
    numerator:'z',
    symbols:['z² 平方','z³ 立方','u 指数的上标'],
    rule:equation(part('square','z²')+' → '+part('cube','z³'))+
      equation('u = '+part('u',String(alpha))+' ('+part('sum','z +')+part('beta',beta+' z³')+')'),
    rows:work('平方、立方',['square','cube'])+work('修正、相加',['beta','sum'])+work('上标 u',['u']),
  })
})

registerActivation('GELU_ERF',ctx=>{
  const {math,part,work}=ctx
  const {lower,upper,coeffs}=math
  if (![lower,upper].every(Number.isFinite) || !Array.isArray(coeffs) || !coeffs.every(Number.isFinite)) return
  return geluFormula(ctx,{
    numerator:'x',
    symbols:['x 限制下界','t 再限上界','P 多项式','u 指数的上标'],
    rule:equation(part('lower',`x = max(z, ${lower})`)+part('clip',`t = min(x, ${upper})`))+
      equation('u = '+part('poly','P')+'('+part('square','t²')+')'+part('u','×')+part('again','t'))+
      note('额外复用一块平方缓冲')+
      '<details class="math-note"><summary>P 的 7 个系数与计算顺序</summary>'+
      '从第一个数开始，每次先乘 t²，再加下一个数。'+
      coeffs.map((v,i)=>'<div>'+(i+1)+' · '+v+'</div>').join('')+'</details>',
    rows:work('限幅 x、t',['lower','clip'])+work('t²、P(t²)',['square','poly'])+work('再取 t、u',['again','u']),
  })
})

export function quantMatmul(plan,trace) {
  const final=snapshot(trace.cell)
  const math=plan.math,activation=activations.get(math?.activation)
  if (!activation || !trace.cell.bank.output) return
  const rows=plan.events.flatMap(e=>e.updates).filter(r=>trace.revisions.has(r))
  const byTag=new Map(rows.map(r=>[r.event.tag,r]))
  const q=rows.find(r=>r.event.op==='mmad')
  const workspace=rows.find(r=>r.dest?.bank.role==='workspace')
  const loads=rows.filter(r=>r.event.via.includes('mte2'))
  const l1=loads.filter(r=>r.dest.bank.space==='l1')
  const l0=rows.filter(r=>r.event.via.includes('mte1'))
  const ub=loads.filter(r=>r.dest.bank.space==='ub')
  if (!q || !workspace || !l1.length || !l0.length || !ub.length || !q.args.length || q.args.length%2 ||
      !byTag.has('cast') || !['deq','z'].every(k=>byTag.get(k)?.args.length===2)) return
  const {piece,line,value,finish}=sheet(trace)
  const tag=id=>byTag.get(id)
  const part=(id,text,tone='violet')=>piece(id,tone,text,tag(id),tag(id)?.event.note??'')
  const result=r=>value(r,displayed(r))
  const known=r=>value(r,displayed(r),[])
  function work(label,ids) {
    const steps=ids.map(tag).filter(Boolean)
    return line(label,steps.map(result).join(' → '),steps,steps.map(r=>r.event.code+' · '+r.event.note).join('\n'))
  }
  const act=activation({math,part,work,tag,piece,line,value,result,known})
  if (!act) return
  const deq=tag('deq'),z=tag('z'),cast=tag('cast')
  const dtype=trace.cell.bank.dtype==='BF16'?'BF16':'FP16'
  const index=escape(trace.cell.coordinate)
  const symbols=glossary(['i 行','j 列','k 配对位置','Σ 求和'],
    ['A 左矩阵 x1','B 右矩阵 x2','q 整数点积'],
    ['s₂ 列系数 x2Scale','s₁ 行系数 x1Scale','d 列缩放结果'],
    ['z 浮点输入','e 自然常数','out 最终结果',dtype+' 半精度'],act.symbols)
  const dot=section('① AIC · Cube 核算点积',
    equation(piece('q','mint','qᵢⱼ = '+sum('k','沿左矩阵的一行和右矩阵的一列逐对相乘再相加'),q,'把对应位置的乘积加起来，写入 L0C。')+
      piece('left','cyan','Aᵢₖ',l0.filter(r=>r.dest.bank.space==='l0a'),'取左矩阵第 i 行。')+' × '+
      piece('right','violet','Bₖⱼ',l0.filter(r=>r.dest.bank.space==='l0b'),'取右矩阵第 j 列。'))+
    '<div class="math-route">'+piece('l1','slate','搬入 L1',l1,'MTE2 搬入两个矩阵。')+' → '+
    piece('ws','mint','经 GM Workspace 中转',workspace,'FixPipe 写入 mmOut，发出 C→V 信号。')+' → '+
    piece('ub','cyan','读入 UB',ub,'等 C→V 信号后读取整数结果和缩放系数。',ub[0])+'</div>')
  const scale=section('② AIV · Vector 核还原浮点数',
    equation(part('deq','d = qᵢⱼ × s₂[j]','mint')+' → '+part('z','z = d ×','cyan')+part('broadcast','s₁[i]','cyan')))
  const activationRule=section('③ AIV · '+escape(math.activation),
    act.rule+equation(piece('out','gold','outᵢⱼ',final,'MTE3 将 '+dtype+' 结果写回 GM。')+
      ' = '+part('cast',dtype,'gold')+' ('+
      act.expression+')'))
  const terms=q.args.map((a,i)=>(i?(i%2?' × ':' + '):'')+(a.value<0?'('+known(a)+')':known(a))).join('')
  const times=(label,r)=>line(label,known(r.args[0])+' × '+known(r.args[1])+' = '+result(r),r,r.event.note)
  const draft=line('q['+index+']','K = '+q.args.length/2+'<br>'+terms+' = '+result(q),q,'取一行、一列，做整数点积。')+
    times('乘列系数',deq)+line('行广播','s₁[i] = '+result(tag('broadcast')),tag('broadcast'),'将行系数复制到各列。')+times('乘行系数',z)+act.rows+
    line(tint('gold',dtype),value(cast,String(cast.value))+' → '+result(final),[cast,final],'左边是舍入后的精确值，右边是 GM 简写。')+
    note('按源码模拟 FP32，格内最多显示三位小数。临时矩阵原地复用，点各行可回看当时的值。')
  return finish(symbols+dot+scale+activationRule,draft,'手算 '+address(trace.cell),
    `整数点积 ${displayed(q)}，按列、行缩放后得到 ${displayed(z)}。经 ${math.activation} 和 ${dtype} 舍入，${address(trace.cell)} ≈ ${displayed(final)}。`)
}

export function quantBadge({event,dest}) {
  if (dest?.bank.role==='workspace') return '① 中转'
  if (dest?.bank.output) return '③ 写回'
  if (event.core.kind==='aic') return event.op==='mmad'?'① 点积':event.via.includes('mte1')?'① 装载':'① 搬入'
  if (event.tag==='broadcast') return '② 广播'
  if (event.op==='copy') return '② 读入'
  return {deq:'② 乘列',z:'② 乘行',lower:'③ 下界',clip:'③ 上界',again:'③ 取 t',
    square:'③ 平方',cube:'③ 立方',beta:'③ 修正',sum:'③ 加回',poly:'③ 多项式',
    u:'③ 上标',exp:'③ 指数',den:'③ 分母',gelu:'③ 相除',cast:'③ 转精度'}[event.tag]??'③ 激活'
}
