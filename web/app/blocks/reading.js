import {vectorName} from './matmul.js'
import {routeLabel} from '../copy.js'
import {byId,setText} from '../controls.js'
import {instruction} from '../operation-ui.js'
import {partitionId,tileId} from './identities.js'
import {integer} from './format.js'

// One visible sentence per step. Formulas, addresses and bytes are derived
// from the same frame by inspection.js, on demand.
function planning(plan,frame) {
  const c=frame.command,d=plan.dispatch
  const choice=d.choices[c.choice]
  const test=choice?.checks[c.test]
  const name=routeLabel(choice?.name??plan.choice.name)
  if (c.phase==='api') return ['api','aclnn · 示意',c.verb,[
    '先确认这次计算需要多少工作区。','准备好工作区和执行器。','把执行请求提交到指定的流。'
  ][c.api]]
  if (c.phase==='decision') {
    const [who,verb]=instruction(plan,frame)
    const why=c.link==='input'?'读取输入和输出的形状，确定计算规模。':
      c.link==='enter'?'检查可用的核数和每个核的 UB 容量。':
      test?(test.expected || test.label)+(test.pass?'，条件满足。':'，条件未满足。'):
      c.to==='decision'?`${name} 不适用，继续检查下一条路径。`:
      `检查 ${name} 的适用条件。`
    return ['host',who,verb,why]
  }
  if (c.phase==='budget') {
    const trial=plan.r.sizing.probes[c.probe]
    const note=c.finalFit?`每个分区最多 ${integer(plan.r.chunk)} ${plan.r.unit}，尾区按实际长度处理。`:
      trial?trial.pass?'这个分区能放入 UB，继续确定可用上限。':'当前分区放不进 UB，需要缩小。':
      '先扣除预留空间，再计算每个核能用的容量。'
    return ['tiling','切分',c.verb,note]
  }
  if (c.phase==='cut') return ['tiling','切分',c.verb,`沿${plan.r.owner}划出分区 P，确定每轮由一个核负责的范围。`]
  if (c.phase==='assign') return ['tiling','切分','分给各核',c.formula+'。这里只分配任务，数据仍在 GM。']
  if (c.phase==='tiles' || c.phase==='finalTiles') {
    const line=c.phase==='finalTiles'?'合并完成后，每个核把负责的输出切成收尾块。':
      plan.loop.whole?`每个输出分区都要重新遍历全部${plan.loop.axis}块。`:
      `在当前分区里切出${plan.loop.axis}块 T，每次处理一块。`
    return ['tiling','切分',c.verb,line]
  }
  if (c.phase==='packet') return ['launch','Host',c.verb,c.ready?
    '确认额外工作区的需求，准备启动。':'把分区长度和块大小打包，准备下发给各核。']
  return ['launch','Host','启动',`选择 ${routeLabel(plan.choice.name)}，各核按切分参数领取自己的工作。`]
}

export function stageCue(plan,frame) {
  if (plan.attention) {
    if (frame.overview || frame.command) return [frame.overview?'overview':'host',plan.choice.name,'核组分工',plan.loop.why]
    return [frame.step.kind,frame.step.who,frame.step.name,frame.event.note]
  }
  if (plan.linalg) {
    if (frame.overview) return ['overview',plan.choice.name,'执行原理',plan.loop.why]
    if (frame.command) return ['host','Host','分核与切分',plan.loop.why]
    const {step,event}=frame
    const who=step.kind==='sync'?'全核':step.who==='owner'?'主元核':step.who==='peers'?'协作核':'各核'
    const last=event.block.step===plan.p.order-1
    const note=last && step.lastNote?step.lastNote:step.note
    return [step.kind,who,step.name,note]
  }
  if (plan.matmul) {
    if (frame.overview) return ['overview',plan.choice.name,'执行原理',plan.loop.why]
    if (frame.command) {
      const c=frame.command
      return ['host','Host',c.verb??'选择路径',c.note??plan.dispatch.note]
    }
    const {item,op,id,task}=frame.event
    return [op.kind,op.unit==='AIV'?vectorName(plan.r,id):op.unit+' '+id,op.sync?'CrossCoreSync '+op.sync:item.label,
      partitionId(task.index)+' · '+item.detail+' · '+item.note]
  }
  if (plan.segmented && frame.overview) return ['overview',routeLabel(plan.choice.name),'执行原理',plan.r.summary]
  if (plan.segmented && frame.command) {
    const c=frame.command
    return ['host',c.phase==='decision'?'Kernel 选路':'Host',c.verb??'分核与切分',c.note??plan.dispatch.note]
  }
  if (frame.overview) return ['overview',routeLabel(plan.choice.name),plan.experimental?'实验方案':'执行原理',
    plan.program.gate==='dcache'?'每算一个输出，都要逐个检查同列索引。命中时才读源值，结果暂存后写回。':
    plan.byRow?'每个核负责一组输出行。先查行号，只搬命中的源行，再用向量一次算一批。':
    plan.loop.whole?'每个核把自己的输出区留在缓存里，分批读完所有输入，再写回结果。':
    plan.loop.merge?'各核分头读输入，先在核内取最大值，再把局部累加结果合并到全局显存。':plan.r.summary]
  if (frame.command) return planning(plan,frame)
  const {event,time}=frame
  const {task,section,op,item,block}=event
  const {loop,program}=plan
  const {kind,port}=op
  const part=partitionId(task.index),tile=tileId(section==='finish'?event.final:event.tile)
  const subject='AIV '+event.id
  const send=(what,why)=>[kind,subject,what,why]
  if (plan.segmented) {
    const action=op.label
    const extra=(op.eachEdge?'边 '+(block.input.start+event.edge)+' · ':'')+
      (task.resident && op.pass>1 && !op.commit?'复用缓存 · ':'')
    return send(action,extra+item.note)
  }
  if (item.skip) return send('跳过','当前范围没有需要搬运的数据。')
  if (kind==='sync') return send('核间同步',section==='after'?'等各核都提交局部累加结果，再开始收尾。':'等各核都完成初始化，再处理输入。')
  if (op.commit) {
    const source=loop.whole?part:tile
    const reason=loop.whole?`所有${loop.axis}块都已处理，${part} 整区从 UB 写回 ${port.name}。`:
      loop.merge?`收尾块 ${tile} 从 UB 写回 ${port.name}，这段输出才算完成。`:
      `${part} 内的 ${tile} 直接写回 ${port.name}，下一块可复用同一个 UB 槽位。`
    return send(loop.action,time===event.end?`${source} 已到达 GM，本次写回完成。`:reason)
  }
  if (section==='before') return send('初始化',kind==='compute'?'每个核先在 UB 中初始化局部累加结果。':'把本核负责的初值写入共享区域。')
  if (section==='after') return send('合并',`向 GM 提交${op.key===loop.output.key?'局部累加结果':port.name}，等待各核完成合并。`)
  if (section==='finish') return send(kind==='load'?'收尾读入':'收尾计算',kind==='load'?
    `读回 ${tile} 对应的 ${port.name}，准备计算最终输出。`:'结合合并结果、状态和初值，确定最终输出。')
  if (op===loop.initial) return send('取初值',`从 ${port.name} 搬入 ${part} 的初值，整区保留在本核 UB。`)
  if (section==='matches') return send(kind==='load'?'搬入命中行':'更新目标行',kind==='load'?
    `只读取目标落在 ${part} 的源行。`:`用当前源行更新 ${part} 中的目标行，其余行保持不变。`)
  if (kind==='load') {
    if (program.gate==='dcache') return send('逐点读取',`经 DCache 读取 ${port.name}，为输出块 ${tile} 逐点计算。`)
    const purpose=loop.whole?`${part} 仍留在 UB。`:loop.merge?'局部累加结果仍留在 UB。':''
    return send('搬入',`把 ${tile} 对应的 ${port.name} 从 GM 搬入 UB。${purpose}`)
  }
  if (loop.whole) {
    if (op.key!==loop.output.key) return send('筛选',`从 ${tile} 中找出目标落在 ${part} 的行号。`)
    return send('计算',block.hits?`用 ${tile} 中命中的数据更新 ${part}，结果仍留在 UB。`:
      `${tile} 没有命中 ${part}，保留 UB 中的结果。`)
  }
  if (loop.merge) return send('计算',`用 ${tile} 中的值更新局部累加结果，保留每个位置的最大值。`)
  return send('计算',`算出 ${part} 中的 ${tile}，这个输出块可以单独写回。`)
}

export function showCue(root,plan,timeline,frame) {
  const [stage,who,action,note]=stageCue(plan,frame)
  const {event,time}=frame
  const replay=!!event.item && !frame.overview && !frame.command
  const done=time===timeline.duration
  root.dataset.stage=stage
  root.classList.toggle('complete',done)
  const values={'op-context':who,'action-label':action,'op-expression':note,'op-effect':'','op-phase':done?'全程完成':''}
  for (const [id,value] of Object.entries(values)) {
    const el=byId(id)
    setText(el,value)
    el.title=value
  }
  byId('replay-op').hidden=!replay
  const path=plan.linalg || plan.attention?(frame.event.op?.code??''):plan.matmul?(frame.event.op?.engine??''):frame.event.op?.gate==='scalar'?'GM → Scalar':
    frame.event.op?.unit==='scalar'?'Scalar · 标量计算':stage==='load'?plan.program.gate==='dcache'?'GM → L2 → DCache → Scalar':'GM → L2 → MTE2 → UB':
    stage==='write'?'UB → MTE3 → L2 → GM':stage==='compute'?
    plan.program.gate==='dcache'?'Scalar → UB':
      frame.event.section==='matches' || !plan.p.rank?'UB → Vector → UB':
      frame.event.op.code==='InitLocal'?'Vector → UB':frame.event.op.code==='GatherMask'?'index → Scalar → 掩码':
      'UB → Scalar → UB':''
  setText(byId('route-reading'),frame.event.item?.skip?'':path)
  byId('operation').dataset.phase=stage
  byId('barrier').hidden=stage!=='sync'
  setText(byId('barrier'),stage==='sync'?(plan.linalg?frame.step.code:plan.matmul?frame.event.op.sync:'全核屏障'):'')
}
