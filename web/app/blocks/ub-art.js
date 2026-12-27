import {escape,rect,label,path,icon,glyph,unit,centerText} from '../svg.js'
import {bytes} from './format.js'

export const ub={x:970,end:1338,top:49,bottom:333}

export function lockIcon(x,y) {
  return `<g transform="translate(${x} ${y})" class="ub-lock">`+
    path('M3 8V5a5 5 0 0 1 10 0V8M2 8H14Q16 8 16 10V18Q16 20 14 20H2Q0 20 0 18V10Q0 8 2 8ZM8 13v3','ub-lock-line')+'</g>'
}

// A box owns one or more physical slot keys, never just a color. The
// finish loop reuses the source buffer for self and reads two state arrays.
export function bufferLayout(plan,final=false) {
  const {loop,program,byRow,p,r}=plan
  const {ports}=program
  const scan=program.gate==='dcache'
  const boxes=[]
  function add(keys,name,short,position) {
    const key=keys[0],result=key===loop.output.key
    const tone=final && key==='src'?ports.self.tone:ports[key].tone
    const parts=r.parts.filter(b=>b.color===ports[key].tone)
    const capacity=parts.reduce((n,b)=>n+b.bytes,0)/(final && tone==='mint'?2:1)
    const [x,y,w,h]=position
    boxes.push({keys,key,name,short,tone,x,y,w,h,result,capacity,parts})
  }
  const left=[982,95,166,69],right=[1160,95,166,69],middle=[982,182,344,56]
  const bottom=[982,250,344,71]
  if (scan) {
    add(['out'],'输出暂存','out',bottom)
  } else if (!p.rank) {
    add(['X'],ports.X.name,ports.X.name,[982,95,166,102])
    add(['Y'],ports.Y.name,ports.Y.name,[1160,95,166,102])
    add(['Z'],ports.Z.name+' 输出槽',ports.Z.name,[982,218,344,103])
  } else if (final) {
    add(['state'],'状态','状态',left)
    add(['zero'],'零值','零值',right)
    add(['src'],ports.self.name+' · 读回初值',ports.self.name,middle)
    add(['out'],ports.out.name+' · 收尾结果',ports.out.name,bottom)
  } else {
    add(['index'],ports.index.name,byRow?'行索引':ports.index.name,left)
    const status=loop.merge?['state','zero']:['seen']
    const name=loop.merge?'状态与零值':byRow?'筛选掩码':'筛选掩码 / 命中状态'
    add(status,name,loop.merge?'状态与零值':'命中状态',byRow?right:middle)
    add(['src'],byRow?'命中源行 '+ports.src.name:ports.src.name,ports.src.name,byRow?middle:right)
    add(['out'],loop.merge?'本核局部副本':byRow?'整行累加':'输出累加',loop.merge?'局部副本':'累加',bottom)
  }
  boxes.sort((a,b)=>a.y-b.y || a.x-b.x)
  const slots=new Map()
  for (const box of boxes) for (const key of box.keys) slots.set(key,box)
  return {boxes,slots,final,scan}
}

function slotArt(box,progress) {
  const {x,y,w,h,tone,key,result}=box
  const wide=w>200
  const top=y+(h>90?34:h===56?23:27)
  const line=y+(h>90?73:h===56?45:54)
  const bar=result && progress
  return `<g class="allocation ${tone}" data-zone="${key}" data-loop-item="${result?'result':'feed'}">`+
    '<title></title>'+rect(x,y,w,h,'zone-face',8)+rect(x,y,0,h,'zone-fill',8)+
    rect(x,y,w,h,'zone-rim',8)+
    (result?lockIcon(x+12,top-17):'')+
    label(x+12,top,'','zone-name')+label(x+w-12,top,'','zone-bytes','end')+
    label(x+12,line,'','zone-status')+
    (wide?label(x+w-12,line,'','zone-detail','end'):'')+
    (bar?rect(x+12,y+h-10,w-24,5,'acc-track',2)+rect(x+12,y+h-10,0,5,'acc-done',2)+
      '<path class="acc-ticks"/>':'')+'</g>'
}

export function bufferArt(plan,layout,compact) {
  const {p,r}=plan
  const {x,end,top,bottom}=ub
  const title=r.parts.map(b=>b.name+'  '+bytes(b.bytes)).join('\n')+
    '\n已分配 '+bytes(r.used)+' · 可用 '+bytes(p.usable)+' · 预留 '+bytes(p.versionInfo.reserve)+
    '\n已用为当前驻留的有效数据，不含对齐填充和临时工作区。空槽标注分配容量，搬入时显示本次搬运量，就位后显示有效字节。'
  let art='<title>'+escape(title)+'</title>'
  if (compact) {
    art+=rect(x,top,411,72,'body buffer',9)+label(x+12,75,'UB','engine-title')+
      rect(x+51,63,147,10,'mini-track',4)+rect(x+51,63,0,10,'mini-used',4)+
      label(x+397,75,'','b-num','end')
  } else {
    art+=rect(x,top,end-x,bottom-top,'body buffer',10)+icon(x+12,59,glyph.ub)+
      label(x+43,76,'UB · 核内高速缓存','engine-title')+label(end-12,75,'','b-num','end')
    if (layout.scan) art+=rect(982,95,344,143,'bypass-box',8)+
      centerText(1154,135,'输入 index / src 绕过 UB','bypass-title')+
      centerText(1154,171,'GM → L2 → DCache → Scalar','bypass-route')+
      centerText(1154,209,'逐点读取，只有输出暂存于此','detail')
  }
  return unit('ub',art+'<g class="slot-list">'+slotsArt(plan,layout,compact)+'</g>','b-ub')
}

export function slotsArt(plan,layout,compact) {
  const {x}=ub,{loop}=plan
  const count=layout.boxes.length
  const width=(393-6*(count-1))/count
  return layout.boxes.map((box,i)=>{
    if (!compact) return slotArt(box,loop.whole || (loop.merge && !layout.final))
    const left=x+9+i*(width+6)
    return `<g class="allocation ${box.tone}" data-zone="${box.key}"><title></title>`+
      rect(left,84,width,29,'zone-face',5)+centerText(left+width/2,104,box.short,'mini-name')+'</g>'
  }).join('')
}
