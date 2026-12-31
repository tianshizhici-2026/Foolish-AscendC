import {simtExample} from './simt.js'
import {attentionProbe} from './attention.js'
import {linalgProbe} from './linalg.js'
import {matrixProbe} from './matmul-probe.js'
import {softmaxProbe} from './softmax.js'
import {whole} from './regions.js'
import {integer,outputName} from './format.js'

// Small exactly representable values, shared by every schedule. Along an
// arithmetic sequence of contributing rows the values repeat after at most
// 31 terms. A maximum can therefore be selected without enumerating E rows.
export function sampleValue(p,index,which='src') {
  const row=Math.floor(index/p.c),col=index%p.c
  if (which==='self') return (row*11+col*5+8)%31-15
  if (which==='Y') return (index*5+2)%19-9
  return (row*13+col*7+3)%31-15
}
function maximum(p,s) {
  let offset=null,value=-Infinity
  for (let j=0;j<Math.min(s.count,31);j++) {
    const i=s.first+j*s.stride,v=sampleValue(p,i)
    if (v>value) { offset=i;value=v }
  }
  return {offset,value}
}
const local=(id,color,size=1,space='ub')=>({id,color,size,space})
const fromGM=['gm','l2','mte2','ub']
const toGM=['ub','mte3','l2','gm']
const viaScalar=['ub','scalar','ub']
const viaVector=['ub','vector','ub']
const move=(source,target)=>({read:[source],to:target})
const action=(core,via,op,rows,note='',time)=>({core,via,op,rows,note,time})
const step=(name,code,note,ms,events=[],barrier)=>({name,code,note,ms,events,barrier})
const timeAt=(i,n)=>[100*i/n,100*(i+1)/n]

function make(plan,steps,tensors,cores,hint,expression,focus=0) {
  const {doc,r,p,choice}=plan
  for (const t of tensors) {
    const port=t.port??p.ports[t.id]
    delete t.port
    t.name=port.name
    t.color=port.tone
    t.coordinates=t.offsets.map(offset=>!p.rank || (port.prop==='indices' && p.rank===1) ?
      String(offset) : `${Math.floor(offset/p.c)},${offset%p.c}`)
  }
  const run={label:choice.name,meta:`${p.type} · ${p.versionInfo.name}`,expression,hint,
    tensors,cores,steps,dispatch:plan.dispatch.spec,sources:[r.source]}
  return {schema:'ascendc-flow/1',name:doc.name,hostPolicies:doc.hostPolicies,focus,runs:[run]}
}
function linearProbe(plan,w) {
  const {model,p}=plan
  const {out,core}=w.point,range=w.selected.block.input
  const start=Math.max(range.start,Math.min(range.end-6,out-2))
  const n=Math.min(6,range.size)
  const offsets=Array.from({length:n},(_,i)=>start+i)
  const ports=Object.values(p.ports)
  const inputs=ports.filter(t=>t.prop==='input')
  const outputs=plan.program.commit.targets.map(key=>p.ports[key])
  const tensors=ports.map(({key:id,tone:color})=>({
    id,color,size:n,offsets,detail:`偏移 ${start} – ${start+n-1}`,output:plan.program.commit.targets.includes(id),
    values:plan.program.commit.targets.includes(id)?undefined:offsets.map(i=>sampleValue(p,i,id)),
  }))
  const names=new Set(ports.map(t=>t.key))
  const banks=ports.map(t=>{
    let id=t.key.toLowerCase()
    if (names.has(id)) {
      let i=0
      do { id='ub'+i++ } while (names.has(id))
    }
    names.add(id)
    return {...local(id,t.tone,n),name:t.name,caption:t.name+(outputs.includes(t)?' 输出':'')}
  })
  const ref=(port,j)=>banks[ports.indexOf(port)].id+':'+j
  const steps=[step('Host','Tiling',plan.r.summary,2400),
    step('搬入','CopyIn','仅展开所选块中的邻近元素，GM 下标为窗口内序号。',2200,
      inputs.map((t,i)=>action(0,fromGM,'copy',offsets.map((_,j)=>
        move(t.key+':'+j,ref(t,j))),'',timeAt(i,inputs.length)))),
    step('计算','Vector','对应位置逐一计算。',2100,outputs.map(t=>action(0,viaVector,model.op,offsets.map((_,i)=>
      ({read:inputs.map(t=>ref(t,i)),to:ref(t,i)}))))),
    step('写回','CopyOut','写回同一地址区间。',1700,outputs.map(t=>action(0,toGM,'copy',
      offsets.map((_,i)=>move(ref(t,i),t.key+':'+i)))))]
  const hint=`所选 Tile 内展开 ${n} 项。GM 下标为窗口序号，悬停可查实际偏移。`
  const expression=(p.primary.name+' = '+inputs.map(t=>t.name).join(' '+model.op+' ')).slice(0,78)
  const record=make(plan,steps,tensors,[{number:core,note:`第 ${w.point.tile+1} 块`,banks}],hint,expression,out-start)
  return {record,summary:`块内相邻 ${n} 项`,hint,shown:n}
}

function representatives(plan,w) {
  const {p,r,map}=plan
  const {out,core}=w.point
  const final=r.split==='partial'?plan.lanes.find(l=>{
    const s=l.first?.owned
    return s && out>=s.start && out<s.end
  }).id : core
  const full=maximum(p,w.all)
  const winner=r.split==='partial' && full.offset!=null?Math.floor(full.offset/r.chunk):core
  const ids=[...new Set([core,final,winner])]
  if (r.split==='partial') {
    for (const l of plan.lanes) {
      if (ids.length>=3) break
      if (!ids.includes(l.id) && map.contributors(out,l.first.input).count) ids.push(l.id)
    }
    for (const l of plan.lanes) {
      if (ids.length>=Math.min(r.blocks,3)) break
      if (!ids.includes(l.id)) ids.push(l.id)
    }
  }
  const groups=ids.map((number,i)=>{
    const range=r.split==='partial'?plan.task(number).input:whole(p.input)
    const seq=map.contributors(out,range)
    const best=maximum(p,seq)
    return {number,i,seq,offsets:new Set(best.offset==null?[]:[best.offset])}
  })
  const focus=groups[0],s=w.local
  if (s.count) {
    focus.offsets.add(s.first)
    focus.offsets.add(maximum(p,s).offset)
    if (s.count>1) focus.offsets.add(s.first+s.stride)
  }
  // A tile with no contribution should visibly reject an index. Prefer the
  // target column, and show a different column only when the tile is narrower.
  const b=w.selected.block
  if (!s.count) {
    const start=b.input.start
    const same=start+(out%p.c-start%p.c+p.c)%p.c
    focus.offsets.add(same<b.input.end?same:start)
  }
  let count=groups.reduce((k,l)=>k+l.offsets.size,0)
  for (let j=0;j<8 && count<8;j++) {
    for (const l of groups) {
      if (count>=8 || j>=l.seq.count) continue
      const source=l.seq.first+j*l.seq.stride
      if (!l.offsets.has(source)) { l.offsets.add(source);count++ }
    }
  }
  const samples=[]
  for (const g of groups) {
    g.inputs=[...g.offsets].sort((a,b)=>a-b).map((src,j)=>{
      const index=p.rank===1?Math.floor(src/p.c):src
      const target=map.target(src),hit=target===out
      const inside=target>=w.selected.task.output.start && target<w.selected.task.output.end
      const read=hit || !['rows','scan'].includes(r.split) || r.split==='rows' && inside
      const entry={src,j,index,slot:samples.length,hit,read,target,row:Math.floor(target/p.c)}
      samples.push(entry)
      return entry
    })
  }
  return {groups,samples,final:ids.indexOf(final),value:full.value}
}

function indexedProbe(plan,w) {
  const {p,r,model}=plan
  if (model.op!=='max') throw Error('当前索引投影仅支持 max')
  const {out}=w.point
  const atomic=r.split==='partial',scan=r.split==='scan',rows=r.split==='rows'
  const {groups,samples,final,value}=representatives(plan,w)
  const ports=Object.values(p.ports)
  const roles={self:ports.find(t=>t.prop==='output' && t.key!==p.primary.key),index:ports.find(t=>t.prop==='indices'),
    src:ports.find(t=>t.prop==='input'),out:p.primary}
  const self=sampleValue(p,out,'self')
  const result=!w.all.count?self:p.self?Math.max(value,self):value
  const source=samples.filter(s=>s.read)
  source.forEach((s,i)=>{s.valueSlot=i})
  const visibleSource=source.length?source:samples
  const tensors=[
    {id:'self',values:[self],color:'slate',offsets:[out],detail:`偏移 ${out}`},
    {id:'index',values:samples.map(s=>s.row),color:'violet',offsets:samples.map(s=>s.index),
      detail:`${p.rank}D · 选取 ${samples.length} 项`},
    {id:'src',values:visibleSource.map(s=>sampleValue(p,s.src)),color:'cyan',
      offsets:visibleSource.map(s=>s.src),
      detail:source.length?`命中 ${samples.filter(s=>s.hit).length} 项 · 窗口序号`:'未命中 · 未搬入'},
    {id:'out',size:1,color:'gold',output:true,offsets:[out],detail:outputName(p,out)},
  ]
  const register=scan?'scalar':'ub'
  const inputSpace=scan?'dcache':'ub'
  const processor=rows?viaVector:scan?['dcache','scalar']:viaScalar
  const fetch=scan?['gm','l2','dcache']:fromGM
  const cores=groups.map(({number,i,inputs,seq})=>{
    const banks=[local('acc','gold',1,register)]
    banks[0].name=atomic?'局部累加':'输出累加'
    if (inputs.length) banks.push(local('idx','violet',inputs.length,inputSpace))
    if (inputs.some(s=>s.read)) banks.push(local('val','cyan',inputs.length,inputSpace))
    if (scan) banks.push(local('write','gold'))
    if (atomic && i===final) banks.push(local('base','slate'),local('merged','gold'))
    for (const bank of banks) {
      if (bank.id==='idx') bank.name=roles.index.name
      if (bank.id==='val') bank.name=roles.src.name
    }
    const note=`${integer(seq.count)} 次命中${atomic && i===final?' · 收尾':''}`
    return {number,note,banks}
  })
  const steps=[step('Host','Tiling',r.summary,2900)]
  if (atomic) {
    const init=groups.map(({i})=>action(i,viaVector,'fill',[{to:'acc:0',value:'-inf'}],
      '当前样本使用有限数值。仅投影数值分支，状态与零值记录在块图中计量。',[0,42]))
    init.push(action(final,toGM,'copy',[move('acc:0','out:0')],'负责该输出位置的核心写入初值。',[42,90]))
    steps.push(step('初始化','InitLocal · InitGlobal','先初始化局部累加结果，再分段初始化 GM。',2200,init,'SyncAll 1'))
  } else {
    steps.push(step('初值','self → acc',p.self?'初值参与归约。':'初值供未命中时保留，首次命中时替换。',1500,
      [action(0,scan?[...fetch,'scalar']:fromGM,'copy',[move('self:0','acc:0')])]))
  }

  const indices=[],values=[],checks=[],compute=[]
  for (const {i,inputs} of groups) {
    if (!inputs.length) continue
    indices.push(action(i,fetch,'copy',inputs.map(s=>move('index:'+s.slot,'idx:'+s.j))))
    const reads=inputs.filter(s=>s.read).map(s=>move('src:'+s.valueSlot,'val:'+s.j))
    if (reads.length) values.push(action(i,fetch,'copy',reads))
    const hit=inputs.filter(s=>s.hit)
    inputs.filter(s=>!s.hit).forEach(s=>{
      const sameCol=s.src%p.c===out%p.c
      checks.push(action(i,processor,'check',[{read:['idx:'+s.j]}],
        sameCol?`目标行 ${s.row} 与所追踪的第 ${Math.floor(out/p.c)} 行不同，不写此位置。`:
          `所选块没有该列，此项更新 ${outputName(p,s.target)}。`))
    })
    for (const [k,s] of hit.entries()) {
      const include=atomic||k>0||p.self
      const read=include?['acc:0','val:'+s.j]:['val:'+s.j]
      const where=`src[${Math.floor(s.src/p.c)}, ${s.src%p.c}] → ${outputName(p,out)}`
      const note=where+(include?' · 保留较大值':' · 第一次命中，替换初值')
      compute.push(action(i,processor,include?model.op:'copy',[{read,key:'idx:'+s.j,to:'acc:0'}],note,timeAt(k,hit.length)))
    }
  }
  const projection='按地址选取对结果有贡献的项，同类读写合并展示。GM 格下数字是窗口序号，悬停可查原偏移。'
  steps.push(step('索引',scan?'GetValue · index':'CopyIn · index',projection,1700,indices))
  if (checks.length) steps.push(step('检查','Check target','当前 Tile 无贡献，展开一次未命中判断。',1300,checks))
  if (values.length) steps.push(step('搬入',scan?'GetValue · src':'CopyIn · src',
    rows?'只展开搬入行中与所选列相关的值。':projection,1700,values))
  if (compute.length) {
    const repeats=Math.max(...groups.map(g=>g.inputs.filter(s=>s.hit).length))
    steps.push(step('局部计算','Reduce · '+model.op,'各核按输入顺序比较。保留所选 Tile 的代表项和各展示核的最大项。',
      Math.max(1900,repeats*1150),compute))
  }
  if (atomic) {
    steps.push(step('合并','MergePartials','原子写按一种可能的顺序投影。保留最大值所在核、所选核和负责收尾的核。',
      Math.max(1700,groups.length*1250),groups.map(({i})=>action(i,toGM,model.op,
        [{read:['out:0','acc:0'],to:'out:0'}],'局部累加结果与当前 GM 值合并。',timeAt(i,groups.length))),'SyncAll 2'))
    const read=!w.all.count?['base:0']:p.self?['merged:0','base:0']:['merged:0']
    steps.push(step('收尾','Finalize',!w.all.count?'没有有效命中，恢复原值。':p.self?'合并结果再与 self 比较。':'命中后使用合并结果。',
      2700,[action(final,fromGM,'copy',[move('out:0','merged:0'),move('self:0','base:0')],'',[0,50]),
        action(final,viaScalar,read.length>1?model.op:'copy',[{read,to:'acc:0'}],'',[50,100])]))
  }
  const store=scan?[action(0,['scalar','ub'],'copy',[move('acc:0','write:0')],'',[0,40])]:[]
  store.push(action(final,toGM,'copy',[move(scan?'write:0':'acc:0','out:0')],'',scan?[40,100]:undefined))
  steps.push(step('写回','CopyOut',`写回 ${outputName(p,out)} · GM 元素偏移 ${out}。`,1600,store))
  const shown=samples.filter(s=>s.hit).length
  const summary=`命中 ${integer(w.all.count)} 项 · 展开 ${shown} 项`
  const hint=`${summary}。选中块贡献 ${integer(w.local.count)} 项。${atomic?'保留决定结果的核，省略状态与零值支路。':''}合成输入，悬停 GM 可查原偏移。`
  for (const tensor of tensors) tensor.port=roles[tensor.id]
  const record=make(plan,steps,tensors,cores,hint,`${outputName(p,out)} · ${plan.choice.name}`)
  return {record,summary,hint,result,shown}
}
export function probe(plan,w) {
  if (plan.simt) return simtExample(plan,w)
  if (plan.attention) return attentionProbe(plan,w)
  if (plan.linalg) return linalgProbe(plan,w)
  if (plan.matmul) return matrixProbe(plan,w)
  if (plan.model.segment?.projection==='softmax') return softmaxProbe(plan,w)
  return plan.p.rank?indexedProbe(plan,w):linearProbe(plan,w)
}
