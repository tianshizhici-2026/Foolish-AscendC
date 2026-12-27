import {byId,setText} from '../controls.js'
import {integer} from './format.js'

const make=(tag,cls)=>{
  const el=document.createElement(tag)
  el.className=cls
  return el
}

// The buttons describe the current loop body. The rail below them always
// covers the complete execution, even when there are millions of iterations.
export function blockControls(timeline,choose,loop) {
  const strip=byId('steps'),progress=byId('progress'),seek=byId('seek'),play=byId('toggle')
  strip.replaceChildren()
  progress.replaceChildren()
  seek.max=String(timeline.scale)
  const fill=make('i','loop-fill')
  const region=make('i','loop-window')
  progress.append(fill,region)
  let current
  const stages=timeline.steps.filter(s=>s.section==='host' || !s.host && s.section!=='enter')
  const labels={host:'分核与切分',before:'初始化',after:'原子合并',finish:'收尾写回'}
  function destination(frame,stage) {
    const at=timeline.stageTime(frame,stage)
    if (stage.section==='after') {
      const first=timeline.program.ops.after.sequence[0]
      return timeline.begin+timeline.visible[timeline.chosen].end+first.duration/2n
    }
    if (stage.section==='before') return timeline.launched+1n
    return at
  }
  const buttons=stages.map(stage=>{
    const btn=make('button','loop-step')
    btn.type='button'
    if (stage.host) btn.dataset.chapter=stage.section
    btn.textContent=labels[stage.section]??(stage.name==='Compute'?'计算':stage.name)
    btn.title=stage.description
    btn.onclick=()=>{
      const at=destination(current,stage)
      if (at!=null) choose(at)
    }
    strip.append(btn)
    return {btn,stage}
  })
  const counter=make('span','loop-count')
  strip.append(counter)
  const ratio=t=>Number(t)/Number(timeline.duration)
  return (frame,changed)=>{
    current=frame
    const {overview,playing,step,time,event}=frame
    if (changed) {
      const finished=!overview && time===timeline.duration
      document.body.classList.toggle('playing',playing)
      byId('flow').classList.toggle('overview',overview)
      const action=playing?'暂停':finished?'重新播放':overview?'播放':'继续播放'
      play.title=action+' · 空格'+(overview?'。默认从核内执行开始，展开分核与切分后可从 Host 播放。':'')
      play.setAttribute('aria-label',action)
      byId('prev').disabled=overview || !time
      byId('next').disabled=finished
      const highlight=step.host?stages[0]:step.section==='enter'?
        stages.find(s=>s.kind==='load'):step
      for (const {btn,stage} of buttons) {
        if (!overview && highlight===stage) btn.setAttribute('aria-current','step')
        else btn.removeAttribute('aria-current')
        btn.disabled=destination(frame,stage)==null
      }
      const {writeCount}=timeline
      const done=frame.written
      const value=`写回 ${integer(done)} / ${integer(writeCount)} 个 ${loop.symbol}`
      setText(counter,`写回 ${integer(done)} / ${integer(writeCount)} ${loop.symbol}`)
      counter.title=value+' · 全部核心的最终输出\n'+loop.why
      const info=event.op?`第 ${event.task.round+1} 轮第 ${event.tile+1} 块 · `:''
      seek.setAttribute('aria-valuetext',overview?'全程总览':finished?'全部写回完成':info+step.name+' · '+value)
      const a=event.section==='host'?BigInt(frame.command?.hostStep.begin??0):['enter','leave'].includes(event.section)?event.roundStart:
        ['tile','matches'].includes(event.section)?event.tileStart:event.begin
      const b=event.section==='host'?BigInt(frame.command?.hostStep.finish??timeline.launched):['enter','leave'].includes(event.section)?event.roundEnd:
        ['tile','matches'].includes(event.section)?event.tileEnd:event.end
      region.style.left=ratio(a)*100+'%'
      region.style.width=ratio(b-a)*100+'%'
      region.hidden=overview || finished
    }
    const value=ratio(time)
    fill.style.transform=`scaleX(${value})`
    seek.value=String(Math.round(value*timeline.scale))
  }
}
