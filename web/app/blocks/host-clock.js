import {commandSequence} from '../dispatch.js'
import {tilingModel,tileDomain,segments,axisDescription,primaryDescription} from './tiling.js'
import {partitionId,tileId} from './identities.js'
import {bytes,integer as n,interval} from './format.js'

// Host is bounded by the number of checks, the logarithmic capacity search
// and the visible cuts. Only the Kernel clock spans the complete data loop.
export function hostClock(plan,selection) {
  const {r,p,dispatch:d}=plan
  const model=tilingModel(plan)
  const {packet,sizing,primary,parts}=model
  const commands=[],steps=[],sections={}
  const examined=d.selected+1
  let now=0,step,phase
  function chapter(section,name,description) {
    step={name,section,begin:now,description,host:true}
    steps.push(step)
  }
  function section(id) {
    phase={id,begin:now}
    sections[id]=phase
  }
  function add(ms,fields) {
    const begin=now
    now+=Math.round(ms)
    commands.push({examined,link:'',ready:false,...fields,stage:commands.length,phase:phase.id,
      hostStep:step,begin,finish:now})
    phase.finish=step.finish=now
  }
  const action=(ms,verb,formula,effect,note,extra={})=>add(ms,{verb,formula,effect,note,...extra})
  if (model.api) {
    chapter('api','aclnn','通用两段式接口示意。查看参数、执行器和工作区的传递关系。')
    section('api')
    const input=d.inputs.map(([k,v])=>k+' '+v).join(' · ')
    action(900,'查询工作区',input,'张量描述',
      '调用层示意。传入张量描述和属性，查询所需工作区。实际接口封装未随源码提供。',
      {api:0,examined:0,code:'aclnnXxxGetWorkspaceSize',proof:input})
    action(940,'准备资源','workspaceSize + executor → workspace','按需申请',
      '第一段返回执行器与工作区大小。调用方按需提供工作区，API 总量以实际返回为准。',
      {api:1,examined:0,code:'workspaceSize · aclOpExecutor',proof:'workspaceSize 用于申请工作区，executor 交给第二段接口。'})
    action(960,'提交流','workspace + workspaceSize + executor + stream','执行请求',
      '第二段把执行请求提交到指定流。接下来展开 Host 的内部规划，接口与 Tiling 的相对时序仅作示意。',
      {api:2,examined:0,code:'aclnnXxx',proof:'aclnnXxx(workspace, workspaceSize, executor, stream)  ·  提交到指定流。'})
  }
  chapter('host','Host',d.note)
  section('decision')
  // Keep a single source of truth for predicates, short circuits and the
  // physical Host links shared with element mode.
  const path=commandSequence(d,[{finish:1000}],1000)
  const emit=path.findIndex(c=>c.to==='launch')
  for (const cmd of path.slice(0,emit)) add(cmd.test!=null?460:cmd.choice!=null?250:570,cmd)
  chapter('tiling','Tiling','推导每个分区的长度、核归属与核内 Tile，点击重放切分过程。')
  section('budget')
  action(1090,'计算预算',sizing.budget,'每核可用 UB',sizing.reasoning,
    {code:'Host · UB',proof:sizing.raw})
  const probes=r.sizing.probes
  for (const [i,probe] of probes.entries()) {
    if (probe.final) continue
    const relation=probe.pass?'≤':'>'
    const result=probe.pass?'可容纳':'超过容量'
    const formula=`${n(probe.amount)} ${r.unit} → ${n(probe.need)} B ${relation} ${n(p.usable)} B`
    const proof=r.split==='rows'?`候选行数 [${n(probe.low)}, ${n(probe.high)}] → [${n(probe.nextLow)}, ${n(probe.nextHigh)}]  ·  ${sizing.raw}`:sizing.fit
    action(probes.length>3?460:1100,r.split==='rows'?'二分试算':'试均分',formula,result,
      sizing.reasoning,{probe:i,code:'Host · '+plan.choice.name,proof})
  }
  action(1350,'确定分区长度',sizing.formula,sizing.result,sizing.reasoning,
    {finalFit:true,code:'Host · '+r.owner,proof:sizing.result+'  ·  '+sizing.fit})

  function series(id,axis,blocks,verb,desc,summary,reference=blocks.length) {
    section(id)
    // A worker may have one tile more than its neighbors. Keep the launch
    // epoch independent of focus, including when seeking another core's write.
    const total=reference*Math.round(Math.max(192,Math.min(760,1550/reference)))
    const at=i=>Math.round(total*i/blocks.length)
    for (const [i,b] of blocks.entries()) {
      const grouped=b.end-b.first>1
      const name=id==='cut'?partitionId(b.first,b.end):tileId(b.first,b.end)
      const target=`${name}  ${interval(b.range)}`
      const isTail=b.end===axis.count && axis.tail
      const effect=(isTail?'尾块 ':'')+n(b.range.size)+' '+axis.unit
      action(at(i+1)-at(i)+(i===blocks.length-1?510:0),verb,target,effect,desc,
        {part:i,limit:blocks.length,code:'Host · '+axis.name,
          proof:summary+(grouped?'  ·  过密区间按组展示':'')})
    }
  }
  series('cut',primary,parts,'切分'+r.owner,primary.description,primaryDescription(plan,primary))
  section('assign')
  for (const [i,b] of parts.entries()) {
    const id=b.first%r.blocks,round=Math.floor(b.first/r.blocks)
    const formula=b.end-b.first===1?`${partitionId(b.first)} → ${plan.label??'AIV'} ${id} · 第 ${n(round+1)} 轮`:
      `${partitionId(b.first,b.end)} 按核号轮转`
    action(Math.max(180,Math.min(540,1460/parts.length))+(i===parts.length-1?320:0),
      '分配任务',formula,`${n(b.end)} / ${n(primary.count)} 区`,
      '这里按 Kernel 取任务的规则预览核号和轮次。Host 下发切分参数，GM 里的数据尚未搬动。',
      {part:i,limit:parts.length,code:'GetBlockIdx · GetBlockNum',proof:model.assignment})
  }
  const task=plan.task(selection.point.core,0)
  const first=plan.task(0,0)
  const inner=tileDomain(plan,task)
  series('tiles',inner,segments(inner),'切分'+plan.loop.tileName,plan.loop.setting+'。'+inner.description,
    plan.loop.setting+' · '+axisDescription(inner),segments(tileDomain(plan,first)).length)
  let finalTask
  if (plan.program.ops.finish.duration) {
    finalTask=task.owned.size?task:first
    const final=tileDomain(plan,finalTask,true)
    const desc=task===finalTask?final.description:
      `AIV ${task.core} 不负责收尾。以 AIV ${first.core} 为例展示合并后的输出切分。`
    series('finalTiles',final,segments(final),'收尾切分',desc,
      `AIV ${finalTask.core} · `+axisDescription(final),segments(tileDomain(plan,first,true)).length)
  }
  chapter('launch','下发','写入 TilingData，设置 blockDim、TilingKey 和工作区，再启动各核。')
  section('packet')
  const shape=r.split==='balanced'?`quotient = ${n(r.sizing.quotient)}  ·  remainder = ${r.sizing.remainder}`:
    `chunkLength = ${n(r.chunk)} ${r.unit}`
  action(1290,'写入参数',plan.segmented || plan.matmul?packet.packed:`${shape}   ·   tileLength = ${n(r.tile)}`,
    'blockDim = '+r.blocks,model.packet.hint.split('\n')[0]+'。下发的长度决定每个核访问的区间。',
    {...path[emit],code:plan.model.host?.illustrative?'示例 · TilingData':'TilingData · SaveToBuffer',
      proof:packet.packed})
  action(1070,'工作区',packet.workspace,plan.directToUb?'片上直通':plan.matmul?'GM 中转':plan.segmented?'workspace[0]':plan.key==null?'示例模型':'TilingKey = '+plan.key,packet.workNote,
    {ready:true,code:'Host · workspace',proof:packet.packed})
  section('launch')
  for (const cmd of path.slice(emit+1)) add(cmd.link==='aiv'?880:380,cmd)
  const boundaries=Object.values(sections).map(s=>s.finish)
  // Equal-width chapters keep the short Host calculation accessible even
  // when the Kernel runs for many millions of iterations.
  const names={budget:'核算容量',cut:'切分'+r.owner,assign:'分配到核',tiles:plan.loop.tileName,
    finalTiles:'收尾切分',packet:'下发参数'}
  const chapters=Object.entries(names).filter(([id])=>sections[id]).map(([id,name])=>({
    id,name,actions:commands.filter(c=>c.phase===id),...sections[id]
  }))
  return {model,commands,steps,sections,boundaries,chapters,finalTask,duration:now}
}
