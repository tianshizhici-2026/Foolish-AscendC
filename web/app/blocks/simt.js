import {bytes} from './format.js'
import {dispatchFor,matchingChoice} from '../dispatch.js'
import {div,part,span} from './regions.js'

// Count scalar accesses, before coalescing or cache hits. A cyclic, in-range
// map touches min(N,E) rows per column. Values here are finite and nonzero.
function traffic(p,cfg,tiled,rowTiles) {
  const count=BigInt(p.input),bytes=BigInt(p.bytes),hits=BigInt(Math.min(p.n,p.e)*p.c)
  const indices=count*BigInt(cfg.indexBytes)*BigInt(tiled?rowTiles:p.self?1:2)
  const src=count*bytes*BigInt(tiled || p.self?1:2)
  const previous=tiled?(p.self?hits*bytes:0n):count*bytes
  const writes=tiled?hits*bytes:src
  const reads=indices+src+previous
  return {indices,src,previous,reads,writes,total:reads+writes}
}

function layout(p,cfg,strategy) {
  const tiled=strategy.split==='tile'
  const tileRows=tiled?(p.c<=cfg.tileCols?cfg.narrowRows:cfg.tileRows):p.n
  const tileCols=tiled?cfg.tileCols:cfg.threads
  const rows=div(p.n,tileRows),cols=div(p.c,tileCols),tasks=rows*cols
  const blocks=Math.min(p.cores,tasks)
  const used=tiled?cfg.tileRows*cfg.tileCols*cfg.slotBytes*cfg.buffers.length:0
  const stages=strategy.stages.filter(([,kind])=>kind!=='seed'||!p.self)
  const barriers=stages.filter(([,kind])=>kind==='sync').length
  return {...strategy,tiled,tileRows,tileCols,rows,cols,tasks,blocks,used,stages,barriers,
    traffic:traffic(p,cfg,tiled,rows),
    summary:tiled?`${rows} × ${cols} 块 · 每块最多 ${tileRows} × ${tileCols}`:`每组最多 ${tileCols} 列 · 无共享 UB`}
}

function hostDispatch(doc,p,r,cfg) {
  const {n,e,c,type,rank,self,cores,versionInfo}=p
  const {blocks,tasks,key,tileRows,tileCols}=r
  const ub=bytes(r.used),warps=cfg.threads/cfg.warp
  const policy=versionInfo.policy??p.version
  const [rule]=doc.hostPolicies[policy]
  const [rows,edges]=rule.checks
  const reason=n>rows.right?`rows ${n} > ${rows.right}`:
    `rows ${n} ≤ ${rows.right}，edges ${e} ${r.tiled?'≥':'<'} ${edges.right}`
  const dispatch={policy,selected:r.id,facts:{n,e,c,type,rank,self,cores},
    inputs:[['data',`[${n}, ${c}] ${type}`],['src',`[${e}, ${c}] ${type}`],
      [`index ${rank}D INT64`,`includeSelf=${self}`]],
    resources:[['Ascend 950','AIV · '+cores+' 核'],['每核',`${cfg.threads} 线程 (${warps} Warp)`],['共享 UB',ub]],
    resourceNote:`Ascend 950 · ${cores} AIV · 每核 ${cfg.threads} 线程 (${warps} Warp) · 共享 UB ${ub} · blockDim = min(${cores}, ${tasks})`,
    emit:{blocks,key,fields:[['线程块',`dim3(${cfg.threads})`],['分块 · 共享 UB',`${tileRows}×${tileCols} · ${ub}`]]},
    source:rule.source,note:`${reason} → ${r.name} · ${rule.source}`}
  return dispatchFor(doc,{dispatch},null,blocks,self?0:1)
}

// Match the selected GM coordinate only if it is in the recorded window.
export function simtExample(plan,selection) {
  const {doc,p,r}=plan,out=selection.point.out
  const output=doc.tensors.find(t=>t.output)
  const x=out%p.c,cols=output.shape[1]
  const index=output.offsets.indexOf(Math.floor(out/p.c)*cols+x)
  const focus=x<cols && index>=0?index:doc.focus
  const record={...doc,default:r.example,defaultSample:p.self?0:1,focus}
  return {record,summary:doc.runs[r.example].meta,hint:doc.runs[r.example].hint}
}

export function simtPlan(doc,model,raw,ports) {
  const cfg=model.simt,p={...model.defaults,...raw,ports}
  for (const k of ['n','e','c','cores']) {
    if (!Number.isSafeInteger(p[k]) || p[k]<1 || p[k]>(k==='cores'?128:0xffffffff))
      throw Error(k+' 超出范围，需填写正整数'+(k==='cores'?'（最多 128）':''))
  }
  if (![1,2].includes(p.rank) || typeof p.self!=='boolean' || !Object.hasOwn(model.types,p.type))
    throw Error('请检查索引维度、数据类型和 includeSelf')
  const versionInfo=model.versions.find(v=>v.id===p.version)
  if (!versionInfo) throw Error('没有对应的 Host 版本')
  if (Math.max(p.n,p.e)*p.c>0xffffffff) throw Error('N×C 与 E×C 均不能超过 UINT32_MAX')
  Object.assign(p,{versionInfo,input:p.e*p.c,output:p.n*p.c,indexColumns:p.rank===1?1:p.c,
    bytes:model.types[p.type],primary:Object.values(ports).find(b=>b.prop==='output')})
  const rules=doc.hostPolicies[versionInfo.policy??p.version]
  const choice=matchingChoice(rules,p)
  const variants=rules.map(rule=>({...rule,...layout(p,cfg,model.strategies[rule.id])}))
  const r=variants.find(v=>v.id===choice.id)
  const {blocks,tasks,cols,tileRows,tileCols}=r
  function task(core,round=0) {
    const index=round*blocks+core
    if (index>=tasks) return null
    const y=part(p.n,Math.floor(index/cols),tileRows),x=part(p.c,index%cols,tileCols)
    const start=y.start*p.c+x.start,used=r.tiled?x.size*y.size*cfg.slotBytes*cfg.buffers.length:0
    return {index,core,round,x,y,used,tiles:1,output:span(start,(y.end-1)*p.c+x.end),input:span(0,p.e*x.size)}
  }
  const lanes=Array.from({length:blocks},(_,id)=>{
    const rounds=div(tasks-id,blocks)
    return {id,rounds,cycles:rounds,first:task(id),last:task(id,rounds-1)}
  })
  function locate(out) {
    const id=Math.floor(out/p.c/tileRows)*cols+Math.floor(out%p.c/tileCols)
    return {core:id%blocks,round:Math.floor(id/blocks),tile:0,out}
  }
  function contains({task:t},out) {
    const x=out%p.c,y=Math.floor(out/p.c)
    return x>=t.x.start && x<t.x.end && y>=t.y.start && y<t.y.end
  }
  const slice=t=>({task:t,first:0,end:1,count:1,input:t.input,output:t.output})
  const why='按行优先编号，块号除以启动核数的余数决定归属，商决定轮次。'
  const loop={axis:'输出',tileName:'输出块',origin:r.summary,why,progressUnit:'个输出块'}
  return {simt:cfg,dispatch:hostDispatch(doc,p,r,cfg),p,doc,model,r,choice,variants,task,locate,contains,slice,lanes,loop,
    activeCores:blocks,key:r.key,traffic:r.traffic}
}
