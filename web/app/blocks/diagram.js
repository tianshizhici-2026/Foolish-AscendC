import {rect,label,path,icon,glyph,unit,centerText} from '../svg.js'
import {hostDiagram} from '../host.js'
import {sharedMemory,tensors} from './memory.js'
import {gm} from './gm-grid.js'
import {planningLayout,tilingArt,hostBoxes} from './tiling-art.js'
import {allocations,bufferArt,ub} from './ub-art.js'

export const railWidth=232
const gate={x:817,end:1009,mte2:73,dcache:119,mte3:165}
const alu={x:1425,w:215,scalar:73,vector:114,result:165}
const l2={x:614,end:756}
const pitch=210
const gmOffset=-214

function engine(id,name,caption,enabled) {
  const x=gate.x,y=gate[id]
  return unit(id,rect(x,y-19,gate.end-x,38,'body engine',8)+icon(x+10,y-11,glyph[id]??glyph.l2)+
    label(x+42,y+6,name,'engine-title')+label(gate.end-10,y+6,caption,'gate-caption','end'),
    'b-gate'+(enabled?'':' muted'))
}

function processor(plan) {
  const {processors}=plan.program
  const {x,w}=alu
  let art=rect(x,50,w,138,'body alu',10)
  for (const [id,name,note] of [['scalar','Scalar','标量控制'],['vector','Vector','向量批算']]) {
    const y=alu[id],on=processors.has(id)
    const cls=on?id==='vector' && plan.byRow?'wide':'enabled':'muted'
    art+='<g class="processor-row '+cls+'">'+rect(x+6,y-17,w-12,35,'processor-bg',6)+
      icon(x+14,y-11,id==='scalar'?glyph.host:glyph.vector)+label(x+47,y+6,name,'engine-title')+
      label(x+w-13,y+6,note,'gate-caption','end')+'</g>'
  }
  art+=rect(x+8,142,w-16,37,'b-chip',7)+centerText(x+w/2,167,'','b-action')
  return unit('compute',art,'b-engine')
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

function core(plan,m,i,chosen) {
  const selected=i===chosen,scan=plan.program.gate==='dcache'
  const attr=m.summary.cycles?`data-core="${m.id}" tabindex="0" role="button" aria-pressed="${selected}" aria-label="切换到 AIV ${m.id}"`:''
  const head=`<g class="b-core-label unit-${i}" ${attr}><title></title>`+
    rect(817,8,102,32,'b-core-hit',8)+rect(817,13,5,22,'tl-core-marker',2)+
    centerText(869,31,'AIV '+m.id,'core-title')+label(935,30,'','b-ownership')+
    label(1384,30,'','b-iterations','end')+'</g>'
  return `<g class="core b-core${selected?' selected':''}" data-lane="${m.id}">`+
    rect(800,0,856,198,'core-body',15)+head+tileRail(m)+
    engine('mte2','MTE2','搬入引擎',!scan)+engine('dcache','DCache','逐点读取',scan)+
    engine('mte3','MTE3','搬出引擎',true)+bufferArt(plan)+processor(plan)+'</g>'
}

function cache(i,m,scan) {
  const read=scan?gate.dcache:gate.mte2
  return `<g class="b-port" data-port="${i}">`+
    (i?path('M626 6H744','hairline'):'')+
    rect(625,read-16,120,32,'b-l2-in',7)+centerText(685,read+6,'读入 →','b-port-in')+
    rect(625,149,120,32,'b-l2-out',7)+centerText(685,171,'← 写回','b-port-out')+
    centerText(685,scan?84:123,'AIV '+m.id,'b-port-act')+'</g>'
}

// Wires occupy only the gaps between modules. Each leg ends on a port,
// never inside a label. GM cells are identified by their outline.
function channel(id,a,y,b,target=y,detour='') {
  const d=`M${a} ${y}${detour || (y===target?'':'H'+(a+b)/2+'V'+target)}H${b}`
  const back=a>b,dx=back?9:-9
  return `<g class="channel" data-channel="${id}">`+path(d,'conduit')+
    `<path class="spark" d="${d}" pathLength="100"/>`+
    `<path class="arrowhead" transform="translate(${b} ${target})" d="M${dx} -5L0 0L${dx} 5Z"/></g>`
}

// The GM port moves to the active bank. The bend stays in the gutter
// even when the bottom core is writing to the first output block.
export function routes(scene,i,op) {
  const {scan}=scene
  const kind=op?.kind
  const bank=scene.banks.find(b=>b.key===op?.port?.at)
  const port=bank?bank.port+gmOffset-scene.cores[i].y:0
  const read=scan?gate.dcache:gate.mte2
  const key=op?.slot??op?.key
  const slot=scene.zones[scene.ports[key]?.tone]
  const input=kind==='load' && slot?ub[slot]:ub.feed
  const result=kind==='write' && slot?ub[slot]:ub.result
  const load=scan?channel('load',gate.end,read,alu.x,alu.scalar,'H1029V44H1404V73'):
    channel('load',gate.end,read,ub.x,input)
  const calc=kind==='compute' && slot?ub[slot]+(slot==='feed'?10:0):ub.result
  const cpu=scene.vector?alu.vector:alu.scalar
  return channel('load',gm.x+gm.w,kind==='load'?port:read,l2.x,read)+
    channel('write',l2.x,gate.mte3,gm.x+gm.w,kind==='write'?port:gate.mte3)+
    channel('load',l2.end,read,gate.x)+load+
    channel('write',gate.x,gate.mte3,l2.end)+channel('write',ub.x,result,gate.end,gate.mte3)+
    (scan || op?.code==='InitLocal'?'':channel('compute',ub.end,ub.feed,alu.x,cpu))+
    channel('compute',alu.x,alu.result,ub.end,calc)
}

export function diagram(plan,timeline) {
  const {visible,chosen}=timeline
  const planning=planningLayout(timeline.host.model)
  const {header}=planning
  const zones={}
  for (const [key,parts] of Object.entries(allocations(plan)))
    for (const part of parts) zones[part.color]=key
  const scene={zones,ports:plan.program.ports,vector:plan.program.processors.has('vector'),width:1672,height:634,planning,controls:[],scan:plan.program.gate==='dcache',
    host:{center:header+85,row:i=>header+35+i*50,extra:gm.extra},banks:tensors(plan),cores:[]}
  scene.control=tilingArt(plan,timeline,planning)+hostDiagram(plan,scene,hostBoxes(plan))+
    '<circle class="b-signal off" r="5"/>'
  const memory=`<g transform="translate(0 ${gmOffset})">${sharedMemory(plan,scene.banks)}</g>`
  const cacheShell=unit('l2',rect(l2.x,8,l2.end-l2.x,618,'cache-body',14)+
    icon(652,16,glyph.l2)+label(687,36,'L2','large-title')+centerText(685,56,'共享缓存','detail'))
  let body=''
  for (const [i,m] of visible.entries()) {
    const y=8+i*pitch
    const geo={y,h:198}
    scene.cores.push(geo)
    body+=`<g transform="translate(0 ${y})">`+cache(i,m,scene.scan)+core(plan,m,i,chosen)+
      `<g data-stream="${i}" class="channels${plan.byRow?' vector-bus':''}${scene.scan?' narrow-bus':''}"></g></g>`
  }
  scene.art='<g class="b-device">'+memory+cacheShell+body+'</g>'
  return scene
}
