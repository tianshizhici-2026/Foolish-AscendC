import {rect,label,icon,glyph,unit,shell} from './svg.js'

// Shared device coordinates. The block memory grid is drawn relative to
// its planning origin, while the element grid uses device coordinates.
export const device={width:1672,height:634,top:4,bottom:630,core:800,right:1656}
export const gm={x:15,y:8,w:556,h:618,extra:216,left:44,width:498}
export const l2={x:614,end:756}
export const gate={x:815,end:941}
export const ub={x:970,end:1338,top:49,bottom:333}
export const alu={x:1393,w:248,scalar:94,vector:158}

export function memoryShell(y=gm.y,height=gm.h) {
  return shell(gm.x,y,gm.w,height,'body main-store',14)+icon(34,y+17,glyph.gm)+
    `<text x="69" y="${y+37}" class="large-title">GM <tspan class="detail">· 全局显存</tspan></text>`
}

export function cacheShell(height=device.bottom-device.top) {
  return rect(l2.x,device.top,l2.end-l2.x,height,'cache-body',14)+
    icon(673,11,glyph.l2)+label(685,52,'L2 · 共享缓存','cache-title','middle')
}

export function bufferTitle(y) {
  return icon(ub.x+12,y+10,glyph.ub)+label(ub.x+43,y+27,'UB · 核内高速缓存','engine-title')
}

export function engine(id,y,compact=false,height=70,cube=false) {
  const {x,end}=gate
  const [name,caption]=id==='fix'?['FixPipe','搬出 L0C']:id==='mte2'?['MTE2',cube?'搬入 L1':'搬入引擎']:id==='mte3'?['MTE3','搬出引擎']:['DCache','逐点读取']
  const h=compact?30:height
  const cy=compact?y:y-12
  return unit(id,rect(x,y-h/2,end-x,h,'body engine',8)+icon(x+14,cy-11,glyph[id]??(id==='fix'?glyph.mte3:glyph.l2))+
    label(x+46,cy+6,name,'engine-title')+(compact?'':label((x+end)/2,y+18,caption,'gate-caption','middle')),
    'b-gate')
}

export function processorRow(id,y,h) {
  const {x,w}=alu
  if (id==='cube') return '<g class="processor-row" data-processor="cube">'+
    rect(x+8,y-h/2,w-16,h,'processor-bg',7)+
    label(x+w/2,y+6,'CUBE · 矩阵乘加 (MMAD)','engine-title','middle')+'</g>'
  const scalar=id==='scalar'
  return `<g class="processor-row" data-processor="${id}">`+rect(x+8,y-h/2,w-16,h,'processor-bg',7)+
    icon(x+19,y-11,scalar?glyph.host:glyph.vector)+label(x+53,y+7,scalar?'Scalar':'Vector','engine-title')+
    label(x+w-19,y+6,scalar?'标量控制':'向量批算','gate-caption','end')+'</g>'
}
