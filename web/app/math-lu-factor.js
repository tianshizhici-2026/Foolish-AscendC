import {snapshot} from './execution.js'
import {sheet,section,glossary,equation,note,fraction,tint,vector} from './math-primitives.js'

export function luBadge(u) {
  const tag=u.event.tag??''
  if (u.dest?.bank.output) return '④ 写回'
  if (/^(ratio|keep|clear|send|recv)/.test(tag)) return '② 主元条'
  return /^(axpy|add|zero|delta)/.test(tag)?'③ 更新':'① 选主元'
}

export function luFactor(plan,trace,banks) {
  if (!trace.cell.bank.output) return
  const {piece,line,value,finish}=sheet(trace)
  const rows=plan.events.flatMap(e=>e.updates)
  const tagged=(...tags)=>rows.filter(u=>tags.includes(u.event.tag))
  const result=snapshot(trace.cell)
  const {bank,i}=trace.cell,n=banks.pivots.size
  const col=Math.floor(i/n),row=i%n
  const selected=bank===banks.info?n-1:bank===banks.pivots?i:Math.min(col,row)
  const delayed=!!tagged('add0').length
  const vec=items=>vector(items.map(u=>value(u)))
  const signed=u=>u.value<0?'('+value(u)+')':value(u)
  const work=[]
  const add=(label,html,steps,tip)=>work.push(line(label,html,steps,tip))
  const steps=Array.from({length:n},(_,j)=>j)
  const select=(pattern)=>rows.filter(u=>pattern.test(u.event.tag))
  const picks=select(/^peak/),ratios=select(/^ratio/),updates=select(/^axpy/)
  // Use the contributing revision, including swaps of already finalized L columns.
  const relevant=items=>items.findLast(u=>trace.revisions.has(u))??items.at(-1)
  const ratio=relevant(ratios.filter(u=>u.dest.i>Number(u.event.tag.slice(5))))
  const change=relevant(updates.filter(u=>u.args[1].value))
  const swaps=select(/^swap/)
  const pivots=banks.pivots.cells.map(c=>snapshot(c).args[0])
  const rules=glossary(['A 原矩阵','P 按记录依次换行','P A = L U'],
    ['L 对角为 1，下方存乘子','U 上三角'],
    ['j 消元列','i 行','c 右列','pⱼ 行号从 1 数'])+
    note('格内下标为行、列。内存按列连续，先向下读。')+
    section('① 选主元并换行',
      '<div class="math-route">'+steps.map(j=>piece('step'+j,'violet','步 '+j,
        tagged('peak'+j,'pivot'+j),'跳到列 '+j+' 的主元选择',picks[j])).join(' → ')+'</div>'+equation(
      piece('pivot','violet','p<sub>j</sub>',select(/^pivot/),'行下标加一，写入 pivots。',pivots[selected])+
      ' = 1 + '+piece('max','cyan','argmax<sub>i ≥ j</sub> |a<sub>i,j</sub>|',
        select(/^(abs|mask|peak)/),'只看对角及以下，同值取首行。',picks[selected]))+
      equation(piece('swap','gold','行 j ↔ 行 (p<sub>j</sub> − 1)',swaps,'所有列同步换行，包含左侧已求出的 L。',relevant(swaps))))+
    section('② 求下三角乘子 L',equation(
      piece('lower','mint','l<sub>i,j</sub>',select(/^(ratio|clear|keep)/),'主元非零时乘以它的倒数。',ratio)+' = '+
      fraction(piece('below','cyan','a<sub>i,j</sub>',ratio.args[0],'换到下方的数'),
        piece('diagonal','gold','u<sub>j,j</sub>',ratio.args[1],'对角主元'))+'　i > j')+
      (tagged('send0').length?note('经 GM '+piece('workspace','mint','Workspace',select(/^send/),'主元核发布主元条。',tagged('send'+selected)[3])+
        ' + SyncAll '+piece('strip','violet','广播主元条',select(/^recv/),'其他核读入，步末再次同步。',tagged('recv'+selected)[3])):''))+
    section('③ 更新右侧各列 · Axpy',equation(
      piece('updated','gold','a<sub>i,c</sub>',updates,'从右列减去主元列的贡献。',change)+' ← '+
      piece('original','cyan','a<sub>i,c</sub>',change.args[0],'更新前的值')+' − '+
      piece('scale','violet','u<sub>j,c</sub>',change.args.slice(2),'取负作为 Axpy 的系数')+' · '+
      piece('stripValue','mint','l<sub>i,j</sub>',change.args[1],'本核使用的乘子'))+
      note('c > j，i > j。'+(delayed?'先存 Δ，轮到该列时用 '+piece('add','gold','Add',select(/^add/),'合并原列和累计更新量。')+' 合并。':'')+
        piece('output',bank.color,bank.name,bank.cells.map(c=>snapshot(c)),'写回选中的 GM 位置。',result)))

  for (const j of steps) {
    const load=tagged('load'+j)
    add('A 列 '+j,vec(load),load,'每列三个数连续搬入 UB')
  }
  for (const j of steps) {
    const merge=tagged('add'+j)
    if (merge.length) add('合并 '+j,vec(merge.map(u=>u.args[0]))+' + '+vec(merge.map(u=>u.args[1]))+' → '+vec(merge),
      merge,'原列加上已换行的累计更新量')
    const abs=tagged('abs'+j)
    const p=picks[j].value
    add('步 '+j,vec(abs.slice(j).map(u=>u.args[0]))+' → 行 '+value(picks[j])+' → p = '+value(pivots[j]),
      [...abs,...tagged('mask'+j),picks[j],pivots[j]],'只比较后缀的绝对值，行号从 1 数')
    const flag=tagged('flag'+j)[0]
    if (j!==p) {
      const pair=tagged('swap'+j+'_'+j)
      add('主元列',j+' ↔ '+p+'，对角元 = '+value(pair[0]),pair,'交换主元列的两个数')
    }
    add('零标志',value(flag.args[0])+' ≠ 0 → '+value(flag),[flag],'对角主元非零，本步成功')
    for (const u of tagged('ratio'+j).slice(j+1)) {
      const r=u.dest.i
      const keep=tagged('keep'+j)[r-j-1]
      add('l<sub>'+r+','+j+'</sub>',signed(u.args[0])+' ÷ '+signed(u.args[1])+' = '+value(u),[u,keep],'只把严格下三角的乘子拷回去')
    }
    const send=tagged('send'+j),recv=tagged('recv'+j)
    if (send.length) add('广播 '+j,vec(send.slice(0,n))+' → '+recv[0].event.core.label,
      [...send,...recv],'写 Workspace → SyncAll → 其他核读入。步末再次同步')
    for (const c of steps) {
      if (c===j) continue
      const pair=tagged('swap'+j+'_'+c)
      if (pair.length) add('列 '+c+' 换行',j+' ↔ '+p+' → '+vec(pair),pair,'同步换行，左侧已求出的乘子也要换')
      const delta=tagged('delta'+j+'_'+c)
      if (delta.length) add('Δ 换行',vec(delta),delta,'累计更新量也跟着换行')
      const batch=tagged('axpy'+j+'_'+c)
      for (const u of batch.slice(j+1)) {
        const [before,factor,base,d]=u.args
        const scale=d?'('+value(base)+' + '+signed(d)+')':signed(base)
        add((delayed?'Δ':'a')+'<sub>'+u.dest.i+','+c+'</sub>',
          value(before)+' − '+scale+' × '+value(factor)+' = '+value(u),[u],'Axpy 更新整列，对角及以上乘子为零')
      }
      if (batch.length) add((delayed?'Δ 列 ':'列 ')+c,vec(batch),batch,'三行更新后按顺序排列')
    }
  }
  const meaning=bank===banks.lu?(row>col?'l':'u')+'<sub>'+row+','+col+'</sub>':bank===banks.info?'info':'p<sub>'+i+'</sub>'
  add('零主元',vec(select(/^flag/))+' → info = '+value(snapshot(banks.info.cells[0])),
    [...select(/^status/),...tagged('saveStatus','info')],'记录首个零主元的步骤号，都非零则为 0')
  add(tint(bank.color,meaning),'= '+value(result),[result],'写回所选 GM 位置')
  const lu=(r,c)=>snapshot(banks.lu.cells[c*n+r])
  for (const r of steps) {
    const lower=steps.map(c=>c<r?value(lu(r,c)):Number(c===r))
    const upper=steps.map(c=>c>=r?value(lu(r,c)):0)
    add('行 '+r,'L '+vector(lower)+'　U '+vector(upper),steps.map(c=>lu(r,c)),'从合存矩阵取出 L 和 U')
    const product=steps.map(c=>steps.slice(0,Math.min(r,c)+1).reduce((v,k)=>
      v+(k===r?1:lu(r,k).value)*lu(k,c).value,0))
    const writes=tagged('write')
    add('LU = PA',value(writes.at(-1),vector(product),writes),writes,'L 的这一行与 U 各列做点积，得到换行后的 A')
  }
  return finish(rules,work.join(''))
}
