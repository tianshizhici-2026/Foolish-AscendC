import {esc,fmt,icon,label,pill,segments,facts} from '../../ui/shared.js';
import {N,C,num,range,strategies} from './inputs.js';
import {STATES} from './model.js';

function band(title,tasks,points,unit='元素') {
  const end=tasks.at(-1).end;
  return `<div class="band"><div class="between"><b>${title}</b><span class="subtle">${fmt(end)} ${unit}</span></div>
    <div class="blocks">${tasks.map(t=>`<div class="block k${t.core}" style="flex:${t.end-t.start}">
      <b>Core ${t.core}</b><span>[${t.start}, ${t.end})</span></div>`).join('')}
    ${points.map(p=>`<i title="偏移 ${p}" style="left:${(p+.5)*100/end}%"></i>`).join('')}</div></div>`;
}
function ownerMask(m) {
  const {task}=m.cell;
  return `<div class="mask-group">
    <div class="between"><b>输入位置筛选 · 块 ${task.id}</b><span class="subtle">每 7 格为一行</span></div>
    <div class="mask-grid">${range(m.layout.input).map(j=>{
      const cls=m.cell.hits.some(h=>h.j===j)?'hot':task.accepted.includes(j)?'accepted':task.candidates.includes(j)?'candidate':'';
      const row=Math.floor(j/7),col=j%7;
      return `<span class="${cls}" title="输入 [${row}, ${col}] → [${m.input.index[row][col%C]}, ${col}]">${j}</span>`;
    }).join('')}</div>
    <div class="mask-legend"><span>未入选</span><span>行命中，地址越界</span><span>本块接收</span><span>当前坐标</span></div></div>`;
}
function partition(m) {
  const {path,width}=m.config, {tasks,cell,layout}=m;
  const atomic=path==='atomic',row=path==='row';
  const [unit,tUnit]=atomic?['输入元素','输入元素']:row?['输出行','索引行']:['输出元素',path==='owner'?'输入元素':'输出元素'];
  const primary=atomic?band('ReduceLocal · 输入分区',tasks,cell.hits.map(h=>h.j)):
    band(row?'按输出行分区':'按展平输出分区',tasks,[row?m.r:m.p],row?'行':'元素');
  const final=atomic?band('Finalize · 输出分区',tasks.map(t=>({core:t.core,start:t.core*cell.finalChunk,
    end:Math.min(layout.output,(t.core+1)*cell.finalChunk)})),[m.p]):'';
  const desc={
    original:'每个输出元素都要访问同列的 8 个 index。src 只在目标行相符时读取。红色定位线标记当前输出地址。',
    owner:'行范围筛选会多选边界元素。标量检查 row × columns + column，确认落在本块之后才更新。',
    row:'同一目的行的 7 列一次更新。源和输出都以 7 列紧凑存放，只有 UB 行跨度对齐到 64。',
    atomic:'红色定位线标出命中输入与目标输出。上方按输入拆分，下方按 32 B 对齐的输出组重新分工。'
  }[path];
  const stride=`<div class="stride">${range(64).map(j=>`<i class="${j<7?'used':''}" title="通道 ${j}"></i>`).join('')}</div>`;
  return `<div class="partition"><div>
      ${primary}${final}${row?stride:''}${path==='owner'?ownerMask(m):''}
      <p class="subtle">${desc}</p></div>
    <div class="allocation">
      <div class="between"><b>${strategies[path].short}</b><span class="chip tiny">Key ${layout.key}</span></div>
      ${facts([['blockDim',layout.cores],['chunkLength',`${layout.chunk} ${unit}`],['tileLength',`${layout.tile} ${tUnit}`],
        ['out 偏移',`${m.r} × ${width} + ${m.c} = ${m.p}`],['单核 UB 缓冲',fmt(layout.ubBytes)+' B']])}
    </div></div>`;
}
function ledger(m) {
  const {cell,c,r,input,config}=m, atomic=config.path==='atomic';
  return `<div class="ledger"><table>
    <thead><tr><th>源坐标</th><th>目标行</th><th>src 值</th><th>负责核</th><th>${atomic?'核内 partial':'累加值'}</th><th>${atomic?'state':'更新方式'}</th><th>定位</th></tr></thead>
    <tbody>${range(N).map(i=>{
      const h=cell.hits.find(item=>item.i===i);
      const action=h ? atomic?STATES[h.after.state]:!h.seen?'首次覆盖':h.changed?'替换':'保留':'目标行不同';
      const before=h&&atomic?h.before.partial:h?.before,after=h&&atomic?h.after.partial:h?.after;
      return `<tr class="${h?'':'ignored'}"><td>src[${i}, ${c}]</td><td>${input.index[i][c]} ${h?'=':'≠'} ${r}</td>
        <td>${num(input.src[i][c])}</td><td>${h?pill(h.core):'—'}</td>
        <td>${h?num(before)+' → '+num(after):'—'}</td><td>${action}</td>
        <td>${h||config.path==='original'?`<button class="text-btn" data-inspect="${i}">查看步骤 ${icon('right',14)}</button>`:'—'}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}
const pipelines={
  original:[
    ['Scalar','ReduceOne','同列扫描','oScan'],['S → MTE3','SetFlag / WaitFlag','缓冲就绪','oOut'],
    ['MTE3','DataCopyPad','搬出 tile','oOut'],['MTE3 → S','SetFlag / WaitFlag','复用 UB','oOut']
  ],
  owner:[
    ['MTE2 → S','DataCopyPad','搬入索引与值','gTile'],['MTE2 → V','CompareScalar','生成掩码','gFilter'],
    ['V → S','GatherMask','候选位置就绪','gGather'],['Scalar','target 检查','精确归属','gCheck'],
    ['S → MTE3 → S','DataCopyPad','写回输出块','gOut']
  ],
  row:[
    ['MTE2 → V','DataCopyPad','读取行号','rIndex'],['V → S','GatherMask','定位整行','rGather'],
    ['MTE2 → V','DataCopyPad','取输入行','rLoad'],['Vector','Compare / Select','更新已见行','rUpdate'],
    ['V → MTE3 → V','DataCopyPad','跳过 UB 填充','rOut']
  ],
  atomic:[
    ['各核','InitGlobal','初始化输出与状态','aGlobal'],['全核屏障 1','SyncAll','初始化完成','aFirst'],
    ['核内','ReduceLocal','局部最大值','aValue'],['原子写','MergePartials','MAX / MAX / MIN','aMax'],
    ['全核屏障 2','SyncAll','合并完成','aSecond'],['分段写回','Finalize','恢复特殊值','aRestore']
  ]
};
export function pipeline(path) {
  return `<div class="pipeline">${pipelines[path].map(([unit,fn,action,ref],i)=>`${i?icon('arrow',15):''}
    <button data-ref="${ref}" class="${fn==='SyncAll'?'barrier':''}"><small>${unit}</small><b>${fn}</b><span>${action}</span></button>`).join('')}</div>
    <p class="subtle">按依赖顺序展示关键操作，重复迭代已折叠。点任一操作查看对应代码。</p>`;
}
export function detail(m,tab) {
  return `<div class="panel-top">${label('layers','执行细节')}
    ${segments({map:'分核与地址',values:'归约明细',sync:'同步依赖'},tab,'detail')}</div>
    <div class="detail-content">${tab==='map'?partition(m):tab==='values'?ledger(m):pipeline(m.config.path)}</div>`;
}
