import {simtElementDiagram} from './simt-element.js'
import { hostDiagram } from './host.js'
import { inactive } from './architecture.js'
import { displayed } from './execution.js'
import { slotLabel } from './provenance.js'
import { operandAt, resultAt } from './motion.js'
import { symbolFor } from './operations.js'
import { inactiveDiagram } from './inactive.js'
import { layout } from './layout.js'
import { memoryShell, cacheShell, bufferTitle, engine, processorRow } from './chip.js'
import { rect, label, path, centerText, unit, fitted, tensorTag, escape } from './svg.js'

const marker = (key, content, cls = '') => `<g class="${cls}" data-ref="${key}">${content}</g>`
const chipParts = new Set(['gm','l2','mte2','mte3','dcache','ub','scalar','vector'])

// A physical slot has no tensor label, address binding or time range. The
// second layer holds only values and the interaction targets for the trace.
function frame(surface,i,cls) {
  const [cx,cy]=surface.pos(i), {w,h}=surface
  return rect(cx-w/2,cy-h/2,w,h,cls,Math.min(6,h/4))
}
function wells(surface,name) {
  let art=`<g class="lattice" data-grid="${name}" data-capacity="${surface.capacity}">`
  for (let i=0;i<surface.capacity;i++) art+=frame(surface,i,'well')
  return art+'</g>'
}
// A fixed inset rim doubles as the moving light during a calculation.
// Corner marks use their own path so they fit rectangular memory slots.
function cellFrame(cx,cy,w,h) {
  const x=cx-w/2,y=cy-h/2,r=Math.min(6,h/4)
  const inset=Math.min(2.2,h*.17,w*.15), arm=Math.min(6,h*.28,w*.26)
  const corners=`M${x} ${y+arm}v-${arm}h${arm} M${x+w-arm} ${y}h${arm}v${arm} `+
    `M${x} ${y+h-arm}v${arm}h${arm} M${x+w-arm} ${y+h}h${arm}v-${arm}`
  return rect(x,y,w,h,'cell-frame',r)+
    `<rect class="cell-rim" x="${x+inset}" y="${y+inset}" width="${w-2*inset}" height="${h-2*inset}" rx="${Math.max(1,r-inset)}" pathLength="100"/>`+
    path(corners,'cell-corners')
}
const computeFill='<defs><linearGradient id="compute-fill" x2="0" y2="1">'+
  '<stop stop-color="#2363ee"/><stop offset="1" stop-color="#113ca9"/></linearGradient></defs>'

function tile(cell,surface,i,cls='',cacheKey='') {
  const [x,y]=surface.pos(i)
  const size=Math.min(cls==='global-cell'?25:21,Math.max(9,surface.h*(surface.h<20 ? .97 : .81)),surface.w*.78)
  const value=`<text x="${x}" y="${y+size*.32}" text-anchor="middle" class="number" style="font-size:${size}px"></text>`
  const data=cacheKey==='' ? '' : ` data-cache="${cacheKey}"`
  const label=surface.labelHeight && (surface.showLabel?.(i)??true) && slotLabel(cell)
  const caption=label?`<g style="font-size:${surface.labelHeight-2}px">`+
    fitted(x,y+surface.h/2+surface.labelHeight-1,label,'slot-name',surface.w, (surface.labelHeight-2)*.62,'middle')+'</g>':''
  return `<g class="cell ${cell.bank.color} ${cls}" data-cell="${cell.uid}" data-slot="${i}"${data}>` +
    cellFrame(x,y,surface.w,surface.h) + value + caption + '</g>'
}
function storage(surface,name,cacheKey='') {
  return wells(surface,name) + surface.cells.map((cell,i)=>tile(cell,surface,i,name+'-value',cacheKey)).join('')
}

function globalMemory(gm) {
  let body=memoryShell(gm.y,gm.h)+
    '<g data-memory-op="" class="op-chip op-primary off" role="button" tabindex="0"><title></title>'+
    rect(478,18,76,29,'chip-label',7)+centerText(516,38,'','chip-verb')+'</g>'
  for (const r of gm.rows) {
    const {top,h,bank,grid,index}=r
    const output=bank.output,workspace=bank.role==='workspace'
    const source=bank.detail.match(/^[xyz]Gm\b/)?.[0]
    const detail=source?bank.detail.replace(source,bank.size+' 项'):bank.detail
    if (gm.matrix) {
      const {x,w}=r
      const title=bank.name+' · '+(workspace?'GM Workspace':bank.meaning??bank.detail)
      const info=bank.shape?.[0]>1?bank.shape.join('×')+(bank.dtype?' '+bank.dtype:''):''
      const reserve=info?92:0
      body+=`<g class="b-bank ${bank.color}${output?' gm-result':workspace?' gm-workspace':''}" data-bank="${escape(bank.name)}">`+
        '<title>'+escape(title+' · '+bank.detail)+'</title>'+rect(x,top,w,h,'b-bank-bg',10)+
        fitted(x+10,top+21,title,'tensor-tag',w-reserve-22,11)+
        fitted(x+w-10,top+21,info,'bytes',reserve,9,'end')+wells(grid,'gm')
      const topCell=grid.pos(0)[1]-grid.h/2
      if (bank.detail && topCell-top>53 && !title.endsWith(bank.detail))
        body+=fitted(x+10,top+42,bank.detail,'bytes',w-20,9)
      for (const cell of bank.cells) {
        const [cx,cy]=grid.pos(cell.i)
        body+=tile(cell,grid,cell.i,'global-cell')+
          marker(cell.uid,fitted(cx,cy+grid.h/2+15,cell.index,'index',grid.w-1,9,'middle'),'lane-index')
      }
      body+='</g>'
      continue
    }
    body+=`<g class="b-bank ${bank.color}${output?' gm-result':workspace?' gm-workspace':''}" data-bank="${escape(bank.name)}">`+
      (source?`<title>${escape(bank.detail)}</title>`:'')+rect(30,top,526,h,'b-bank-bg',10)+tensorTag(44,top+23,bank.name,workspace?'核间中转 · Workspace':bank.meaning)+
      (r.side?fitted(44,top+h-13,detail,'bytes',205,9):fitted(542,top+22,detail,'bytes',292,9,'end'))+wells(grid,'gm')
    for (const cell of bank.cells) {
      const [cx,cy]=grid.pos(cell.i)
      const y=cy+grid.h/2+(h<80?13:19)
      body+=tile(cell,grid,cell.i,'global-cell')+
        marker(cell.uid,fitted(cx,y,cell.index,'index',grid.w,8.5,'middle'),'lane-index')
    }
    if (index===0) {
      body+=path(`M44 ${top+h-66}H542`,'hairline')+
        '<g id="gm-trace">'+label(44,top+h-41,'','focus-id')+label(542,top+h-41,'','focus-offset','end')+
        label(44,top+h-15,'','focus-summary')+'</g>'
    }
    body+='</g>'
  }
  const policy=gm.h-35
  if (gm.matrix) body+=path(`M44 ${policy-68}H542`,'hairline')+
    '<g id="gm-trace">'+label(44,policy-42,'','focus-id')+label(542,policy-42,'','focus-offset','end')+
    label(44,policy-15,'','focus-summary')+'</g>'
  body+=rect(30,policy,526,32,'gm-policy',7)+label(44,policy+22,'点击输出格追踪数值来源','gm-policy-label')+
    label(542,policy+22,'悬停查看地址','small-label','end')
  return unit('gm',body)
}

function cache(scene) {
  const {x,y,h,right}=scene.l2
  let body=cacheShell(h)+path(`M${x+11} ${y+60}V${y+h-10}`,'cache-rail')
  for (const c of scene.cores) {
    const surface=c.grids.l2
    body+=`<g class="cache-bank" data-owner="${c.id}">`+
      rect(x+16,surface.y-3,right-x-22,surface.rows*surface.dy+6,'bank',7)+
      storage(surface,'l2',c.id)+'</g>'
  }
  for (const r of scene.gm.rows) {
    for (const port of [r.inbound,r.outbound]) {
      if (port.refs.length) body+=`<g class="${r.bank.color}"><circle cx="${x+11}" cy="${port.wire.a[1]}" r="4.3" class="cache-port"/></g>`
    }
  }
  return unit('l2',body)
}

// Display aliases only. Keep the recorded names for addresses and formulas.
const bufferNames=new Map([
  ['mask','辅助缓冲'],['seen','辅助缓冲'],['acc','输出累加'],
  ['partial','局部累加'],['局部累加结果','局部累加'],
  ['xLocal','X'],['yLocal','Y'],['zLocal','Z 输出'],
  ['x','X'],['y','Y'],['z','Z 输出'],
  ['base','self'],['merged','合并结果'],['write','输出暂存'],['output','输出暂存'],
])

function bufferCaptions(ub) {
  let art=''
  const side=ub.gutter>0
  const width=side ? ub.gutter-10 : ub.dx*ub.cols-4
  const wrapped=ub.rows>ub.groups.size
  for (const [bank,{start,span}] of ub.groups) {
    const [cx,cy]=ub.pos(start)
    const x=side ? ub.x-10 : cx-ub.w/2
    const y=side ? cy+(span-1)*ub.dy/2 : cy-ub.h/2-10
    const name=bank.caption ?? bufferNames.get(bank.name) ?? bank.name
    const full=name==='局部累加' ? '局部累加结果' : name
    const tip=bank.name==='mask' ? 'mask · 筛选掩码' : bank.name
    const title=full===tip ? full : full+' · '+tip
    let text=side ? name : full
    if (side) {
      const chars=[...text]
      const limit=chars.some(ch=>ch.codePointAt(0)>255) ? 4 : 7
      if (!bank.caption && chars.length>limit) text=chars.slice(0,limit-1).join('')+'…'
    }
    if (wrapped && start) art+=path(`M${ub.x-ub.gutter} ${cy-ub.dy/2}h${ub.gutter+ub.dx*ub.cols}`,'hairline')
    const size=Math.min(18,ub.dy*.8)
    art+=`<g class="${bank.color}" data-ub-bank="${escape(bank.key)}" style="--caption-size:${size}px">`+
      '<title>'+escape(title)+'</title>'+
      fitted(x,side?y+size*.34:y,text,'bank-caption',width,11,side?'end':'start')+'</g>'
  }
  return art
}

function cubeStore(c) {
  const {x,right}=c.local
  const {rows,mte1}=c.storage
  const captions={l1:'一级缓存',l0a:'左矩阵',l0b:'右矩阵',bt:'偏置',l0c:'累加缓存'}
  let art=''
  for (const {bank,surface,y,h,x:left,w} of rows) {
    const space=bank.space.toUpperCase()
    const caption=bank.caption??captions[bank.space]??bank.detail
    if (left!=null) {
      const title=space+' · '+bank.name+' · '+caption
      art+=unit(bank.space,rect(left,y,w,h,'body buffer',7)+
        fitted(left+w/2,y+17,title,'cube-level',w-12,10,'middle')+
        storage(surface,bank.space),'cube-store '+bank.color)
      continue
    }
    const compact=h<36
    const title=compact?space+' · '+bank.name:space+' · '+caption
    art+=unit(bank.space,rect(x,y+1,right-x,h-2,'body buffer',7)+
      fitted(x+9,y+(compact?h/2+5:h*.45),title,'cube-level',120,9)+
      (compact?'':fitted(x+9,y+h*.45+16,bank.name+'  '+(bank.dtype??''),'cube-bank',120,8))+
      storage(surface,bank.space),'cube-store '+bank.color)
  }
  if (mte1) art+=unit('mte1',rect(x+5,mte1[1]-10,right-x-10,20,'bridge',6)+
    centerText(mte1[0],mte1[1]+5,'↓  MTE1 · LoadData  ↓','bridge-name'))
  return art
}

function localStore(c) {
  const {x,right}=c.local, {ub,scalar}=c.grids
  const counter=`<g data-occupancy="${c.id}"><title>已填格数 / 展示总格数，仅表示当前投影</title>`+
    label(right-12,c.top+26,'','b-num occupancy','end')+'</g>'
  const contents=ub.rowsByBank?ub.rowsByBank.map(({bank,surface,x,y,w,h})=>{
    const title=bank.name+(bank.caption?' · '+bank.caption:'')
    return `<g class="${bank.color}" data-ub-bank="${escape(bank.key)}" style="--caption-size:15px">`+
      rect(x,y,w,h,'matrix-buffer',6)+fitted(x+w/2,y+17,title,'bank-caption',w-10,10,'middle')+
      storage(surface,'ub')+'</g>'
  }).join(''):bufferCaptions(ub)+storage(ub,'ub')
  const art=rect(x,c.top,right-x,c.ubBottom-c.top,'body buffer',10)+
    bufferTitle(c.top)+counter+contents
  const reg=scalar?unit('scalar',rect(x,c.bottom-33,right-x,33,'body register-file',7)+
    label(x+11,c.bottom-11,'寄存器','small-label')+storage(scalar,'scalar')):''
  return unit('ub',art,'b-ub')+reg
}

function engines(c) {
  const {x,end}=c.gate
  const {dcache}=c.grids
  if (c.kind==='aic') return engine('mte2',c.read,false,c.gateH,true)+engine('fix',c.write,false,c.gateH)
  const bypass=c.directInput && !c.units.has('mte2')
  let art=(bypass?centerText((x+end)/2,c.read-15,'C2V · 直达','c2v-port'):
    engine('mte2',c.read,false,c.gateH))+engine('mte3',c.write,false,c.gateH)
  if (dcache) art+=unit('dcache',rect(x,c.bottom-96,end-x,96,'body engine',8)+
    centerText((x+end)/2,c.bottom-78,'DCache','cache-label')+storage(dcache,'dcache'))
  return art
}

function sign(x,y,symbol,cls,limit=33,h=24) {
  const width=[...symbol].reduce((total,ch)=>total+(ch.codePointAt(0)>255?15:10),0)
  const w=Math.min(limit,Math.max(h,width+8))
  const fit=width>w-5 ? ` textLength="${w-6}" lengthAdjust="spacingAndGlyphs"` : ''
  return `<g class="op-sign ${cls}">`+rect(x-w/2,y-h/2,w,h,'sign-bg',6)+
    centerText(x,y+5.5,symbol,'operator').replace('<text ',`<text${fit} `)+'</g>'
}

function calculationData(c,calc,scene) {
  const {inputs,results}=c.grids
  const {indexed,sorted,targets}=calc
  const separate=!c.grids.ub?.rowsByBank && inputs.dy>=38
  let art=''
  const items=new Set()
  for (const edge of sorted) {
    const {u,operands,end}=edge
    const j=scene.edges.push(edge)-1
    const symbol=symbolFor(u)
    const relation = (body,cls) => `<g class="${cls}" data-relation="${j}"><title></title>${body}</g>`
    if (indexed) {
      art+=relation(path(edge.path,'signal-hit')+path(edge.path,'signal')+path(edge.path,'signal-flow')+
        `<path d="M${end[0]-4} ${c.signalEnd-6}l4 7 4-7Z" class="signal-tip"/>`,'relation')
      // A fan-in may mix direct assignment and reduction on the same slot.
      // Draw only the selected primitive, above all the crossing paths.
      edge.tag=relation(sign((edge.start[0]+end[0])/2,c.signY,symbol,'',62),'equation on-curve')
    } else {
      const sym=u.event.op==='mmad' && operands.length%2===0
        ? Array(operands.length/2).fill('×').join(' + ')
        : operands.length>1 && separate ? (symbol==='='?'→':'=') : symbol
      art+=relation(sign(end[0],c.signY,sym,'',inputs.dx-3),'equation')
    }
    if (!operands.length) {
      art+=`<g class="${u.dest.bank.color}" data-literal="${u.event.begin}">` + frame(inputs,edge.column,'literal') +
        fitted(edge.start[0],edge.start[1]+6,displayed(u),'number',inputs.w-2,12,'middle')+'</g>'
    }
    const display = (cell,k,cls) => {
      const slot=edge.column+(k+Number(calc.hasKeys))*inputs.cols
      if (items.has(slot)) return
      items.add(slot)
      // Keep the exact revision that travelled into this operand port.
      // Another element in the instruction can overwrite its source slot.
      const read=u.parents.find(r=>r.cell===cell)
      art+=`<g data-arrival="${operandAt(u.event)}" data-until="${read.at}">`+
        tile(cell,inputs,slot,cls)+'</g>'
    }
    for (const [k,v] of operands.entries()) {
      display(v,k,'operand')
      if (!indexed && u.event.op!=='mmad' && k>0 && separate) {
        const [px,py]=inputs.pos(edge.column+k*inputs.cols)
        art+=relation(sign(px,py-inputs.dy/2,symbol,'between',inputs.dx-3,16),'equation')
      }
    }
    if (u.key) display(u.key,-1,'selector')
  }
  for (const edge of sorted) art+=edge.tag ?? ''
  for (const dest of targets) {
    const [cx,cy]=calc.dest(dest)
    const until=dest.changes.some(r=>r.at<=calc.until) ? calc.until : dest.changes.at(-1)?.at
    const column=calc.column(dest)
    const start=calc.parallel?` data-arrival="${resultAt(calc.edges[column].u.event)}"`:''
    art+=`<g data-until="${until ?? 0}"${start}>`+tile(dest,results,column,'operand result')+'</g>'
    art+=marker(dest.uid,fitted(cx,cy+results.h/2+(c.h<230?14:18),slotLabel(dest)||`[${dest.index}]`,'index',results.dx-2,8.5,'middle'),'lane-index')
  }
  return `<g data-panel="${calc.panel}" class="readouts">${art}</g>`
}

function calculation(c,scene) {
  const {x,w}=c.alu
  let art=rect(x,c.top,w,c.bottom-c.top,'body alu',10)+
    (c.kind==='aic'?processorRow('cube',c.scalar,c.processorH):
      processorRow('scalar',c.scalar,c.processorH)+processorRow('vector',c.vector,c.processorH))+
    wells(c.grids.inputs,'operands')+wells(c.grids.results,'results')
  for (const calc of c.panels) art+=calculationData(c,calc,scene)
  return `<g class="compute" data-execution="${c.id}">${art}</g>`
}

function core(c,scene) {
  const y=c.y+24
  const name=c.label
  const cube=c.kind==='aic'
  const work=c.note.replace('stride ','每行对齐 ')
    .replace(/^offset (\d+) · len (\d+)$/,(_,start,n)=>`从下标 ${start} 开始 · 共 ${n} 项`)
  const head=`<g class="unit-${c.id}"><title>${escape(c.note)}</title>`+rect(815,y-16,102,32,'b-core-hit',8)+
    rect(815,y-11,5,22,'tl-core-marker',2)+fitted(867,y+7,name,'core-title',87,12,'middle')+
    (cube?rect(927,y-13,82,26,'cube-tag',6)+centerText(968,y+5,'Cube 核','cube-name'):'')+
    fitted(cube?1020:932,y+6,work,'b-ownership',cube?350:433,10)+'</g>'
  const chip=`<g data-op-core="${c.id}" class="op-chip off" role="button" tabindex="0"><title></title>`+
    rect(1393,y-16,248,31,'chip-outline',7)+rect(1393,y-16,81,31,'chip-label',7)+
    centerText(1434,y+5,'','chip-verb')+centerText(1557,y+5.5,'','chip-formula')+'</g>'
  const art=rect(c.x,c.y,c.right-c.x,c.h,'core-body',15)+head+chip+
    engines(c)+(cube?cubeStore(c):localStore(c))+calculation(c,scene)
  return `<g class="core b-core ${c.kind}" data-owner="${c.id}">${unit(c.kind,art)}</g>`
}

function links(scene) {
  let art=''
  function bus({wire,refs},owner) {
    if (!refs.length) return
    const cell=refs[0].cell??refs[0].g
    const id=scene.wires.push({wire,refs})-1
    const tip=`translate(${wire.b}) rotate(${wire.angle})`
    art+=`<g class="wire ${cell.bank.color}${wire.direct?' c2v':''}" data-link="${id}"${owner==null?'':` data-owner="${owner}"`}>`+
      path(wire.d,'cable-base')+path(wire.d,'flow-light')+
      `<g transform="${tip}"><path d="M-10-4.6 0 0-10 4.6-8 0Z" class="arrow-head"/></g>`+
      `<circle cx="${wire.a[0]}" cy="${wire.a[1]}" r="3.4" class="out-port"/></g>`
  }
  for (const c of scene.cores) for (const route of Object.values(c.buses)) bus(route,c.id)
  for (const row of scene.gm.rows) {
    bus(row.inbound)
    bus(row.outbound)
  }
  for (const {from,to} of scene.direct) {
    const y=to.y-46
    art+='<g class="c2v-label"><title>'+escape(from.label+' → '+to.label)+'</title>'+
      rect(816,y-14,346,28,'c2v-tag',9)+centerText(989,y+5,'FixPipe → UB · 片上直通 · '+to.label,'c2v-name')+'</g>'
  }
  return art
}

export function diagram(plan) {
  if (plan.simt) return simtElementDiagram(plan)
  const scene = {...layout(plan), wires:[],edges:[],controls:[],channels:[],overviewAt:new Map()}
  for (const c of scene.cores) {
    scene.channels.push(...c.channels)
    if (!c.calc) continue
    // The overview preserves the result before reuse by later phases.
    for (const cell of c.calc.output.cells) {
      if (cell.changes.some(rev=>rev.at<=c.calc.until)) scene.overviewAt.set(cell,c.calc.until)
    }
  }
  const control=hostDiagram(plan,scene)+'<g id="host-packets" pointer-events="none"></g>'
  let art=computeFill+globalMemory(scene.gm)+cache(scene)
  for (const c of scene.cores) art+=core(c,scene)
  art+=links(scene) + '<g id="packets" pointer-events="none"></g>'
  if (plan.cores.length>1 && plan.steps.some(s=>s.barrier)) {
    const cv=plan.cores.some(c=>c.kind==='aic')
    art+=`<g id="rendezvous" class="off${cv?' cv-sync':''}">`
    for (const c of scene.cores.slice(1,plan.cores.length)) {
      const previous=scene.cores[c.id-1]
      if (plan.mix==='1:1' && c.number!==previous.number || plan.mix==='1:2' && previous.kind===c.kind && !c.directInput) continue
      const y=c.y-(cv?16:6), half=c.directInput?310:cv?125:72, cx=(c.x+c.right)/2
      art+=path(`M${c.x+18} ${y}H${c.right-18}`,'sync-line')+
        rect(cx-half,y-11,half*2,22,'sync-tag',7)+centerText(cx,y+5,'','sync-name')
    }
    art+='</g>'
  }
  const idle=inactive(plan).filter(item=>!chipParts.has(item.id))
  return {...scene,art,control,unused:inactiveDiagram(idle),viewBox:`0 0 ${scene.width} ${scene.height}`}
}
