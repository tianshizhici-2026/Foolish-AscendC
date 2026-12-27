import {escape,rect,label,path,icon,glyph,unit,fitted} from '../svg.js'
import {bytes} from './format.js'

export const ub={x:1049,end:1384,aux:96,feed:129,result:165}

export function lockIcon(x,y) {
  return `<g transform="translate(${x} ${y})" class="ub-lock">`+
    path('M3 8V5a5 5 0 0 1 10 0V8M2 8H14Q16 8 16 10V18Q16 20 14 20H2Q0 20 0 18V10Q0 8 2 8ZM8 13v3','ub-lock-line')+'</g>'
}

// Group the actual aligned allocations, including scratch and masks.
// Status buffers need not have the same lifetime as the input tile.
export function allocations(plan) {
  const {r,loop,program}=plan
  const first=program.ops.tile.sequence.find(o=>o.kind==='load')
  const groups={aux:[],feed:[],result:[]}
  for (const part of r.parts) {
    const key=part.color===loop.output.tone?'result':
      part.color==='mint' || (!plan.p.rank && part.color===first?.port.tone)?'aux':'feed'
    groups[key].push(part)
  }
  return groups
}

export function bufferArt(plan) {
  const {p,r,loop}=plan
  const scan=plan.program.gate==='dcache'
  const {x,end}=ub
  const groups=allocations(plan)
  const title=r.parts.map(b=>b.name+'  '+bytes(b.bytes)).join('\n')+
    '\n可用 '+bytes(p.usable)+' · 预留 '+bytes(p.versionInfo.reserve)
  let art='<title>'+escape(title)+'</title>'+rect(x,50,end-x,138,'body buffer',10)+
    icon(x+12,58,glyph.ub)+label(x+44,75,'UB · 核内高速缓存','engine-title')+
    fitted(end-12,74,'已分配 '+bytes(r.used),'b-num',113,9,'end')
  if (scan) art+=rect(x+10,86,315,58,'bypass-box',7)+label(x+23,110,'输入绕过 UB','bypass-title')+
    label(x+23,133,'DCache 直接送到 Scalar','detail')
  for (const key of ['aux','feed','result']) {
    const center=ub[key]
    const parts=groups[key]
    if (!parts.length) continue
    const size=parts.reduce((n,b)=>n+b.bytes,0)
    const detail=parts.map(b=>b.name+'  '+bytes(b.bytes)).join('\n')
    const attrs=key==='aux' && p.rank?'':` data-loop-item="${key}"`
    const lock=key==='result' && loop.whole
    art+=`<g class="allocation zone-${key} ${parts[0].color}" data-zone="${key}"${attrs}>`+
      '<title>'+escape(detail)+'</title>'+rect(x+9,center-14,317,29,'zone-face',6)+
      (lock?lockIcon(x+18,center-10):'')+
      label(x+(lock?42:20),center+6,'','zone-name')+label(end-18,center+6,bytes(size),'zone-bytes','end')+'</g>'
  }
  return unit('ub',art,'b-ub'+(scan?' bypass':''))
}
