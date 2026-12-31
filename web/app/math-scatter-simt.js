import {sheet,equation,section,note,glossary,number} from './math-primitives.js'
import {snapshot} from './execution.js'
import {address} from './provenance.js'
import {escape} from './svg.js'

const badges={init:'① 清槽',index:'读行号',load:'读来源',seed:'反向播种',encode:'① 编码',
  asc_atomic_max:'② 原子取大',readKey:'③ 检查',decode:'③ 解码',OrderedMax:'取大',store:'写回'}
export const simtBadge=u=>badges[u.event.op]??''
const hex=n=>'0x'+n.toString(16).padStart(8,'0').toUpperCase()

export function scatterSimt(plan,trace,banks) {
  if (!plan.simt || !banks.index || !banks.self || !banks.src) return
  const {piece,line,value,finish}=sheet(trace)
  const {cell}=trace,final=snapshot(cell),self=banks.self.cells[cell.i]
  const {includeSelf:include,strategy}=plan.simt
  const tile=strategy==='tile',cols=cell.bank.shape[1],col=cell.i%cols
  const rows=plan.events.flatMap(e=>e.updates).filter(u=>trace.revisions.has(u))
  const ops=op=>rows.filter(u=>u.event.op===op)
  const comparisons=ops('OrderedMax'),keys=ops('encode'),atoms=ops('asc_atomic_max')
  const hits=ops('load').filter(u=>u.event.step.phase!=='seed')
  const first=ops('seed').at(-1)
  const initial=[{inputs:[self],controls:[]}]
  const term=(name,tone,label,steps,tip,refs)=>piece(name,tone,label,steps,tip,undefined,refs)
  const target=term('out','gold','out[r,c]',final.event?[final]:[],'原地更新，未命中则保留原值。')
  const origin=term('self','slate','self[r,c]',comparisons.slice(0,1),'开始时的底值。',initial)
  let rules='',work=''
  const show=(u,text)=>value(u,text??number(u))
  if (!final.event) {
    const check=plan.events.flatMap(e=>e.updates).find(u=>u.event.op==='readKey' &&
      u.inputs[0].offset===cell.offset)
    const tests=check?[check]:plan.events.flatMap(e=>e.updates).filter(u=>u.event.op==='index' && u.dest.i===col)
    rules=section('这个格子没有来源',equation(term('skip','slate',tile?'key = 0':'没有命中',tests,'未命中的位置不执行写回。')+
      ' → '+target+' = self[r,c]')+
      note('即使排除了 self，空格也保留原值。'))
    work=line('保留',number(final),tests,'没有写入',cell)
  } else if (tile) {
    rules=section('① 把浮点数排成整数',equation(term('key','cyan','key = encode(src[e,c])',keys,
      '负数逐位取反，非负数翻转符号位。',[...keys,...hits]))+
      note('把浮点位转成递增的无符号整数，让硬件用整数直接比大小。零和 NaN 另记最早边号。'))+
      section('② 争用同一槽，最大键留下',equation(term('best','violet','best[slot] ← asc_atomic_max<wbr>(best[slot], key)',atoms,
        '逐次比较槽中旧键和当前键。'))+
        note('块内槽号 = (r − 起始行) × 块宽 + 块内列。'))+
      section('③ 解码并写回',equation(target+' = '+(include?'OrderedMax('+origin+', ':'')+
        term('decode','mint','decode(best[slot])',ops('decode'),'还原浮点值。',[...ops('readKey'),...ops('decode')])+(include?')':'')))
  } else {
    rules=section('线程 T'+col+' 独占列 c = '+col,equation(target+' = max('+(include?origin+', ':'')+
      term('src','cyan','{ src[e,c] | index[e,c] = r }',hits,'行号相等的来源才参加取大。',[...hits,...ops('index')])+')')+
      equation(term('ordered','mint','OrderedMax(当前值, 新值)',comparisons,'保留先出现的 NaN 和相等零的符号。'))+
      note(include?'从 self 开始，逐边比较并直接写回。':'先倒序覆盖，最早的命中留下作种子，再正序比较。'))
  }
  if (final.event) {
    if (first) work+=line('种子',show(first),[first],'倒序覆盖结束后留下的首个来源')
    if (include) work+=line('self',number(snapshot(self)),comparisons.slice(0,1),'原始值',self)
    for (const u of rows) {
      if (u.event.op==='asc_atomic_max') {
        const [old,key]=u.args,src=key.args[0]
        // Zero is the empty key, not a floating-point lower bound.
        const before=old.value===0?(src.value<0?'空':'0'):old.event.rows[0].decoded
        work+=line('槽 '+u.dest.i+' · T'+key.dest.i,
          'max('+show(old,before)+', '+show(src)+') → '+show(u,u.event.rows[0].decoded),[u],'原子取大')
        continue
      }
      if (!hits.includes(u)) continue
      const src=u.inputs[0],i=src.offset
      const key=keys.find(k=>k.args[0]===u)
      const calc=comparisons.find(k=>k.args.includes(u))
      const inputs=[...u.parents.filter(r=>r.event),u]
      const label='e'+Math.floor(i/cols)+' · T'+u.dest.i
      const from='src '+show(u)
      if (key) work+=line(label,from+' → '+show(key,hex(key.value)),[...inputs,key],'编码为 uint32 排序键')
      else if (calc) work+=line(label,'max('+show(calc.args[0])+', '+show(u)+') = '+show(calc),[...inputs,calc],'逐边 OrderedMax')
    }
    if (tile) {
      const decoded=ops('decode').at(-1)
      if (decoded) work+=line('解码',show(decoded),[...ops('readKey'),decoded],'浮点胜者')
    }
    work+=line('写回',(tile && include?'max('+number(snapshot(self))+', '+show(final.args.at(-1))+') = ':'')+show(final),[final],'更新 GM 输出',cell)
  }
  if (tile) {
    const syncs=plan.steps.filter(s=>s.barrier).map((step,i)=>{
      const refs=atoms.length?atoms:plan.events.flatMap(e=>e.updates).filter(u=>u.event.op==='readKey' && u.inputs[0].offset===cell.offset)
      const checkpoint={at:step.finish,event:{step,core:refs[0]?.event.core??plan.cores[0],via:['ub'],op:'asc_syncthreads()'}}
      return term('sync'+i,'violet',['清槽后','归约后','写回后'][i],[checkpoint],step.description,refs)
    })
    rules+='<div class="math-route">asc_syncthreads() '+syncs.join('')+'</div>'
  }
  const symbols=glossary(['Tᵢ 第 i 条线程','Reg 私有寄存器'],['blockIdx 块号','threadIdx 块内线程号'],
    ['e 边号','r 目标行','c 列号'],['__ubuf__ 同块线程共享的 UB'],['slot 块内位置','key 排序键'],
    ['asc_atomic_max 并发更新只留最大键'],['asc_syncthreads() 等本块全员到齐'])
  const summary=escape(address(cell))+' = '+number(final)
  const page=finish(rules,work,undefined,summary)
  page.html+=section('符号速查',symbols)
  return page
}
