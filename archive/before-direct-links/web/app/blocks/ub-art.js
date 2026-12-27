import {escape,rect,label,path,icon,glyph,unit,centerText,fitted} from '../svg.js'
import {bytes,percent} from './format.js'

// A capacity map and two live areas share one UB. These addresses in
// drawing space are also the actual endpoints of the animated transfers.
export const ubGeometry={x:806,w:260,input:162,output:207,first:879,width:87}
export function lockIcon(x,y) {
  return `<g transform="translate(${x} ${y})" class="ub-lock">`+
    path('M3 8V5a5 5 0 0 1 10 0V8M2 8H14Q16 8 16 10V18Q16 20 14 20H2Q0 20 0 18V10Q0 8 2 8ZM8 13v3','ub-lock-line')+'</g>'
}
function liveAreas(y) {
  const {x,w,input,output,first,width}=ubGeometry
  const operands=[0,1].map(i=>{
    const left=first+i*(width+4)
    return `<g class="ub-operand" data-operand="${i}"><title></title>`+
      rect(left,y+input-13,width,26,'ub-operand-bg',6)+
      rect(left+7,y+input-4,8,8,'ub-dot',2)+
      centerText(left+49,y+input+5,'','ub-name')+'</g>'
  }).join('')
  const feed=rect(x,y+input-17,w,34,'ub-feed-bg',7)+
    rect(x+5,y+input-13,62,26,'ub-tile-bg',13)+centerText(x+36,y+input+5,'','ub-tile-no')+
    operands+centerText(x+w/2,y+input+5,'','ub-feed-note')
  const result=rect(x,y+output-21,w,42,'ub-result-bg',7)+
    rect(x+1.5,y+output-19.5,w-3,39,'ub-rim',6)+
    lockIcon(x+10,y+output-10)+
    centerText(x+53,y+output+6,'','ub-id')+centerText(x+128,y+output+5,'','ub-size')+
    label(x+w-10,y+output+5,'','ub-state','end')
  return '<g data-loop-item="feed" class="ub-feed" role="group"><title></title>'+feed+'</g>'+
    '<g data-loop-item="result" class="ub-result" role="group"><title></title>'+result+'</g>'
}

export function bufferArt(plan,y,geo) {
  const {p,r}=plan
  const capacity=p.ub*1024
  const groups=new Map()
  for (const part of r.parts) {
    if (!groups.has(part.color)) groups.set(part.color,[])
    groups.get(part.color).push(part)
  }
  const parts=r.parts.map(part=>`${part.name}   ${bytes(part.bytes)}`)
  const title=`每核 UB   ${bytes(capacity)}\n${parts.join('\n')}\n预留   ${bytes(p.versionInfo.reserve)}\n剩余   ${bytes(p.usable-r.used)}\n浅色为分配空间，深色为有效数据。每格为容量的 1/64。`
  let art=`<title>${escape(title)}</title>`+rect(793,y+56,287,182,'body buffer',11)+
    icon(806,y+68,glyph.ub)+label(838,y+87,'UB','unit-title')+
    fitted(1066,y+86,`已分配 ${percent(r.used,p.usable)}`,'b-num',189,8.9,'end')
  const w=260,h=10,rows=4
  let offset=0
  art+=rect(806,y+98,w,h*rows,'b-track',3)
  function allocate(length,cls,tone) {
    const from=offset/capacity*rows,to=(offset+length)/capacity*rows
    offset+=length
    let out=''
    for (let i=0;i<rows;i++) {
      const start=Math.max(i,from),finish=Math.min(i+1,to)
      if (finish<=start) continue
      const left=806+(start-i)*w,top=y+98+i*h,width=(finish-start)*w
      out+=rect(left,top,width,h,cls,0)
      if (tone) {
        const group=geo.buffers[tone]
        group.cells.push({left,top,width,bytes:(finish-start)*capacity/rows})
        out+=rect(left,top,0,h,'b-used',0)
      }
    }
    return out
  }
  for (const [tone,bank] of groups) {
    const size=bank.reduce((a,b)=>a+b.bytes,0)
    const name=plan.model.legend?.[tone]??bank[0].name
    geo.buffers[tone]={size,cells:[],name,detail:bank.map(b=>b.name+' '+bytes(b.bytes)).join('\n')}
    art+=`<g class="b-resident ${tone}" data-allocation="${tone}"><title></title>`+
      allocate(size,'b-area',tone)+'</g>'
  }
  offset=p.usable
  art+=allocate(p.versionInfo.reserve,'b-reserve')
  let grid=''
  for (let i=1;i<16;i++) grid+=`M${806+i*w/16} ${y+98}v${h*rows}`
  for (let i=1;i<rows;i++) grid+=`M806 ${y+98+i*h}h${w}`
  art+=path(grid,'b-grid ub-grid')+liveAreas(y)
  return unit('ub',art,'b-ub')
}
