import {align,div,span} from './regions.js'
import {matchingChoice,dispatchFor} from '../dispatch.js'

function ensure(ok,message) {
  if (!ok) throw Error(message)
}

// Host requests workspace even if the available cores reduce workers to one.
// Kernel barriers depend on the actual column span, not the Host predicate.
function partition(p) {
  const {batch,order:n,cores,rhs,forDet}=p
  const tasks=batch*(rhs??1)
  const pitch=align(n,8)
  const requested=!rhs && (n>192 || n>32 && batch<4)
  const accumulate=!!(n>192 && forDet && !rhs)
  let columns=rhs?1:n,groups=1,workers=1,blocks=Math.min(tasks,cores)
  if (requested) {
    groups=Math.min(batch,Math.max(1,Math.floor(cores/div(n,32))))
    columns=div(n,Math.min(Math.floor(cores/groups),div(n,8)))
    workers=div(n,columns)
    blocks=groups*workers
  }
  const split=!rhs && columns<n
  const workspace=requested?groups*(pitch+8)*4:0
  return {pitch,columns,requested,groups,workers,split,blocks,workspace,accumulate,
    panels:1+Number(accumulate),tasks,parallel:split?groups:blocks}
}

function buffers(spec,r,count) {
  const lengths={panel:r.pitch*count,strip:r.pitch+8,vector:r.pitch,scratch:128}
  return spec.slots.filter(([,,,when])=>!when || r[when]).map(([name,size,tone])=>
    ({name,tone,bytes:4*lengths[size]}))
}

// One vector task per RHS column. A forward and a backward sweep reuse
// the same GM column and UB slots. Conditions are data, never executable JS.
function programFor(spec,p,r) {
  const flags={split:r.split,accumulate:r.accumulate,transpose:!!p.transpose,normal:!p.transpose}
  const program={}
  for (const section of ['enter','forward','reverse','leave']) {
    program[section]=(spec[section]??[]).filter(op=>!op.when || flags[op.when]).map(op=>{
      const loop=['forward','reverse'].includes(section)
      let bytes=0
      for (const key of op.ports??[]) {
        const port=p.ports[key]
        const size=port.axes==='strip'?(r.pitch+8)*(op.who==='peers'?r.workers-1:1):
          port.axes==='status'?1:port.axes==='matrix' && !loop?p.order**2:p.order
        bytes+=size*4
      }
      return {...op,phase:section,section:loop?'tile':section==='enter'?'load':'leave',description:op.note,bytes}
    })
  }
  return program
}

export function linalgPlan(doc,model,raw,ports) {
  ensure(model.schema==='ascendc-blocks/1','数据块描述版本不匹配')
  const p={...model.defaults,...raw,ports,usable:192*1024}
  const spec=model.linalg
  const {order:n,batch,rhs,cores}=p
  const positive=(v,max)=>Number.isSafeInteger(v) && v>0 && v<=max
  ensure(positive(n,512),'阶数 n 应为 1 到 512 的整数')
  ensure(positive(cores,128),'可用 AIV 数应为 1 到 128 的整数')
  ensure(rhs==null || positive(rhs,2147483647),'右端列数 k 应为正整数')
  ensure(positive(batch,2147483647/(rhs??1)),'批数须为正整数，总任务数不能超过 2147483647')
  ensure(!(batch>1 && p.sharedLu && p.sharedRhs),'至少一个输入应覆盖整个批次')
  for (const key of ['forDet','sharedLu','sharedRhs','transpose'])
    ensure(p[key]==null || typeof p[key]==='boolean','参数 '+key+' 必须为布尔值')
  p.versionInfo=model.versions.find(v=>v.id===p.version)
  ensure(p.versionInfo && p.type==='FP32','版本或精度无效')
  const r=partition(p)
  const {columns,pitch,blocks,workers,parallel,tasks,split,accumulate}=r
  const shapes={matrix:[p.sharedLu?1:batch,n,n],vector:[p.sharedLu?1:batch,n],status:[batch],
    rhs:[p.sharedRhs?1:batch,rhs,n],result:[batch,rhs,n],strip:[r.groups,pitch+8]}
  for (const t of Object.values(ports)) {
    if (t.prop==='workspace' && !r.workspace) { delete ports[t.key];continue }
    const dims=shapes[t.axes]
    Object.assign(t,{shape:dims.join(' × '),count:dims.reduce((a,b)=>a*b),size:4})
  }
  p.primary=Object.values(ports).find(t=>t.prop==='output' && ['matrix','result'].includes(t.axes))
  p.output=p.primary.count
  p.input=Object.values(ports).find(t=>t.prop==='input').count
  r.parts=buffers(spec,r,columns)
  r.used=r.parts.reduce((a,b)=>a+b.bytes,0)
  ensure(r.used<=p.usable,`单核 UB 需要 ${r.used} B，超过 192 KiB。请增加 AIV 或减小阶数。`)
  const facts={batch,order:n,split,accumulate,transpose:!!p.transpose,columns,workers,rhs:rhs??1}
  const policy=p.versionInfo.policy??p.version
  const choice=matchingChoice(doc.hostPolicies[policy],facts)
  const strategy=model.strategies[choice.id]
  r.source=spec.source
  r.summary=strategy.card.text
  const dispatch=dispatchFor(doc,{dispatch:{policy,facts,selected:choice.id,inputs:[['批数',batch],['阶数',n]],
    resources:[['可用 AIV',cores],['每核 UB',p.usable]],note:r.summary,
    emit:{blocks,fields:rhs?[['tasks',tasks],['rhs',rhs]]:[['columns',columns],['groups',r.groups]]}}},null,blocks,0)
  const program=programFor(spec,p,r)
  const tiles=n*(1+Number(!!program.reverse.length))
  const traffic={reads:0n,writes:0n}
  for (const ops of Object.values(program)) for (const op of ops) {
    const amount=BigInt(op.bytes)*BigInt(tasks)*BigInt(op.section==='tile'?n:1)
    traffic[op.kind==='load'?'reads':'writes']+=amount
  }
  traffic.total=traffic.reads+traffic.writes
  const task=(core,round=0)=>{
    const group=Math.floor(core/workers),index=round*parallel+group
    if (index>=tasks) return null
    const b=Math.floor(index/(rhs??1)),first=rhs?index%rhs:core%workers*columns
    const count=rhs?1:Math.min(n-first,columns)
    const start=rhs?index*n:(b*n+first)*n
    const output=span(start,start+count*n)
    const base=(p.sharedLu?0:b)*n*n
    const input=rhs?span(base,base+n*n):output
    return {core,round,group,index,b,first,count,output,input,tiles,parts:buffers(spec,r,count),
      rhsOffset:rhs?(p.sharedRhs?first*n:start):null,pivotOffset:base/n}
  }
  const lanes=Array.from({length:blocks},(_,id)=>{
    const rounds=div(tasks-Math.floor(id/workers),parallel)
    return {id,rounds,cycles:rounds*tiles,first:task(id),last:task(id,rounds-1)}
  })
  function locate(out) {
    const col=Math.floor(out/n),index=rhs?col:Math.floor(col/n)
    const tile=rhs?out%n:col%n
    return {out,core:index%parallel*workers+(rhs?0:Math.floor(tile/columns)),round:Math.floor(index/parallel),tile}
  }
  function slice(task,first,last=first+1) {
    const reverse=first>=n,step=reverse?2*n-1-first:first
    const owner=task.group*workers+(split?Math.floor(step/columns):0)
    const base=task.input.start+step*n
    return {task,first,end:Math.min(last,tiles),step,owner,reverse,output:task.output,
      input:rhs?span(base,base+n):task.input}
  }
  const loop={axis:rhs?'代入':'消元',tileName:'按列推进',origin:'列主序 · step 从 0 数',why:r.summary,progressUnit:rhs?'个右端列':'张矩阵'}
  return {doc,model,p,r,choice,dispatch,program,traffic,loop,lanes,task,slice,locate,linalg:true,activeCores:blocks,
    contains:(block,v)=>v>=block.output.start && v<block.output.end}
}

// The projection uses local teaching coordinates. Keep the parent GM offset
// separate from all sample offsets, especially secondary integer outputs.
export function linalgProbe(plan,w) {
  const {doc,model,p,choice}=plan
  const route=model.strategies[choice.id]
  const run=structuredClone(route.projection?doc.projections[route.projection]:doc.runs[route.run])
  const {task,step}=w.selected.block
  const {out}=w.point
  const row=out%p.order,col=Math.floor(out/p.order)%p.order
  const size=run.tensors.find(b=>b.shape).shape[0]
  // Include the tracked row and column even when they are far apart.
  // On a smaller parent system retain an independent teaching example.
  const selected=new Set([row,p.rhs?step:col])
  for (let i=Math.max(0,Math.min(row,p.order-size));selected.size<size;i++) selected.add(i)
  const axes=[...selected].sort((a,b)=>a-b)
  const focus=(p.rhs?0:axes.indexOf(col)*size)+axes.indexOf(row)
  if (p.order>=size) {
    const batch=p.sharedLu?0:task.b
    const slots=axes.flatMap(c=>axes.map(i=>(batch*p.order+c)*p.order+i))
    for (const bank of run.tensors) {
      const port=p.ports[bank.id]
      if (port?.axes==='matrix') {
        bank.offsets=slots
        bank.coordinates=axes.flatMap(c=>axes.map(i=>[batch,...(bank.major==='row'?[c,i]:[i,c])].join(',')))
        bank.detail='局部行,列 · 映射到 '+axes.join('、')
      } else if (port?.axes==='vector') {
        bank.offsets=axes.map(j=>task.pivotOffset+j)
        bank.detail='局部行号 · 从 1 数'
      } else if (port?.axes==='rhs' || port?.axes==='result') {
        const base=port.axes==='rhs'?task.rhsOffset:task.output.start
        bank.offsets=axes.map(j=>base+j)
        bank.coordinates=axes.map(j=>[port.axes==='rhs' && p.sharedRhs?0:task.b,task.first,j].join(','))
      } else if (port?.axes==='status') bank.offsets=[task.b]
      else if (port?.axes==='strip') {
        const pitch=plan.r.pitch
        bank.offsets=[...axes,pitch,pitch+1].map(i=>task.group*(pitch+8)+i)
      }
    }
    if (run.cores.length===1) run.cores[0].number=task.core
  }
  const summary=`批 ${task.b} · 列 ${p.rhs?task.first:col} · 行 ${row} → ${run.meta}`
  const hint=`第 ${step} 步的路径缩影。演示使用独立小样例和局部下标，原输出偏移 ${out}。`
  const {projections,...base}=doc
  return {record:{...base,focus,runs:[run],default:0},summary,hint,local:true}
}
