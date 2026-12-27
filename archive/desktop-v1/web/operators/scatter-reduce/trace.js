import {num, N, range, strategies} from './inputs.js';
import {STATES,INT_MAX} from './model.js';

const interval=(x,y)=>`[${x}, ${y})`;
const coord=(i,c)=>`[${i}, ${c}]`;
const vector=values=>'['+values.map(num).join(', ')+']';
const flag=x=>x?'1':'0';
const transition=(a,b)=>`${num(a)} → ${num(b)}`;
const zero=n=>n===INT_MAX?'INT_MAX':String(n);

function recorder(m) {
  const steps=[];
  let snapshots=Array(m.config.path==='atomic'?m.layout.cores:1).fill(undefined);
  return {
    steps,
    set(v,slot=0) {snapshots[slot]=v},
    add(phase,title,unit,body,facts,refs,detail={}) {
      const e={phase,title,unit,body,facts,refs:refs.split(' '),slots:[...snapshots],
        rows:[],core:m.cell.task?.core??null,...detail};
      steps.push(e);
    }
  };
}
function reason(hit) {
  if (!hit.seen) return '首次命中，直接覆盖占位的 self。';
  if (Number.isNaN(hit.before)) return '累加值已是 NaN，后续输入无法覆盖。';
  if (Number.isNaN(hit.value)) return '本次输入是 NaN，覆盖已有值。';
  if (hit.changed) return '新值更大，更新累加值。';
  return hit.value===hit.before ? '数值相等，保留先到的值及其零符号。':'输入更小，保留已有值。';
}
function original(m,trace) {
  const {cell,p,r,c,self,layout}=m, t=cell.task;
  const base=t.start+Math.floor((p-t.start)/layout.tile)*layout.tile;
  const valid=Math.min(t.end-base,layout.tile), C=m.config.width;
  const {add,set}=trace;
  add('定位','定位输出元素','Scalar','按展平后的输出地址分核。一个核内每次处理一段输出，逐个调用 ReduceOne。',
    [['outputOffset',`${r} × ${C} + ${c} = ${p}`],['核负责范围',interval(t.start,t.end)],['当前 tile',interval(base,base+valid)]],
    'oChunk oLoop',{anchor:'assign'});
  set(self);
  add('定位','读取 self，清空命中标记','Scalar', 'self 只为未命中位置提供回退值。即使它比第一个命中值更大，也会被覆盖。',
    [['self'+coord(r,c),num(self)],['found','false']], 'oStart',{anchor:'init'});
  for (const s of cell.scans) {
    const h=s.hit;
    set(s.after);
    const title=h ? `命中第 ${s.i} 行，${h.changed?'更新':'保留'}结果` : `跳过输入第 ${s.i} 行`;
    const why=h ? `目标行相同，读取 src${coord(s.i,c)} = ${num(h.value)}。${reason(h)}`
      : `index 指向第 ${s.target} 行，与目标行 ${r} 不同。执行 continue，本次不读 src。`;
    add('逐行扫描',title,'Scalar',why,[
      ['index'+coord(s.i,c),`${s.target} ${h?'=':'≠'} ${r}`],
      ['result',transition(s.before,s.after)],['found',`${flag(s.seen)} → ${flag(s.seen||!!h)}`]],
      h?'oHit oScan':'oScan',{rows:[s.i],anchor:'input:'+s.i,miss:!h});
  }
  add('写回','写入核内输出缓冲','Scalar',cell.hits.length ? '将该元素的最终结果写入 UB，等待同一 tile 的其他元素完成。':'整列扫描结束，found 仍为 false，结果回退到 self。',
    [['output 内偏移',String(p-base)],['结果',num(m.out)]],'oBuffer oLoop',{anchor:'resolve'});
  add('写回','同步后搬出整个 tile','MTE3','S_MTE3 保证标量计算先完成。写回后通过 MTE3_S 等待缓冲可以复用。',
    [['GM 输出范围',interval(base,base+valid)],['DataCopyPad',`${valid*4} B`]],'oOut',{anchor:'write'});
}
function owner(m,trace) {
  const {cell,p,r,c,self,config}=m,t=cell.task;
  const {add,set}=trace;
  const pos=p-t.start, C=config.width;
  add('输出分块','为当前地址分配输出块','Scalar','按 16 个连续输出元素划块。第 2 行的开头两项在第一个块中，其余落在第二个块中。',
    [['输出块 #'+t.id,interval(t.start,t.end)],['覆盖行号',interval(t.first,t.stop)],['块内偏移',`${p} − ${t.start} = ${pos}`]],
    'gChunk',{anchor:'assign'});
  set(self);
  add('输出分块','缓冲 self 与 seen','MTE2',config.includeSelf?'seen 从 1 开始，self 直接参与比较。':'先将本块 self 搬到 UB。seen 为 0 时，首次命中直接替换初值。',
    [['self'+coord(r,c),num(self)],['seen['+pos+']',flag(config.includeSelf)]],'gStart gChunk',{anchor:'init'});
  add('筛选','整块搬入 index 和 src','MTE2','外层循环按输出块划分，内层对输入分 tile。当前形状下，56 个输入值都在同一个 tile 里。',
    [['index',`${config.compact?N:N*C} × 8 B`],['src',`${N*C} × 4 B`],['valid / tileLength','56 / 2048']],'gTile');
  if (!config.compact) {
    add('筛选','以行号范围生成候选掩码','Vector','两个 CompareScalar 分别检查上下界。与运算合并掩码，GatherMask 只收集有效输入中的候选位置。',
      [['目标行',`${t.first} ≤ row < ${t.stop}`],['比较 / 有效','64 / 56'],['候选位置',`${t.candidates.length} / 56`]],
      'gFilter gGather',{rows:m.contributors});
  }
  add('筛选','精确检查展平地址','Scalar',config.compact?'紧凑索引跳过向量预筛，逐项读取所属行的索引，再检查目标是否在这个输出块中。':'候选行可能只部分落在块内。用整数行号和列号还原展平地址，再剔除块外元素。',
    [['target',`row × ${C} + column`],['本块接收',`${t.accepted.length} / ${t.candidates.length}`],['当前坐标命中',String(cell.hits.length)]],
    'gCheck gDirect',{rows:m.contributors,anchor:'filter'});
  for (const h of cell.hits) {
    set(h.after);
    add('块内归约',`处理 src${coord(h.i,c)}`,'Scalar',`输入偏移 ${h.j} 落在本块，目标偏移为 ${p}。${reason(h)}`,
      [['src',num(h.value)],['output['+pos+']',transition(h.before,h.after)],['seen',`${flag(h.seen)} → 1`]],
      'gHit gCheck',{rows:[h.i],anchor:'input:'+h.i});
  }
  add('写回','独占输出块，直接搬出','MTE3',cell.hits.length ? '其他核不写这段地址，归约结束后直接写回连续输出，无需跨核原子合并。':'该位置没有任何输入，块内保留最初搬入的 self。',
    [['out'+coord(r,c),num(m.out)],['写回范围',interval(t.start,t.end)],['DataCopyPad',`${(t.end-t.start)*4} B`]],
    'gOut',{anchor:'write'});
}
function rowOwner(m,trace) {
  const {cell,r,c,self,config,layout}=m,t=cell.task;
  const {add,set}=trace;
  const offset=(r-t.first)*layout.stride;
  add('分配行组','按完整输出行分配任务','Scalar','每个 task 负责连续的输出行。紧凑 index 每个输入行只有一个行号，全行通道共享这个目的地。',
    [['task',String(t.id)],['输出行',interval(t.first,t.stop)],['UB 行跨度',`${layout.stride} 元素`]],'rTask rStride',{anchor:'assign'});
  set(self);
  add('分配行组','从 GM 紧凑行到 UB 对齐行','MTE2','GM 每行有 7 个有效通道。UB 将行跨度向上对齐到 64 个元素，填充区不写回 GM。',
    [['GM 行宽','7 × 4 B'],['UB 行宽','64 × 4 B'],['seen（每行）',flag(config.includeSelf)]],
    'rSelf rStride',{anchor:'init'});
  add('索引筛选','生成行组掩码','Vector','只读取 8 个紧凑行号。转换为浮点后比较行组的上下界，保留两者同时成立的位置。',
    [['行号范围',interval(t.first,t.stop)],['掩码',range(N).map(i=>flag(t.accepted.includes(i))).join(' ')]],
    'rIndex rFilter',{rows:t.accepted});
  add('索引筛选','收集要搬入的源行','Vector','GatherMask 返回原输入行位置。当前行组只搬入这些行，其中属于所选输出行的部分会更新当前坐标。',
    [['selected',vector(t.accepted)],['当前行来源',vector(m.contributors)]],
    'rGather rLoad',{anchor:'filter',rows:m.contributors});
  for (const h of cell.hits) {
    add('整行归约',`整行搬入 src[${h.i}, :]`,'MTE2','从 GM 读取这一行全部有效通道。UB 中的累加地址由组内行号乘以对齐跨度得到。',
      [['src',vector(m.input.src[h.i])],['acc 行起点',`${r-t.first} × 64 = ${offset}`]],'rLoad',{rows:[h.i]});
    set(h.after);
    add('整行归约',h.seen?'按通道构造更新掩码':'首次命中，整行复制','Vector',
      h.seen?`只在累加值非 NaN，且新值为 NaN 或更大时选择新值。第 ${c} 列${h.changed?'更新':'保持不变'}。`:'seen 初值为 0，整行覆盖 self。后续命中才进入 Compare 与 Select。',
      [['前 4 列 · 原值',vector(h.previous)],[h.seen?'Select 掩码':'写入通道',vector(h.mask)],['前 4 列 · 结果',vector(h.next)]],
      h.seen?'rCmp rMask rUpdate':'rFirst',{rows:[h.i],anchor:'input:'+h.i});
  }
  add('写回','跳过 UB 填充区，写回 GM','MTE3','每行只写回 7 个有效通道。行组独占目的地址，未被命中的整行保持 self。',
    [['out'+coord(r,c),num(m.out)],['输出行',interval(t.first,t.stop)],['每行有效长度','28 B']],'rOut',{anchor:'write'});
}

function atomic(m,trace) {
  const {cell,r,c,self,tasks,config,layout}=m;
  const {add,set}=trace, g=cell.global;
  const core=cell.finalCore, C=config.width, single=layout.cores===1;
  const segment=interval(core*cell.finalChunk,Math.min((core+1)*cell.finalChunk,layout.output));
  add('初始化',single?'单核负责全部输入':'把输入分成两段','Scalar',single?
    '32 个输入元素不足一个 2048 元素的 tile，Host 只启动一个核。':
    '按输入地址切分，两核读取互不重叠的范围。每核都为全部 2048 个输出位置准备局部状态。',
    tasks.map(t=>['Core '+t.core,interval(t.start,t.end)]),'aChunk',{anchor:'assign'});
  tasks.forEach(t=>set(-Infinity,t.core));
  add('初始化','初始化三组缓冲','Vector','先在各核 UB 初始化，再分段写入 GM。当前示例为非原地输出，self 单独保留到 Finalize。',
    [['partial','−∞'],['state','0 · Unseen'],['zero','INT_MAX']],'aLocal aGlobal',{anchor:'init'});
  add('初始化','第一次全核同步','SyncAll','等待所有核完成 GM 初始化，防止后续原子写与另一核的初始化发生交叉。',
    [['同步前','InitGlobal'],['同步后','ReduceLocal']],'aFirst',{barrier:true});
  for (const task of tasks) {
    const lane=task.core;
    for (let start=task.start;start<task.end;start+=layout.tile) {
      const end=Math.min(start+layout.tile,task.end);
      const rows=range((end-start)/C).map(i=>start/C+i);
      const hits=cell.hits.filter(h=>h.j>=start && h.j<end);
      add('局部归约',`Core ${lane} 搬入输入 tile`,'MTE2','index 和 src 一同搬入 UB。图中只追踪当前输出坐标，其他元素会更新各自的目标。',
        [['输入区间',interval(start,end)],['index / src',`${config.compact?rows.length:end-start} / ${end-start} 个`],['本坐标命中',vector(hits.map(h=>h.i))]],
        'aTile aTarget',{core:lane,rows,anchor:'tile:'+lane});
      for (const h of hits) {
        const {before,after,value}=h;
        set(after.partial,lane);
        const explain=Number.isNaN(value)?'NaN 通过最高优先级状态传播，partial 不直接写入 NaN。'
          : value===0 ? '数值最大值不能区分两个零的先后。额外保存展平输入偏移的两倍加符号位。'
          : value===-Infinity?'负无穷将未命中状态提升为 1。即使 partial 不变，也能与空集合区分。'
          : value===Infinity?'正无穷更新 partial，状态至少提升为 3，已有 NaN 状态仍保留。'
          : value>before.partial?'新值大于当前局部最大值，更新本核 partial。':'局部最大值保持不变。';
        add('局部归约',`Core ${lane} 归约 ${num(value)}`,'Scalar',`src${coord(h.i,c)} 指向 out${coord(r,c)}。${explain}`,
          [['partial',transition(before.partial,after.partial)],['state',`${before.state} → ${after.state} · ${STATES[after.state]}`],
            [value===0?'zero 编码':'输入偏移',value===0 ? zero(after.zero) : String(h.j)]],
          value===0?'aZero aValue':Number.isNaN(value)||value===Infinity?'aNan aState':'aValue aState',
          {core:lane,rows:[h.i],anchor:'input:'+h.i,local:h.after});
      }
    }
  }
  for (const t of tasks) {
    const local=cell.locals[t.core], rows=cell.hits.filter(h=>h.core===t.core).map(h=>h.i);
    add('原子合并',`Core ${t.core} 写入数值和状态`,'AtomicMax',
      single?'仅一个核，也使用相同的原子写入实现。partial 和 state 分别取最大值。':
        '本核的局部归约结束即可开始写入。数值和状态分别取最大值，不要求另一核先完成。',
      [['partial',num(local.partial)],['state',`${local.state} · ${STATES[local.state]}`],['写入范围',interval(0,layout.output)]],
      'aMax aState',{core:t.core,anchor:'atomicMax:'+t.core,rows});
    add('原子合并',`Core ${t.core} 写入零值编码`,'AtomicMin',
      '对 zero 取最小编码，保留最早出现的零值及其符号。没有零值时本核提交 INT_MAX。',
      [['本核 zero',zero(local.zero)],['编码规则','2 × offset + sign']],'aMin aZero',
      {core:t.core,anchor:'atomicMin:'+t.core});
  }
  const vals=cell.locals.map(l=>num(l.partial));
  const states=cell.locals.map(l=>l.state);
  add('原子合并',single?'第二次同步，确认原子写完成':'第二次同步，确认跨核结果','SyncAll',
    '所有核的原子写完成后才能开始 Finalize。partial 与 state 各自取最大值，zero 取最小值。下方是同步后的状态。',
    [['partial',`max(${vals.join(', ')}) → ${g.partial===0?'±0':num(g.partial)}`],
      ['state',`${g.state} · ${STATES[g.state]} / max(${states.join(', ')})`],['zero',zero(g.zero)]],
    'aSecond aMax aMin aState',{anchor:'merge',rows:m.contributors,barrier:true});
  const refs=g.state===0||g.state===1?'aRestore':g.state>2?'aInf':g.partial===0?'aSign':'aRead';
  const restore=g.state===0?'没有输入命中，直接回退到 self。':g.state===4?'状态 4 覆盖数值通道的结果，恢复 NaN。':
    g.state===1?'命中值全部为负无穷，恢复 −∞。':g.state===3?'状态 3 表示存在正无穷且没有 NaN，恢复 +∞。':
    g.partial===0?'读取最早零值编码的最低位，恢复第一份零值的符号。':'有限非零结果沿用归并后的 partial。';
  add('写回','恢复结果语义','Scalar',restore,
    [['负责输出',segment],['state',`${g.state} · ${STATES[g.state]}`],['恢复后',num(cell.source)]],
    refs+' aPartition',{core,anchor:'resolve'});
  if (config.includeSelf && g.state!==0) {
    add('写回','最后合入 self','Scalar','原始 self 只参与一次。self 为 NaN 或数值不小于非 NaN 结果时，选择 self，相等时也保留 self。',
      [['self',num(self)],['结果',transition(cell.source,m.out)]],'aSelf',{core,anchor:'self'});
  }
  add('写回','按输出范围写回 GM','MTE3','最终写回由该输出地址的负责核完成。写回区间互不重叠，使用普通 DataCopyPad。',
    [['输出范围',segment],['out'+coord(r,c),num(m.out)]],'aOut',{core,anchor:'write'});
}
function host(m,{add}) {
  const {path,plan,compact,width,includeSelf}=m.config;
  const original=path==='original';
  const step={core:null,anchor:'shape'};
  add('Host','检查 Shape 与类型','Host',original?
    '原始版要求二维 index 与 src 同形，self 和 src 均为 FP32。输出继承 self 的形状。':
    'index 的维数决定 compactRows。一维表示整行广播，二维逐元素指定目标。输出继承 self 的形状和类型。',
    [['src · FP32',`[8, ${width}]`],['index · INT64',compact?'[8]':`[8, ${width}]`],['self / out',`[4, ${width}]`]],
    original?'bShape bType':'hShape hType',step);
  const reason={
    original:'输出按 8 个 FP32 元素对齐。先按有效组数决定核数，再将每核的输出段向上对齐。tileLength 固定为 256。',
    atomic:'输出已按 32 B 对齐，输入位置可编码，UB 可以容纳完整局部结果。每 2048 个输入元素分配一个核，受 AIV 数限制。',
    owner:'28 个输出元素不满足 8 元素对齐，二维 index 也不符合整行广播条件，转入按输出元素分块。',
    row:'28 个输出元素不满足 8 元素对齐。一维 index 支持整行归约，当前 UB 能容纳整个行组。'
  };
  add('Host','计算分块方案','Tiling',reason[path],
    [['blockDim',String(plan.cores)],['chunkLength',String(plan.chunk)],['tileLength',String(plan.tile)]],
    original?'bPlan':'hPlan '+({atomic:'pAtomic',owner:'pOwner',row:'pRowPlan'})[path],{core:null,anchor:'plan'});
  add('Host','下发 Tiling Key','Host',
    original?'原始版的 key 固定为 0，单一入口执行逐元素扫描。这里的 0 和优化版的 0 属于不同版本。':
    `FP32 对应 Key ${plan.key}，Kernel 入口选择 ${strategies[path].name}。include_self 影响归约语义，不影响此次选路。`,
    [['Tiling Key',String(plan.key)],['includeSelf',original?'固定行为 · false':String(includeSelf)],
      ['额外工作区',plan.userWorkspace+' B']],
    original?'bKey bFields':'hKey '+({atomic:'keyAtomic',row:'keyRow',owner:'keyOwner'})[path]+' hFields hWorkspace',
    {core:null,anchor:'key'});
}
export function eventsFor(m) {
  const rec=recorder(m);
  host(m,rec);
  ({original,atomic,owner,row:rowOwner})[m.config.path](m,rec);
  return rec.steps;
}
