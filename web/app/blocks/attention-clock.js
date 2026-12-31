import {blockSpan,syncPoints} from '../timeline-sync.js'
// Random access to waves and S2 tiles. Only the final tile emits outputs.
export function attentionClock(plan,selection) {
  const {r,p,lanes}=plan,visible=selection.lanes,chosen=visible.indexOf(selection.selected)
  const launched=2000n,unit=1550n
  const host={section:'host',host:true,name:'分核与切分',description:r.summary,begin:0,finish:Number(launched)}
  const ops=[
    ['① Cube1','AIC','IterateBmm1','Q 与 K 逐行点积，原始分数写入 S_ws。',['query','key','score']],
    ['② Vector1','AIV','ProcessVec1','乘 scale，找最高分，算指数 P 和分母 l。',['score','weight']],
    ['③ Cube2','AIC','IterateBmm2','读回 P，乘 V，写入 O_ws。',['weight','value','partial']],
    ['④ Vector2','AIV','ProcessVec2',r.online?'首块加权和保存在 UB，暂不除。':'取回整行加权和，无需刷新。',['partial']],
    ['归一化写回','AIV','Div → MTE3','全部 Key 已扫完，逐行除以 l，写回 out、max、sum。',['out','stats']]
  ].map(([name,who,code,description,ports],i)=>({name,who,code,description,ports,section:'tile',kind:i===4?'write':'compute'}))
  const span=BigInt(4*r.depth+1)*unit,duration=launched+span*BigInt(lanes[0].rounds)
  function position(time) {
    const elapsed=time>launched?time-launched-1n:0n
    const round=Number(elapsed/span),roundStart=launched+BigInt(round)*span
    const k=Number(elapsed%span/unit),tile=Math.min(r.depth-1,Math.floor(k/4)),i=k-4*tile
    const begin=roundStart+BigInt(k)*unit,tileStart=roundStart+BigInt(tile*4)*unit
    return {round,roundStart,roundEnd:roundStart+span,tile,i,begin,end:begin+unit,tileStart,
      tileEnd:tileStart+(tile===r.depth-1?5n:4n)*unit}
  }
  function stats(time) {
    if (time<=launched) return {done:0,spent:0}
    const {round,tile,i,end}=position(time)
    const done=time===duration?r.tasks:round*r.blocks
    const rows=plan.rowCount(done),n=Math.min(r.blocks,r.tasks-done)
    const q=plan.rowCount(done+n)-rows
    const keys=tile*r.width,w=Math.min(r.width,p.S2-keys)
    const a=plan.cost(done,rows,r.depth,p.S2),b=plan.cost(n,q,tile,keys)
    const kv=n*r.pack*w*p.D*p.bytes,s=q*w*4,weight=q*w*p.bytes,o=q*p.D*4
    const amounts=[q*p.D*p.bytes+kv+s,s+weight,weight+kv+o,o]
    const spent=a.total+b.total+amounts.slice(0,i+Number(time===end)).reduce((x,y)=>x+y,0)
    return {done,spent}
  }
  function at(time) {
    const pos=position(time),onHost=time<=launched,step=onHost?host:ops[pos.i]
    const note=pos.tile && pos.i===1?'更新最高分，算 exp_corr = exp(m旧 − m新)，l ← l × exp_corr + ∑P。':
      pos.tile && pos.i===3?'O累 ← O累 × exp_corr + O块，分子和分母按同一比例修正。':step.description
    const group=visible.map(({id,summary})=>{
      const task=plan.task(id,Math.min(pos.round,summary.rounds-1))
      const idle=pos.round>=summary.rounds,block=plan.slice(task,pos.tile)
      return {...pos,id,task,idle,active:!onHost && !idle,block,note,section:step.section,
        item:onHost?null:step,op:onHost?null:step,begin:onHost?0n:pos.begin,end:onHost?launched:pos.end}
    })
    const event=group[chosen]
    return {time,step,event,lanes:group,driver:chosen,moving:[event],written:stats(time).done,
      command:onHost?{hostStep:host}:null,fraction:Number(time-event.begin)/Number(event.end-event.begin)}
  }
  function syncSpans({round,tile}) {
    const start=launched+BigInt(round)*span
    return ops.map((op,i)=>i===4?blockSpan(op,start+span-unit,unit):
      blockSpan(op,start+BigInt(4*tile+i)*unit,unit,{cycle:tile,cycles:r.depth}))
  }
  function seekPoint({round,tile},where) {
    const i=typeof where==='object'?ops.indexOf(where):where==='write'?4:0
    return launched+BigInt(round)*span+BigInt(4*(i===4?r.depth-1:tile)+i)*unit+unit/2n
  }
  function boundary(time,dir,fine) {
    if (dir>0 && time>=duration || dir<0 && !time) return time
    if (dir>0?time<launched:time<=launched) return dir>0?launched:0n
    const pos=position(dir>0?time+1n:time)
    return dir>0?fine?pos.end:pos.tileEnd:fine?pos.begin:pos.tileStart
  }
  const scale=Math.min(1e7,Number(duration))
  return {program:ops,visible,chosen,steps:[host,...ops],at,duration,launched,scale,host:{model:{}},writeCount:r.tasks,
    boundary,
    ...syncPoints(selection.point,launched,syncSpans,seekPoint),stageTime:(frame,stage)=>stage.host?launched:seekPoint(frame.event,stage),
    fromRail:f=>BigInt(Math.round(Math.max(0,Math.min(1,f))*scale))*duration/BigInt(scale),
    work:{spent:t=>BigInt(stats(t).spent),committed:t=>plan.rowCount(stats(t).done)*p.D}}
}
