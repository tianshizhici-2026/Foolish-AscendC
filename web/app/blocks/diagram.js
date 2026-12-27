import {rect,label,path,icon,glyph,unit,centerText} from '../svg.js'
import {hostDiagram} from '../host.js'
import {sharedMemory,tensors} from './memory.js'
import {gm} from './gm-grid.js'
import {planningLayout,tilingArt,hostBoxes} from './tiling-art.js'
import {bufferLayout,bufferArt,ub} from './ub-art.js'

export const railWidth=232
const gate={x:815,end:941}
const alu={x:1393,w:248,scalar:94,vector:158}
const l2={x:614,end:756}
const gmOffset=-214

function engine(id,name,caption,y,enabled,compact) {
  const {x,end}=gate
  const h=compact?30:70
  const cy=compact?y:y-12
  return unit(id,rect(x,y-h/2,end-x,h,'body engine',8)+icon(x+14,cy-11,glyph[id]??glyph.l2)+
    label(x+46,cy+6,name,'engine-title')+(compact?'':centerText((x+end)/2,y+21,caption,'gate-caption')),
    'b-gate'+(enabled?'':' muted'))
}

function processor(compact,i) {
  const {x,w}=alu
  if (compact) return unit('compute',rect(1400,49,241,72,'body alu',9)+
    centerText(1520,74,'','mini-processor')+rect(1407,83,227,30,'b-chip',6)+
    centerText(1520,104,'','b-action'),'b-engine')
  let art=rect(x,49,w,284,'body alu',10)
  for (const [id,name,note] of [['scalar','Scalar','标量控制'],['vector','Vector','向量批算']]) {
    const y=alu[id]
    art+=`<g class="processor-row" data-processor="${id}">`+rect(x+8,y-27,w-16,54,'processor-bg',7)+
      icon(x+19,y-11,id==='scalar'?glyph.host:glyph.vector)+label(x+53,y+7,name,'engine-title')+
      label(x+w-19,y+6,note,'gate-caption','end')+'</g>'
  }
  art+=path('M1405 195H1629','hairline')+'<g class="math-lines"></g>'
  return unit('compute',art,'b-engine')+
    `<g data-values="${i}" tabindex="0" role="button" aria-label="看具体数值，查看当前输出偏移的元素运算">`+
    rect(1493,301,139,27,'values-bg',6)+centerText(1563,320,'看具体数值 ↗','values-label')+'</g>'
}

function tileRail(m) {
  if (!m.summary.cycles) return ''
  const n=m.summary.cycles
  let ticks=''
  for (let i=1;i<Math.min(48,n);i++) ticks+='M'+(i*railWidth/Math.min(n,48))+' 4v9'
  const tip='AIV '+m.id+' · 全程 '+n+' 块，点击进度定位'
  return `<g transform="translate(1403 16)" role="button" data-rail="${m.id}" aria-label="${tip}" tabindex="0"><title>${tip}</title>`+
    rect(0,0,railWidth,18,'b-touch',0)+rect(0,4,railWidth,9,'b-rail-track',3)+
    rect(0,4,0,9,'b-rail-done',3)+rect(0,4,0,9,'b-rail-current',3)+path(ticks,'b-grid')+
    '<circle r="5" cy="8.5" cx="0" class="b-rail-pointer off"/></g>'
}

function core(plan,m,i,geo,layout) {
  const {compact,read,write,h}=geo
  const {scan}=layout
  const attr=m.summary.cycles?`data-core="${m.id}" tabindex="0" role="button" aria-pressed="${!compact}" aria-label="切换到 AIV ${m.id}"`:''
  const head=`<g class="b-core-label unit-${i}" ${attr}><title></title>`+
    rect(815,8,102,32,'b-core-hit',8)+rect(815,13,5,22,'tl-core-marker',2)+
    centerText(867,31,'AIV '+m.id,'core-title')+label(932,30,'','b-ownership')+
    label(1384,30,'','b-iterations','end')+'</g>'
  const gates=compact?
    engine(scan?'dcache':'mte2',scan?'DCache':'MTE2','',read,true,true):
    engine('mte2','MTE2','搬入引擎',scan?201:read,!scan,false)+
    engine('dcache','DCache','逐点读取',scan?read:201,scan,false)
  return `<g class="core b-core ${compact?'compact':'selected'}" data-lane="${m.id}">`+
    rect(800,0,856,h,'core-body',15)+head+tileRail(m)+gates+
    engine('mte3','MTE3','搬出引擎',write,true,compact)+
    bufferArt(plan,layout,compact)+processor(compact,i)+'</g>'
}

function cache(i,geo) {
  const {read,write,compact}=geo
  const act=compact?33:201
  return `<g class="b-port" data-port="${i}">`+
    (i?path('M626 -4H744','hairline'):'')+
    rect(625,read-15,120,30,'b-l2-in',7)+centerText(685,read+6,'读入 →','b-port-in')+
    rect(625,write-15,120,30,'b-l2-out',7)+centerText(685,write+6,'← 写回','b-port-out')+
    centerText(685,act+6,'','b-port-act'+(!i && compact?' off':''))+'</g>'
}

// Every endpoint is on a face. Split inputs use the two horizontal gaps
// above and below the pair so even the far slot has an unobstructed route.
function channel(id,a,y,b,target=y,detour='',tone='',key='') {
  const d=`M${a} ${y}${detour || (y===target?'':'H'+(a+b)/2+'V'+target)}H${b}`
  const dx=a>b?9:-9
  return `<g class="channel ${tone}" data-channel="${id}" data-operand="${key}">`+path(d,'conduit')+
    `<path class="spark" d="${d}" pathLength="100"/>`+
    `<path class="arrowhead" transform="translate(${b} ${target})" d="M${dx} -5L0 0L${dx} 5Z"/></g>`
}

const center=b=>b.y+b.h/2
function routeLoad(b,read,scan,compact) {
  if (scan) return compact?channel('load',gate.end,read,1400,69,'H955V44H1390V69'):
    channel('load',gate.end,read,alu.x+8,alu.scalar,'H955V44H1379V'+alu.scalar)
  if (compact || !b) return channel('load',gate.end,read,ub.x)
  const y=center(b)
  const elbow=b.x>1000?`H955V${b.y+b.h+9}H${b.x-9}V${y}`:'H955V'+y
  return channel('load',gate.end,read,b.x,y,elbow,'',b.key)
}

function computeRoutes(state) {
  const {unit,reads,writes}=state
  const cpu=alu[unit],x=alu.x+8
  let art=''
  const order=(a,b)=>a.y-b.y || a.x-b.x
  const inputs=reads.slice().sort(order)
  for (const [i,b] of inputs.entries()) {
    const y=center(b)-(writes.includes(b)?10:0)
    const to=cpu-18+i*10
    const left=b.x+b.w<1200
    const start=left?b.y-9:y
    const elbow=1346+8*(start<to?inputs.length-i-1:i)
    const detour=(left?`H${b.x+b.w+6}V${start}`:'')+`H${elbow}V${to}`
    art+=channel('compute',b.x+b.w,y,x,to,detour,b.tone,b.key)
  }
  for (const [i,b] of writes.slice().sort(order).entries()) {
    const to=center(b)+(reads.includes(b)?12:0)
    const from=cpu+(writes.length>1?18+i*7:20)
    art+=channel('compute',x,from,b.x+b.w,to,`H${1378+i*8}V${to}`,b.tone+' return',b.key)
  }
  return art
}

export function routes(scene,i,op,state) {
  const {scan}=scene
  const {kind,transfer}=state
  const geo=scene.cores[i]
  const {compact,read,write}=geo
  const bank=scene.banks.find(b=>b.key===op?.port?.at)
  const port=bank?bank.port+gmOffset-geo.y:0
  const source=!compact && kind==='write'?transfer:null
  const dest=kind==='load'?transfer:null
  const from=source?center(source):write
  return channel('load',gm.x+gm.w,kind==='load'?port:read,l2.x,read,'','global-link')+
    channel('write',l2.x,write,gm.x+gm.w,kind==='write'?port:write,'','global-link')+
    channel('load',l2.end,read,gate.x)+routeLoad(dest,read,scan,compact)+
    channel('write',gate.x,write,l2.end)+channel('write',source?.x??ub.x,from,gate.end,write,'H955V'+write,'',source?.key)+
    (!compact && kind==='compute'?computeRoutes(state):'')
}

export function diagram(plan,timeline) {
  const {visible,chosen}=timeline
  const planning=planningLayout(timeline.host.model)
  const {header}=planning
  const normal=bufferLayout(plan)
  const scene={normal,final:plan.loop.merge?bufferLayout(plan,true):normal,
    width:1672,height:634,planning,controls:[],scan:normal.scan,
    host:{center:header+85,row:i=>header+35+i*50,extra:gm.extra},banks:tensors(plan),cores:[]}
  scene.control=tilingArt(plan,timeline,planning)+hostDiagram(plan,scene,hostBoxes(plan))+
    '<circle class="b-signal off" r="5"/>'
  const memory=`<g transform="translate(0 ${gmOffset})">${sharedMemory(plan,scene.banks)}</g>`
  const cacheShell=unit('l2',rect(l2.x,4,l2.end-l2.x,626,'cache-body',14)+
    icon(652,12,glyph.l2)+label(687,32,'L2','large-title')+centerText(685,52,'共享缓存','detail'))
  let body='',y=4
  for (const [i,m] of visible.entries()) {
    const compact=i!==chosen
    const geo={y,compact,h:compact?132:346,read:compact?72:119,write:compact?109:283}
    scene.cores.push(geo)
    body+=`<g class="worker" transform="translate(0 ${y})">`+cache(i,geo)+core(plan,m,i,geo,normal)+
      `<g data-stream="${i}" class="channels${scene.scan?' narrow-bus':''}"></g></g>`
    y+=geo.h+8
  }
  scene.art='<g class="b-device">'+memory+cacheShell+body+'</g>'
  return scene
}
