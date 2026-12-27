import {escape,rect,label,path,centerText} from '../svg.js'
import {setText} from '../controls.js'
import {integer as n,interval} from './format.js'
import {identify,partitionId,partitionRef,tileId,tileRef} from './identities.js'
import {tileDomain} from './tiling.js'
import {tileRule} from './loop.js'
import {lockIcon} from './ub-art.js'

// One selected worker, in execution order. Unlike the two true-length
// address rulers, each of these marks represents one trip through a loop.
export const roundHeight=98
const left=502,width=698,gap=6
export const roundBand={left,width}
export const roundCenter=(slot,count)=>left+(slot+.5)*(width+gap)/count-gap/2
const list=(root,q)=>Array.from(root.querySelectorAll(q))
const show=(node,on)=>node.classList.toggle('off',!on)
function fit(el,text,w) {
  setText(el,text)
  const length=[...text].reduce((s,c)=>s+(c.codePointAt(0)>255?17.5:10),0)
  if (length>w) {
    el.setAttribute('textLength',w)
    el.setAttribute('lengthAdjust','spacingAndGlyphs')
  } else el.removeAttribute('textLength')
}

// Preserve actual identities at both ends. Even a billion iterations
// require at most seven marks, including two proportional seek targets.
export function roundWindow(count,k) {
  if (count<=7) return Array.from({length:count},(_,first)=>({first,end:first+1}))
  const center=Math.max(2,Math.min(k,count-3))
  const lo=center<4?0:center-1
  const hi=center>=count-4?count:center+2
  const cells=[]
  if (lo) cells.push({first:0,end:1},{first:1,end:lo})
  for (let i=lo;i<hi;i++) cells.push({first:i,end:i+1})
  if (hi<count) cells.push({first:hi,end:count-1},{first:count-1,end:count})
  return cells
}

function button(command,x,w,text) {
  return `<g data-round-action="${command}" class="round-button" tabindex="0" role="button"><title></title>`+
    rect(x,10,w,32,'round-hit',7)+centerText(x+w/2,32,text,'round-btn-label')+'</g>'
}

export function roundArt(layout) {
  return `<g class="round-flow" transform="translate(0 ${layout.roundTop})" role="group" aria-label="单核一轮中的暂存与写回">`+
    rect(15,0,1641,87,'round-body',12)+path('M386 12v63M1221 12v63','hairline')+
    label(35,33,'','round-worker')+button('play',229,137,'↻ 重放本轮')+label(35,66,'','round-rule')+
    '<g class="round-map">'+
    label(408,30,'','round-top')+label(408,68,'','round-bottom')+
    '<g data-loop-item="span" class="round-span"><title></title>'+
      rect(left,0,width,30,'round-span-bg',6)+lockIcon(left+14,5)+
      centerText(left+width/2,21,'','round-span-label')+'</g>'+
    '<g class="round-marks"></g>'+path('M0 37v12m-4-4 4 4 4-4','round-arrow off')+'</g>'+
    centerText(804,50,'Host 先划分区间，执行时再搬入 UB','round-wait')+
    label(1244,33,'','round-commit')+button('write',1485,150,'定位写回 ↗')+
    label(1244,66,'','round-count')+'</g>'
}

function tileMarks(cells) {
  const step=(width+gap)/cells.length
  return cells.map(({first,end},i)=>{
    const x=left+i*step,w=step-gap
    const text=end===first+1?tileId(first):'…'
    const room=w-15
    const length=text.length*10>room?` textLength="${room}" lengthAdjust="spacingAndGlyphs"`:''
    return `<g class="round-tile" data-round-step="${i}" data-loop-item="step" tabindex="0" role="button"><title></title>`+
      rect(x,0,w,30,'round-tile-bg',14)+
      `<text x="${x+w/2}" y="21" text-anchor="middle" class="round-tile-label"${length}>${escape(text)}</text></g>`
  }).join('')
}

export function roundTrack(plan,timeline,frame) {
  const {loop,program}=plan
  const {chosen,finalStart}=timeline
  const lane=frame.lanes[chosen]
  const {task,section}=lane
  const final=section==='finish' || section==='idle' && lane.final>=0
  const local=loop.merge && !final
  const machine=timeline.visible[chosen]
  const {finish}=program.ops
  const commit=program.ops[program.commit.section].sequence.at(-1)
  const begin=loop.merge?timeline.launched:lane.roundStart
  const end=loop.merge?finalStart+BigInt(machine.countFinal)*finish.duration:lane.roundEnd
  const writeEnd=loop.whole?lane.roundEnd:loop.merge?machine.countFinal?
    finalStart+BigInt((lane.final??0)+1)*finish.duration:null:lane.tileEnd
  const at=writeEnd==null?null:writeEnd-commit.duration/2n
  const axis=tileDomain(plan,task,final)
  const k=final?lane.final:lane.tile
  const planned=frame.overview || !!frame.command
  const done=section==='idle' || !planned && frame.time>=end
  const passed=planned || section==='before' || section==='enter'?0:
    done || section==='leave' || section==='after'?axis.count:
    k+Number(frame.time===(final?lane.start+finish.duration:lane.tileEnd))
  return {lane,task,begin,end,at,axis,k,final,local,planned,done,passed}
}

export function bindRound(canvas,scene,plan,timeline,handlers) {
  const root=canvas.querySelector('.round-flow')
  const get=name=>root.querySelector('.round-'+name)
  const {loop}=plan
  const play=root.querySelector('[data-round-action="play"]'),write=root.querySelector('[data-round-action="write"]')
  const long=get('span'),marks=get('marks'),arrow=get('arrow'),map=get('map'),wait=get('wait')
  const caption=get('span-label'),total=get('count')
  let state,key='',entries=[]
  function configure(cells,task,final) {
    const next=[task.index,final,cells.map(s=>s.first).join()].join('/')
    if (key===next) return
    key=next
    marks.innerHTML=tileMarks(cells)
    entries=list(marks,'.round-tile').map((el,i)=>{
      const {first,end}=cells[i]
      const ref=tileRef(plan,task,first,end,final)
      const info=`${ref.title} ${ref.tag} · ${interval(ref.range)}\n${ref.group?'按点选位置跳到对应的块':'定位到这一块的计算'}`
      identify(el,ref)
      setText(el.querySelector('title'),info)
      el.setAttribute('aria-label',info)
      return {el,first,end}
    })
  }

  function draw(frame) {
    state=roundTrack(plan,timeline,frame)
    const {lane,task,axis,k,begin,end,at,final,local,planned,done,passed}=state
    const {section,op}=lane
    const before=frame.command && frame.time<=BigInt(timeline.host.sections.tiles.begin)
    show(map,!before)
    show(wait,!!before)
    const owner=loop.whole,keep=owner || local
    const issued=!planned && !done
    const loading=section==='enter' && frame.time<lane.end
    const held=owner && issued && !loading
    const initial=local && section==='before' && op?.kind==='compute' && frame.time<lane.end
    const part=partitionRef(plan,task.index)
    const p=partitionId(task.index)
    const role=local?'本核局部副本':final?'本核收尾区间':p+' · '+part.title
    const actual=local?task.output:final?task.owned:part.range
    const unit=local || final?'项':part.unit
    const info=`${role} · ${interval(actual)} · ${n(actual.size)} ${unit}`
    const mode=final?'收尾输出':owner?loop.axis+(task.tiles>1?'轮换':'块'):local?'本核输入':'分给该核'
    const line=keep?'UB 结果':final?'收尾块':loop.axis+'块'
    const active=issued && ['tile','matches','finish'].includes(section)
    const phase=owner?planned?'整区暂存':done?'已写回':loading?'搬入初值':section==='leave'?'写回中':'留在 UB':
      local?section==='after'?'提交与同步':'留在 UB':''
    long.setAttribute('transform',`translate(0 ${keep?48:10})`)
    marks.setAttribute('transform',`translate(0 ${keep?10:48})`)
    long.classList.toggle('retained',keep)
    long.classList.toggle('held',held || local && issued && !initial)
    long.classList.toggle('written',owner && done)
    long.classList.toggle('writing',owner && !done && section==='leave')
    long.dataset.lane='unit-'+timeline.chosen
    identify(long,local || final?null:part)
    setText(long.querySelector('title'),info+'\n'+loop.why)
    const spanText=role+(phase?'  ·  '+phase:'')
    fit(caption,spanText,width-95)
    fit(get('top'),mode,87)
    fit(get('bottom'),line,87)
    const cells=roundWindow(axis.count,k)
    configure(cells,task,final)
    for (const [i,{el,first,end}] of entries.entries()) {
      const current=k>=first && k<end
      el.classList.toggle('current',active && current && k>=passed)
      el.classList.toggle('passed',end<=passed)
      const hit=owner && active && current && op?.kind==='compute' && op.key===loop.output.key && lane.block.hits>0
      if (current) {
        show(arrow,!!hit)
        arrow.setAttribute('transform',`translate(${roundCenter(i,entries.length)} 0)`)
      }
    }
    fit(get('worker'),`AIV ${lane.id} · 第 ${task.round+1} 轮`,184)
    const rule=tileRule(plan,task,final)
    fit(get('rule'),before?'等待切分':owner?'每个 P 扫过全部'+loop.axis+'块':final?'合并完成，分块收尾':'在 '+p+' 内逐块处理',326)
    fit(get('commit'),loop.output.name+' · 按 '+loop.symbol+' 写回',230)
    const count=owner?done?'整区已写回 GM':planned?'扫完再整区写回':
      section==='leave'?'正在写回 '+p:`已处理 ${n(passed)} / ${n(axis.count)} 个 T`:
      local?'先合并局部副本，再收尾':
      planned?'每完成一块就写回一次':`已写回 ${n(passed)} / ${n(axis.count)} 个 T`
    fit(total,before?'等待下发':count,389)
    const playTitle=`重放 AIV ${task.core} 第 ${task.round+1} 轮，直到${loop.merge?'本核收尾完成':'本轮写回完成'}暂停。\n按 1× 播放约 ${n(Math.ceil(Number(end-begin)/1000))} 秒。可点块跳转。`
    setText(play.querySelector('title'),rule+'\n'+playTitle)
    play.setAttribute('aria-label',playTitle)
    show(write,at!=null)
    const target=owner?p:tileId(loop.merge?lane.final??0:k)
    const jump='跳到 '+(loop.merge?'收尾 ':'')+target+' 写回 GM 的途中'
    setText(write.querySelector('title'),jump)
    write.setAttribute('aria-label',jump)
    fit(write.querySelector('text'),'写回 '+target+' ↗',132)
  }

  function activate(event,keyboard) {
    const node=event.target.closest('[data-round-action],[data-round-step]')
    if (!node || !state) return false
    event.preventDefault()
    event.stopPropagation()
    const {begin,end,at,task,final}=state
    if (node===play) handlers.replayRound(begin,end)
    else if (node===write) {
      if (at!=null) handlers.chooseStep(at)
    } else {
      const item=entries[+node.dataset.roundStep]
      const box=node.getBoundingClientRect()
      const q=keyboard || !box.width ? .5 : Math.max(0,Math.min(1,(event.clientX-box.left)/box.width))
      const tile=Math.min(item.end-1,item.first+Math.floor(q*(item.end-item.first)))
      if (final) {
        const body=plan.program.ops.finish
        const calc=body.sequence.find(op=>op.kind==='compute')
        handlers.chooseStep(timeline.finalStart+BigInt(tile)*body.duration+(calc?.stop??body.duration))
      } else handlers.focus({core:task.core,round:task.round,tile},'compute')
    }
    return true
  }
  return {draw,activate}
}
