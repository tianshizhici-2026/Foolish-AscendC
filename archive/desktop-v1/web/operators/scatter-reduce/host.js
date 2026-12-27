import { keyTable, requirements, selectPlan, basePlan } from './policy.js';
import { strategies } from './inputs.js';
import { fmt,esc,icon,label,facts } from '../../ui/shared.js';

export const hostCases={
  dual: [4,8,512,'FP32',false,2,192],
  owner:[4,8,7,'FP32',false,2,192],
  row:[4,8,7,'FP32',true,2,192],
  large:[4096,16384,65,'BF16',true,24,192],
  capacity:[2048,4096,128,'FP16',false,16,192]
};
const field=(name,title,value,max=4294967295)=>
  `<label>${title}<input name="${name}" type="number" min="1" max="${max}" value="${value}" required></label>`;
const choice=(name,title,items,value)=>
  `<label>${title}<select name="${name}">${items.map(([k,v])=>`<option value="${k}" ${k===value?'selected':''}>${v}</option>`).join('')}</select></label>`;
const code=(ref)=>`<button class="text-btn" data-ref="${ref}">${icon('code',15)} 源码</button>`;
export function readConfig(form) {
  const f=Object.fromEntries(new FormData(form));
  return requirements(+f.n,+f.e,+f.c,f.dtype,f.index==='compact',+f.aiv,+f.ub*1024);
}
export function hostForm(spec) {
  const {n,e,c,dtype,compact,aiv,ub}=spec;
  return `<article class="panel host-panel">
    <div class="panel-top">${label('tree','Host 选路实验')}<span class="subtle">独立试算 · 不更改执行视图</span></div>
    <div class="host-examples"><b>预设</b>
      ${Object.entries({current:'当前输入',dual:'双核 Atomic',owner:'非对齐输出',row:'整行广播',large:'BF16 行组',capacity:'UB 容量回退'}).map(([k,v])=>`<button class="bordered" data-case="${k}">${v}</button>`).join('')}
    </div>
    <form id="planner">
      ${field('e','输入行 E',e)}${field('n','输出行 N',n)}${field('c','列数 C',c)}
      ${choice('dtype','数据类型',['FP32','FP16','BF16'].map(d=>[d,d]),dtype)}
      ${choice('index','索引维度',[['dense','二维 [E,C]'],['compact','一维 [E]']],compact?'compact':'dense')}
      ${field('aiv','可用 AIV',aiv,65535)}${field('ub','UB / KiB',ub/1024,4194303)}
      <button class="primary">重新计算</button>
    </form>
    <p class="hint">假设 src 与 self 类型相同、index 为 INT64，使用合法的二维 src 和 self。AIV 与 UB 是可编辑的模拟平台参数。include_self 不影响选路。</p>
  </article><div id="plans">${plans(spec)}</div>`;
}
const sourceKey={atomic:'keyAtomic',row:'keyRow',owner:'keyOwner',original:'bKey'};
const planKey={atomic:'pAtomic',row:'pRowPlan',owner:'pOwner',original:'bPlan'};
function result(p,version) {
  const title=`<h2>${version}${p.valid?`<span class="tag">${strategies[p.path].short}</span>`:''}</h2>`;
  if(!p.valid) return `<article class="plan"><div class="between">${title}${code(version==='原始版'?'bShape':'pCapacity')}</div><p>${esc(p.reason)}</p></article>`;
  const unit=p.path==='row'?'行':p.path==='atomic'?'输入元素':'输出元素';
  return `<article class="plan">
    <div class="between">${title}${code(planKey[p.path])}</div>
    ${facts([['Tiling Key',p.key],['blockDim',fmt(p.cores)],['chunkLength',fmt(p.chunk)+' '+unit],
      ['tileLength',fmt(p.tile)+(p.path==='row'?' 索引行':' 元素')],['单核 UB',fmt(p.ubBytes)+' B'],
      ['workspace',p.path==='original'?'0 B':'库工作区 + '+fmt(p.userWorkspace)+' B']])}
  </article>`;
}
export function plans(spec) {
  const opt=selectPlan(spec),orig=basePlan(spec);
  const table=Object.entries(keyTable).map(([key,values])=>`<tr>
    <td>${strategies[key].short}</td>${values.map(n=>`<td class="${n===opt.key?'active-key':''}">${n}</td>`).join('')}
    <td>${code(sourceKey[key])}</td></tr>`).join('');
  return `<div class="host-results"><article class="panel decisions">
    <div class="panel-top">${label('flow','优化版 · 判断顺序')}${code('hPlan')}</div>
    <div class="checks">${opt.checks.map(({name,actual,pass,ref})=>`<button data-ref="${ref}" class="check-item ${pass?'met':'unmet'}">
      <i>${icon(pass?'check':'close',13)}</i><span>${name}</span><b>${esc(actual)}</b>${icon('right',14)}</button>`).join('')}
      <div class="decision-end">${icon('arrow',16)}${opt.valid?`${strategies[opt.path].name} · Key ${opt.key}`:'GRAPH_FAILED'}</div>
    </div>
    <p class="hint">按 Atomic → Row Owner → Owner 的优先级尝试。红色标记表示条件不满足。点击条件查看源码。Atomic 的三项条件并列展示。</p></article>
    <div class="panel plan-pair">${result(orig,'原始版')}${result(opt,'优化版')}</div></div>
    <article class="panel keys"><div class="panel-top">${label('code','优化版 Kernel 分派')}${code('hKey')}</div>
      <table><thead><tr><th>路径</th><th>FP32</th><th>FP16</th><th>BF16</th><th>入口</th></tr></thead>
        <tbody>${table}</tbody></table>
      <p class="hint">原始版固定 Key 0，对应 ReduceOne。优化版的 Key 0 则对应 FP32 Owner。表中编号只适用于本次提供的源码。</p>
    </article>`;
}
