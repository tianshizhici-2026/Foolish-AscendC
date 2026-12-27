import {escape,rect,label,path,icon,glyph,unit,shell,centerText,fitted} from '../svg.js'
import {motion} from '../layout.js'
import {inactive} from '../architecture.js'
import {inactiveDiagram} from '../inactive.js'
import {hostDiagram} from '../host.js'
import {ledger,sharedMemory,tensors} from './memory.js'
import {gm} from './gm-grid.js'
import {planningLayout,tilingArt} from './tiling-art.js'
import {bytes,interval,percent} from './format.js'

const end=(x,y,text,cls)=>label(x,y,text,cls,'end')
function buffer(plan,y,geo) {
  const {p,r}=plan
  const capacity=p.ub*1024
  const groups=new Map()
  for (const part of r.parts) {
    if (!groups.has(part.color)) groups.set(part.color,[])
    groups.get(part.color).push(part)
  }
  const parts=r.parts.map(part=>`${part.name}   ${bytes(part.bytes)}`)
  const title=`每核 UB   ${bytes(capacity)}\n${parts.join('\n')}\n预留   ${bytes(p.versionInfo.reserve)}\n剩余   ${bytes(p.usable-r.used)}\n浅色为分配空间，深色为当前有效数据。`
  let art=`<title>${escape(title)}</title>`+rect(793,y+56,287,182,'body buffer',11)+
    icon(806,y+68,glyph.ub)+label(838,y+87,'UB','unit-title')+
    fitted(1066,y+86,`分配 ${bytes(r.used)} / ${p.ub} KiB`,'b-num',189,8.9,'end')
  let offset=0
  const w=260,h=16,rows=4
  art+=rect(806,y+99,w,h*rows,'b-track',3)
  function allocate(length,cls,tone) {
    const from=offset/capacity*rows,to=(offset+length)/capacity*rows
    offset+=length
    let out=''
    for (let i=0;i<rows;i++) {
      const start=Math.max(i,from),finish=Math.min(i+1,to)
      if (finish<=start) continue
      const left=806+(start-i)*w,top=y+99+i*h,width=(finish-start)*w
      out+=rect(left,top,width,h,cls,0)
      if (tone) {
        const group=geo.buffers[tone]
        group.cells.push({left,top,width,bytes:(finish-start)*capacity/rows})
        out+=rect(left,top,0,h,'b-used',0)
      }
    }
    return out
  }
  for (const [n,[tone,bank]] of [...groups].entries()) {
    const size=bank.reduce((a,b)=>a+b.bytes,0)
    const x=807+(n%2)*131,top=y+190+Math.floor(n/2)*27
    const name=plan.model.legend?.[tone]??bank[0].name
    geo.buffers[tone]={size,cells:[]}
    art+=`<g class="b-resident ${tone}" data-allocation="${tone}">`+
      allocate(size,'b-area',tone)+rect(x,top-11,10,10,'b-key',2)+
      fitted(x+15,top,name,'b-legend',31,8.7)+end(x+120,top,bytes(size),'b-legend-size')+'</g>'
  }
  offset=p.usable
  art+=allocate(p.versionInfo.reserve,'b-reserve')
  let grid=''
  for (let i=1;i<16;i++) grid+=`M${806+i*w/16} ${y+99}v${h*rows}`
  for (let i=1;i<rows;i++) grid+=`M806 ${y+99+i*h}h${w}`
  art+=path(grid,'b-grid')
  if (groups.size<3) art+=label(807,y+219,`可用空间占用 ${percent(r.used,p.usable)}`,'small-label')
  return unit('ub',art,'b-ub')
}

function processor(program,y) {
  const vector=program.processors.has('vector')
  const scalar=program.processors.has('scalar')
  const top=y+56
  let body=shell(1127,top,294,182,'body alu',13)
  body+=`<g class="${scalar?'':'muted'}">`+icon(1143,top+12,glyph.host)+label(1174,top+31,'Scalar','engine-title')+'</g>'+
    `<g class="${vector?'':'muted'}">`+icon(1296,top+12,glyph.vector)+label(1327,top+31,'Vector','engine-title')+'</g>'+
    path(`M1141 ${top+43}h265`,'hairline')
  const y1=top+78
  let traces=''
  for (let i=-1;i<=1;i++) {
    const d=i*13
    traces+=`M1151 ${y1+d}h21l${Math.abs(i)*7} ${-i*7}h18M1398 ${y1+d}h-21l${-Math.abs(i)*7} ${-i*7}h-18`
  }
  body+=path(traces,'b-circuit')+rect(1200,top+57,148,42,'b-chip',9)+
    centerText(1274,top+85,'Compute','b-compute')+centerText(1274,top+129,'','b-action')+
    centerText(1274,top+157,'','b-detail')
  return unit('compute',body,'b-engine')
}

function engine(name,id,x,y,active) {
  return unit(id,rect(x,y,128,50,'body engine',9)+icon(x+12,y+14,glyph[id]??glyph.l2)+
    label(x+46,y+31,name,'engine-title'),`b-gate${active?'':' muted'}`)
}
function crossbar(y) {
  const ports=[['指令队列',1131,98],['Scalar',1251,82],['ICache',1354,70]]
  return ports.map(([name,x,w],i)=>rect(x,y+13,w,28,'b-control',7)+
    centerText(x+w/2,y+33,name,'dispatch')+
    (i?path(`M${x} ${y+27}h-14m4-4-4 4 4 4`,'b-command'):'')).join('')
}
export const railWidth=736
function tileRail(lane,y) {
  const n=lane.summary.cycles
  if (!n) return ''
  const ticks=Math.min(64,n)
  const w=Math.max(3,railWidth/n)
  let lines=''
  for (let i=1;i<ticks;i++) lines+=`M${i*railWidth/ticks} 4v8`
  const hint=`AIV ${lane.id} · 全程 ${n} 块，${ticks===n?'每格一块':'按比例压缩'}。点击跳至该核对应块。`
  return label(626,y+254,'Tile','b-rail-label')+
    `<g transform="translate(680 ${y+240})" role="button" data-rail="${lane.id}" aria-label="${hint}" tabindex="0"><title>${hint}</title>`+
    rect(0,0,railWidth,16,'b-touch',0)+rect(0,4,railWidth,8,'b-rail-track',2)+
    rect(0,4,0,8,'b-rail-done',2)+path(lines,'b-grid')+
    rect(0,3,w,10,'b-rail-current',2)+
    '<circle r="5" cy="8" cx="0" class="b-rail-pointer off"/></g>'
}
function core(plan,selection,lane,y,program,geo) {
  const {r,p}=plan
  const {id,task,summary}=lane
  const selected=id===selection.point.core,scan=program.gate==='dcache'
  const ownership=task ? r.owner+' '+(plan.byRow?interval({size:task.range.size,start:task.range.start/p.c,end:task.range.end/p.c}):interval(task.range)) :
    summary.rounds?'本轮无任务':'没有分配任务'
  const tag=task?.tiles ? `${task.tiles} 块` : '无块'
  const attr=summary.cycles ? `data-core="${id}" tabindex="0" role="button" aria-pressed="${selected}" aria-label="切换到 AIV ${id}"` : ''
  let content=rect(607,y,833,258,'core-body',16)+
    `<g class="b-core-label" ${attr}><title>${escape(`AIV ${id} · ${ownership}\n本核共 ${summary.rounds} 轮、${summary.cycles} 块`)}</title>`+
    rect(621,y+9,106,36,'b-core-hit',9)+rect(621,y+15,5,24,'tl-core-marker unit-'+geo.index,2)+
    centerText(674,y+34,'AIV '+id,'core-title')+
    fitted(741,y+33,ownership,'b-ownership',232,9.4)+fitted(1112,y+33,tag,'b-iterations',130,8.8,'end')+'</g>'+
    crossbar(y)+engine('MTE2','mte2',624,y+67,!scan)+engine('DCache','dcache',624,y+123,scan)+
    engine('MTE3','mte3',624,y+179,true)+buffer(plan,y,geo)+processor(program,y)+tileRail(lane,y)
  return `<g data-lane="${id}" class="core b-core${selected?' selected':''}${summary.rounds?'':' b-parked'}">${content}</g>`
}
function cache(y,i,lane) {
  const text=lane?`AIV ${lane.id}`:'空闲'
  const top=y+62
  return `<g class="b-port" data-port="${i}">`+rect(421,top,132,170,'b-cache',10)+
    centerText(487,top+25,text,'cache-label')+rect(432,top+39,110,35,'b-l2-in',6)+
    centerText(487,top+62,'读入 →','b-port-in')+centerText(487,top+97,'','b-port-act')+
    rect(432,top+112,110,35,'b-l2-out',6)+centerText(487,top+135,'← 写回','b-port-out')+'</g>'
}

function connector(points,cls) {
  const [x,y]=points.at(-1),[x0,y0]=points.at(-2)
  const angle=Math.atan2(y-y0,x-x0)*180/Math.PI
  return `<g class="b-leg ${cls}">`+path('M'+points.join('L'),'b-wire')+
    `<path transform="translate(${x} ${y}) rotate(${angle})" class="b-tip" d="M-9-5 0 0-9 5-7 0Z"/></g>`
}
function routes(scene,i,lane) {
  const {y}=scene.cores[i]
  const scan=scene.scan
  const loadY=y+(scan?148:92),writeY=y+204
  const cacheIn=y+118,cacheOut=y+192
  const routes={}
  const load=[[355,scene.banks[0].port],[375,scene.banks[0].port],[375,cacheIn],[410,cacheIn]]
  const fromCache=[[564,cacheIn],[584,cacheIn],[584,loadY],[624,loadY]]
  const toCache=[[624,writeY],[592,writeY],[592,cacheOut],[564,cacheOut]]
  const ports=(a,b)=>[[a,loadY],[b,loadY]]
  const back=(a,b)=>[[a,writeY],[b,writeY]]
  const bypass=[[752,loadY],[773,loadY],[773,y+50],[1103,y+50],[1103,y+108],[1127,y+108]]
  for (const t of scene.banks) {
    const a=[328,t.port],b=[375,t.port],d=[393,t.port]
    routes['load'+t.key]=[a,b,[375,cacheIn],...fromCache,
      ...(scan?[...bypass,[1195,y+108]]:[[752,loadY],[793,loadY],[946,y+115]])]
    routes['write'+t.key]=[[950,y+150],[799,y+150],[799,writeY],[752,writeY],...toCache,
      [393,cacheOut],d,a]
  }
  routes.compute=scan ? [[1138,y+108],[1198,y+134],[1130,y+170],[1080,y+170],[966,y+150]] :
    [[991,y+127],[1080,y+111],[1127,y+111],[1198,y+134],[1127,y+170],[1080,y+170],[950,y+150]]
  scene.cores[i].routes=routes
  let links=connector(load,'b-in')+connector(fromCache,'b-in')+
    connector(scan?bypass:ports(752,793),'b-in')+
    connector(back(793,752),'b-out')+connector(toCache,'b-out')+
    connector([[410,cacheOut],[393,cacheOut],[393,scene.banks.at(-1).port],[355,scene.banks.at(-1).port]],'b-out')
  if (!scan) links+=connector([[1080,y+111],[1127,y+111]],'b-inner b-in')
  links+=connector([[1127,y+170],[1080,y+170]],'b-inner b-out')
  return `<g data-legs="${i}" class="${lane?'':'b-parked'}">${links}</g>`
}
function overlay(i) {
  return `<g class="b-anim off" data-stream="${i}"><path class="b-trail"/><g class="b-moving">`+
    rect(-40,-14,80,28,'b-parcel',6)+path('M-32-7h12V7h-12zM-26-7V7M-32 0h12','b-grip')+
    centerText(6,5,'','b-packet-text')+'</g></g>'
}
export function diagram(plan,selection,alternative,reason,peer,timeline) {
  const {program}=timeline
  const planning=planningLayout(timeline.host.model)
  const {header,offset}=planning
  const scene={width:1480+gm.extra,height:1154+offset,activeBottom:1041+offset,planning,
    controls:[],scan:program.gate==='dcache',host:{offset:120+offset,center:header+85,
      row:i=>header+35+i*50,detail:header+188,extra:gm.extra},banks:tensors(plan),cores:[]}
  const control=tilingArt(plan,timeline,planning)+hostDiagram(plan,scene)
  let art='',wire='',device='',data=''
  const lanes=timeline.visible.map(m=>selection.lanes.find(l=>l.id===m.id)??{id:m.id,task:m.first,summary:m.summary})
  const active=new Set(['host','pcie','ts','aiv','icache','scalar','queue','gm','l2','mte2','mte3','ub','dcache','vector'])
  const cacheShell=shell(410,222,154,808,'cache-body',13)+icon(427,240,glyph.l2)+
    label(466,260,'L2','large-title')+end(549,258,'共享','small-label')+
    path('M416 277v733M558 277v733','cache-rail')
  art+=sharedMemory(plan,scene.banks,peer)+ledger(plan,selection,alternative,reason)
  for (let i=0;i<3;i++) {
    const y=222+i*275, lane=lanes[i]
    scene.cores.push({y,h:258,index:i,routes:{},buffers:{}})
    const pts=[[1440,header+85],[1464,header+85],[1464,y+offset+27],[1424,y+offset+27]].map(([x,y])=>[x+gm.extra,y])
    wire+=path('M'+pts.join('L'),'b-command')
    if (lane) scene.controls.push({stage:'aiv',travel:motion(pts),color:'control'})
    device+=cache(y,i,lane)
    if (!lane) {
      device+=`<g class="b-ghost">${rect(607,y,833,258,'core-body',16)}${icon(974,y+100,glyph.aiv)}${centerText(1023,y+152,'未分配的核心槽位','detail')}</g>`
      continue
    }
    device+=core(plan,selection,lane,y,program,scene.cores[i])
    data+=routes(scene,i,lane)
  }
  for (const t of scene.banks.slice(1,-1))
    data+=path(`M355 ${t.port}h20`,'b-wire b-stub')
  // Keep the physical ports fixed. Only the current transfer and the
  // fill level of its memory regions move during playback.
  art+=`<g transform="translate(${gm.extra} 0)">`+unit('l2',cacheShell)+device+data+
    `<g class="b-streams">${lanes.map((_,i)=>overlay(i)).join('')}</g></g>`+
    `<g transform="translate(${gm.extra/2} 487)">${inactiveDiagram(inactive({active}))}</g>`
  scene.art=control+wire+`<g class="b-device" transform="translate(0 ${offset})">${art}</g>`+
    '<g class="b-streams">'+lanes.map((_,i)=>`<circle class="b-signal off" data-signal="${i}" r="5"/>`).join('')+'</g>'
  return scene
}
