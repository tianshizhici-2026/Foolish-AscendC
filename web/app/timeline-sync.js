import {clamp,lineage} from './execution.js'

// Both clocks use (begin, end]. Block offsets stay BigInt until we measure
// a fraction *within* a span. Never enumerate a grid, a K loop or sparse rows.
const stages={
  host:['host'],init:['init','seed','clear','before'],
  load:['load','read','index','mte2','mte1'],
  cube:['mmad','cube','qk','pv','bmm1','bmm2','gemm'],
  compute:['compute','vector','scalar','direct','atomic','encode','softmax','dequant','gelu',
    'pivot','eliminate','solve','check','multiplier','permute','reverse','accumulate','max','sum','exp','cast','refresh'],
  sync:['sync','barrier','handoff','fix','workspace'],
  write:['write','store','decode','commit','mte3']
}
const stageOf=new Map(Object.entries(stages).flatMap(([stage,keys])=>keys.map(key=>[key,stage])))
const alternatives={init:['load','compute'],load:['init','cube','compute'],cube:['compute','load'],
  compute:['cube','write','load'],sync:['compute','write'],write:['compute','sync']}
const aliases={bmm1:'qk',bmm2:'pv',gemm:'mmad',cube:'mmad',commit:'write',store:'write',
  mte2:'load',mte3:'write',sync:'barrier',before:'init',clear:'init',read:'load',workspace:'handoff'}

// Prefer explicit instruction/phase metadata. Older traces encode a chapter
// in its code/name, and may combine reads, arithmetic and stores in one step.
function substage(s,event) {
  const phase=s.phase?.toLowerCase(),kind=s.kind?.toLowerCase()
  const op=event?.op?.toLowerCase(),via=event?.via??[]
  const name=s.label??s.name??'',code=s.code??'',engine=s.engine?.toLowerCase()
  if (s.host || phase==='host') return 'host'
  if (stageOf.has(s.substage)) return s.substage
  if (kind==='sync' || phase==='sync' || !event && s.barrier) return s.section==='handoff'?'fix':'barrier'
  if (kind==='seed') return 'seed'
  if (s.section==='before' || event?.tag==='zero' || /初始化|清零/.test(name)) return 'init'
  if (['init','seed','decode','write','atomic'].includes(phase)) return phase
  if (s.atomic || /MergePartials|SetAtomic/i.test(code) || op?.includes('atomic')) return 'atomic'
  if (s.section==='handoff' || engine==='fixpipe' || via.includes('fix') && !/Bmm/i.test(code)) return 'fix'
  if (/广播|接收/.test(name) || /^(send|recv)/.test(event?.tag)) return 'handoff'
  if (/Bmm1|Cube1/i.test(code+name) || event?.tag==='qk') return 'qk'
  if (/Bmm2|Cube2/i.test(code+name) || event?.tag==='pv') return 'pv'
  if (/ProcessVec1|FlashSoftmax/i.test(code)) return 'softmax'
  if (/ProcessVec2/i.test(code) && !via.includes('mte3')) return 'refresh'
  if (engine==='cube' || via.includes('cube') || op==='mmad') return 'mmad'
  if (engine==='mte1' || via.includes('mte1')) return 'mte1'
  if (kind==='write' || op==='store' || via.includes('mte3')) return 'write'
  if ((op==='check' && !/组边界/.test(name)) || /GatherMask/.test(code)) return 'check'
  if (op==='index' || s.key==='index' || event?.updates[0].inputs[0]?.bank.role==='indices' || /索引|组边界/.test(name)) return 'index'
  if (kind==='load' || op==='load' || via.includes('mte2') || via[0]==='gm' && op==='copy') return 'load'
  if (phase==='direct' || /OrderedMax/i.test(code)) return 'direct'
  if (/反量化/.test(name) || op==='dequant') return 'dequant'
  if (/gelu|\{activation\}/i.test(name)) return 'gelu'
  if (/Cast/.test(code+name) || op==='cast') return 'cast'
  if (/^add\d+$/.test(event?.tag) || name==='合并' && code==='Add') return 'accumulate'
  if (/主元/.test(name)) return 'pivot'
  if (/乘子/.test(name)) return 'multiplier'
  if (/换行/.test(name)) return 'permute'
  if (/前代/.test(name) || phase==='forward' && /残差/.test(name)) return 'solve'
  if (/回代/.test(name) || phase==='reverse') return 'reverse'
  if (/消元|更新/.test(name)) return 'eliminate'
  if (/加权累加|归一化$/.test(name)) return 'accumulate'
  if (/找.*最大/.test(name)) return 'max'
  if (/分母|求和/.test(name)) return 'sum'
  if (/指数/.test(name)) return 'exp'
  if (s.commit) return 'write'
  if (phase && stageOf.has(phase)) return phase
  for (const key of [op,kind,s.section,engine,...via]) if (stageOf.has(key)) return key
  return 'compute'
}
function semantic(s,e) {
  const key=substage(s,e)
  // In the SIMT block clock, encoding completes the scan before atomic max.
  if (s.phase==='scan' && key==='encode') return {stage:'load',substage:key}
  const stage=stageOf.get(key)
  const port=stage==='load'?(s.load??s.ports?.[0]??e?.updates[0].inputs[0]?.bank.key):undefined
  return {stage,substage:aliases[key]??key,port}
}

export function blockSpan(op,begin,duration=op.duration,extra={}) {
  return {...semantic(op),op,begin,end:begin+duration,...extra}
}
const hostEnd=t=>t.launched??t.commands?.at(-1)?.finish??t.steps.findLast(s=>s.host || s.phase==='host')?.finish??0

function elementSpans(t,lane,core) {
  const target=t.targets?.[lane]??t.targets?.[t.focus]
  const trace=target && lineage(target).revisions
  const spans=[],host=hostEnd(t)
  const byStep=new Map()
  for (const e of t.events) {
    if (!byStep.has(e.step)) byStep.set(e.step,[])
    byStep.get(e.step).push(e)
  }
  for (const step of t.steps) {
    if (step.finish<=host) continue
    const events=(byStep.get(step)??[]).sort((a,b)=>a.begin-b.begin)
    const groups=new Map()
    let end=step.begin
    for (const event of events) {
      const {stage,substage,port}=semantic(step,event)
      const key=substage+'/'+(port??'')
      let span=groups.get(key)
      if (!span || span.end<event.begin || t.simt && span.end===event.begin) {
        span={stage,substage,port,begin:event.begin,end:event.end,events:[],step}
        spans.push(span)
        groups.set(key,span)
      }
      span.end=Math.max(span.end,event.end)
      end=Math.max(end,event.end)
      const arithmetic=stage==='cube'?event.via.includes('cube'):stage==='compute' && event.op!=='copy'
      const score=Number(event.core.number===core)+2*Number(arithmetic)+
        4*Number(event.updates.some(u=>trace?.has(u)))+8*Number(event.updates.some(u=>u.dest===target))
      span.events.push({event,score})
    }
    if (!events.length) spans.push({...semantic(step),step,begin:step.begin,end:step.finish})
    else if (step.barrier && end<step.finish) {
      // A combined chapter still describes its result at the step button.
      // Keep an explicit wait inside the gap for cross-core synchronization.
      const last=spans.at(-1)
      if (['qk','pv','softmax'].includes(last.substage)) last.end=step.finish
      else spans.push({stage:'sync',substage:last.events.some(({event})=>event.receiver)?'handoff':
        last.substage==='fix'?'fix':'barrier',
        step,begin:end,end:step.finish,wait:true})
    }
  }
  return spans
}

// Source links address one instruction in the selected tile or element trace.
// Repeated block spans remain compressed, including loops with billions of edges.
export function syncAnchors(timeline,{lane,point=timeline.point}) {
  return timeline.syncSpans?timeline.syncSpans(point):elementSpans(timeline,lane,point?.core)
}

const weight=s=>Number(s.end-s.begin)*(s.count??1)
const total=spans=>spans.reduce((v,s)=>v+weight(s),0)
function progress(spans,span,local) {
  const before=total(spans.slice(0,spans.indexOf(span)))
  return clamp((before+local*weight(span))/total(spans))
}
function within(s,time) {
  const offset=time-s.begin
  if (!s.count) return clamp(Number(offset)/weight(s))
  const i=offset>0n?(offset-1n)/s.stride:0n
  return clamp((Number(i)+Number(offset-i*s.stride)/Number(s.end-s.begin))/s.count)
}
function active(s,time) {
  if (time<=s.begin) return false
  if (!s.count) return time<=s.end
  const delta=time-s.begin-1n
  return delta/s.stride<BigInt(s.count) && delta%s.stride<s.end-s.begin
}

export function captureSync(timeline,state,baseline) {
  const {time,overview,lane}=state
  const changed=!!baseline && (baseline.changed || time!==baseline.time || overview!==baseline.overview)
  const host=hostEnd(timeline)
  const overallFraction=overview || time<=host?0:clamp(Number(time-host)/Number(timeline.duration-host))
  const base={overview:!!overview,changed:!!changed,overallFraction}
  if (overview || time<=host && host)
    return {...base,stage:'host',substage:'host',fraction:overview?0:Number(time)/Number(host)}
  const {event,step}=state.frame??timeline.at(time)
  let spans,span
  if (timeline.syncSpans) {
    const point={core:event.id,round:event.task.round,tile:event.tile,out:state.point?.out}
    spans=timeline.syncSpans(point)
    span=spans.find(s=>active(s,time))
    // An idle selected worker may be following another core's final pass.
    if (!span && event.op) {
      span=blockSpan(event.op,event.begin,event.end-event.begin)
      spans=[span]
    }
  } else {
    spans=state.anchors??elementSpans(timeline,lane,state.core)
    const candidates=spans.filter(s=>s.step===step)
    const current=candidates.filter(s=>active(s,time))
    // A commit wins over concurrent transfers, just as in operationState.
    function rank(s) {
      if (!s.events) return 0
      return s.events.reduce((best,{event,score})=>event.begin<time && time<=event.end?
        Math.max(best,score+(event.end===time?16:0)):best,0)
    }
    if (state.event) span=current.find(s=>s.events?.some(e=>e.event===state.event))
    span??=current.reduce((best,s)=>!best || rank(s)>rank(best)?s:best,null)??
      candidates.findLast(s=>time>s.begin)??candidates[0]
    if (span?.wait && time===step.finish) span=candidates.at(-2)
  }
  if (!span) return {...base,...semantic(step),fraction:overallFraction}
  const {stage,substage,port}=span,local=within(span,time)
  const fraction=progress(spans.filter(s=>s.stage===stage),span,local)
  let subFraction=progress(spans.filter(s=>s.substage===substage && s.port===port),span,local)
  // Map a selected K/KV cut or sweep column into a compressed example.
  if (span.cycles) subFraction=(span.cycle+subFraction)/span.cycles
  return {...base,stage,substage,port,fraction,subFraction}
}

function pick(spans,sync) {
  const {stage,substage,fraction=.5,subFraction=fraction,overallFraction=fraction}=sync
  let matches=spans.filter(s=>s.stage===stage && s.substage===substage)
  if (!matches.length && substage==='exp') matches=spans.filter(s=>s.substage==='sum')
  const samePort=sync.port && matches.filter(s=>s.port===sync.port)
  if (samePort?.length) matches=samePort
  const q=matches.length && (!sync.port || samePort?.length)?subFraction:fraction
  for (const key of [stage,...(alternatives[stage]??[])]) {
    if (matches.length) break
    matches=spans.filter(s=>s.stage===key)
  }
  const position=matches.length?q:overallFraction
  if (!matches.length) matches=spans
  if (!matches.length) throw Error('目标时间轴没有可定位的执行步骤')
  if (matches.some(s=>s.local)) matches=matches.filter(s=>s.local)
  let offset=clamp(position)*total(matches)
  // Preserve (begin, end] at integral SIMT commits after fraction round trips.
  if (matches[0].step?.lanes && Math.abs(offset-Math.round(offset))<=Number.EPSILON*offset)
    offset=Math.round(offset)
  for (const span of matches) {
    if (offset<=weight(span) || span===matches.at(-1))
      return {span,local:clamp(offset/weight(span))}
    offset-=weight(span)
  }
}
function blockTime(spans,sync) {
  const {span,local}=pick(spans,sync)
  const position=local*(span.count??1)
  const i=Math.max(0,Math.ceil(position)-1)
  const width=span.end-span.begin
  const ticks=BigInt(Math.max(1,Math.round(Number(width)*clamp(position-i))))
  return span.begin+BigInt(i)*(span.stride??0n)+(ticks>width?width:ticks)
}

// Keep existing stage-button objects and port-specific seeks intact.
export function syncPoints(point,launched,syncSpans,seek) {
  return {point,syncSpans,seekPoint(target,where) {
    if (typeof where==='string' && stageOf.has(where))
      where={stage:stageOf.get(where),substage:where===stageOf.get(where)?undefined:aliases[where]??where}
    if (where?.stage==='host') return BigInt(Math.round(Number(launched)*clamp(where.fraction??.5)))
    if (typeof where?.stage==='string') return blockTime(syncSpans(target),where)
    return seek(target,where)
  }}
}

function elementTime(spans,sync,drill) {
  if (drill) {
    const math=spans.filter(s=>['compute','cube'].includes(s.stage) && !['cast','check','encode'].includes(s.substage))
    if (math.length) {
      const best=s=>Math.max(0,...(s.events??[]).map(e=>e.score))
      const span=math.reduce((a,b)=>best(b)>best(a)?b:a)
      spans=[span]
    }
  }
  const {span,local}=pick(spans,sync)
  const time=span.begin+(span.end-span.begin)*local
  if (!span.events) return clamp(time,span.begin+.001,span.wait?span.end-.001:span.end)
  // Land on a committed number. This keeps the formula, highlighted cell
  // and operation caption on the same instruction at a shared boundary.
  const best=span.events.reduce((a,b)=>b.score>a.score || b.score===a.score &&
    Math.abs(b.event.end-time)<Math.abs(a.event.end-time)?b:a)
  return best.event.end
}

export function resolveSync(target,sync,{point=target.point,lane,core=point?.core,drill=false,saved,anchor}={}) {
  const blocks=!!target.syncSpans
  if (blocks && !sync.changed && saved?.time!=null) return {time:saved.time,overview:saved.overview}
  if (sync.overview && (!drill || blocks)) return {time:blocks?0n:0,overview:true}
  const host=hostEnd(target)
  if (!blocks && !sync.overview && sync.stage==='host' && host)
    return {time:host*clamp(sync.fraction),overview:false}
  const request=sync.overview?{stage:'compute',fraction:.5}:sync
  // A line may distinguish otherwise identical stages (e.g. the three SIMT barriers).
  if (anchor) return {time:blocks?blockTime([anchor],request):elementTime([anchor],request,false),overview:false}
  const time=blocks?target.seekPoint(point,request):
    elementTime(elementSpans(target,lane,core),request,sync.overview && drill)
  return {time,overview:false}
}
