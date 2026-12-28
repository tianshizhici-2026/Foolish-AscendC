import {matchingChoice,dispatchFor} from '../dispatch.js'
import {align,div,span} from './regions.js'
import {bytes} from './format.js'

function check(value,message) { if (!value) throw Error(message) }
const sum=items=>items.reduce((a,b)=>a+b,0)
const extent=(axes,p)=>axes.reduce((a,k)=>a*(k==='ptr'?p.n+1:p[k]),1)

function parameters(model,raw,ports) {
  const s=model.segment
  const p={...model.defaults,...raw,ports,ub:s.ub,rank:0}
  const {n,h,c}=p
  for (const [key,max] of [['n',4096],['h',2147483647],['c',s.maxChannels],['cores',128]])
    check(Number.isSafeInteger(p[key]) && p[key]>=1 && p[key]<=max,key.toUpperCase()+' 需为 1 到 '+max+' 的整数')
  check(n*h<=2147483647,'N × H 超过 Host 的 INT32 上限')
  const degrees=String(p.degrees).trim().split(/[,，\s]+/)
  check((degrees.length===n || degrees.length===1) && degrees.every(d=>/^\d+$/.test(d)),'请填写一个统一度数，或按段填写 N 个非负整数')
  const ptr=[0]
  for (let i=0;i<n;i++) ptr.push(ptr[i]+Number(degrees[i%degrees.length]))
  const e=ptr[n]
  check(e>0 && e<=2147483647,'Host 要求总边数 E 在 1 到 2,147,483,647 之间')
  const versionInfo=model.versions.find(v=>v.id===p.version)
  const width=h*c
  check(versionInfo && model.types[p.type],'未知版本或数据类型')
  Object.assign(p,{e,ptr,width,versionInfo,tasks:n*h,bytes:model.types[p.type],
    usable:s.ub*1024-versionInfo.reserve,input:e,output:n*width,alignedChannels:align(c,s.alignChannels)})
  for (const port of Object.values(ports)) {
    const {axes,prop}=port
    const count=extent(axes,p),size=prop==='indices'?model.indexBytes:p.bytes
    check(Number.isSafeInteger(count*size),'张量字节偏移超过可精确显示的范围')
    Object.assign(port,{count,size,bytes:size,at:port.key,shape:axes.map(k=>k==='ptr'?n+1:p[k]).join(' × ')})
  }
  p.primary=Object.values(ports).find(t=>t.prop==='output')
  return p
}

function compile(model,p,perHead,tile) {
  const {slots,program:spec}=model.segment
  const outputs=Object.values(p.ports).filter(t=>t.prop==='output')
  check(slots.length<=4,'独立槽位最多四组，请合并辅助缓冲')
  const ports={...p.ports}
  const groups=slots.map(s=>{
    const port=ports[s.key]??{key:s.key,name:s.name,tone:s.tone,detail:s.detail}
    ports[s.key]=port
    const parts=s.parts.map(([name,bytes])=>({name,bytes,slot:s.key,color:port.tone}))
    return {...s,port,tone:port.tone,parts,keys:[s.key],capacity:sum(parts.map(b=>b.bytes)),
      explanation:[s.purpose,s.detail].filter(Boolean).join('\n')}
  })
  const steps=spec.stages.map((name,i)=>({name,section:'pass'+i,description:name}))
  const sequence=[]
  function body(actions,pass) {
    return actions.map(a=>{
      const raw=perHead?{...a,...a.perHead}:a
      const kind=raw.write?'write':raw.load?'load':'compute'
      const targets=[raw[kind]].flat(),key=targets[0],port=ports[key]
      const stage=steps[raw.stage]
      check(stage && port && targets.every(k=>ports[k]),'无效的分段动作')
      if (raw.commit) check(targets.length===outputs.length && outputs.every(t=>targets.includes(t.key)),'最终提交须包含所有输出')
      const op={...raw,index:sequence.length,pass,stage,kind,targets,key,port,verb:raw.label,
        gate:raw.gate??'mte2',duration:kind==='compute'?1250n:kind==='write'?1300n:920n}
      sequence.push(op)
      return op
    })
  }
  const enter=body(spec.enter,0),passes=spec.passes.map((a,i)=>body(a,i+1)),leave=body(spec.leave,passes.length+1)
  const commit={section:'leave',key:p.primary.key,at:p.primary.key,targets:outputs.map(t=>t.key)}
  // Width of a single edge or output partition. A pointer is read twice
  // per invocation, even when consecutive tasks share a CSR boundary.
  const units={}
  for (const t of Object.values(p.ports)) {
    const stride=extent(t.axes.slice(1),p)
    t.stride=stride
    t.unit=t.prop==='indices'?2:perHead?stride/p.h:stride
    units[t.key]=BigInt(t.unit*t.size)
  }
  const templates=new Map()
  function template(degree) {
    if (templates.has(degree)) return templates.get(degree)
    const resident=!perHead && degree<=tile
    const tiles=div(degree,tile),groups=[]
    const volumes=Object.fromEntries(Object.keys(units).map(k=>[k,0n]))
    let duration=0n,cost=0n
    // A run has identical tiles. Within each tile the suffix may repeat
    // once per edge, e.g. a single-channel-head DMA/Muls/Add loop.
    function run(actions,first,count,repeats) {
      if (!repeats) return
      const prefix=[],edge=[]
      let once=0n,per=0n,base=0n,extra=0n
      for (const op of actions) {
        if (op.when==='stream' && resident || op.when==='resident' && !resident) continue
        const scale=op.kind==='load' && op.port.prop==='input' && !op.eachEdge?count:1
        let volume=0n
        if (op.kind!=='compute') for (const key of op.targets) {
          const n=units[key]*BigInt(scale)
          volumes[key]+=n*BigInt(repeats)*BigInt(op.eachEdge?count:1)
          volume+=n
        }
        const entry={op,volume,scale}
        if (op.eachEdge) {
          edge.push({...entry,start:per,before:extra})
          per+=op.duration
          extra+=volume
        } else {
          check(!edge.length,'逐边循环必须位于 Pass 末尾')
          prefix.push({...entry,start:once,before:base})
          once+=op.duration
          base+=volume
        }
      }
      const stride=once+per*BigInt(count),price=base+extra*BigInt(count)
      if (!stride) return
      groups.push({first,count,repeats,prefix,edge,once,per,base,extra,stride,price,start:duration,cost})
      duration+=stride*BigInt(repeats)
      cost+=price*BigInt(repeats)
    }
    run(enter,0,1,1)
    if (tiles) for (const pass of passes) {
      run(pass,0,tile,tiles-1)
      run(pass,tiles-1,degree-(tiles-1)*tile,1)
    }
    run(leave,Math.max(0,tiles-1),1,1)
    const t={duration,cost,volumes,groups,resident}
    templates.set(degree,t)
    return t
  }
  const reduction=sequence.find(op=>groups.some(g=>g.result && g.key===op.compute))
  return {ports,groups,steps,template,sequence,reduction,commit,unit:'条边',gate:'mte2',overview:spec.overview,
    processors:new Set(['scalar','vector']),aux:groups.filter(g=>g.auxiliary).map(g=>g.port),
    ops:{tile:{sequence},finish:{sequence:[],duration:0n}}}
}

export function segmentedPlan(doc,model,raw,ports) {
  const p=parameters(model,raw,ports)
  const {n,h,c,e,width,tasks,cores,ptr}=p
  const spec=model.segment
  const degrees=ptr.slice(1).map((end,i)=>end-ptr[i])
  const cap=Math.min(spec.tileCap,Math.floor(spec.tileValues/width))
  const facts={n,h,c,e,width,tasks,maxDegree:Math.max(...degrees),tile:cap}
  const choice=matchingChoice(doc.hostPolicies[p.version],facts)
  const def=model.strategies[choice.id]
  const perHead=def.split==='heads',tile=perHead?spec.headTile:cap
  const blocks=Math.max(1,Math.min(tasks,cores))
  const heads=perHead?h:1,count=n*heads,chunk=perHead?c:width
  const program=compile(model,p,perHead,tile)
  const parts=program.groups.flatMap(g=>g.parts),used=sum(parts.map(b=>b.bytes))
  check(used<=p.usable,'固定缓冲区超出每核 UB 容量')
  const r={...def,perHead,parts,used,tile,blocks,chunk,tasks:count,unit:'项',owner:perHead?'段头':'节点段',
    source:spec.source,sizing:{fixed:used,probes:[]},stride:p.alignedChannels}
  const taskSpan=i=>span(i*chunk,(i+1)*chunk)
  function task(core,round=0) {
    const index=round*blocks+core
    if (index>=count) return null
    const segment=Math.floor(index/heads),head=perHead?index%h:null
    const input=span(ptr[segment],ptr[segment+1]),degree=input.size,range=taskSpan(index)
    // Empty rows have one seekable boundary, but no pass iterations.
    return {core,round,index,range,input,output:range,owned:range,segment,head,degree,
      iterations:degree,tiles:Math.max(1,div(degree,tile)),resident:!perHead && degree<=tile}
  }
  function slice(t,first,last=first+1) {
    const start=t.input.start
    const input=span(start+first*tile,Math.min(start+last*tile,t.input.end))
    return {first,end:last,input,output:t.output,sub:input,task:t,hits:input.size,reads:input.size}
  }
  const segmentAt=out=>Math.floor(out/width)
  function locate(out,source) {
    const index=Math.floor(out/chunk),segment=segmentAt(out)
    return {core:index%blocks,round:Math.floor(index/blocks),out,
      tile:source==null?0:Math.floor((source-ptr[segment])/tile)}
  }
  const map={description:'CSR 相邻指针决定边区间，重复指针表示空段。',
    contributors(out,range) {
      const i=segmentAt(out),first=Math.max(ptr[i],range.start)
      return {first,stride:1,count:Math.max(0,Math.min(ptr[i+1],range.end)-first)}
    }}
  const lanes=Array.from({length:blocks},(_,id)=>({id,rounds:0,cycles:0,cost:0n,duration:0n,runs:[]}))
  const volumes=Object.fromEntries(Object.keys(ports).map(k=>[k,0n]))
  // Compress consecutive equal-degree segments and all heads into stripes.
  // No array scales with the edge count, head count or number of tiles.
  for (let i=0,j;i<n;i=j) {
    for (j=i+1;j<n && degrees[j]===degrees[i];j++) {}
    const size=(j-i)*heads,t=program.template(degrees[i]),tiles=Math.max(1,div(degrees[i],tile))
    for (const k in volumes) volumes[k]+=t.volumes[k]*BigInt(size)
    for (let k=0;k<Math.min(size,blocks);k++) {
      const lane=lanes[(i*heads+k)%blocks],times=div(size-k,blocks)
      const {duration,cost,rounds,cycles}=lane
      lane.runs.push({duration,cost,rounds,cycles,tiles,t})
      lane.cycles+=times*tiles
      lane.rounds+=times
      lane.duration+=BigInt(times)*t.duration
      lane.cost+=BigInt(times)*t.cost
    }
  }
  for (const lane of lanes) {
    lane.first=task(lane.id)
    lane.last=lane.rounds?task(lane.id,lane.rounds-1):null
    lane.elements=lane.rounds*chunk
  }
  const total=prop=>Object.values(ports).filter(t=>t.prop===prop).reduce((a,b)=>a+volumes[b.key],0n)
  const indices=total('indices'),data=total('input'),writes=total('output'),reads=data+indices
  const traffic={indices,data,reads,writes,output:writes,total:reads+writes,volumes,
    work:lanes.map(l=>l.cost),workLabel:'读写',workUnit:'B'}
  const activeCores=Math.min(count,blocks)
  const dispatchSpec={policy:p.version,selected:choice.id,facts,
    inputs:[['边 / 段',e+' / '+n],['头 / 通道',h+' / '+c],['类型',p.type]],
    resources:[['可用核',cores],['每核 UB',p.ub+' KiB'],['固定分配',bytes(used)]],
    emit:{blocks,fields:[['tasks',tasks],['workspace','0 B']]},
    note:'Host 下发 N × H 个任务。Kernel 依据头数和通道数选路，按每段实际度数决定是否驻留。'}
  const dispatch=dispatchFor({hostPolicies:doc.hostPolicies,runs:[]},{dispatch:dispatchSpec},null,Math.min(activeCores,3),0)
  dispatch.spec=dispatchSpec
  const loop={progressUnit:perHead && h>1?'份任务':'组',whole:true,merge:false,output:p.primary,axis:'组内边',tileName:'组内边块',symbol:'P',
    inputNames:Object.values(ports).filter(t=>t.prop==='input').map(t=>t.name).join('、'),
    action:'算完写回',why:'每份任务只读本组的边，算完再一起写回两个结果。',
    setting:'Tile = '+tile,origin:perHead?'kScoreTile = '+tile:
      `min(${spec.tileCap}, ⌊${spec.tileValues} / ${width}⌋) = ${tile}`}
  return {segmented:true,doc,model,p,r,choice,dispatch,program,loop,map,traffic,activeCores,lanes,task,taskSpan,slice,locate}
}
