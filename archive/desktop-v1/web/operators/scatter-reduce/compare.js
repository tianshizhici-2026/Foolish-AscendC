import { C,R,num,range,strategies,same,configure } from './inputs.js';
import { run,project } from './model.js';
import { label,icon,fmt,pill } from '../../ui/shared.js';

function method(m) {
  const {path,includeSelf,compact,width}=m.config;
  const {layout,cell}=m, orig=path==='original', which=strategies[path];
  const line=cell.hits.map(h=>`<button class="operand k${h.core}" data-version="${path}" data-row="${h.i}" title="在${which.name}中查看 src[${h.i}, ${m.c}]">
    <span>i=${h.i}</span><b>${num(h.value)}</b></button>`).join('');
  const groups = path==='atomic' ? cell.locals.map((l,k)=>
    `<div class="mini-core">${pill(k)} <span>partial ${num(l.partial)}</span><b>state ${l.state}</b></div>`).join('') :
    `<div class="mini-core">${pill(cell.task.core)}<span>${orig?'扫描 8 行':path==='owner'?'本块接收 '+cell.task.accepted.length+' 项':'搬入 '+cell.task.accepted.length+' 行'}</span><b>命中 ${cell.hits.length} 次</b></div>`;
  return `<article class="panel method"><div class="between"><h2>${orig?'原始版':'优化版'}<span class="tag">${which.short}</span></h2>
    <button data-version="${path}" class="text-btn">执行推演 ${icon('arrow',15)}</button></div>
    <p>${which.note}</p>
    <div class="compare-row"><span class="mono">index [${compact?'8':`8, ${width}`}]</span><span>Key ${layout.key}</span><span>${layout.cores} 核</span><span>${includeSelf?'计入':'排除'} self</span></div>
    <div class="operand-row">${line||'<span>未命中，保留 self</span>'}${includeSelf&&line?`<span class="operand"><span>self</span><b>${num(m.self)}</b></span>`:''}
      ${icon('arrow',18)}<div class="operand final"><span>out</span><b>${num(m.out)}</b></div></div>
    <div class="minis">${groups}</div></article>`;
}
function cost(a,b,metric,title,unit,reason) {
  const max=Math.max(a[metric],b[metric],1);
  return `<div class="cost"><h3>${title}</h3>${[a,b].map((m,i)=>`<div class="cost-line"><span>${i?'优化':'原始'}</span>
   <div><i style="width:${m[metric]*100/max}%"></i></div><b>${fmt(m[metric])} ${unit}</b></div>`).join('')}<p>${reason}</p></div>`;
}
function heatmap(a,b) {
  const tiles=[];
  let diff=0;
  for(const r of range(R)) for(const c of range(C)) {
    const x=a.cells[r][c].value,y=b.cells[r][c].value,changed=!same(x,y);
    if (changed) diff++;
    tiles.push(`<button data-focus="${r},${c}" aria-pressed="${a.r===r&&a.c===c}" class="${changed?'changed':''}" title="out[${r}, ${c}] · 原始 ${num(x)} · 优化 ${num(y)}">${changed?num(x)+' → '+num(y):num(y)}</button>`);
  }
  const semantic=b.config.includeSelf?'优化版启用了 include_self。原始版没有此属性，命中后排除 self。':'两版命中时都排除 self，未命中时都回退到 self。';
  const shape=b.config.compact?' 原始版使用等价的二维展开索引，优化版使用一维索引。':' 两版使用相同的二维索引。';
  return `<div class="paired"> <div class="heatmap">${tiles.join('')}</div><div>
    <h3>${diff?'有 '+diff+' 个显示位置不同':'当前窗口 16 个结果一致'}</h3><p>${semantic}${shape}</p>
    <p>比较时区分 +0 与 −0，两个 NaN 视为相同。点击格子按相同输出坐标对照。</p></div>
    <div class="focus-value"><span class="mono">out[${a.r}, ${a.c}]</span><strong>${num(a.out)} → ${num(b.out)}</strong><span>原始版 → 优化版</span></div></div>`;
}
export function compare(input,s) {
  const a=project(run(input,configure(input,{...s,original:true})),s.focus);
  const b=project(run(input,configure(input,{...s,original:false})),s.focus);
  const strategy=b.config.path;
  const reason={owner:'每个输出块都完整读取 src，标量检查在搬入后执行。',atomic:'输入区间不重叠，src 按 tile 读取一次。',row:'只搬入当前行组接收的源行。'}[strategy];
  return `<article class="panel compare-panel"><div class="panel-top">${label('compare','同坐标对照')}
    <span class="subtle">FP32 · 显示第 0–3 列</span></div>${heatmap(a,b)}</article>
    <div class="method-grid">${method(a)}${method(b)}</div>
    <article class="panel costs"><div class="panel-top">${label('flow','全量输入访问与缓冲')}<span class="tag">按源码计算 · 非实测</span></div>
    <div class="cost-grid">
      ${cost(a.metrics,b.metrics,'indexReads','index 读取','项',`每项 8 B。原始版按输出行扫描 4 遍，优化版按当前布局读取 ${b.metrics.passes} 遍。`)}
      ${cost(a.metrics,b.metrics,'srcReads','src 读取','项',reason)}
      ${cost(a.metrics,b.metrics,'inputBytes','读取 index + src','B','只计这两种输入的逻辑字节，不含 self、输出、工作区和缓存效应。')}
      ${cost(a.metrics,b.metrics,'ubBytes','单核 UB 缓冲','B','按 TBuf 的 32 B 对齐量求和，不含 SDK 保留区域。')}
    </div>
    <p class="cost-note">${icon('info',15)}${strategy==='atomic'?`另有 2 次全核同步，用户工作区 ${fmt(b.layout.userWorkspace)} B，含为原地写回预留的 self 备份。`:'当前优化路径的输出由对应核独占，不需要全核原子合并。'} 访问量不等于耗时，实际性能需要同环境测量。</p></article>`;
}
