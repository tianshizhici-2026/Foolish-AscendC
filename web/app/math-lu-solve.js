import {snapshot} from './execution.js'
import {equation,fraction,glossary,note,number,section,sheet,tint,vector} from './math-primitives.js'

export function solveBadge(u) {
  const {tag}=u.event
  if (tag==='write') return '④ 写回'
  if (tag==='rhs' || tag==='pivots') return '读入'
  if (tag==='swap' || tag==='skip') return u.event.step.name
  const phase=tag.startsWith('f')?'前代':'回代'
  return phase+(tag.endsWith('col')?' 搬列':tag.endsWith('axpy')?' 残差':' 求值')
}

export function luSolve(plan,trace) {
  if (!trace.cell.bank.output) return
  const {piece,line,value,finish}=sheet(trace)
  const trans=plan.math.transpose
  const rows=plan.events.flatMap(e=>e.updates)
  const tagged=(...tags)=>rows.filter(u=>tags.includes(u.event.tag))
  const rhs=tagged('rhs'),p=tagged('pivots'),swap=tagged('swap'),skip=tagged('skip')
  const result=snapshot(trace.cell)
  // Follow the selected component through the final inverse permutation.
  let back=result.args[0]
  while (back.event.tag==='swap') back=back.args[0]
  const sweepTags=prefix=>p.map((_,i)=>prefix+i)
  const [first,second]=trans?['z','w']:['y','x']
  const rules=[glossary(['L 单位下三角','U 上三角','P 按 pivots 换行'],
    ['b 右端向量','y / z / w 中间解','x 最终解'],
    ['i 当前分量下标','r 剩余残差','ᵀ 行列互换']),
    note(trans?'Aᵀx = b，即 UᵀLᵀPx = b。':'Ax = b，即 LUx = Pb。'),
    note('核内 Axpy 更新整列。只有未解行的残差会用来求下一个分量。')]
  const work=[]
  const add=(label,html,steps,why)=>work.push(line(label,html,steps,why))
  const vec=items=>vector(items.map(u=>value(u)))
  const signed=u=>value(u,u.value<0?'('+number(u)+')':number(u))
  add('读入','b = '+vec(rhs),rhs,'右端列搬到 UB 的 y')
  add('行号','p = '+vec(p),p,'pivots 搬到 p，行号减一才是下标')

  function permute() {
    const order=tagged('swap','skip')
    const state=trans?tagged(...sweepTags('r')).reverse():[...rhs]
    const action=piece('permute','violet',trans?'Pᵀ':'P',order,
      '依次交换行 i 和行 p[i] − 1。逆序执行就能撤销这些交换。',swap.findLast(u=>trace.revisions.has(u)))
    const target=trans?piece('solution','gold','x',tagged('write'),'将换行后的解写回所选位置。',result):
      piece('permuted','gold','r',swap,'换行后的右端就是第一次前代的残差。')
    const source=trans?piece('w','gold','w',tagged(...sweepTags('r')),'回代得到 w = Px。',back):
      piece('b','mint','b',rhs,'右端向量先装入 y。')
    rules.push(section(trans?'③ 逆序换行':'① 正序换行',
      equation(target+(trans?' = ':' ← ')+action+' '+source)+
      note(piece('indices','violet','pivots',p,'读入从 1 数的换行记录。')+
        (trans?' 从后往前读，撤销换行。':' 从前往后读，与 A 的行对齐。'))))
    for (const i of (trans?[...p.keys()].reverse():p.keys())) {
      const j=p[i].value-1
      const writes=swap.filter(u=>u.controls.includes(p[i].cell))
      if (i===j) {
        add('i = '+i,value(p[i])+' − 1 = '+value(skip[0],i+'，跳过'),skip,'目标是当前行，只读行号')
        continue
      }
      for (const u of writes) state[u.dest.i]=u
      add('i = '+i,i+' ↔ '+j+' → '+vec(state),writes,'行号减一，交换第 '+i+'、'+j+' 行')
    }
  }

  function sweep(forward,triangle,symbol,input) {
    const prefix=forward?'f':'r'
    const tags=sweepTags(prefix)
    const solved=tagged(...tags), columns=tagged(...tags.map(t=>t+'col')), axpy=tagged(...tags.map(t=>t+'axpy'))
    const unit=solved[0].event.op==='SetValue'
    const picked=forward?solved[back.dest.i]:back
    const component=symbol+'<sub>i</sub>'
    const residual=piece(prefix+'-residual','slate','r<sub>i</sub>',solved,'取当前尚未解出的分量。',picked,[picked])
    const quotient=unit?residual:fraction(residual,
      piece(prefix+'-diag','cyan','u<sub>i,i</sub>',solved.map(u=>u.args[1]),'取当前切片的对角元。',picked.args[1]))
    const update=axpy.find(u=>u.args[2]===picked && u.dest.i===picked.dest.i)
    const phase=forward?(trans?'① 前代':'② 前代'):(trans?'② 回代':'③ 回代')
    const title=phase+' · '+triangle+symbol+' = '+input
    rules.push(section(title,
      equation(piece(prefix+'-solve',forward?'mint':'gold',component,solved,
        unit?'L 的对角是隐含的 1，直接取值。':'除以 U 的对角元。',picked,[picked])+' = '+quotient)+
      equation(piece(prefix+'-update','slate','r ← r',axpy,'Axpy 从残差中扣去刚解出分量的贡献。',update)+' − '+
        piece(prefix+'-scale',forward?'mint':'gold',component,solved,'刚求出的值是这次更新的系数。',picked)+' · '+
        piece(prefix+'-column','cyan',(trans?'('+triangle+')':triangle)+'<sub>:,i</sub>',columns,
          '每次从 GM 连续读入一个切片到 col。',update.args[1]))+
      note((forward?'从上往下，':'从下往上，')+(unit?'单位对角，不除。':'除以对角元。'))+
      note(forward?'UB 的 y 存残差，前代解存入 tmp。':'改用 tmp 存残差，回代解存入 UB 的 y。')))
    for (const u of solved) {
      const i=u.dest.i, col=tagged(u.event.tag+'col')
      add('切片 '+i,vec(col),col,trans?'Host 传入 lu，按 LUᵀ 的列读取':'Host 传入 lu.mT()，按 LU 的列读取')
      const expr=unit?value(u.args[0]):signed(u.args[0])+' ÷ '+signed(u.args[1])
      add(symbol+'<sub>'+i+'</sub>',expr+' = '+value(u),[u],u.event.note)
      const batch=tagged(u.event.tag+'axpy')
      for (const update of batch) {
        if (forward?update.dest.i<=i:update.dest.i>=i) continue
        const [before,coefficient,scale]=update.args
        add('r<sub>'+update.dest.i+'</sub>',value(before)+' − '+signed(scale)+' × '+signed(coefficient)+' = '+value(update),
          [update],'未解这一行，保留更新后的残差')
      }
      if (u===solved.at(-1)) add('Axpy',vec(batch)+'，本轮结束',batch,'整列更新，已解行的残差不再使用')
    }
    const ordered=forward?solved:[...solved].reverse()
    add(forward?'tmp':'UB · y',symbol+' = '+vec(ordered),solved,'按分量下标 0、1、2 排列')
  }

  if (trans) rules.push(note('先取 r = '+piece('rhs','mint','b',rhs,'转置路径读入后直接前代。')+'，暂不换行。'))
  else permute()
  sweep(true,trans?'Uᵀ':'L',first,trans?'b':'Pb')
  sweep(false,trans?'Lᵀ':'U',second,first)
  if (trans) permute()
  else rules.push(note(piece('solution','gold','x → result',tagged('write'),'写回所选分量。',result)))
  add(tint('gold','result['+trace.cell.i+']'),'x<sub>'+trace.cell.i+'</sub> = '+value(result),[result],'写回所选 GM 位置')
  return finish(rules.join(''),work.join(''))
}
