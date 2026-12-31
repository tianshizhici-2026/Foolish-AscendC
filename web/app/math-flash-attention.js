import {sheet,section,equation,note,glossary,fraction,power,number,vector} from './math-primitives.js'
import {escape} from './svg.js'
import {lineage} from './execution.js'
import {address,dotProduct} from './provenance.js'

export function attentionBadge(u) {
  return u.event.step.name.replace(/^块\d /,'')
}

export function flashAttention(plan,trace,banks) {
  const {cell}=trace
  if (!cell.bank.output || !banks.attention_out || !plan.math) return
  const out=banks.attention_out
  const output=cell.bank===out
  const row=output?Math.floor(cell.i/2):cell.i
  const col=output?cell.i%2:0
  // A statistics output ends at Vector1 mathematically. Keep the four
  // stages navigable using the same row's PV, without changing its lineage.
  const relevant=lineage(out.cells[2*row+col]).revisions
  const updates=plan.events.flatMap(e=>e.updates).filter(u=>relevant.has(u) ||
    (u.dest?.bank.output && u.dest.i===row && u.dest.bank!==out))
  const {piece,line,value,finish}=sheet(trace)
  const {scale,width}=plan.math
  const online=width<4
  if (![2,4].includes(width) || !Number.isFinite(scale)) return
  const byTag=(tag,t)=>updates.filter(u=>u.event.tag===tag && (t==null || Math.floor((u.event.step.index-1)/4)===t))
  if (!byTag('div').length || !byTag('qk').length) return
  const bind=(tag,html,why,tone='mint',tags=[tag])=>{
    const list=tags.flatMap(k=>byTag(k))
    return piece(tag,tone,html,list,why,byTag(tag).at(-1),byTag(tag))
  }
  const corr='exp<sub>corr</sub>'
  const rules=glossary(['Q 查询','K 键','V 值','S 打分'],['scale 缩放因子','m 行最高分','l 指数分母和'],
    ['P 未除分母的权重','O 输出累加'],[corr+' 跨块修正系数 '+power('e','m旧 − m新')])+
    section('① Cube1 · AIC',equation('S = '+bind('scale','scale','由 AIV 乘缩放因子','rose',['readS','scale'])+' · '+
      bind('qk','(Q Kᵀ)','每行 Q 点乘每行 K，L0A × L0B → L0C','cyan',['qkIn','qkLoad','qk']))+
      equation('Q Kᵀ → '+bind('qkWs','S_ws','这里只保存未缩放的点积','mint'))+note('下一步 AIV 才乘 '+scale+'。'))+
    section('② Vector1 · AIV / FlashSoftmax',
      equation(bind('max',online?'m新 = max(m旧, m块)':'m = max(S)','首块直接使用块内最高分','mint',['peak','max']))+
      (online?equation(bind('corr',corr+' = '+power('e','m旧 − m新'),'新最高分越高，旧贡献就要缩得越小','rose')):'')+
      equation(bind('p','P'+(online?'ₜ':'')+' = '+power('e',online?'Sₜ − m新':'S − m'),'每项减行最高分后取指数','violet')+' → '+
        bind('writeP','P_ws','交给第二次矩阵乘法'))+
      equation((online?'l新 = '+bind('rescale','l旧 · '+corr,'换算旧分母','rose')+' + ':'l = ')+
        bind('sum',online?'∑ Pₜ':'∑ P','合计指数，先不做除法')))+
    section('③ Cube2 · AIC',equation(bind('pv',online?'O块 = Pₜ Vₜ':'O = P V','L0A 和 L0B 换成 P 和 V','cyan',['pvIn','pvLoad','pv'])+
      ' → '+bind('pvWs','O_ws','把本块加权和交还 UB','mint',['pvWs','part'])))+
    section('④ Vector2 · AIV / 延迟归一化',
      (online?equation('O累 ← '+bind('shrink','O累 · '+corr,'分子和分母用同一个系数','rose')+
        bind('refresh',' + O块','加上新贡献'))+note('首块只存入 UB，末块之后才除。'):'')+
      equation(bind('out','out','写回 attention_out','gold')+' = '+bind('div',fraction(online?'O累':'O','l'),'按行除以最终分母','gold'))+
      equation(bind('softmax_max','softmax_max = m','保留行最高分')+'　'+bind('softmax_sum','softmax_sum = l','保留指数和')))
  let work=''
  for (let t=0;t<4/width;t++) {
    const all=tag=>byTag(tag,t),first=tag=>all(tag)[0]
    const show=u=>value(u,number(u))
    const write=(tag,label,expr)=>{
      const u=first(tag)
      const sign=Number.isInteger(u.value)?' = ':' ≈ '
      work+=line(label,expr+sign+show(u),all(tag),label)
    }
    const list=tag=>vector(all(tag).map(show))
    work+=note('Keys '+t*width+'–'+((t+1)*width-1)+' · q'+row)
    for (const [j,u] of all('qk').entries())
      work+=line('K'+(t*width+j),dotProduct(u.args.map(number))+' = '+show(u),u,'点积')
    work+=line('S',scale+' × '+list('qk')+' = '+list('scale'),all('scale'),'缩放')
    const m=first('max')
    if (t) work+=line('m',show(m.args[0])+' → '+show(m)+' = max('+m.args.map(show).join(', ')+')',m,'旧最高分与本块最高分比较')
    else write('max','m','max(S)')
    if (cell.bank===banks.softmax_max) continue
    if (t) write('corr',corr,power('e',first('corr').args.map(show).join(' − ')))
    if (t) write('rescale','旧 l',first('rescale').args.map(show).join(' × '))
    work+=line('P',list('p'),all('p'),'未归一化分子')
    write('sum','l',first('sum').args.map(show).join(' + '))
    if (!output) continue
    const pv=first('pv')
    write('pv',online?'O'+t:'O',dotProduct(pv.args.map(show)))
    if (t) {
      write('shrink','旧 O',first('shrink').args.map(show).join(' × '))
      const add=first('refresh'),mul=first('shrink')
      write('refresh','O累',mul.args.map(show).join(' × ')+' + '+show(add.args[1]))
    } else if (online) write('part','暂存','O₀')
    if (first('div')) {
      const den=first('sum'),peak=first('max')
      const weights=byTag('scale').map(u=>Math.exp(u.value-peak.value)/den.value)
      work+=line('等价权重',vector(weights.map(x=>value(den,String(+x.toFixed(3))))),den,'用最终最高分和分母验算，核内无需保存整行权重')
    }
    if (first('div')) write('div','归一化',first('div').args.map(show).join(' ÷ '))
  }
  const result=cell.changes.at(-1)
  work+=line(escape(address(cell)),'= '+value(result),result,'写回 GM')
  return finish(rules,work)
}
