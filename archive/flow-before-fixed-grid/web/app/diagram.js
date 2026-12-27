import { inactive, hardware } from './architecture.js'
import { format } from './execution.js'
import { operandAt } from './motion.js'
import { inactiveDiagram } from './inactive.js'
import { layout, connection, motion } from './layout.js'
import { rect, label, path, icon, glyph, centerText, unit, shell } from './svg.js'

const home = unit => hardware.get(unit)?.label ?? unit
const marker = (key, content, cls = '') => `<g class="${cls}" data-ref="${key}">${content}</g>`

function tile(cell, x, y, w, h, cls='', cacheKey='') {
  const value = label(x, y + (h < 28 ? 5 : 6), '·', 'number', 'middle')
  const contents = rect(x-w/2,y-h/2,w,h,'cell-frame',Math.min(7,h/4)) + value
  return `<g class="cell ${cell.bank.color} ${cls}" data-cell="${cell.uid}"${cacheKey ? ` data-cache="${cacheKey}"` : ''}>${contents}</g>`
}

function host(plan) {
  function stage(id, x, w, [heading,detail]) {
    const tag = id === 'tiling' || id === 'launch' ? 'host' : id
    return unit(tag, rect(x, 15, w, 66, 'control-body', 11) +
      icon(x + 13, 36, glyph[id]) + label(x + 47, 43, heading, 'host-title') +
      label(x + 47, 65, detail, 'caption'), `stage-${id}`, id)
  }
  return stage('host', 15, 157, plan.route[0]) + stage('tiling', 230, 324, plan.route[1]) +
    stage('launch', 618, 286, plan.route[2]) + stage('pcie',973,158,['PCIe','任务下发']) +
    stage('ts',1206,234,['STARS / TS','设备调度'])
}

function globalMemory(gm) {
  const {x,y,right,h,rows} = gm
  const w = right-x
  let body = rect(x+10,y+12,w-20,h,'chip-layer rear',16) +
    rect(x+5,y+6,w-10,h,'chip-layer',16) + rect(x,y,w,h,'body main-store',16) +
    icon(x+18,y+17,glyph.gm) + label(x+53,y+37,'GM','large-title') +
    label(right-17,y+35,'全局内存 · HBM','detail','end') +
    path(`M${x+1} ${y+52}h${w-2}`,'hairline')
  for (const r of rows) {
    body += `<g class="${r.bank.color}">` + label(x+17,r.y-29,r.bank.name,'tensor-tag') +
      label(right-16,r.y-30,r.bank.detail,'bytes','end') + '</g>'
    for (const cell of r.bank.cells) {
      const [cx,cy] = r.pos(cell.i)
      body += tile(cell,cx,cy,Math.min(56,r.dx-5),34,'global-cell')
      body += marker(cell.uid, centerText(cx,cy+34,cell.index,'index'),'lane-index')
    }
  }
  body += path(`M${x+1} ${y+h-56}h${w-2}`,'hairline') +
    `<g id="gm-trace">${label(x+16,y+h-35,'','focus-id')}${label(right-16,y+h-35,'','focus-offset','end')}${label(x+16,y+h-12,'','focus-summary')}</g>`
  return unit('gm',body)
}

function cache(shape) {
  const {x,y,h,right} = shape.l2, w=right-x
  let body = shell(x,y,w,h,'body cache-body',12) + icon(x+11,y+12,glyph.l2) +
    label(x+43,y+31,'L2','unit-title') + label(right-10,y+30,'共享缓存','small-label','end') +
    path(`M${x+12} ${y+44}V${y+h-28}`,'cache-rail')
  for (const c of shape.cores) {
    if (!c.cacheSize) continue
    body += `<g class="cache-bank" data-owner="${c.id}">` +
      rect(x+21,c.cacheTop-2,w-26,c.cacheSize+4,'bank',7)
    for (const p of c.channels) {
      if (!p.cached) continue
      p.cells.forEach((cell,i) => {
        const [cx,cy]=p.cachePoint(i)
        body += tile(cell,cx,cy,27,p.cells.length>4?21:24,'mini',p.uid)
      })
    }
    body += '</g>'
  }
  for (const r of shape.gm.rows) {
    for (const store of r.directions)
      body += `<g class="${r.bank.color}"><circle cx="${x+12}" cy="${r.port(store)}" r="5" class="cache-port"/></g>`
  }
  return unit('l2',body+centerText(x+w/2,y+h-11,'硬件管理 · 访问值','foot'))
}

function localStore(c) {
  const {x,right}=c.local
  const used = [...new Set(c.banks.map(bank=>bank.space))]
  const owner = used.includes('ub') ? 'ub' : used[0]
  const names = used.map(home).join(' · ')
  const extra = [...c.units].filter(id=>hardware.get(id).role==='compute' && id!==c.calc?.processor)
  let art = rect(x,c.y+42,right-x,c.h-55,'body buffer',10) +
    icon(x+10,c.y+48,glyph[owner] || glyph.ub) +
    label(x+41,c.y+66,names,'store-title') +
    extra.map((id,i) => unit(id, label(right-10-i*65,c.y+65,home(id),'companion','end'))).join('')
  for (const line of c.rows) {
    const {bank, cy, wide, pitch} = line
    let data = label(x+9,wide ? cy-21 : cy+5,bank.name,'local-name')
    for (const cell of bank.cells) {
      const [cx,y]=line.pos(cell.i)
      data += tile(cell,cx,y,Math.min(47,pitch-2.5),wide?28:31,pitch<30?'mini':'')
    }
    art += `<g class="${bank.color}" data-buffer="${bank.id}">${data}</g>`
  }
  return unit(owner,art)
}

function engine(c) {
  const {x,right}=c.gate, w = right-x
  const cx=(x+right)/2, start=c.y+42
  let art = ''
  if (c.hasRead) {
    let read = shell(x,start,w,c.boundary-start-5,'body engine',9) +
      centerText(cx,start+23,home(c.reader),'engine-title')
    for (const channel of c.channels.filter(p=>!p.store)) {
      const cy=channel.gateY
      read += `<g class="${channel.global.color}">` + path(`M${x+20} ${cy}h54m-7-6 7 6-7 6`,'engine-arrow')+'</g>'
    }
    art += unit(c.reader,read)
  }
  if (c.hasWrite) {
    const y = c.boundary+5, h=c.y+c.h-13-y
    art += unit(c.writer,shell(x,y,w,h,'body engine',8) +
      centerText(cx,y+h/2+6,home(c.writer),'engine-title'))
  }
  return art
}

function calculation(c,scene) {
  const {calc,alu}=c
  const {x,right}=alu
  const w=right-x
  if (!calc) return unit('scalar',shell(x,c.y+42,w,c.h-55,'body alu')+
    centerText(x+w/2,c.y+c.h/2,'数据搬运','unit-title'))
  const {processor,op,indexed,edges,sorted,targets} = calc
  const selector = edges.find(e=>e.u.key)?.u.key?.bank
  let art = shell(x,c.y+42,w,c.h-55,'body alu',12) +
    icon(x+10,c.y+47,glyph[processor] || glyph.aiv) +
    label(x+42,c.y+65,home(processor),'unit-title') +
    label(right-12,c.y+64,selector ? `${selector.name} → ${op}` : op,'small-label','end')
  const items = new Set()
  for (const edge of sorted) {
    const {u,operands,start,end} = edge
    const j = scene.edges.push(edge)-1
    const gate = item => `<g data-arrival="${operandAt(u.event)}">${item}</g>`
    if (!indexed) {
      const pitch = Math.min(57,(w-20)/calc.sources.length-3)
      const column = rect(start[0]-pitch/2,start[1]-16,pitch,end[1]-start[1]+32,'equation-bg',7)
      art += marker(u.dest.uid,column,'equation')
    } else {
      art += `<g class="relation" data-relation="${j}">` + path(edge.path,'signal') + path(edge.path,'signal-flow') +
        `<path d="M${end[0]-4} ${end[1]-30}l4 7 4-7Z" class="signal-tip"/></g>`
    }
    if (!operands.length) {
      art+=`<g class="${u.dest.bank.color}">` + centerText(start[0],start[1]+6,format(u.value),'number') +
        centerText(start[0],(start[1]+end[1])/2,'↓','operator') + '</g>'
    }
    for (const [k,v] of operands.entries()) {
      const [px,py] = calc.input(edge.source,k)
      const id = `${v.uid}/${px}/${py}`
      if (items.has(id)) continue
      items.add(id)
      const cellWidth = Math.min(48,(w-20)/calc.sources.length-3)
      const value = tile(v,px,py,cellWidth,27,'operand')
      art += gate(v===u.dest ? `<g data-until="${u.event.begin}">${value}</g>` : value)
      if (!indexed) {
        const next = k+1===operands.length?end[1]:calc.input(operands[0],k+1)[1]
        art += centerText(px,(py+next)/2+5,operands.length===1 ? '↓' : k+1===operands.length?'=':op,'operator')
      }
    }
    if (u.key) art += gate(tile(u.key,start[0],start[1]-32,Math.min(37,(w-20)/calc.sources.length-2),24,'mini selector'))
  }
  for (const dest of targets) {
    const [cx,cy] = calc.dest(dest)
    const until = dest.changes.some(r=>r.at<=calc.until) ? calc.until : dest.changes.at(-1)?.at
    art += `<g data-until="${until ?? 0}">` + tile(dest,cx,cy,Math.min(53,(w-20)/targets.length-3),28,'operand result') + '</g>'
    if (indexed) {
      art += marker(dest.uid,centerText(cx,cy+25,`[${dest.index}]`,'index'),'lane-index')
    }
  }
  return unit(processor,art,'arithmetic')
}

function core(c, scene) {
  const y=c.y+24
  let art=shell(c.x,c.y,c.right-c.x,c.h,'core-body',15) +
    icon(c.x+17,y-11,glyph.aiv) + label(c.x+51,y+7,`AIV ${c.id}`,'core-title') +
    label(c.x+130,y+5,c.note,'core-range')
  for (const [id,x,title] of [['icache',1109,'ICache'],['scalar',1216,'Scalar'],['queue',1350,'指令队列']]) {
    art+=unit(id,centerText(x,y+5.5,title,'dispatch'))
  }
  art+=engine(c)+localStore(c)
  if (!c.panels.length) art+=calculation(c,scene)
  for (const calc of c.panels)
    art+=`<g data-panel="${calc.panel}">${calculation({...c,calc},scene)}</g>`
  return `<g class="core" data-owner="${c.id}">${unit('aiv',art)}</g>`
}

function cable(scene, wire, color, refs, owner) {
  const id=scene.wires.push({wire,refs})-1
  const tip=`translate(${wire.b}) rotate(${wire.angle})`
  return `<g class="wire ${color}" data-link="${id}"${owner==null?'':` data-owner="${owner}"`}>` +
    path(wire.d,'cable-base') + path(wire.d,'flow-light') +
    `<g transform="${tip}"><path d="M-10-4.6 0 0-10 4.6-8 0Z" class="arrow-head"/></g>` +
    (color==='control'?'':`<circle cx="${wire.a[0]}" cy="${wire.a[1]}" r="3.4" class="out-port"/>`) + '</g>'
}

function links(scene) {
  const { cores } = scene
  let art = ''
  const control = (wire,stage) => {
    art += cable(scene,wire,'control',[])
    scene.controls.push({stage,travel:motion(wire.points)})
  }
  for(const [j,[a,b]] of [[172,230],[554,618],[904,973],[1131,1206]].entries()) {
    control(connection([a,48],[b,48]),j)
  }
  const shared=new Map()
  for (const c of cores) {
    const y=c.y+24
    control({d:`M1440,48H1454Q1464,48 1464,58V${y-10}Q1464,${y} 1454,${y}H1440`,
      a:[1440,48], b:[1440,y], angle:180, points:[[1440,48],[1464,48],[1464,y],[1440,y]]},4)
    for (const [a,b] of [[1044,1074],[1144,1180],[1252,1290]]) art += cable(scene,connection([a,y],[b,y]),'control',[])
    for (const p of c.channels) {
      const k=p.global.id+'/'+p.store
      if (p.outer) {
        if(!shared.has(k)) shared.set(k,{p,refs:[]})
        shared.get(k).refs.push(...p.accesses)
      }
      art += cable(scene,p.branch,p.global.color,p.accesses,c.id) + cable(scene,p.inner,p.global.color,p.accesses,c.id)
    }

    for (const calc of c.panels) art+=computeLinks(scene,c,calc)
  }
  for (const {p,refs} of shared.values()) art+=cable(scene,p.outer,p.global.color,refs)
  return art
}

function computeLinks(scene,c,calc) {
    let art = ''
    const present = new Map()
    for (const e of calc.edges) {
      e.arrivals = []
      for (const [k,cell] of e.operands.entries()) {
        const r = c.rows.find(row => row.bank===cell.bank)
        const y = calc.input(e.source,k)[1]
        const wire = connection([c.local.right,r.cy],[c.alu.x,y],true)
        if (!present.has(cell.bank)) present.set(cell.bank,{wire,refs:[]})
        present.get(cell.bank).refs.push({update:e.u})
        const goal=calc.input(e.source,k)
        e.arrivals.push({cell, travel:motion([scene.slots.get(cell.uid),...wire.points,goal])})
      }
      if (e.u.key) {
        const key=e.u.key
        const r=c.rows.find(row=>row.bank===key.bank)
        const goal=[e.start[0],e.start[1]-32]
        const wire=connection([c.local.right,r.cy],[c.alu.x,goal[1]],true)
        if (!present.has(key.bank)) present.set(key.bank,{wire,refs:[]})
        present.get(key.bank).refs.push({update:e.u})
        e.arrivals.push({cell:key, travel:motion([scene.slots.get(key.uid),...wire.points,goal])})
      }
      const r = c.rows.find(row=>row.bank===e.u.dest.bank)
      const back = connection([c.alu.x,e.end[1]],[c.local.right,r.cy],true)
      const key='out'+r.bank.id
      if (!present.has(key)) present.set(key,{wire:back,refs:[],bank:r.bank})
      present.get(key).refs.push({update:e.u})
      e.back=motion([e.end,...back.points,scene.slots.get(e.u.dest.uid)])
    }
    for (const [bank,v] of present) art+=cable(scene,v.wire,(v.bank ?? bank).color,v.refs,c.id)
    return `<g data-panel="${calc.panel}">${art}</g>`
}

export function diagram(plan) {
  const scene = {...layout(plan), wires:[],edges:[],controls:[],channels:[], overviewAt:new Map()}
  for (const {calc} of scene.cores) {
    if (!calc) continue
    // The overview preserves the calculation at its own port even when
    // later phases reuse the underlying buffer for a different purpose.
    for (const cell of calc.output.cells) {
      if (cell.changes.some(rev=>rev.at<=calc.until)) scene.overviewAt.set(cell,calc.until)
    }
  }
  for (const c of scene.cores) for (const channel of c.channels) {
    channel.uid=String(scene.channels.length)
    scene.channels.push(channel)
  }
  let art = host(plan) + globalMemory(scene.gm)
  if (plan.active.has('l2')) art+=cache(scene)
  for (const c of scene.cores) art+=core(c,scene)
  art+=links(scene) + '<g id="packets" pointer-events="none"></g>'
  if (scene.cores.length>1 && plan.steps.some(s=>s.barrier)) {
    art+='<g id="rendezvous" class="off">'
    for (const c of scene.cores.slice(1)) {
      const y=c.y-8, cx=(c.x+c.right)/2
      art+=path(`M${c.x+18} ${y}H${c.right-18}`,'sync-line') +
        rect(cx-72,y-11,144,22,'sync-tag',7)+centerText(cx,y+5,'','sync-name')
    }
    art+='</g>'
  }
  art+=path(`M15 ${scene.activeBottom+1}H1465`,'hairline') +
    `<g transform="translate(0 ${scene.activeBottom+14-567})">${inactiveDiagram(inactive(plan))}</g>`
  return {...scene,art,viewBox:`0 0 ${scene.width} ${scene.height}`}
}
