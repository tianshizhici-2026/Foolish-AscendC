import {integer} from './format.js'
import {partitionId,tileId} from './identities.js'

// Read the duration of a result from the loop that commits it. Port names,
// buffer colors and tensor lengths are data. No operator IDs or presets here.
export function loopPolicy(plan) {
  const {program,r,p,byRow,byInput}=plan
  const {ops,commit,ports}=program
  const output=ports[commit.key]
  const whole=commit.section==='leave'
  const merge=commit.section==='finish'
  const initial=ops.enter.sequence.find(op=>op.kind==='load' && (op.slot??op.key)===output.key)
  const loads=ops.tile.sequence.filter(op=>op.kind==='load')
  const inputs=loads.filter(op=>op.port.prop===(byRow?'indices':'input'))
  if (whole && !byRow && p.rank===2) inputs.push(...loads.filter(op=>op.port.prop==='indices'))
  const inputNames=[...new Set(inputs.map(op=>op.port.name))].join('、')
  const axis=byRow?'行号':byInput || whole?'输入':'输出'
  const symbol=whole?'P':'T'
  const action=whole?'整区写回':merge?'收尾写回':'逐块写回'
  const why=whole?'本轮所有 T 处理完，才把 UB 中的整个 P 写回。':
    merge?'输入按 P 分核。各核先合并局部累加结果，再分 T 写回最终输出。':
    '在本核分区 P 内再切 T。每完成一个 T，就写回对应的输出块。'
  const source=p.tile?'实验设定':r.tileSource?.name??(plan.model.host?.illustrative?'示例设定':'策略设定')
  const setting=source+' = '+integer(r.tile)
  const origin=p.tile?'当前 Tile 来自手动设置。':r.tileSource?
    'Host 常量 '+setting+' · '+r.tileSource.file:setting
  return {progressUnit:whole?'区':'块',whole,merge,initial,output,inputNames,axis,symbol,action,why,setting,origin,tileName:axis+'小块'}
}

// Local tiles restart at each task. Shared tiles always belong to the
// entire input tensor. Final tiles use the post-merge output interval.
export function tileRule(plan,task,final=false) {
  const {loop,byRow}=plan
  if (plan.segmented) return task.degree?`本段 ${task.degree} 条边 · ${task.tiles} 块 · ${task.resident?'驻留':'分遍读取'}`:'空段 · 直接写回'
  if (final) return '全核合并完成，再切分本核负责的输出'
  const count=integer(task.tiles)
  if (loop.whole && task.tiles===1) return '每个 P 都读取同一块'+(byRow?'行号':'输入')
  if (loop.whole) return '每个 P 都扫过全部 '+count+(byRow?' 个行号块':' 个输入块')
  return partitionId(task.index)+' 内有 '+count+' 个'+loop.axis+'块'
}

export function gridRole(plan,port) {
  const {loop}=plan
  if (port.key===loop.output.at) return {symbol:loop.symbol,action:loop.whole?'整区算完再写回':loop.action,why:loop.why}
  if (port.prop==='output')
    return {symbol:loop.symbol,action:'按'+(loop.whole?'区':'块')+'读初值',why:'与最终输出区间一一对应。'}
  return {symbol:'T',action:plan.byInput?'按核读取':'每区都要重读',
    why:plan.byInput?'T 在每个输入分区内重新编号。':'每个输出分区都会重读相同的输入块。'}
}

// Narrate the loop boundary where the result changes lifetime. The
// processor keeps the data-plane action, the footer explains its scope.
export function loopAction(plan,lane) {
  const {task,block,item,op,section}=lane
  if (plan.segmented || !op || item.skip) return null
  const {loop,p}=plan
  const part=partitionId(task.index)
  const tile=tileId(section==='finish'?lane.final:lane.tile)
  const current=`第 ${integer(lane.tile+1)} / ${integer(task.tiles)} 块`
  const result=loop.output.name
  if (op.commit) {
    const id=loop.whole?part:tile
    const note=loop.whole?`本轮 ${integer(task.tiles)} 个${loop.axis}块都已处理。现在才把 ${part} 整区写回 ${result}，完成后释放 UB 槽位。`:
      loop.merge?`局部累加结果已合并。${tile} 是收尾的输出块，写回后这段输出才完成。`:
      `${part} 内的 ${tile} 已算完，可独立写回。${lane.tile+1<task.tiles?'下一块会复用这个 UB 槽位。':'本分区到此完成。'}`
    return {title:`UB ${id} → ${result}`,detail:item.title,note}
  }
  if (!loop.whole) return null
  if (op===loop.initial) {
    const count=plan.byRow?integer(task.range.size/p.c)+' 行':integer(task.range.size)+' 项'
    const initial=p.self?'初值也参与归约。':'未命中的位置保留初值。'
    return {title:`${op.port.name} → UB ${part}`,detail:`整区 ${count}`,
      note:`从 ${op.port.name} 取出 ${part} 对应的 ${count}，在 UB 留到本轮结束。${initial}`}
  }
  if (section!=='tile') return null
  if (op.kind==='load') return {title:item.title,detail:`${part} 驻留 · ${current}`,
    note:`${part} 仍在 UB。${lane.tile?`输入槽换入 ${tile} 的 ${op.port.name}`:`从 ${tile} 读入 ${op.port.name}`}，处理完全部 ${integer(task.tiles)} 个${loop.axis}块才写回。`}
  if (op.kind==='compute' && op.key===loop.output.key) {
    const hits=block.hits
    const title=hits?`${tile} → ${part}`:`${tile} 未命中 ${part}`
    const detail=hits?`${integer(item.count)} 项中命中 ${integer(hits)} 项`:'保留 UB 中的整区结果'
    const note=hits?`只处理 ${tile} 中目标落在 ${part} 的 ${integer(hits)} 项。结果仍留在本核 UB。`:
      `${tile} 没有数据指向 ${part}。本次扫描不会改变 UB 里的结果。`
    return {title,detail,note}
  }
  return null
}
