import {commandSequence} from '../dispatch.js'
import {roundStats} from './traffic.js'
import {slice} from './window.js'
import {bytes,integer,interval,short,shortRange} from './format.js'

// A packet represents a logical transfer, never a cache transaction. Loops
// surrounding the inspected iteration are algebraically folded into packets.
// Time is explanatory and remains bounded when a loop contains millions of tiles.
export function schedule(plan,selection) {
  const {p,r,model}=plan
  const {lanes,point}=selection
  const partial=r.split==='partial', rows=r.split==='rows', scan=r.split==='scan'
  const outer=r.split==='sweep' || rows, linear=r.split==='balanced'
  const B=BigInt(p.bytes), I=BigInt(model.indexBytes??0), M=B+BigInt(r.auxBytes??0)
  const steps=[],events=[]
  let now=0,step
  function stage(name,description) {
    step={name,description,index:steps.length,begin:now,finish:now,duration:0}
    steps.push(step)
  }
  function emit(kind,verb,code,note,fn,duration=1150) {
    const items=lanes.map(l=>fn?.(l)??null)
    if (fn && !items.some(Boolean)) return
    const event={kind,verb,code,note,items,id:events.length,step,begin:now,end:now+duration}
    events.push(event)
    now+=duration
    step.finish=now
    step.duration=now-step.begin
    if (kind==='sync') step.barrier=code
  }
  function packet(keys,tone,count,caption,detail,options={}) {
    const labels=keys.map(k=>p.ports[k]?.name??'状态')
    return {keys,labels,tone:p.ports[keys[0]]?.tone??tone,bytes:count,caption,detail,...options}
  }
  function barrier(n,note) {
    emit('sync','核间同步',`SyncAll · ${n}/2`,note,l=>
      packet([],'mint',0n,`${r.blocks} 核同步`,`SyncAll · ${n}/2`),900)
  }
  stage('Host',plan.dispatch.note)
  const checks=plan.dispatch.choices.reduce((a,c)=>a+c.checks.filter(k=>k.pass!==null).length,0)
  emit('host','Host','Tiling',plan.dispatch.note,null,2400+checks*310)

  // Aggregate whole iterations outside the inspected output partition. Even
  // when core assignments are interleaved we never imply one contiguous range.
  function rounds(before) {
    if (!outer) return
    const get=l=>{
      const a=before ? 0 : point.round+1
      const b=before ? Math.min(point.round,l.summary.rounds) : l.summary.rounds
      return a>=b ? null : roundStats(plan,l.id,a,b)
    }
    const groups=lanes.map(get)
    if (!groups.some(Boolean)) return
    const fold=fn=>l=>{
      const s=groups[lanes.indexOf(l)]
      if (!s) return null
      return {...fn(s),group:shortRange(s.first,s.end,'轮')+' · 合并',repeat:s.count}
    }
    const note=`本核按间隔 ${r.blocks} 领取输出块。对应各轮的同类动作合并显示，读写量全部计入。`
    stage(before?'此前轮次':'后续轮次',note)
    emit('load','合并读取','CopyIn × 轮数',note,fold(s=>
      packet(['self','index','src'],'cyan',s.indexReads*I+s.reads*B+BigInt(s.outputs)*B,
        `${short(s.count)} 个输出块`,`读源 ${short(s.reads)} 项`)),1000)
    emit('compute','Compute','Compute × 轮数',note,fold(s=>
      packet([],'mint',0n,`遍历 ${short(s.count)} 次输入`,`命中 ${short(s.hits)} 项`)),800)
    emit('write','合并写回','CopyOut × 轮数',note,fold(s=>
      packet(['out'],'gold',BigInt(s.outputs)*B,`${integer(s.outputs)} 项输出`,`${short(s.count)} 个输出块`)),1000)
  }
  rounds(true)
  if (partial) {
    stage('初始化','所有核先初始化局部副本，再按地址分工初始化全局结果和状态。')
    emit('compute','Compute','InitLocal',step.description,l=>l.task &&
      packet([],'gold',0n,`局部副本 · ${short(p.output)} 项`,`含状态 ${bytes(M*BigInt(p.output))}`),950)
    emit('write','初始化 GM','InitGlobal','分段写入 out、状态和零值记录，各核区间不重叠。',l=>{
      const s=l.task?.owned
      return s?.size && packet(['out','aux'],'gold',M*BigInt(s.size),interval(s),'初始化所属区间',{output:s})
    })
    barrier(1,'全局初值就绪。所有核都到达这里，才开始局部计算。')
  } else if (outer) {
    stage('领取输出',`每核领取一个输出块并读取 self。${p.self?'self 参与计算。':'未命中的位置保留 self。'}`)
    emit('load','读取 self','CopyIn · self',step.description,l=>{
      const s=l.task?.range
      return s && packet(['self'],'slate',B*BigInt(s.size),interval(s),'本轮输出区间',{output:s})
    },1450)
  }

  function tiles(which) {
    const focused=which===0
    const blocks=lanes.map(l=>focused ? l.block :
      which<0 ? slice(plan,l.task,0,point.tile) : slice(plan,l.task,point.tile+1,l.task?.tiles))
    if (!blocks.some(Boolean)) return
    const make=fn=>l=>{
      const s=blocks[lanes.indexOf(l)]
      if (!s) return null
      const data=fn(s)
      if (!data) return null
      const group=shortRange(s.first,s.end,'块')+(focused?'':' · 合并')
      return {input:s.input,output:s.output,indices:s.indices,group,repeat:s.count,window:s,focused,...data}
    }
    const repeat='同核循环按动作合并，数值为这段循环的总量。各块实际依次处理。'
    const tileNote=scan?'按输出逐点读取 self，沿同列检查所有输入行。单块中同类标量访问合并显示。':
      rows?'先读一块行索引。每个命中行单独搬运和计算，图中按块合并。':
      linear?'按同一偏移读取两路源块，尾块只读有效区间。':
      partial?'各核只读取分给自己的输入。每块的结果都保留在同一份局部副本中。':
      '各核读取同一输入块，仅处理落入各自输出区间的目标。'
    const duration=focused?1460:860
    if (focused) stage(scan?'逐列读':rows?'筛行':'读入',tileNote)
    else stage(which<0?'此前块':'后续块',repeat)
    const note=focused ? tileNote : repeat
    if (linear) {
      for (const [key,tone] of [['X','cyan'],['Y','violet']])
        emit('load',`读取 ${p.ports[key].name}`,`CopyIn · ${p.ports[key].name}`,note,make(s=>
          packet([key],tone,B*BigInt(s.reads),interval(s.input),`${short(s.reads)} 项`)),duration)
    } else {
      if (scan) emit('load','读取 self','GetValue · self',note,make(s=>
        packet(['self'],'slate',B*BigInt(s.output.size),interval(s.output),'逐点初值')),duration)
      emit('load',p.rank===1?'读取行号':'读取索引',scan?'GetValue · index':'CopyIn · index',note,
        make(s=>packet(['index'],'violet',I*s.indexReads,scan?`每点扫描 ${short(p.e)} 行`:interval(s.indices),
          `${short(s.indexReads)} 次读取`)),duration)
      if (rows) emit('compute','Compute','Compute · 行筛选','对照本核负责的输出行范围，筛出需要读取的源行。',
        make(s=>packet([],'violet',0n,`筛选 ${short(s.indexReads)} 行`,`命中 ${short(s.hits/p.c)} 行`)),duration)
      emit('load',rows?'读取命中行':'读取 src',scan?'GetValue · src':'CopyIn · src',
        rows?'只搬入命中的源行。没有命中的核跳过搬运，补齐空间仅计入 UB。':note,
        make(s=>packet(['src'],'cyan',B*BigInt(s.reads),
          rows?`${short(s.reads/p.c)} 行 × ${p.c}`:scan?`读取 ${short(s.hits)} 个命中`:interval(s.input),
          s.reads?`${short(s.reads)} 项`:'跳过源数据搬运',{skip:!s.reads})),duration)
    }
    if (focused) stage('Compute',r.summary)
    emit('compute','Compute','Compute',focused?r.summary:repeat,make(s=>
      packet([],'mint',0n,linear?interval(s.input):rows?`${short(s.hits/p.c)} 行 × ${p.c}`:
        scan?`检查 ${short(s.indexReads)} 次`:`读取 ${short(s.reads)} 项`,
        linear?`${short(s.reads)} 项`:`命中 ${short(s.hits)} 项`,{skip:rows&&!s.hits})),focused?1650:980)
    if (linear || scan) {
      if (focused) stage('写回','本块完成后立即写回对应的输出区间。')
      emit('write','写回','CopyOut',focused?step.description:repeat,make(s=>
        packet([linear?'Z':'out'],'gold',B*BigInt(s.output.size),interval(s.output),`${short(s.output.size)} 项`)),duration)
    }
  }
  tiles(-1)
  tiles(0)
  tiles(1)
  if (partial) {
    stage('跨核合并','每个核都提交完整的局部结果及状态，包含未命中的位置。')
    emit('write','原子合并','MergePartials',step.description,l=>l.task &&
      packet(['out','aux'],'gold',M*BigInt(p.output),`整份输出 × 1`,`共 ${r.blocks} 核提交`,{output:l.task.output}),1850)
    barrier(2,'全部局部副本提交完成后，按对齐的输出分段收尾。')
    stage('收尾','按输出分工读回合并结果、状态和 self。未命中位置保留 self。')
    const owned=fn=>l=>{
      const s=l.task?.owned
      return s?.size && {...fn(s),output:s}
    }
    emit('load','读回结果','Finalize · CopyIn',step.description,owned(s=>
      packet(['self','out','aux'],'gold',(B+M)*BigInt(s.size),interval(s),'结果、状态及 self')))
    emit('compute','Compute','Finalize · Compute',step.description,owned(s=>
      packet([],'mint',0n,interval(s),`检查 ${short(s.size)} 项`)))
    emit('write','写回','Finalize · CopyOut','只写回本核负责的最终区间，最终结果各位置写一次。',owned(s=>
      packet(['out'],'gold',B*BigInt(s.size),interval(s),'写回所属区间')),1400)
  } else if (outer) {
    stage('写回','所有输入块扫描完毕。写回本轮负责的输出区间，再领取下一轮。')
    emit('write','写回','CopyOut',step.description,l=>{
      const s=l.task?.range
      return s && packet(['out'],'gold',B*BigInt(s.size),interval(s),`${short(s.size)} 项`,{output:s})
    },1500)
  }
  rounds(false)
  const commands=commandSequence(plan.dispatch,steps,steps[0].finish)
  const at=time=>{
    const event=events.find(e=>time<=e.end)??events.at(-1)
    return {time,step:event.step,event,moving:[event]}
  }
  return {steps,events,commands,duration:now,at}
}
