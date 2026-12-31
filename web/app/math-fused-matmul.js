import {snapshot,displayed} from './execution.js'
import {address} from './provenance.js'
import {escape} from './svg.js'
import {sheet,glossary,section,equation,note,sum,fraction,power} from './math-primitives.js'

const labels={
  scale:'缩放',erf:'误差函数',plus:'加一',half:'取一半',square:'平方',cube:'立方',
  beta:'修正量',sum:'加回 z',u:'上标 u',exp:'指数',den:'分母',gelu:'GELU'
}

export function fusedBadge(u) {
  if (u.dest?.bank.output) return '④ 写回'
  if (u.receiver) return '② 直通'
  if (u.event.core.kind==='aic') return u.event.op==='mmad'?'① 乘加':'① 装载'
  return u.event.tag==='cast'?'④ 舍入':'③ '+(labels[u.event.tag]??'激活')
}

export function fusedMatmul(plan,trace) {
  if (!trace.cell.bank.output) return
  const final=snapshot(trace.cell)
  const rows=plan.events.flatMap(e=>e.updates).filter(r=>trace.revisions.has(r))
  const tags=new Map(rows.map(r=>[r.event.tag,r]))
  const z=tags.get('z'),direct=rows.find(r=>r.receiver),cast=tags.get('cast')
  const {activation,stageNum,alpha,beta}=plan.math??{}
  const erf=activation==='GELU_ERF'
  const order=erf?['scale','erf','plus','half','gelu']:['square','cube','beta','sum','u','exp','den','gelu']
  if (!z || z.args.length%2!==1 || !direct || !cast || !order.every(k=>tags.has(k))) return
  const {piece,line,value,finish}=sheet(trace)
  const part=(key,html)=>piece(key,'violet',html,tags.get(key),tags.get(key).event.note)
  const dtype=trace.cell.bank.dtype==='BF16'?'BF16':'FP16'
  const index=escape(trace.cell.coordinate)
  const symbols=glossary(['i 输出行','j 输出列','k 配对位置','Σ 求和'],
    ['A 左矩阵','B 右矩阵','bias 列偏置'],['z 乘加结果','Y 输出',dtype+' 半精度'],
    erf?['erf 误差函数','√2 约为 1.4142']:['β = '+Number(beta),'α = '+Number(alpha),'e 自然常数','u 指数的上标'])
  const args=z.args.slice(0,-1),bias=z.args.at(-1)
  const dot=section('① 矩阵乘加 · AIC → L0C',
    equation(piece('z','mint','zᵢⱼ = '+sum('k','沿 K 逐对相乘再相加'),z,'乘加结果留在 L0C。')+
      piece('A','cyan','Aᵢₖ',args.filter((_,i)=>i%2===0),'取左矩阵的一行。')+' · '+
      piece('B','violet','Bₖⱼ',args.filter((_,i)=>i%2),'取右矩阵的一列。')+' + '+
      piece('bias','rose','biasⱼ',bias,'一列只需一个偏置。'))+
    '<div class="math-route">'+piece('load','slate','GM → L1',rows.filter(r=>r.dest.bank.space==='l1'),'AIC 的 MTE2 搬入输入。')+' → L0A / L0B / BT</div>')
  const route=section('② 片上直通 · FixPipe → UB',
    equation(piece('direct','mint','L0C → UB（零 GM 中转）',direct,'跳到这一格经过 FixPipe 的时刻。'))+
    note(escape(direct.receiver.label)+' 收到就绪信号，直接读 UB，跳过 MTE2。'))
  const rule=erf?
    equation('GELU = '+part('half','0.5')+' · '+part('gelu','z')+' · ('+part('plus','1 +')+' '+
      part('erf','erf')+'('+part('scale','z / √2')+'))'):
    equation(part('square','z²')+' → '+part('cube','z³')+'　u = '+part('u','α')+' ('+part('sum','z +')+part('beta','βz³')+')')+
    equation('GELU = '+fraction(part('gelu','z'),'<span>'+part('den','1 +')+' '+power(part('exp','e'),'u')+'</span>'))
  const fusion=section('③ '+escape(activation)+' · AIV → UB',rule+
    note('FP32 · '+Number(stageNum)+' 份暂存 · '+order.map(k=>escape(tags.get(k).event.code)).join(' → ')))
  const write=section('④ 转精度 · MTE3 写回',
    equation(piece('Y','gold','Yᵢⱼ',final,'DataCopyPad 只写有效元素。')+' = '+
      piece('cast','gold',dtype+'(GELU)',cast,'CAST_RINT 就近舍入。')))
  const known=r=>value(r,displayed(r),[])
  const factor=r=>r.value<0?'('+known(r)+')':known(r)
  const terms=args.map((r,i)=>(i%2?' × ':i?' + ':'')+factor(r)).join('')
  function calc(key) {
    const r=tags.get(key),[a,b]=r.args
    const x=known(a),y=b?known(b):String(r.event.scalar)
    const expression=key==='exp'?power('e',x):key==='erf'?'erf('+x+')':
      x+(['plus','sum','den'].includes(key)?' + ':r.event.op==='÷'?' ÷ ':' × ')+y
    return line(labels[key],expression+' ≈ '+value(r,String(+r.value.toPrecision(9))),r,r.event.code+' · '+r.event.note)
  }
  const draft=line('z['+index+']',terms+' + '+factor(bias)+' = '+value(z),z,'行列乘积之和加列偏置。')+
    line('直达 UB',known(z)+' → '+value(direct),direct,'保持 FP32，不经过 GM。')+
    order.map(calc).join('')+
    line(dtype,value(cast,String(cast.value)),cast,'舍入后的精确值。')+
    line('Y['+index+']',value(final,String(final.value)),final,'写到 GM，数值不变。')+
    note('每步按 FP32 舍入，Erf 与 Exp 用数学函数模拟。格内最多显示五位小数。')
  return finish(symbols+dot+route+fusion+write,draft,'手算 '+address(trace.cell),
    'z = '+displayed(z)+' → '+direct.receiver.label+' · '+activation+' → '+dtype+' '+final.value)
}
