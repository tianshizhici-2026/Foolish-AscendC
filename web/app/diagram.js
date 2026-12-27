import { hostDiagram } from './host.js'
import { inactive } from './architecture.js'
import { format } from './execution.js'
import { operandAt } from './motion.js'
import { symbolFor } from './operations.js'
import { inactiveDiagram } from './inactive.js'
import { layout, connection, motion } from './layout.js'
import { rect, label, path, icon, glyph, centerText, unit, shell } from './svg.js'

const marker = (key, content, cls = '') => `<g class="${cls}" data-ref="${key}">${content}</g>`
const muted = yes => yes ? ' muted' : ''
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
function frameKey(scene) {
  const labels=[['compute','计算中'],['busy','读写中'],['arrived','刚到达'],['trace','关联数据'],['target','追踪目标']]
  const y=scene.host.offset+102
  const items=labels.map(([mark,name],i)=>{
    const x=32+i*112
    return `<g class="cell present slate" data-mark="${mark}">`+
      cellFrame(x,y,27,18)+(i===0 ? centerText(x,y+5,'+','key-sign') : '')+
      label(x+21,y+5.5,name,'key-label')+'</g>'
  })
  return '<defs><linearGradient id="compute-fill" x2="0" y2="1">'+
    '<stop stop-color="#2363ee"/><stop offset="1" stop-color="#113ca9"/></linearGradient></defs>'+
    `<g class="frame-key" role="img" aria-label="蓝底亮框表示计算中，虚线框表示读写中，绿色四角表示刚到达，细框表示关联数据，双框表示追踪目标">${items.join('')}</g>`
}
function tile(cell,surface,i,cls='',cacheKey='') {
  const [x,y]=surface.pos(i)
  const size=Math.min(19,Math.max(9,surface.h*.81))
  const value=`<text x="${x}" y="${y+size*.32}" text-anchor="middle" class="number" style="font-size:${size}px"></text>`
  const data=cacheKey==='' ? '' : ` data-cache="${cacheKey}"`
  return `<g class="cell ${cell.bank.color} ${cls}" data-cell="${cell.uid}" data-slot="${i}"${data}>` +
    cellFrame(x,y,surface.w,surface.h) + value + '</g>'
}
function storage(surface,name,cacheKey='') {
  return wells(surface,name) + surface.cells.map((cell,i)=>tile(cell,surface,i,name+'-value',cacheKey)).join('')
}

function globalMemory(gm) {
  const {x,y,right,h,rows} = gm
  const w = right-x
  let body = rect(x+10,y+12,w-20,h,'chip-layer rear',16) +
    rect(x+5,y+6,w-10,h,'chip-layer',16) + rect(x,y,w,h,'body main-store',16) +
    icon(x+18,y+17,glyph.gm) + label(x+53,y+37,'GM','large-title') +
    '<g data-memory-op="" class="op-chip op-primary off" role="button" tabindex="0"><title></title>'+
    rect(x+109,y+12,68,29,'chip-label',7)+centerText(x+143,y+32,'','chip-verb')+'</g>'+
    label(right-17,y+35,'全局显存 · HBM','detail','end') +
    path(`M${x+1} ${y+52}h${w-2}`,'hairline')
  for (const r of rows) {
    body+=wells(r.grid,'gm')
    if (!r.bank) continue
    body += `<g class="${r.bank.color}">` + label(x+17,r.y-29,r.bank.name,'tensor-tag') +
      label(right-16,r.y-30,r.bank.detail,'bytes','end') + '</g>'
    for (const cell of r.bank.cells) {
      const [cx,cy] = r.grid.pos(cell.i)
      body += tile(cell,r.grid,cell.i,'global-cell')
      body += marker(cell.uid, centerText(cx,cy+34,cell.index,'index'),'lane-index')
    }
  }
  body += path(`M${x+1} ${y+h-56}h${w-2}`,'hairline') +
    `<g id="gm-trace">${label(x+16,y+h-35,'','focus-id')}${label(right-16,y+h-35,'','focus-offset','end')}${label(x+16,y+h-12,'','focus-summary')}</g>`
  return unit('gm',body)
}

function cache(scene) {
  const {x,y,h,right} = scene.l2, w=right-x
  let body = shell(x,y,w,h,'body cache-body',12) + icon(x+11,y+12,glyph.l2) +
    label(x+43,y+31,'L2','unit-title') + label(right-10,y+30,'共享缓存','small-label','end') +
    path(`M${x+11} ${y+44}V${y+h-28}`,'cache-rail')
  for (const c of scene.cores) {
    const surface=c.grids.l2
    body += `<g class="cache-bank${muted(c.idle)}" data-owner="${c.id}">` +
      rect(x+21,surface.y-3,w-25,surface.rows*surface.dy+6,'bank',7) +
      storage(surface,'l2',c.id) + '</g>'
  }
  for (const r of scene.gm.rows) {
    for (const port of [r.inbound,r.outbound]) {
      const color=port.refs.length ? r.bank.color : 'vacant'
      body += `<g class="${color}"><circle cx="${x+11}" cy="${port.wire.a[1]}" r="4.3" class="cache-port"/></g>`
    }
  }
  return unit('l2',body+centerText(x+w/2,y+h-11,'硬件管理 · 访问值','foot'))
}

function localStore(c) {
  const {x,right}=c.local, {ub,scalar}=c.grids
  const counter=`<g data-occupancy="${c.id}"><title>已填格数 / 展示总格数，仅表示当前投影</title>`+
    label(right-11,c.y+64,'','occupancy','end')+'</g>'
  const art=rect(x,c.y+42,right-x,158,'body buffer',10)+
    icon(x+10,c.y+47,glyph.ub)+label(x+41,c.y+65,'UB','unit-title')+
    label(x+75,c.y+64,'核内高速缓存','slot-name')+
    counter+storage(ub,'ub')
  const reg=rect(x,c.y+213,right-x,33,'body register-file',7)+
    label(x+11,c.y+235,'寄存器','small-label')+storage(scalar,'scalar')
  return unit('ub',art,muted(!c.units.has('ub') && !ub.cells.length))+
    unit('scalar',reg,muted(!scalar.cells.length))
}

function engine(c) {
  const {x,right}=c.gate, w=right-x
  let art=''
  for (const [id,offset,title] of [['mte2',42,'MTE2'],['mte3',96,'MTE3']]) {
    const y=c.y+offset
    art+=unit(id,shell(x,y,w,45,'body engine',9)+
      icon(x+13,y+12,glyph[id])+centerText(x+83,y+20,title,'engine-title')+
      centerText(x+83,y+37,id==='mte2'?'搬入引擎':'搬出引擎','foot'),muted(!c.units.has(id)))
  }
  art+=unit('dcache',rect(x,c.y+151,w,95,'body engine',8) +
    centerText(x+w/2,c.y+168,'DCache','cache-label')+
    storage(c.grids.dcache,'dcache'),muted(!c.units.has('dcache') && !c.grids.dcache.cells.length))
  return art
}

function sign(x,y,symbol,cls,limit=33,h=24) {
  const w=Math.min(limit,Math.max(h,symbol.length*10+8))
  const fit=symbol.length*9>w-5 ? ` textLength="${w-6}" lengthAdjust="spacingAndGlyphs"` : ''
  return `<g class="op-sign ${cls}">`+rect(x-w/2,y-h/2,w,h,'sign-bg',6)+
    centerText(x,y+5.5,symbol,'operator').replace('<text ',`<text${fit} `)+'</g>'
}

function calculationData(c,calc,scene) {
  const {inputs,results}=c.grids
  const {indexed,sorted,targets}=calc
  let art=''
  const items=new Set()
  for (const edge of sorted) {
    const {u,operands,end,source}=edge
    const j=scene.edges.push(edge)-1
    const symbol=symbolFor(u)
    const relation = (body,cls) => `<g class="${cls}" data-relation="${j}"><title></title>${body}</g>`
    if (indexed) {
      art+=relation(path(edge.path,'signal-hit')+path(edge.path,'signal')+path(edge.path,'signal-flow')+
        `<path d="M${end[0]-4} ${end[1]-23}l4 7 4-7Z" class="signal-tip"/>`,'relation')
      // A fan-in may mix direct assignment and reduction on the same slot.
      // Draw only the selected primitive, above all the crossing paths.
      edge.tag=relation(sign((edge.start[0]+end[0])/2,c.y+169,symbol,'',62),'equation on-curve')
    } else {
      const sym=operands.length>1 && inputs.dy>=38 ? (symbol==='='?'→':'=') : symbol
      art+=relation(sign(end[0],c.y+169,sym,'',inputs.dx-3),'equation')
    }
    if (!operands.length) {
      art+=`<g class="${u.dest.bank.color}" data-literal="${u.event.begin}">` + frame(inputs,source.i,'literal') +
        centerText(edge.start[0],edge.start[1]+6,format(u.value),'number')+'</g>'
    }
    const display = (cell,k,cls) => {
      const slot=source.i+(k+Number(calc.hasKeys))*inputs.cols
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
      if (!indexed && k>0 && inputs.dy>=38) {
        const [px,py]=inputs.pos(source.i+k*inputs.cols)
        art+=relation(sign(px,py-inputs.dy/2,symbol,'between',inputs.dx-3,16),'equation')
      }
    }
    if (u.key) display(u.key,-1,'selector')
  }
  for (const edge of sorted) art+=edge.tag ?? ''
  for (const dest of targets) {
    const [cx,cy]=calc.dest(dest)
    const until=dest.changes.some(r=>r.at<=calc.until) ? calc.until : dest.changes.at(-1)?.at
    art+=`<g data-until="${until ?? 0}">` + tile(dest,results,dest.i,'operand result') + '</g>'
    art+=marker(dest.uid,centerText(cx,cy+26,`[${dest.index}]`,'index'),'lane-index')
  }
  return `<g data-panel="${calc.panel}" class="readouts">${art}</g>`
}

function calculation(c,scene) {
  const {x,right}=c.alu
  const w=right-x
  let art=shell(x,c.y+42,w,c.h-54,'body alu',12)
  for(const [id,title,left] of [['scalar','Scalar',x+10],['vector','Vector',x+158]]) {
    art+=unit(id,icon(left,c.y+47,glyph[id]||glyph.aiv)+
      label(left+28,c.y+65,title,'processor-label')+
      label(left+89,c.y+64,id==='scalar'?'标量控制':'向量批算','foot'),'processor'+muted(!c.units.has(id)))
  }
  art+=wells(c.grids.inputs,'operands')+wells(c.grids.results,'results')
  for (const calc of c.panels) art+=calculationData(c,calc,scene)
  return `<g class="compute" data-execution="${c.id}">${art}</g>`
}

function core(c,scene) {
  const y=c.y+24
  const name=`AIV ${c.number??c.id}`
  const title=label(c.x+51,y+7,name,'core-title')
  const noteWidth=[...c.note].reduce((n,ch)=>n+(ch.codePointAt(0)>127?15.5:9.4),0)
  const note=label(c.x+122,y+5,c.note,'core-range')
  let art=shell(c.x,c.y,c.right-c.x,c.h,'core-body',15) +
    icon(c.x+17,y-11,glyph.aiv) + (name.length>5 ? title.replace('<text ','<text textLength="63" lengthAdjust="spacingAndGlyphs" ') : title) +
    (noteWidth>168 ? note.replace('<text ','<text textLength="168" lengthAdjust="spacingAndGlyphs" ') : note)
  if (!c.idle) art+=`<g data-op-core="${c.id}" class="op-chip off" role="button" tabindex="0"><title></title>`+
    rect(910,y-16,206,31,'chip-outline',7)+rect(910,y-16,72,31,'chip-label',7)+
    centerText(946,y+5,'','chip-verb')+centerText(1049,y+5.5,'','chip-formula')+'</g>'
  for (const [id,x,title] of [['icache',1163,'ICache'],['scalar',1264,'Scalar'],['queue',1370,'指令队列']]) {
    art+=unit(id,centerText(x,y+5.5,title,'dispatch'))
  }
  art+=engine(c)+localStore(c)+calculation(c,scene)
  return `<g class="core${muted(c.idle)}" data-owner="${c.id}">${unit('aiv',art)}</g>`
}

function cable(scene, wire, color, refs, owner, idle=false) {
  const control=color==='control'
  const disabled=idle || (!control && !refs.length)
  const id=scene.wires.push({wire,refs,control,disabled})-1
  const tip=`translate(${wire.b}) rotate(${wire.angle})`
  return `<g class="wire ${color}${disabled?' unused':''}" data-link="${id}"${owner==null?'':` data-owner="${owner}"`}>` +
    path(wire.d,'cable-base') + path(wire.d,'flow-light') +
    `<g transform="${tip}"><path d="M-10-4.6 0 0-10 4.6-8 0Z" class="arrow-head"/></g>` +
    (control?'':`<circle cx="${wire.a[0]}" cy="${wire.a[1]}" r="3.4" class="out-port"/>`) + '</g>'
}

function links(scene) {
  let art=''
  const control = (wire,stage,c) => {
    art+=cable(scene,wire,'control',[],c?.id,c?.idle)
    if (!c?.idle) scene.controls.push({stage,travel:motion(wire.points)})
  }
  const bus = ({wire,refs},owner) => {
    const first=refs[0]
    const cell=first?.cell ?? first?.g
    art+=cable(scene,wire,cell?.bank.color ?? 'slate',refs,owner)
  }
  const cy=scene.host.center
  for (const c of scene.cores) {
    const y=c.y+24
    control({d:`M1440,${cy}H1454Q1464,${cy} 1464,${cy+10}V${y-10}Q1464,${y} 1454,${y}H1440`,
      a:[1440,cy], b:[1440,y], angle:180, points:[[1440,cy],[1464,cy],[1464,y],[1440,y]]},'aiv',c)
    for (const [a,b] of [[1198,1230],[1298,1328]]) art+=cable(scene,connection([a,y],[b,y]),'control',[],c.id,c.idle)
    for (const route of Object.values(c.buses)) bus(route,c.id)
  }
  for (const row of scene.gm.rows) {
    bus(row.inbound)
    bus(row.outbound)
  }
  return art
}

export function diagram(plan) {
  const scene = {...layout(plan), wires:[],edges:[],controls:[],channels:[],overviewAt:new Map()}
  for (const c of scene.cores) {
    scene.channels.push(...c.channels)
    if (!c.calc) continue
    // The overview preserves the result before reuse by later phases.
    for (const cell of c.calc.output.cells) {
      if (cell.changes.some(rev=>rev.at<=c.calc.until)) scene.overviewAt.set(cell,c.calc.until)
    }
  }
  let art = hostDiagram(plan,scene) + frameKey(scene) + globalMemory(scene.gm) + cache(scene)
  for (const c of scene.cores) art+=core(c,scene)
  art+=links(scene) + '<g id="packets" pointer-events="none"></g>'
  if (plan.cores.length>1 && plan.steps.some(s=>s.barrier)) {
    art+='<g id="rendezvous" class="off">'
    for (const c of scene.cores.slice(1,plan.cores.length)) {
      const y=c.y-8, cx=(c.x+c.right)/2
      art+=path(`M${c.x+18} ${y}H${c.right-18}`,'sync-line')+
        rect(cx-72,y-11,144,22,'sync-tag',7)+centerText(cx,y+5,'','sync-name')
    }
    art+='</g>'
  }
  const idle=inactive(plan).filter(item=>!chipParts.has(item.id))
  return {...scene,art,unused:inactiveDiagram(idle),viewBox:`0 0 ${scene.width} ${scene.height}`}
}
