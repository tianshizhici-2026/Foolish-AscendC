import {byId,bindPlan,setText} from './controls.js'
import {hostDiagram,bindHost} from './host.js'
import {packetLayer,positions} from './motion.js'

// Give the long TilingKey and the index / includeSelf pair room in the
// standard Host boxes, independently of the hardware canvas width.
export function simtControl(plan) {
  const extra=360
  const hostScene={width:1455+extra,height:219,controls:[],
    host:{center:85,row:i=>35+50*i,detail:188,extra}}
  const control=hostDiagram(plan,hostScene)+'<g id="host-packets" pointer-events="none"></g>'
  return {control,hostScene}
}

export function simtScene(plan,diagram,selectRun,blocks=false) {
  const {width,height,art,hostScene,control}=diagram
  const {dispatch:d,simt}=plan
  const {n,e,c,type}=d.facts
  const summary=`输入 ${e}×${c} → 输出 ${n}×${c} (${type}) → ${d.choices[d.selected].name} · Key ${d.key} → ${d.blocks} AIV · ${d.blocks} × dim3(${simt.threads})`
  const canvas=byId('flow')
  byId('scene').className='simt-map '+(blocks?'block-map':'element-map')
  canvas.classList.remove('op-highlight','computing')
  canvas.onpointerover=canvas.onpointerleave=null
  const op=byId('operation')
  op.classList.remove('op-highlight')
  op.onpointerover=op.onpointerleave=null
  byId('op-verb').disabled=true
  byId('op-verb').onclick=null
  for (const id of ['op-phase','op-effect','route-reading','math-badge']) setText(byId(id),'')
  setText(byId('plan-summary'),summary)
  setText(byId('flow-description'),[summary,d.note,d.resourceNote].join('。'))
  byId('inactive-hardware').replaceChildren()
  byId('hardware').setAttribute('viewBox',`0 0 ${width} ${height}`)
  const planning=byId('planning-flow')
  planning.setAttribute('viewBox',`0 0 ${hostScene.width} ${hostScene.height}`)
  planning.innerHTML=control
  byId('drawing').innerHTML=art
  const bar=bindPlan()
  const host=bindHost(canvas,plan,selectRun)
  const hostPackets=packetLayer(byId('host-packets'),hostScene)
  function drawHost(frame,changed) {
    bar.follow(frame)
    if (changed) host(frame)
    hostPackets(frame.command?positions(hostScene,frame):[])
  }
  return {height,activeBottom:height,bar,canvas,summary,drawHost}
}

export function simtStatus(context,name,code,note,phase,barrier='') {
  byId('operation').dataset.phase=phase
  for (const [id,text] of Object.entries({'op-context':context,'op-verb':name,'action-label':name,
    'op-expression':code,instruction:code,caption:note,barrier})) {
    const node=byId(id)
    setText(node,text)
    node.title=text
  }
  byId('barrier').hidden=!barrier
}
