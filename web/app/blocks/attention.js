import {align,div,part,span} from './regions.js'
import {matchingChoice} from '../dispatch.js'

// Dense, equal Q/K/V head dimensions. Exclude higher-priority SameAB cases
// before testing the three routes of FA_design §5.1.
export function attentionPlan(doc,model,raw,ports) {
  const spec=model.attention,p={...model.defaults,...raw,ports}
  const {B,N2,G,S1,S2,D,cores,type,version}=p
  for (const [k,max] of Object.entries({B:65536,N2:1024,G:1024,S1:1048576,S2:1048576,D:512,cores:128}))
    if (!Number.isSafeInteger(p[k]) || p[k]<1 || p[k]>max) throw Error(k+' 需要 1 至 '+max+' 之间的整数')
  const versionInfo=model.versions.find(v=>v.id===version)
  if (!versionInfo || !Object.hasOwn(model.types,type)) throw Error('未知的版本或精度')
  if (S2>=512 && (D%16 || D===96) || S2>1024 && D>128 && D<196 ||
      D===64 && S2%64 && S2>2048 && S2<18432)
    throw Error('该形状优先走 SameAB，超出本页三模板范围。可改用 D = 128。')
  const N1=N2*G,heads=B*N1,output=heads*S1*D
  if (Math.max(output,B*N2*S2*D)>2147483647) throw Error('请把单张量缩小到 2,147,483,647 项以内')
  const bytes=model.types[type],a=align(S1,16),b=align(S2,16),d=align(D,16)
  const mm1=N1*((a+b)*d+b)*bytes,mm2=N1*(a+d)*b*bytes,score=N1*a*b
  const fits=b<=spec.short && Math.max(mm1,mm2)<spec.l1 && score<=spec.scoreLimit
  const facts={length:S2,fits}
  const choice=matchingChoice(doc.hostPolicies[versionInfo.policy??version],facts)
  const rule=model.strategies[choice.id],batch=rule.split==='heads',online=rule.split==='sweep'
  const width=online?spec.kvTile:S2,depth=div(S2,width)
  let height=128
  if (batch) height=S1
  else if (online) height=heads*div(S1,64)>2*cores?128:64
  else {
    const base=Math.min(128,a)
    let ratio=1
    while (ratio<4 && base*(ratio+1)<=a && base*(ratio+1)*b<=131072 &&
      heads*div(S1,base*(ratio+1))>ratio*2*cores/(ratio+1)) ratio++
    height=base*ratio
  }
  const rows=div(S1,height),pack=batch?N1:1,tasks=heads*rows/pack
  const blocks=Math.min(tasks,cores),chunk=Math.min(S1,height)*pack
  // Logical payload of the three handoffs, without ping/pong or aliasing.
  const slots={score:chunk*width*4,weight:chunk*width*bytes,partial:chunk*D*4}
  const workspace=blocks*(slots.score+slots.weight+slots.partial)
  const vectorRows=Math.min(div(chunk,2),Math.floor(spec.vecBytes/(4*align(width,16))))
  const used=vectorRows*align(width,16)*4
  // InitBuffer, no atten mask, FP32 accumulator. B has no local kernel
  // in this snapshot, so only report its score slice, not an allocation.
  const ubTotal=batch?null:online?
    160*1024+5*Math.min(height,a)*32+(S2%64 && D!==64?3072:0):
    (22+16+32+36+32+18+16)*1024+32
  const shapes={query:[B,N1,S1,D],key:[B,N2,S2,D],value:[B,N2,S2,D],out:[B,N1,S1,D],stats:[B,N1,S1,8],
    score:[chunk,width],weight:[chunk,width],partial:[chunk,D]}
  for (const bank of Object.values(ports)) bank.shape=shapes[bank.axes].join(' × ')
  Object.assign(p,{N1,output,input:output,bytes,versionInfo,primary:Object.values(ports).find(b=>b.axes==='out')})
  const source=spec.source
  const summary=batch?'B.i = 1，每个批次把 N2 × G 个头合成一个 CV 块。':
    online?'同组按顺序扫 '+depth+' 个 KV 块，首块初始化，后续刷新 '+(depth-1)+' 次。':'S2 整行处理，省去旧分子和分母的刷新。'
  const r={tasks,blocks,rows,pack,height,width,depth,batch,online,mm1,mm2,score,slots,workspace,
    vectorRows,used,ubTotal,summary,source,split:rule.split}
  function task(core,round=0) {
    const index=round*blocks+core
    if (index>=tasks) return null
    const head=Math.floor(index/rows)*pack,q=part(S1,index%rows,height)
    const start=(head*S1+q.start)*D
    return {index,core,round,tiles:depth,b:Math.floor(head/N1),kv:Math.floor(head%N1/G),g:head%G,q,
      output:span(start,start+q.size*pack*D)}
  }
  function slice(t,first,end=first+1) {
    const input=span(first*width,Math.min(end*width,S2))
    return {first,end,input,output:t.output,task:t}
  }
  function locate(out) {
    const q=Math.floor(out/D),index=batch?Math.floor(q/(N1*S1)):Math.floor(q/S1)*rows+Math.floor(q%S1/height)
    return {core:index%blocks,round:Math.floor(index/blocks),out,tile:0}
  }
  const lanes=Array.from({length:blocks},(_,id)=>{
    const rounds=div(tasks-id,blocks)
    return {id,rounds,first:task(id),cycles:rounds*depth}
  })
  // Prefix over complete CV tasks. Count actual tail rows/keys and both
  // directions of every workspace handoff. Each Q head reads its own KV.
  function rowCount(n) {
    return Math.floor(n/rows)*pack*S1+(n%rows)*height
  }
  function cost(n,q,tiles,keys) {
    const ws=q*(keys*(4+bytes)+tiles*D*4)
    const reads=ws+(tiles*q+2*n*pack*keys)*D*bytes
    const writes=ws+(keys===S2?q*(D*bytes+64):0)
    return {reads,writes,total:reads+writes}
  }
  const totals=cost(tasks,heads*S1,depth,S2)
  if (!Number.isSafeInteger(totals.total)) throw Error('GM 搬运量超出精确计数范围，请减小形状')
  const traffic={reads:BigInt(totals.reads),writes:BigInt(totals.writes),total:BigInt(totals.total)}
  const loop={axis:'S2',tileName:'Key / Value 块',origin:'B × N2 × G × S1.o',why:summary+' S2 只在核组内循环。',progressUnit:'个任务'}
  return {doc,model,attention:true,p,r,choice,facts,label:'CV 组',traffic,loop,lanes,activeCores:blocks,
    task,slice,locate,rowCount,cost,contains:(block,out)=>out>=block.output.start && out<block.output.end}
}

export function attentionProbe(plan,w) {
  const {model,choice,doc,p,facts}=plan
  const {core,out,tile}=w.point
  const base=doc.runs[model.strategies[choice.id].example]
  const summary=(plan.r.batch?'B → S1':base.dispatch.selected)+' · KV 块 '+(tile+1)+' · 2 × 4 合成窗口'
  const hint=summary+'。用两行代表两个 AIV，长序列压缩为首块和一次更新；B 模板展开一个头。'
  const dispatch={...base.dispatch,facts,selected:choice.id,
    resources:[['架构','arch22'],['AIC',p.cores],['AIV',p.cores*2]],inputs:[['S1',p.S1],['S2',p.S2],['D',p.D]],
    emit:{blocks:plan.r.blocks,fields:[['模板',choice.id],['组号',core]]},note:hint}
  const cores=base.cores.map((c,i)=>({...c,number:i?2*core+i-1:core}))
  const {q}=w.selected.task
  const row=Math.floor(out/p.D)%p.S1,col=out%p.D
  const focus=Number(row>=q.start+div(q.size,2))*2+col%2
  const tensors=structuredClone(doc.tensors)
  // Preserve the selected global output address, including tails and GQA.
  // Synthetic rows/columns without a counterpart retain local coordinates.
  if (q.size>=2 && p.D>=2) {
    const mid=q.start+div(q.size,2)
    const rows=[Math.min(row,mid-1),Math.max(row,mid)]
    const cols=col%2?[col-1,col]:[col,col===p.D-1?col-1:col+1]
    const h=Math.floor(out/(p.D*p.S1))
    for (const bank of tensors) {
      if (bank.id===p.primary.key || p.ports[bank.id].axes==='query') {
        bank.offsets=rows.flatMap(i=>cols.map(j=>(h*p.S1+i)*p.D+j))
        bank.coordinates=rows.flatMap(i=>cols.map(j=>[Math.floor(h/p.N1),h%p.N1,i,j].join(',')))
      } else if (p.ports[bank.id].axes==='stats') {
        bank.offsets=rows.map(i=>(h*p.S1+i)*8)
        bank.coordinates=rows.map(i=>[Math.floor(h/p.N1),h%p.N1,i,0].join(','))
      }
    }
  }
  const record={...doc,tensors,focus,default:0,runs:[{...base,dispatch,cores,hint}]}
  return {record,summary,hint,local:true,block:tile}
}
