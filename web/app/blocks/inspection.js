import {matrixRange,directNote,vectorName} from './matmul.js'
import {instruction} from '../operation-ui.js'
import {bytes,integer as n,interval,percent,shape} from './format.js'
import {tileRule,loopAction} from './loop.js'
import {partitionRef,tileRef,currentRefs} from './identities.js'
import {bufferSnapshot} from './storage.js'
import {states} from './gm-grid.js'

// Keep presentation independent of the DOM. Each panel is a projection of the
// existing plan and current frame, never a second simulation or a replay log.
export const topics={
  step:'本步详情',api:'aclnn 框架调用（了解即可）',host:'Host 选路',budget:'UB 切分依据',split:'分区与块',
  packet:'下发参数',gm:'GM 数据',l2:'L2 与搬运',core:'核内循环',ub:'UB 暂存',
  compute:'核内操作',traffic:'数据搬运量对比'
}
const has=v=>v!=null && v!==''
const exact=v=>n(v)+' B'
const spanSize=(s,unit='项')=>s?interval(s)+' · '+n(s.size)+' '+unit:'—'
const worker=l=>'AIV '+l.id
const stateName={...Object.fromEntries(states),read:'已读',reading:'搬入中',partial:'部分完成'}
const regionNames={input:'输入区间',indices:'索引区间',output:'输出区间',sourceRow:'源行区间',
  targetRow:'目标行区间',partition:'分区范围',owned:'本核范围',full:'全量范围',final:'收尾区间'}

function card(title,note,rows=[],...sources) {
  return {title,note,rows:rows.filter(row=>row && has(row[1])).map(([k,v])=>[k,String(v)]),
    sources:[...new Set(sources.filter(Boolean))]}
}

function step(plan,timeline,frame,lane) {
  const {r,p,loop,choice,dispatch,program}=plan
  const c=frame.command
  const strategy=plan.model.strategies[choice.id].card
  const strategyName=[choice.name,strategy?.label].filter(Boolean).join(' · ')
  if (frame.overview) return card(strategyName,loop.why,[
    ['版本',p.versionInfo.name],['输入规模',shape(p)],['选路',plan.experimental?'实验参数':'自动选路'],
    ['Tiling Key',plan.key],['启动核数',r.blocks],['分区 P',n(timeline.host.model.primary.count)],
    ['每个 T 至多',n(r.tile)+' '+program.unit],['写回次数',n(timeline.writeCount)],
    ['逻辑读写',bytes(plan.traffic.total)],['策略',r.summary]
  ],choice.source,r.source)
  if (c) {
    const option=dispatch.choices[c.choice]
    const check=option?.checks[c.test]
    const [who,verb,formula,effect]=c.verb?[c.hostStep.name,c.verb,c.formula,c.effect]:instruction(plan,frame)
    return card(who+' · '+verb,c.note??(check && !check.pass?check.expected:dispatch.note),[
      ['当前操作',formula],['结果',effect],['依据',c.proof],['指令',c.code]
    ],option?.source,c.phase==='api'?null:timeline.host.model.packet.source)
  }
  const {item,op,task,tile,section,final}=lane
  if (!op || !item) return card(worker(lane),'当前没有正在执行的操作。')
  const {kind,port}=op
  const transfer=kind==='load' || kind==='write'
  const route=op.gate==='scalar'?'GM → Scalar':kind==='load'?program.gate==='dcache'?'GM → L2 → DCache → Scalar':'GM → L2 → MTE2 → UB':
    kind==='write'?'UB → MTE3 → L2 → GM':null
  const note=loopAction(plan,lane)?.note??item.note
  const part=task && section!=='finish'?partitionRef(plan,task.index):null
  const block=['tile','matches','finish'].includes(section)?tileRef(plan,task,final??tile,undefined,section==='finish'):null
  return card(worker(lane)+' · '+(item.skip?'跳过':op.verb),note,[
    ['进度',frame.time===lane.end?'本次操作完成':'执行中'],
    part && [part.tag+' · '+part.title,spanSize(part.range,part.unit)],
    block && [block.tag+' · '+block.title,spanSize(block.range,block.unit)],
    ['路径',route],item.range && [transfer?port.name+' 区间':regionNames[op.range]??'处理范围',interval(item.range)],
    item.ranges.sourceRow && op.range!=='sourceRow' && ['源行区间',interval(item.ranges.sourceRow)],
    item.ranges.targetRow && op.range!=='targetRow' && ['目标行区间',interval(item.ranges.targetRow)],
    kind!=='sync' && [op.count?'访问次数':'处理项数',n(item.count)],
    transfer && ['本次读写',exact(item.volume)],
    (item.detail!==interval(item.range) && !op.count) && ['细节',item.detail],
    item.note!==note && ['操作说明',item.note],['指令',op.code],['执行策略',strategyName]
  ],r.source,choice.source)
}

function decisions(plan,focus,surface) {
  const {dispatch:d,p}=plan
  const choice=d.choices[focus]
  const group=choice?[choice]:d.choices
  const facts=surface==='resources'?[...d.resources,...d.inputs]:[...d.inputs,...d.resources]
  const rows=choice?[]:[...facts,['选中路径',plan.choice.name],['Tiling Key',plan.key]]
  const sources=[]
  for (const opt of group) {
    if (!opt) continue
    const state={hit:'选中',miss:'不满足',skip:'未进入'}[opt.state]??'候选'
    rows.push([opt.name+' · '+state,opt.method])
    const failed=choice && opt.checks.find(check=>check.pass===false)
    const checks=failed?[failed,...opt.checks.filter(check=>check!==failed)]:opt.checks
    for (const test of checks) {
      const icon=test.pass==null?'未判断':test.pass?'通过':'未通过'
      rows.push([icon+' · '+test.label,test.pass==null?test.expected:test.expression])
      if (test.pass===false) rows.push(['要求',test.expected])
    }
    sources.push(opt.source)
  }
  return card('Host · '+(choice?.name??p.versionInfo.name),d.note,rows,...sources)
}

function cutBudget(plan,model,command) {
  const {sizing:s}=model,{r,p}=plan
  const rows=[['每核可用',s.budget],['初始长度',s.raw],['容量限制',s.fit],['推导',s.formula],
    ['选择',s.result],['已分配',exact(r.used)],['可用空间剩余',exact(p.usable-r.used)]]
  for (const [i,b] of r.sizing.probes.entries()) {
    const state=b.final?'采用':b.pass?'能放下':'超出'
    rows.push([(command?.probe===i?'当前 · ':'')+state,`${n(b.amount)} ${r.unit} → ${exact(b.need)}`])
  }
  return card(s.title,s.reasoning,rows,plan.choice.source,model.packet.source)
}

function splitPlan(plan,timeline,frame,{ref,core},lane) {
  const {primary:a,assignment}=timeline.host.model
  const base=currentRefs(plan,timeline,frame)
  const task=ref?.task && !ref.shared?ref.task:core!=null?lane.task:base.task
  const final=ref?.kind==='tile'?ref.final:lane.section==='finish' || base.final
  const part=ref?.kind==='part'?ref:task?partitionRef(plan,task.index):null
  const tile=ref?.kind==='tile'?ref:!ref && task===base.task?base.tile:null
  const rows=[]
  if (part && !final) rows.push([part.tag+' · '+part.title,spanSize(part.range,part.unit)],
    !part.group && ['分配给',`AIV ${task.core} · 第 ${n(task.round+1)} 轮`])
  if (tile) rows.push([tile.tag+' · '+tile.title,spanSize(tile.range,tile.unit)])
  rows.push([a.name,n(a.count)+' 个 P'],['每个 P 至多',n(a.nominal)+' '+a.unit],
    a.tail && ['尾区实际长度',n(a.last.size)+' '+a.unit],['核与轮次',assignment],
    ['T 的上限',n(plan.r.tile)+' '+timeline.program.unit],['T 的来源',plan.loop.origin],
    task && ['循环规则',tileRule(plan,task,final)],['写回规则',plan.loop.why])
  return card('切分与分配',a.description,rows,plan.choice.source)
}

function memory(plan,scene,{bank,slot}) {
  const {p,r}=plan
  const focus=scene.banks.find(b=>b.key===bank)
  const output=scene.banks.find(b=>b.grid.output)
  const t=focus??output
  const item=t.grid.cells[slot]
  const state=t.snapshot
  const cell=state?.cells[slot]
  const title=[t.name,item?.ref?.tag].filter(Boolean).join(' · ')
  const rows=[]
  if (item) {
    rows.push(['地址区间',spanSize(item.range)],['有效长度',exact(BigInt(item.range.size)*BigInt(t.size))])
    if (cell) {
      rows.push(['当前状态',cell.resident?'驻留 UB · '+stateName[cell.kind]:stateName[cell.kind]],
        cell.cores.length && ['涉及核心',cell.cores.map(id=>'AIV '+id).join('、')],
        cell.progress && [cell.progress.label,n(cell.progress.done)+' / '+n(cell.progress.total)])
    }
  }
  if (focus) {
    const axis=t.grid.axis
    rows.push(['形状',t.shape],['元素字节',exact(t.size)],['总长度',n(t.count)+' 项'],
      ['总容量',exact(BigInt(t.count)*BigInt(t.size))],['每格表示',(t.grid.per>1?'至多 ':'')+n(t.grid.per)+' '+(t.role?.symbol??axis.unit)])
    if (state && !t.grid.output) rows.push(['已读取',n(state.done)+' / '+n(axis.n)+' '+(t.role?.symbol??axis.unit)])
  } else {
    rows.push(['数据类型',p.type])
    for (const b of scene.banks) rows.push([b.name+' · '+b.shape,exact(BigInt(b.count)*BigInt(b.size))])
    if (r.auxBytes) rows.push(['额外状态区',exact(BigInt(p.output)*BigInt(r.auxBytes))])
  }
  if (state && t.grid.output) {
    rows.push(['最终写回',n(state.items)+' / '+n(t.count)+' 项 · '+percent(state.items,t.count)])
    for (const [key,name] of states) {
      const value=item && item.n>1?cell[key]:state.totals[key]
      rows.push([(item && item.n>1?'格内':'全局')+' · '+name,n(value)+' 个 '+plan.loop.symbol])
    }
    rows.push(['空位',n(t.grid.slots.length-t.grid.cells.length)+' 格'])
  }
  rows.push(['定位','点击格子定位，Shift + 点击输出格跳到写回。'])
  return card('GM · '+(focus?title:'全局显存'),focus?t.role?.why:plan.map.description,rows)
}

function buffer(plan,lane,frame) {
  const {r,p,program}=plan
  const {slots,result,feed}=bufferSnapshot(plan,lane,frame.overview,frame.time)
  const rows=[['结果槽',result.id+' · '+result.state],
    result.range && result.id!=='—' && ['对应输出',spanSize(result.range)],
    ['输入槽',feed.note || feed.ref?.tag]]
  for (const {port,count,bytes:size} of slots.values()) if (!plan.segmented || !program.aux.includes(port))
    rows.push([port.name+' · 有效',n(count)+' 项 · '+exact(size)])
  for (const port of program.aux) if (port.detail) rows.push([port.name,port.detail])
  rows.push(['物理容量',bytes(p.ub*1024)],['预留',bytes(p.versionInfo.reserve)],['可用容量',exact(p.usable)],
    ['已分配',exact(r.used)+' · '+percent(r.used,p.usable)],['剩余可用',exact(p.usable-r.used)])
  for (const part of r.parts) rows.push([part.name,exact(part.bytes)])
  rows.push(['容量图',plan.segmented?'每槽显示 InitBuffer 的固定分配量。虚线表示尚未载入有效值。':'空槽标分配量，搬入时标传输量，就位后标有效字节。已用只统计驻留数据，分配量还包括对齐和临时工作区。'])
  return card(worker(lane)+' · UB',plan.loop.why,rows,r.source)
}

function core(plan,lane,frame) {
  const {task,summary,section}=lane
  if (!task) return card(worker(lane),'没有分配任务。')
  const part=partitionRef(plan,task.index)
  const final=section==='finish'
  const tile=tileRef(plan,task,final?lane.final:lane.tile,undefined,final)
  const {traffic:t}=plan
  return card(worker(lane)+' · 循环',tileRule(plan,task,final),[
    ['当前轮次',n(task.round+1)+' / '+n(summary.rounds)],
    !final && part && [part.tag,spanSize(part.range,part.unit)],
    tile && [tile.tag,spanSize(tile.range,tile.unit)],
    ['当前动作',frame.overview?'总览':frame.command?'等待下发':lane.op?.verb??'已完成'],
    !final && ['本轮块数',n(task.tiles)],['本核总块数',n(summary.cycles)],
    [t.workLabel,n(t.work[lane.id])+' '+t.workUnit],['结果写回',plan.loop.why]
  ],plan.r.source)
}

function transit(plan,frame,id) {
  const moves=frame.memory.lanes.filter(l=>(id==null || l.id===id) && l.item && !l.item.skip &&
    ['load','write'].includes(l.op.kind))
  const rows=[]
  for (const lane of moves) {
    const {item,op}=lane
    rows.push([worker(lane)+' · '+op.verb,exact(item.volume)],
      ['访问范围',op.count?item.detail:spanSize(item.range)])
  }
  if (!moves.length) rows.push(['当前搬运','无'])
  rows.push(['读入路径',plan.segmented?'GM → Scalar 或 MTE2 → UB':plan.program.gate==='dcache'?'GM → L2 → DCache → Scalar':'GM → L2 → MTE2 → UB'],
    ['写回路径','UB → MTE3 → L2 → GM'])
  return card(id==null?'L2 · 共享缓存':'AIV '+id+' · 搬运','这里只跟踪逻辑访问，不推算缓存命中率或带宽。',rows)
}

function traffic(context,timeline,frame) {
  const {plan,alternative,reason}=context
  const {traffic:t,p}=plan
  const budget=frame.comparison?.amount??timeline.work.spent(frame.time)
  const rows=[['当前累计',exact(budget)],['全程合计',exact(t.total)],['逻辑读',exact(t.reads)],['逻辑写',exact(t.writes)]]
  for (const track of frame.comparison?.tracks??[]) {
    rows.push([track.title+' · 同量下写回',n(track.n)+' / '+n(p.output)+' 项 · '+track.ratio],
      [track.title+' · 全程',exact(track.total)])
  }
  if (plan.cv) rows.push(['核间中转读写',plan.directToUb?directNote:exact(t.relay)])
  if (plan.matmul) for (const {plan:item} of context.strategies) {
    const {r}=item
    rows.push([item.choice.name+' · 激活临时块',bytes(r.scratchBytes)+' · '+(r.scratch??[]).join(' + ')],
      item.directToUb?['每核 UB · stageSize',bytes(r.used)+' · '+r.stageSize+' 项 / '+r.ubCalcM+' 行（基块）']:
      ['UB 总分配 · 首块',bytes(r.used)+' · '+r.ubCalcM+' 行 × '+item.task(0).loops+' 次（含尾块）'])
  }
  if (alternative) rows.push([alternative.p.versionInfo.name+' · 同输入对照',
    `读 ${exact(alternative.traffic.reads)}，写 ${exact(alternative.traffic.writes)}`])
  else if (reason) rows.push(['对照',reason])
  if (t.volumes) for (const [key,v] of Object.entries(t.volumes)) rows.push([key,exact(v)])
  else for (const [name,amount] of [['源数据',t.data],['索引',t.indices],['初值',t.base],['附加读回',t.extraRead],
    ['附加写',t.extraWrite],['其中原子写',t.atomic]]) if (amount) rows.push([name,exact(amount)])
  for (const [i,v] of t.work.entries()) {
    rows.push([(plan.label??'AIV')+' '+i+' · '+t.workLabel,n(v)+' '+t.workUnit+' · '+n(plan.lanes[i].rounds)+' 轮'])
  }
  const note=frame.comparison?'按相同的 GM 读写字节数比较最终输出写回比例。代表样例不跨输入比较。':'统计全程逻辑访问量。'
  return card('数据搬运量对比',note+'不计缓存、总线补齐或同步开销，不能据此推算耗时。',rows)
}

export function inspectComponent(context,timeline,scene,frame,subject={}) {
  if (context.plan.attention) {
    const {p,r,traffic,choice}=context.plan
    const {event:e}=frame
    const metrics={
      host:[['S2',p.S2],['QK / PV 预算',bytes(r.mm1)+' / '+bytes(r.mm2)],['对齐后分数项',r.score],['命中',choice.name]],
      split:[['分配',r.tasks+' 份 / '+r.blocks+' 组'],['S1.i × S2.i',r.height+' × '+r.width],['核内循环',r.depth]],
      gm:[['Bmm1Out',bytes(r.slots.score)],['P',bytes(r.slots.weight)],['Bmm2Out',bytes(r.slots.partial)],['各组单轮合计',bytes(r.workspace)]],
      ub:[['单片 FP32',bytes(r.used)],['每片行数上限',r.vectorRows],['UB 预留估算',r.ubTotal?bytes(r.ubTotal):'仅计单片']],
      traffic:[['GM 逻辑读',bytes(traffic.reads)],['GM 逻辑写',bytes(traffic.writes)],['总计',bytes(traffic.total)]]
    }
    const kind=({packet:'split',l2:'traffic',budget:'ub'})[subject.kind]??subject.kind
    return card(topics[subject.kind]??choice.name,kind==='gm'?'按单组列出三次交接，未计对齐、复用和多缓冲。':r.summary,
      metrics[kind]??[['当前阶段',frame.step.name],['核组',e.id],['Q 行',interval(e.task.q)],['Keys',interval(e.block.input)],['操作',e.note]],r.source)
  }
  if (context.plan.linalg) return linalgDetails(context.plan,frame,subject.kind)
  const {plan}=context
  const {host}=timeline
  const {model}=host
  const lane=frame.lanes.find(l=>l.id===subject.core)??frame.lanes[timeline.chosen]
  if (plan.matmul) {
    const {r,p,loop}=plan
    const {task,block,op,item}=lane
    const {kind}=subject
    if (kind==='traffic') return traffic(context,timeline,frame)
    if (kind==='host') return decisions(plan,subject.choice,subject.surface)
    const spec=plan.model.matmul
    if (kind==='budget' || kind==='ub') return card(plan.directToUb?'片上缓存 · 每个 AIV 单独分配 UB':'片上缓存 · 每对核',
      plan.directToUb?directNote+'。先留整份分行输入，剩余容量均分给暂存，再按完整行取整。Cast 复用输入。':'UB 按声明的队列、临时缓冲和 32 B 对齐估算。激活暂存复用已分配的缓冲，未重复计入总量。',[
        ...Object.entries(r.cube).map(([k,v])=>[k.toUpperCase(),bytes(v)+' / '+spec[k]+' KiB']),
        ['UB 总分配',bytes(r.used)+' / '+bytes(p.usable)],['ubCalcM',r.ubCalcM],
        plan.directToUb && ['stageNum / stageSize',r.stageNum+' 份 / '+r.stageSize+' 项 · 当前每批 ≤ '+task.limit+' 行'],
        ['激活暂存',bytes(r.scratchBytes)+' · '+(r.scratch??[]).join(' + ')],
        ...r.parts.map(b=>[b.name,exact(b.bytes)])],spec.source,r.source)
    if (kind==='gm') {
      const bank=scene.banks.find(b=>b.key===subject.bank)
      const cell=bank?.grid.cells[subject.slot]
      return card(plan.directToUb?'GM · 输入与输出':'GM · 张量与中转槽','按有效元素统计，尾块补齐不计入 GM。',[
        cell && [bank.name,bank.grid.axis.describe(cell.first)],
        ...scene.banks.map(b=>[b.name,b.shape+' · '+b.size+' B/项 · '+bytes(b.count*b.size)]),
        plan.directToUb?['核间中转',directNote]:['当前中转槽',task.buffer],['全程读写',exact(plan.traffic.total)]],spec.source)
    }
    const rows=[['输出矩阵',p.m+' × '+p.n+' · '+p.type],['基块',loop.origin],
      ['P 分区',r.rows+' × '+r.cols+' = '+r.tasks],['当前 P'+(task.index+1),matrixRange(task)],
      [plan.label+' '+task.core,'第 '+(task.round+1)+' 轮'+(task.buffer?' · '+task.buffer:'')],
      ['K 切块',r.depth],[plan.directToUb?'每 AIV 每批':'ubCalcM',task.limit+' 行 · 当前 P 分 '+task.loops+' 次'],
      ...task.halves.map((h,i)=>['AIV '+(task.core*r.ratio+i),'M'+interval(h)]),
      plan.directToUb?['核间中转',directNote]:['Workspace',bytes(r.workspace)+' · '+r.buffers+' 槽 / 核']]
    if (kind==='packet' || kind==='split' || kind==='core')
      return card(topics[kind],loop.why,rows,spec.source)
    if (frame.command || frame.overview) return card(plan.choice.name,frame.command?.note??r.summary,rows,r.source)
    if (!op) return card('本核完成',loop.why,rows)
    return card((op.unit==='AIV'?vectorName(r,lane.id):op.unit+' '+lane.id)+' · '+item.label,item.note,[
      ['执行单元',op.engine],['当前块',matrixRange(block)],['当前 K',interval(block.input)],
      ['本次 GM 搬运',exact(item.volume)],['同步',op.sync],...rows],spec.source,r.source)
  }
  switch (subject.kind) {
    case 'api': {
      const actions=host.commands.filter(c=>c.phase==='api')
      const selected=actions[subject.api??frame.command?.api]
      const steps=selected?[selected,...actions.filter(c=>c!==selected)]:actions
      return card('aclnn 框架调用（了解即可）',selected?.note??'展示两段式接口的参数交接。实际接口封装未随源码提供。',
        steps.flatMap(c=>[[c.verb,c.code],['参数',c.formula]]))
    }
    case 'host': return decisions(plan,subject.choice,subject.surface)
    case 'budget': return cutBudget(plan,model,frame.command)
    case 'split': return splitPlan(plan,timeline,frame,subject,lane)
    case 'packet': {
      const packet=model.packet
      return card('Host · TilingData',packet.workNote,[['blockDim',plan.r.blocks],['tilingKey',plan.key],
        ...packet.fields.map(f=>[f.name,f.value]),['工作区',packet.workspace]],packet.source)
    }
    case 'gm': return memory(plan,scene,subject)
    case 'ub': return buffer(plan,lane,frame)
    case 'l2': return transit(plan,frame,subject.core)
    case 'core': return core(plan,lane,frame)
    case 'compute': return frame.command || frame.overview?core(plan,lane,frame):step(plan,timeline,frame,lane)
    case 'traffic': return traffic(context,timeline,frame)
    default: return step(plan,timeline,frame,frame.event)
  }
}

function linalgDetails(plan,frame,kind) {
  const {p,r,traffic}=plan
  const {event:e}=frame
  const {task:t,block:b}=e
  const entries={
    host:[['输入',shape(p)],['策略',plan.choice.name],['调用核数',r.blocks],['每轮并行',r.parallel]],
    budget:[['单核上限','192 KiB'],['pitch',r.pitch],['峰值',r.used+' B'],['工作区',r.workspace+' B']],
    split:[['轮次',e.round+1],['批下标',t.b],['组号',t.group],['起始列',t.first],['持有列数',t.count]],
    packet:Object.entries(plan.dispatch.facts),
    gm:Object.values(p.ports).map(port=>[port.name,port.shape+' · '+bytes(port.count*4)]),
    l2:[['读入','GM → L2 → MTE2 → UB'],['写出','UB → MTE3 → L2 → GM']],
    ub:t.parts.map(part=>[part.name,part.bytes+' B']),
    traffic:[['读取',bytes(traffic.reads)],['写出',bytes(traffic.writes)],['总计',bytes(traffic.total)]],
    core:[['AIV',e.id],['任务下标',t.index],['列下标',b.step],['输出起点',t.output.start],
      ...(p.rhs?[['右端偏移',t.rhsOffset],['主元偏移',t.pivotOffset],['因子列偏移',b.input.start]]:[])],
    compute:[['指令',e.op?.code??'Host'],['参与槽位',e.op?.slots?.join(' · ')??'—']]
  }
  const rows=entries[kind]??[...entries.compute,...entries.core]
  return {title:plan.choice.name,note:frame.step.description,rows:rows.map(([k,v])=>[k,String(v)]),sources:[r.source]}
}
