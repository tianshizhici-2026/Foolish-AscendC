import {routeLabel} from '../copy.js'

const formatter=new Intl.NumberFormat('en-US')
export const integer=n=>formatter.format(n)
export function short(n) {
  const v=Number(n)
  if (v<100000) return integer(n)
  const i=Math.min(4,Math.floor(Math.log10(v)/4))
  return +(v/(1e4**i)).toPrecision(3)+['','万','亿','万亿','亿亿'][i]
}
export function bytes(n) {
  if (!n) return '0 B'
  const v=Number(n)
  const i=Math.min(6,Math.floor(Math.log2(v)/10))
  return +(v/1024**i).toFixed(2)+' '+['B','KiB','MiB','GiB','TiB','PiB','EiB'][i]
}
export function percent(a,b) {
  if (!a || !b) return '0%'
  const ratio=Number(a)/Number(b)*100
  if (ratio<.1) return '<0.1%'
  if (ratio>99.9 && ratio<100) return '>99.9%'
  return +ratio.toFixed(1)+'%'
}
export const interval=s=>s?.size ? `[${s.start}, ${s.end})` : '∅'
export const outputName=(p,index)=>{
  if (p.N1) {
    const q=Math.floor(index/p.D),head=Math.floor(q/p.S1)
    return 'out['+[Math.floor(head/p.N1),head%p.N1,q%p.S1,index%p.D].join(',')+']'
  }
  if (p.order) {
    const col=Math.floor(index/p.order),width=p.rhs??p.order
    return p.primary.name+'['+[Math.floor(col/width),col%width,index%p.order].join(', ')+']'
  }
  const coords=p.m?[Math.floor(index/p.n),index%p.n]:p.ptr?[Math.floor(index/p.width),Math.floor(index/p.c)%p.h,index%p.c]:
    p.rank?[Math.floor(index/p.c),index%p.c]:[index]
  return p.primary.name+'['+coords.join(', ')+']'
}
export const shape=p=>p.N1?`B ${p.B} · N1 ${p.N2}×${p.G} · S1 ${p.S1} × S2 ${p.S2} · D ${p.D}`:p.order?`${p.batch} × ${p.order} × ${p.order}`+(p.rhs?' · k = '+p.rhs:''):p.m?`${p.m} × ${p.k} @ ${p.k} × ${p.n}`:p.ptr?`${p.n} 组 · ${p.h} 头 · ${p.c} 通道 · ${integer(p.e)} 条边`:
  p.rank ? `输入 ${p.e}×${p.c} → 输出 ${p.n}×${p.c}` : `共 ${integer(p.input)} 项`

export function blockSummary(plan,tiles,shown) {
  const {p,r,choice,segmented,byInput,loop}=plan
  if (plan.attention) return `${choice.name} · ${r.blocks} AIC + ${2*r.blocks} AIV · ${r.tasks} 份任务 × ${r.depth} 块 · ${r.summary}`
  if (plan.linalg) return `${shape(p)} · ${choice.name} · ${r.blocks} AIV · ${r.parallel} 份并行 · 每核 UB ≤ ${bytes(r.used)} · Workspace ${bytes(r.workspace)}`
  if (plan.matmul) return `${shape(p)} → ${p.type} · ${choice.name} · ${r.blocks} ${plan.label} · ${r.rows}×${r.cols} 输出块 P · K × ${r.depth}`+
    (plan.directToUb?` · 1:${r.ratio} 直通 · 每 AIV ${p.ub} KiB · 每批 ≤ ${r.ubCalcM} 行（基块）`:plan.cv?` · UB × ${tiles-r.depth}（每次 ≤ ${r.ubCalcM} 行）`:'')
  const size=shape(p)+(segmented?'':` (${p.type}${p.rank?' · '+p.rank+'D':''})`)
  const cores=r.blocks+' 核分工'+(r.blocks>shown?`（图示 ${shown} 核）`:'')
  const parts=segmented?'任务':!p.rank?'分区':byInput?'输入区':'输出区'
  const equal=loop.whole || plan.lanes[0].first?.tiles===plan.lanes.at(-1).first?.tiles
  const scope=equal?'每区':'本区'
  const step=segmented?`每次最多搬 ${integer(r.tile)} 条边(T)`:
    `${scope}${loop.whole?'扫':''} ${integer(tiles)} 小块(T)`
  return `${size} → ${routeLabel(choice.name)} → ${cores} · ${integer(r.tasks)} 份${parts}(P) · ${step}`
}

export function exampleSummary(d,shown) {
  const {inputs,fields,facts,blocks}=d
  const {id,name}=d.choices[d.selected]
  const cores=blocks+' 核分工'+(blocks>shown?`（图示 ${shown} 核）`:'')
  const join=(size,work)=>`${size} → ${routeLabel(name)} → ${cores} · ${work}`
  if (facts?.h && facts.e!=null) {
    const {n,h,c,e}=facts
    return join(`${n} 组 · ${h} 头 · ${c} 通道 · ${e} 条边`,id==='task'?'每次算一组中的一个头':'每次算一组的所有头')
  }
  if ((id==='even' || id==='tail') && facts?.n && inputs.length>1) {
    const q=Math.floor(facts.n/blocks),r=facts.n%blocks
    return join(`共 ${integer(facts.n)} 项 (${inputs[1][1]})`,`每核 ${q} 项`+(r?`，前 ${r} 核各多 1 项`:''))
  }
  if (facts?.rank && inputs.length>1 && fields.length>1 && inputs[0][1].includes(' FP')) {
    const [src,type]=inputs[0][1].replaceAll(' × ','×').split(' ')
    const out=inputs[1][1].replaceAll(' × ','×')
    return join(`输入 ${src} → 输出 ${out} (${type} · ${facts.rank}D)`,
      `每区最多 ${fields[0][1]} · 每块最多 ${fields[1][1]} ${id==='rows'?'个行号':'项'}`)
  }
  return join(inputs.map(pair=>pair.join(' ')).join(' · '),fields.map(pair=>pair.join(' ')).join(' · '))
}
export const shortRange=(a,b,unit)=>`第 ${a+1}${a+1===b?'':'–'+b} ${unit}`
export function comparison(plan,other) {
  if (!other) return ''
  const t=plan.traffic.total,o=other.traffic.total
  return t===o ? '同量' : t>o ? `为其 ${+(Number(t)/Number(o)).toPrecision(3)} 倍` :
    `少 ${percent(o-t,o)}`
}
