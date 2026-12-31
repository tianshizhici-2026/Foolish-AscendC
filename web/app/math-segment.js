import {snapshot} from './execution.js'
import {address} from './provenance.js'
import {sheet,number,read,vector,equation,hint,section,tint,note,equal,glossary as key,sum,fraction,power} from './math-primitives.js'

const score=i=>hint(tint('violet',`<i>s</i><sub>${i}</sub>`),`第 ${i} 条边的打分（logits）`)
const m=hint(tint('mint','<i>m</i>'),'本组最高分（max）')
const alpha=hint(tint('mint','α<sub>i</sub>'),'第 i 条边的权重，全组权重加起来为 1')
const message=hint(tint('cyan','<i>x</i><sub>i</sub>'),'第 i 条边的消息（messages）')
const edgeKey=(s,x)=>key(
  [s,x,'i, j 组内边编号'],
  [m+' 最高分 max',alpha+' 权重（和为 1）','∑ 组内求和'],
  [hint('eˣ 自然指数，变正数','e 是自然常数，约等于 2.718。上标是指数。'),hint('ln 自然对数，eˣ 的逆运算','如果 e 的 a 次方等于 b，那么 ln(b) 就是 a。')])
export function segment(plan,trace,{ptr,logits,messages,output,logsumexp}) {
  const core=snapshot(trace.cell)?.event?.core
  if (!core || !ptr || !logits || !messages) return
  // Both GM outputs belong to the same group, even when the selected
  // branch's lineage does not include the other write.
  const rows=core.events.map(e=>e.updates[0])
  const check=read(rows,ptr).find(u=>u.event.op==='check')
  const out=rows.find(u=>u.dest?.bank===output)
  const lse=rows.find(u=>u.dest?.bank===logsumexp)
  if (!out || !lse || ![out.dest,lse.dest].includes(trace.cell) || check?.args.length!==2) return
  const [start,end]=check.args.map(r=>r.value)
  const degree=end-start,group=check.inputs[0].coordinate
  if (!Number.isSafeInteger(degree) || degree<0) return
  const edges=degree>4?`${start}–${end-1}`:Array.from({length:degree},(_,i)=>start+i).join(', ')
  const title=`代入当前组 · 组 ${group}（${degree?'边 '+edges:'空组'}）`
  const {piece,value,line,finish}=sheet(trace)
  const fills=rows.filter(u=>u.event.op==='fill')
  const bounds=piece('ptr','slate',`ptr = [${start}, ${end})`,check,'ptr 是组边界，包含左端的边，右端的边不计入本组。')
  if (!degree) {
    const rule=edgeKey(score('i')+' 打分 logits',message+' 消息 messages')+
      section('起点和终点相同',equation(bounds)+
      equation(piece('skip','mint','跳过公式 ①②③',fills,'本组没有边，保留累加器的零值与最高分的极小初值。'))+
      equation(piece('output','gold','output',out,'空组的消息加权和为零。')+equal+value(out)+'　'+
        piece('logsumexp','rose','logsumexp',lse,'空组的对数和用极小值占位。')+equal+hint(value(lse,'−∞'),'负无穷，源码用极小值表示')))
    return finish(rule,line('组边界',`[${start}, ${end}) → 0 条边`,check,'起点等于终点，本组为空')+
      note('跳过公式 ①②③，直接写回占位值')+
      line(tint('gold','output'),'= '+value(out),out,'空组的加权和')+
      line(tint('rose','logsumexp'),'= '+value(lse,'−∞')+'（源码 kLowest）',lse,'负无穷占位'),title,
      `组 ${group} 的起止位置相同，没有边。跳过 Softmax，直接写回 output = ${number(out)}，logsumexp = −∞。`)
  }

  const op=name=>rows.filter(u=>u.dest && u.event.op===name)
  const tmp=name=>rows.filter(u=>u.dest?.bank.key==='tmp' && u.dest.index===name && u.event.op!=='fill')
  const scores=read(op('copy'),logits),msgs=read(rows,messages)
  const maxima=op('max'),subs=op('−'),exponents=op('exp'),weights=op('÷'),products=op('×')
  const sums=tmp('sum'),totals=rows.filter(u=>u.dest?.bank.key==='acc' && u.event.op!=='fill')
  const max=maxima.at(-1),den=sums.at(-1),log=op('ln').at(-1),combine=tmp('lse').at(-1)
  const inputs=(reads,bank)=>[...new Set(reads.flatMap(u=>u.args.filter(a=>a.cell.bank===bank)))]
  const s=inputs(scores,logits),x=inputs(msgs,messages)
  // Streamed passes recompute Exp. Read its actual input revision before
  // the in-place overwrite, and include later passes in the live bindings.
  const numerators=exponents.filter(u=>u.at<den?.at)
  const differences=numerators.map(u=>u.args[0])
  if (!max || !den || !log || !combine || !s.length || ![x,numerators,weights,products,totals].every(a=>a.length===s.length)) return
  const strategy=plan.dispatch.choices[plan.dispatch.selected]?.id
  const extra=strategy==='task'?' · 逐边流式算':strategy==='tiled'?' · 长组分批重读 logits':''
  const glossary=edgeKey(
    piece('score','violet',score('i')+' 打分 logits',scores,'读取当前头的边打分，分数越高，权重越大。',scores[0]),
    piece('message','cyan',message+' 消息 messages',msgs,'读取当前通道中每条边携带的消息。',msgs[0]))
  const minus=hint(' − ','减去本组最高分，避免指数太大')
  const numerator=power(
    piece('exp','violet','<i>e</i>',exponents,'以自然常数 e 为底，对上标的差求指数，得到正数。',numerators.at(-1)),
    piece('sub','violet',score('i')+minus+m,subs,'打分减去最高分，差值写回原来的打分槽。',differences.at(-1)))
  const denominator=piece('sum','mint',sum('j')+' '+hint('<i>e</i>','以 e 为底求自然指数')+
    '<sup>'+score('j')+minus+m+'</sup>',sums,'把本组所有指数相加，每条边都用这个分母。')
  const outputSteps=[...products,...totals,out],logSteps=[log,combine,lse]
  const writeOut=piece('output','gold','output',out,'把当前头、当前通道的加权和写回 GM。')
  const writeLse=piece('logsumexp','rose','logsumexp',lse,'把本组这个头的对数和写回 GM。',lse,[combine,lse])
  const init=piece('init','slate','初值',fills,'输出和分母从零开始累加，最高分从极小值开始比较。')
  const rules=glossary+section('① 算每条边的权重'+bounds+init,equation(
    piece('max','mint',m+equal+hint('max<sub>j</sub>','遍历组内每条边 j，找最大的打分')+' '+score('j'),maxima,'先找出本组的最高分，作为所有边共同的基准。'))+equation(
    piece('weight','mint',alpha+equal,weights,'每条边的指数除以公共分母，所有权重之和约为 1。')+
    fraction(numerator,denominator))+
    note('核内 UB 完成 · 权重不写回 GM'+extra))+
    section('② 按权重加权求和',equation(writeOut+equal+
      piece('total','gold',sum('i'),totals,'把每条边的加权消息逐项累加。',undefined,[...totals,out])+
      piece('product','mint',alpha+hint(' · ','相乘')+message,products,'把每条消息乘以它自己的权重。')))+
    section('③ 顺手算对数和<span class="math-note">复用 ① 的分母，不用重算</span>',
      equation(writeLse+equal+'<span class="math-pair">'+
      piece('combine','rose',m+hint(' +','与分母的自然对数相加'),combine,'加回之前减去的最高分，得到原始打分的对数和。',combine,[combine,lse])+
      piece('log','mint','ln(分母)',log,'对分母取自然对数，即求 e 的多少次方等于分母。')+'</span>'))

  const short=degree<=4,folded=degree-s.length
  const known=line('已知',tint('violet','s = '+value(s[0],vector(s.map(number)),scores))+'　'+
    tint('cyan','x = '+value(x[0],vector(x.map(number)),msgs)),[...scores,...msgs],'s 是打分，x 是消息，按组内边编号一一配对')
  const results=(values,steps)=>vector(values.map(r=>value(r,number(r),steps.filter(u=>u.dest===r.dest))))
  // Reused operands appear only after their write, without lighting later rows.
  const knownValue=r=>value(r,number(r),[])
  const subText=short?vector(differences.map(u=>knownValue(u.args[0])+'−'+knownValue(u.args[1])))+' = ':''
  const rounded=weights.some(u=>Number(number(u))!==u.value)
  const next=degree>2?'<br>':' '
  const fractions=short?vector(numerators.map(n=>value(den,number(n)+'/'+number(den),[])))+next+(rounded?'≈ ':'= '):''
  const weighted=short?weights.map((u,i)=>'<span class="math-term">'+knownValue(u)+'×'+number(x[i])+'</span>')
    .join(degree===4?' +':' + ')+next+(rounded?'≈ ':'= ')+
    products.map(r=>value(r)).join(' + '):'Σ α<sub>i</sub>·x<sub>i</sub>'
  const total=totals.at(-1)
  const work=known+
    (folded>0?note(`仅列出 ${s.length} 条边，另有 ${folded} 条同分零消息边已计入分母`):'')+
    line('① 最高分',`m = max(${s.map(number).join(', ')}${folded?', …':''}) = ${value(max,number(max),maxima)}`,maxima,'取本组最大打分')+
    line('② 减最高分','s − m = '+subText+results(differences,subs),subs,'每个打分分别减去最高分')+
    line('③ 求指数','e<sup>'+(short?vector(differences.map(knownValue)):'s−m')+'</sup> = '+results(numerators,exponents),exponents,'对上一步的每个差值求自然指数')+
    line('④ 分母',(short?numerators.map(knownValue).join(' + ')+' = ':'Σ e<sup>s−m</sup> = ')+value(den,number(den),sums),sums,'把所有指数相加')+
    line('⑤ 权重 α','α = '+fractions+vector(weights.map(r=>value(r))),weights,'每个指数除以分母，≈ 表示约等于')+
    line(tint('gold','⑥ output'),weighted+' = '+tint('gold',value(total,number(total),[...totals,out])),outputSteps,'消息分别乘以权重，再相加')+
    line(tint('rose','⑦ logsumexp'),knownValue(max)+' + ln('+knownValue(den)+') = '+knownValue(max)+' + '+value(log)+' = '+
      tint('rose',value(combine,number(combine),[combine,lse])),logSteps,'最高分加上分母的自然对数')+
    (Number(number(log))!==log.value || rounded?note('手算显示近似值，核内按 FP32 计算。'):'')
  return finish(rules,work,title,
    `组 ${group} 有 ${degree} 条边。打分先减去最高分再求指数，权重比例不变。只有算对数和才加回最高分。 ${address(trace.cell)} = ${number(snapshot(trace.cell))}`)
}

export function segmentBadge({dest,event:{op}}) {
  const store=dest?.bank.space==='gm'
  if (store) return dest.bank.key==='output'?'⑦ 写输出':'⑨ 写对数和'
  if (op==='copy') return dest.bank.key==='msg'?'⑥ 读消息':'① 读打分'
  if (op==='+' || op==='折叠求和') return dest.bank.key==='acc'?'⑦ 累加 Σ':
    dest.index==='sum'?'④ 分母 Σ':'⑨ 对数和'
  return {check:'⓪ 边界',fill:'⓪ 初值',max:'① 最高分 m','−':'② 减法 s−m',exp:'③ 指数 eˣ',
    '÷':'⑤ 权重 α','×':'⑥ 加权 α·x',ln:'⑧ 对数 ln'}[op]??''
}

