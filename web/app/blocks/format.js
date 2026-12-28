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
  const coords=p.ptr?[Math.floor(index/p.width),Math.floor(index/p.c)%p.h,index%p.c]:
    p.rank?[Math.floor(index/p.c),index%p.c]:[index]
  return p.primary.name+'['+coords.join(', ')+']'
}
export const shape=p=>p.ptr?`N ${p.n} · H ${p.h} · C ${p.c} · E ${integer(p.e)}`:p.rank ? `${p.e}×${p.c} → ${p.n}×${p.c}` : `${integer(p.input)} 项`
export const shortRange=(a,b,unit)=>`第 ${a+1}${a+1===b?'':'–'+b} ${unit}`
export function comparison(plan,other) {
  if (!other) return ''
  const t=plan.traffic.total,o=other.traffic.total
  return t===o ? '同量' : t>o ? `为其 ${+(Number(t)/Number(o)).toPrecision(3)} 倍` :
    `少 ${percent(o-t,o)}`
}
