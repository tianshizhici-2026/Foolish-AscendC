// A generated flow/1 trace contains physical GM offsets and FP32 values,
// including the values of intermediate writes. Only the displayed head
// and channel are projected. They are independent reductions in the kernel.
import {emptyGroup,lowest} from '../copy.js'

const f=Math.fround
const dma=['gm','l2','mte2','ub'],scalar=['gm','l2','scalar']
const vector=['ub','vector','ub'],control=['ub','scalar','ub'],store=['ub','mte3','l2','gm']
const from=(key,i)=>key+':'+i
const local=(id,caption,color,size,indices)=>({id,caption,color,size,indices})
const phases=[
  ['分核与切分','Tiling','CPU 按组数和头数分派任务，各核轮流领取。'],
  ['读取组边界','GetValue · Duplicate','相邻 ptr 相等就是空组。先把累加值清零，把最大打分设为极小值。'],
  ['找最大值','Max','每个头只在本组的边里找最高打分。'],
  ['算指数','Exp(logits − max)','减最大值再计算 Exp，防止指数溢出。'],
  ['求和','Add','累加指数，得到 Softmax 分母。'],
  ['归一化','Div','分数指数除以本头的分母。权重只在核内流动。'],
  ['加权累加','Mul / Muls · Add','搬入消息后乘以 alpha，逐边累加。'],
  ['求对数和','max + Log(sum)','空组保留极小值。ln 2 约为 0.69，1 + ln 2 约为 1.69。'],
  ['写回双输出','DataCopyPad',emptyGroup]
]

function bank(plan,key) {
  const t=plan.p.ports[key]
  return {id:key,name:t.name,color:t.tone,role:t.prop,output:t.prop==='output',
    detail:t.shape+' · '+(t.prop==='indices'?'INT64':'FP32'),indices:[],coordinates:[],offsets:[]}
}
function append(t,offset,coords,value) {
  let i=t.offsets.indexOf(offset)
  if (i<0) {
    i=t.offsets.push(offset)-1
    t.coordinates.push(coords.join(','))
    t.indices.push(coords.join(',').length>6?String(i):coords.join(','))
    if (value!=null) (t.values??=[]).push(value)
    t.size=i+1
  }
  return from(t.id,i)
}

// For a large projection every omitted score equals the segment maximum
// and every omitted message is zero. The denominator thus adds exactly
// one per edge until FP32 saturates at 2^24. No hidden message contributes.
export function softmaxRun(plan,points) {
  const {p,r}=plan
  const tensors=Object.fromEntries(Object.keys(p.ports).map(k=>[k,bank(plan,k)]))
  const cores=[]
  const steps=phases.map(([name,code,note])=>({name,code,note,ms:2200,events:[]}))
  const taskPath=r.perHead
  const maxUnit=taskPath?control:vector
  const transfer=taskPath?scalar:dma
  let omitted=0
  for (const [core,point] of points.entries()) {
    const task=plan.task(point.core,point.round)
    const {segment:s,degree:d,resident,input}=task
    const head=Math.floor(point.out/p.c)%p.h,ch=point.out%p.c
    const id=s*p.h+head,shift=s%2
    const out=append(tensors.output,point.out,[s,head,ch])
    const lse=append(tensors.logsumexp,id,[s,head])
    const left=append(tensors.ptr,s,[s],input.start),right=append(tensors.ptr,s+1,[s+1],input.end)
    const selected=new Set([0,1])
    for (let k=0;k<4;k++) selected.add(point.tile*r.tile+k)
    const edges=[...selected].filter(k=>k<d).sort((a,b)=>a-b)
    omitted+=d-edges.length
    const values=edges.map((k,i)=>{
      const edge=input.start+k,offset=edge*p.h+head
      const message=k>=2?0:shift?[6,10][k]:[2,4][k]
      return {k,i,edge,message,
        x:append(tensors.logits,offset,[edge,head],shift),
        m:append(tensors.messages,offset*p.c+ch,[edge,head,ch],message)}
    })
    const size=Math.max(1,edges.length)
    const aux=['max','sum','α','乘积','ln','lse']
    const banks=[local('score','logits','violet',size),local('msg','messages','cyan',size),
      local('tmp','辅助缓冲','mint',aux.length,aux),local('acc','输出累加','gold',1)]
    cores.push({number:point.core,note:`组 ${s} · 头 ${head} · 通道 ${ch} · ${d?d+' 条边':'空组'}`,banks})
    const trace=steps.map(()=>[])
    function emit(phase,via,op,read,to,value,note,controls) {
      trace[phase].push({core,via,op,note,rows:[{read,to,value,controls}]})
    }
    const copy=(phase,via,a,b,v,note)=>emit(phase,via,'copy',[a],b,v,note)
    trace[1].push({core,via:scalar,op:'check',note:'读相邻两个 ptr，找到本组的第一条边和结束位置。',rows:[{read:[left,right]}]})
    const init=(dest,v)=>emit(1,vector,'fill',[],dest,v,'核内初始化，空组也必须生成两个输出。',[left,right])
    init('acc:0',0)
    init('tmp:0',lowest)
    if (d) init('tmp:1',0)
    let max=lowest,sum=0,acc=0
    const slots=v=>from('score',v.i)
    const load=(phase,v)=>copy(phase,transfer,v.x,slots(v),shift,
      (phase===2?'读入':'重读')+'边 '+v.edge+' 的分数。'+(taskPath?'Scalar 逐点读取。':'投影自全头连续 DMA。'))
    function exp(phase,v) {
      emit(phase,maxUnit,'−',[slots(v),'tmp:0'],slots(v),f(shift-max),'逐头减去本段最大值。')
      emit(phase,vector,'exp',[slots(v)],slots(v),f(Math.exp(f(shift-max))),
        'Exp(logits − max)，原位覆盖分数槽。')
    }
    for (const v of values) {
      if (!taskPath) load(2,v)
      max=f(Math.max(max,shift))
      emit(2,taskPath?scalar:vector,'max',[taskPath?v.x:slots(v),'tmp:0'],'tmp:0',max,
        taskPath?'Scalar 按头逐点取最大值。':'各头并行取本段最大值。')
    }
    // A long segment completes each tile's Exp and sum before reloading.
    // The third pass also recomputes Exp at the start of each tile.
    const tiles=new Map()
    for (const v of values) {
      const i=Math.floor(v.k/r.tile)
      if (!tiles.has(i)) tiles.set(i,[])
      tiles.get(i).push(v)
    }
    for (const group of tiles.values()) {
      const phase=tiles.size>1?4:3
      for (const v of group) {
        if (!resident) load(phase,v)
        exp(phase,v)
      }
      for (const v of group) {
        sum=f(sum+1)
        emit(4,maxUnit,'+',[slots(v),'tmp:1'],'tmp:1',sum,'每条边的指数为 1，分母累加 1。')
      }
    }
    if (d>edges.length) {
      sum=Math.min(d,2**24)
      emit(4,maxUnit,'折叠求和',['tmp:1'],'tmp:1',sum,
        `另有 ${d-edges.length} 条同分边，每条 Exp = 1，消息为零。计入 FP32 分母。`)
    }
    for (const group of tiles.values()) {
      const prep=group[0].i?6:5
      if (!resident) for (const v of group) {load(prep,v);exp(prep,v)}
      if (!taskPath) for (const v of group)
        copy(prep,dma,v.m,from('msg',v.i),v.message,'本段消息按块搬入，图中仅展开所选通道。')
      const alpha=f(1/sum)
      for (const v of group) {
        const phase=v.i?6:5
        const m=from('msg',v.i)
        emit(phase,maxUnit,'÷',[slots(v),'tmp:1'],'tmp:2',alpha,'用每条边的指数值除以总和得到权重，权重只留在核内。')
        if (taskPath) copy(6,dma,v.m,m,v.message,'本头按边搬入 C 个通道，补零到 Align8(C)。')
        const weighted=f(alpha*v.message)
        emit(6,vector,'×',['tmp:2',m],'tmp:3',weighted,'当前边的权重乘以消息值。')
        acc=f(acc+weighted)
        emit(6,vector,'+',['acc:0','tmp:3'],'acc:0',acc,'将当前边的加权消息加入输出累加器。')
      }
    }
    let result=lowest
    if (d) {
      const log=f(Math.log(sum))
      result=f(max+log)
      emit(7,vector,'ln',['tmp:1'],'tmp:4',log,'自然对数 ln(sum)，ln 2 约为 0.69。')
      emit(7,maxUnit,'+',['tmp:0','tmp:4'],'tmp:5',result,'logsumexp = max + ln(sum)，保留 FP32 值。')
    }
    const writeOut=()=>copy(8,store,'acc:0',out,acc,d?'写回加权和。':'空组写回 0。')
    const writeLse=()=>copy(8,store,d?'tmp:5':'tmp:0',lse,result,d?'写回对数和。':emptyGroup)
    if (taskPath) {writeLse();writeOut()} else {writeOut();writeLse()}
    for (const [j,events] of trace.entries()) events.forEach((event,k)=>{
      event.time=[k*100/events.length,(k+1)*100/events.length]
      steps[j].events.push(event)
      steps[j].ms=Math.max(steps[j].ms,events.length*640)
    })
  }
  if (!tensors.logits.size) {
    // Empty output projections still show one adjacent, unreferenced GM
    // value from the nonempty graph. Neither input has a transfer event.
    const edge=Math.min(p.e-1,tensors.ptr.values[0])
    const s=p.ptr.findIndex(end=>end>edge)-1
    const k=edge-p.ptr[s]
    append(tensors.logits,edge*p.h,[edge,0],s%2)
    append(tensors.messages,edge*p.width,[edge,0,0],k>=2?0:s%2?[6,10][k]:[2,4][k])
  }
  // Reserve enough of the proportional rail for every chapter label.
  for (const step of steps) step.ms=Math.min(5200,Math.max(3800,step.ms))
  if (!steps[3].events.length) steps[4].name='算分母'
  for (const step of steps) if (!step.events.length && step!==steps[0]) step.ms=0
  return {label:plan.choice.name,dynamic:true,primary:'acc',decimals:2,meta:'FP32 · 单头单通道投影',
    hint:omitted?`合成输入 · 折叠 ${omitted} 条同分、零消息边，全部计入分母。`:
      '只看一个头、一个通道。空组没有边，写回 0 和极小值占位。',
    expression:'output = Σ (exp / sum) × messages',dispatch:plan.dispatch.spec,
    tensors:Object.values(tensors),cores,steps:steps.filter(s=>s.ms),sources:[r.source]}
}

export function softmaxProbe(plan,w) {
  const run=softmaxRun(plan,[w.point])
  const {task}=w.selected
  const summary=`段 ${task.segment} · ${task.degree} 条边`
  const hint=summary+'。合成数值，保留当前头、通道和 GM 偏移。'+run.hint
  const record={schema:'ascendc-flow/1',name:plan.doc.name,hostPolicies:plan.doc.hostPolicies,runs:[run]}
  return {record,summary,hint}
}
