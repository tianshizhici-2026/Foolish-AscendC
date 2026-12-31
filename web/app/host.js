import { escape, rect, label, path, icon, glyph, centerText, unit, shell } from './svg.js'
import { motion } from './layout.js'
import { routeLabel } from './copy.js'

const states={hit:'命中',miss:'未通过',skip:'未检查'}
const widths=value=>[...String(value)].reduce((n,ch)=>n+(ch.codePointAt(0)>255?1:.57),0)
function fitted(x,y,value,cls,space,size=16,anchor='start') {
  let visible=String(value)
  if (widths(visible)*size<=space) return label(x,y,visible,cls,anchor)
  const chars=[...visible]
  while (chars.length && widths(chars.join('')+'…')*size>space) chars.pop()
  return `<g><title>${escape(value)}</title>${label(x,y,chars.join('')+'…',cls,anchor)}</g>`
}

function box(id,x,w,cy,name,symbol,rows,badge='') {
  const top=cy-70
  let body=(id==='launch'?'<title>TilingData</title>':'')+rect(x,top,w,140,'control-body',12) +
    icon(x+12,top+11,glyph[symbol]) + label(x+45,top+30,name,'host-title') +
    path(`M${x+12} ${top+43}h${w-24}`,'hairline')
  if (badge) {
    const size=Math.max(64,Math.min(w-182,Math.ceil(widths(badge)*15)+14))
    body+=rect(x+w-12-size,top+10,size,25,'key-body',6)+
      fitted(x+w-12-size/2,top+28,badge,'key-value',size-5,15,'middle')
  }
  rows.forEach(([key,value],i)=>{
    const y=top+67+29*i, left=Math.min((w-24)*.47,Math.max(35,widths(key)*15+5))
    body+=fitted(x+12,y,key,'fact-key',left,15) +
      fitted(x+w-12,y,value,'fact-value',w-left-25,16,'end')
  })
  return unit('host',body,`host-box stage-${id}`,id)
}

function relay(id,x,w,cy,title,source) {
  return unit(id,shell(x,cy-42,w,84,'control-body',10) +
    `<title>${id==='ts'?'STARS / TS':source}</title>`+
    icon(x+w/2-12,cy-34,glyph[id])+centerText(x+w/2,cy+9,title,'relay-title')+
    centerText(x+w/2,cy+30,source,'relay-source'))
}

function decision(item,i,y,brief=false) {
  const shape=path(`M470 ${y-16}l16 16-16 16-16-16Z`,'fork')
  if (!item) return `<g class="candidate vacant">${shape}${rect(505,y-20,400,40,'option-body',9)}</g>`
  const failed=item.checks.find(c=>c.pass===false)
  const summary=failed && !brief ? failed.short : item.summary || (item.id==='atomic'?'原子合并':item.method)
  const enabled=!brief && item.example>=0
  const hint=[item.name,item.method,states[item.state],...item.checks.map(check=>
    check.pass===false ? `${check.display}（${check.expected}）` : check.display),
    item.source,enabled?'点击切换到对应的输入样例和 Kernel 记录':''].filter(Boolean).join('\n')
  const attrs=enabled ? `role="button" aria-label="切换至 ${escape(item.name)} 的输入样例"` :
    `role="group" aria-label="${escape(item.name)} · ${states[item.state]}"`
  let art=`<g class="candidate ${item.state}${enabled?' available':''}" data-choice="${i}" tabindex="0" ${attrs}>`+
    `<title>${escape(hint)}</title>` + shape + centerText(470,y+5,i+1,'fork-number')+
    rect(505,y-20,400,40,'option-body',9)+fitted(518,y+6,routeLabel(item.name).split('·')[0],'choice-name',113,17)
  const space=enabled?142:183
  // Keep both sides of the comparison visible beside the sample switch.
  const compact=failed && !brief && widths(summary)*15>space && widths(failed.expression)*15<=space
  art+=fitted(635,y+5,compact?failed.expression:summary,'choice-method',space,15)
  art+=centerText(enabled?808:862,y+5,states[item.state],'choice-state')
  if (enabled) art+=rect(842,y-13,53,26,'case-chip',6)+centerText(868,y+5,'换样例','case-link')
  return art+'</g>'
}

// The control ports are fixed. A failed predicate continues down the spine,
// while the first matching candidate exits to the launch parameters.
export function hostDiagram(plan,scene,compactBox=null) {
  const {dispatch:d}=plan
  const {center:cy,row,detail,extra=0}=scene.host
  const inputExtra=Math.floor(extra/3),shift=2*inputExtra
  let art='<g class="host-flow">'
  function link(name,points,kind='',color='control') {
    const [x,y]=points.at(-1)
    const angle=points.at(-2)[1]===y ? 0 : 90
    scene.controls.push({stage:name,travel:motion(points),color})
    return `<g data-host-link="${name}" class="branch ${kind}">`+
      path('M'+points.join('L'),'route-line')+
      `<path transform="translate(${x} ${y}) rotate(${angle})" class="route-tip" d="M-8-4 0 0-8 4-6 0Z"/></g>`
  }
  art+=link('input',[[212+inputExtra,cy],[245+inputExtra,cy]])+
    link('enter',[[426+shift,cy],[440+shift,cy],[440+shift,row(0)],[454+shift,row(0)]])
  let chosen=''
  for (let i=0;i<d.capacity;i++) {
    const y=row(i), item=d.choices[i]
    const kind=item?.state ?? 'empty'
    art+=link('probe'+i,[[486+shift,y],[505+shift,y]],kind,kind==='hit'?'mint':'control')
    if (i<d.capacity-1)
      art+=link('next'+i,[[470+shift,y+16],[470+shift,row(i+1)-16]],kind==='miss'?'miss':'empty')
    const out=link('emit'+i,[[905+shift,y],[927+shift,y],[927+shift,cy],[953+shift,cy]],i===d.selected?'hit':'empty','mint')
    if (i===d.selected) chosen=out
    else art+=out
  }
  art+=chosen + link('pcie',[[1187+extra,cy],[1222+extra,cy]]) + link('ts',[[1307+extra,cy],[1341+extra,cy]])
  const drawBox=compactBox??box
  art+=drawBox('host',15,197+inputExtra,cy,'① CPU 读取输入','host',d.inputs) +
    drawBox('resources',245+inputExtra,181+shift-inputExtra,cy,'② 查看核数与缓存','aiv',d.resources)
  let options=''
  for (let i=0;i<d.capacity;i++) options+=decision(d.choices[i],i,row(i),!!compactBox)
  art+=unit('host',shift?`<g transform="translate(${shift} 0)">${options}</g>`:options,'host-choices','decision')
  const badge=d.key==null?'':`Key ${d.key}`
  art+=drawBox('launch',953+shift,234+extra-shift,cy,'③ 打包切分参数','tiling',[['blockDim',String(d.blocks)],...d.fields],badge)
  art+=relay('pcie',1222+extra,85,cy,'下发','PCIe')+relay('ts',1341+extra,99,cy,'任务调度','STARS')
  if (!compactBox) art+=rect(15,detail-19,1425+extra,38,'proof-band',9)+
    label(30,detail+6,'选路依据','proof-label')+path(`M113 ${detail-11}v22`,'proof-rule')+
    `<g class="proof" transform="translate(127 ${detail})"></g>`
  return art+'</g>'
}

export function proofContent(d, choice, command) {
  const note=value=>fitted(0,6,value,'proof-note',1280,16)
  if (command?.proof) return note(command.proof)
  if (choice==='output') return note(d.note)
  if (choice==='input') return note('输入参数  ·  '+d.inputs.map(pair=>pair.join('  ')).join('      '))
  if (choice==='resources') return note(d.resourceNote || '硬件资源  ·  '+d.resources.map(pair=>pair.join('  ')).join('      '))
  const item=d.choices[choice]
  if (item.state==='skip') return note(`${d.choices[d.selected].name} 已命中，未继续判断 ${item.name}。${item.example>=0?'点击此分支可切换到对应的输入样例。':''}`)
  if (!item.checks.length) return note(d.source || !item.source ? d.note : item.method)
  const cursor=command?.choice===choice ? command.test : undefined
  const start=Math.max(0,(cursor??0)-2)
  const checks=item.checks.slice(start,start+3)
  let art=''
  for (const [i,check] of checks.entries()) {
    const index=i+start
    const waiting=cursor!=null && index>cursor
    const pass=waiting ? null : check.pass
    const state=pass==null ? 'skip' : pass ? 'hit' : 'miss'
    const x=i*425, symbol=pass==null?'·':pass?'✓':'×'
    const content=waiting ? check.label+'  待检查' : check.display
    art+=`<g class="proof-item ${state}${cursor===index?' current':''}">`+
      `<circle cx="${x+12}" cy="0" r="10"/>`+centerText(x+12,5,symbol,'proof-symbol')+
      fitted(x+31,6,content,'proof-value',382,16)+'</g>'
  }
  if (checks.length===1) art+=fitted(424,6,d.note,'proof-note',855,16)
  if (checks.length===2 && d.source) art+=fitted(720,6,d.source,'proof-note',570,16)
  if (item.checks.length>3) art+=label(1298,6,'…','proof-note','end')
  return art
}

export function bindHost(canvas,plan,selectRun,packet) {
  const d=plan.dispatch
  const group=canvas.querySelector('.host-flow')
  const proof=group.querySelector('.proof')
  const input=group.querySelector('.stage-host')
  const resources=group.querySelector('.stage-resources')
  const launch=group.querySelector('.stage-launch')
  const waitLabel=launch.querySelector('.host-wait')
  const pcie=group.querySelector('[data-unit="pcie"]')
  const ts=group.querySelector('[data-unit="ts"]')
  if (packet) {
    const tip=document.createElementNS('http://www.w3.org/2000/svg','title')
    tip.textContent=packet.hint
    launch.prepend(tip)
    launch.setAttribute('tabindex','0')
    launch.setAttribute('aria-label',packet.hint)
  }
  const links=Array.from(group.querySelectorAll('[data-host-link]'))
  const options=Array.from(group.querySelectorAll('[data-choice]'))
  let hovered=null, focused=null, command=null, last=''
  function paintProof() {
    if (!proof) return
    const inspect=hovered ?? focused
    const choice=inspect ?? command?.choice ?? (command?.link==='input'?'input':
      command?.link==='enter'?'resources':command?.ready?'output':d.selected)
    const running=inspect==null ? command : null
    const id=`${choice}/${running?.stage}/${running?.ready}`
    if (id===last) return
    last=id
    const showPacket=packet && choice==='output'
    const content=showPacket?{proof:packet.packed}:running
    group.querySelector('.proof-label').textContent=showPacket?'下发参数':running?.phase==='api'?'接口示意':
      running?.proof?'切分依据':'选路依据'
    proof.innerHTML=proofContent(d,choice,content)
    const title=document.createElementNS('http://www.w3.org/2000/svg','title')
    const item=d.choices[choice]
    title.textContent=showPacket?packet.hint:running?.proof??(item ?
      [item.name,...item.checks.map(c=>c.display),item.source].filter(Boolean).join('\n') : d.note)
    proof.prepend(title)
  }
  function observe(node,id) {
    node.onpointerenter=()=>{ hovered=id; paintProof() }
    node.onpointerleave=()=>{ hovered=null; paintProof() }
    node.onfocus=()=>{ focused=id; paintProof() }
    node.onblur=()=>{ focused=null; paintProof() }
  }
  observe(input,'input')
  observe(resources,'resources')
  observe(launch,'output')
  for (const [i,el] of options.entries()) {
    observe(el,i)
    const to=d.choices[i].example
    if (to<0 || !el.classList.contains('available')) continue
    el.onclick=()=>selectRun(to)
    el.onkeydown=event=>{
      if (!['Enter',' '].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      selectRun(to)
    }
  }
  return frame=>{
    command=frame.command || null
    // Both clocks use node as the source. The workspace step has no link.
    const {node,to,link='',phase}=command ?? {}
    const packing=phase==='packet' || link.startsWith('emit') || to==='launch'
    input.classList.toggle('active',link==='input' || node==='host')
    resources.classList.toggle('active',link==='enter' || to==='resources' || node==='resources')
    launch.classList.toggle('active',packing)
    launch.classList.toggle('waiting',!!command && !command.ready)
    if (waitLabel && command && !command.ready) waitLabel.textContent=packing?'正在打包':'等待切分'
    pcie.classList.toggle('active',link==='pcie' || to==='pcie')
    ts.classList.toggle('active',link==='ts' || to==='ts' || node==='ts')
    const examined=command?.examined ?? d.selected+1
    for (const [i,el] of options.entries()) {
      const waiting=examined<=d.selected && i>=examined
      const active=command?.choice===i
      const checking=active && waiting && command.test!=null
      el.classList.toggle('active',active)
      el.classList.toggle('waiting',waiting)
      el.classList.toggle('checking',checking)
      const msg=waiting ? checking?'判断中':'待检查' : states[d.choices[i].state]
      el.querySelector('.choice-state').textContent=msg
    }
    for (const el of links) {
      const name=el.dataset.hostLink
      const match=/^(probe|next|emit)(\d+)$/.exec(name)
      el.classList.toggle('arriving',command?.link===name)
      el.classList.toggle('future',!!(match && command && +match[2]>=examined))
    }
    paintProof()
  }
}
