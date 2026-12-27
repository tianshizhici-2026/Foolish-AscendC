import {strategies,broadcastable,configure} from './inputs.js';
import {pressed,icon} from '../../ui/shared.js';
export function toolbar(m,s) {
  const pair=s.page==='compare';
  const config=pair?configure(m.input,{...s,original:false}):m.config;
  const orig=config.path==='original';
  const buttons=Object.entries(strategies).map(([k,v])=>`<button data-path="${k}" ${pressed(k===config.path)}
    title="${v.title} · ${({original:'保持当前输入，展开紧凑索引',owner:'切换到 7 列、二维索引',atomic:'切换到对齐输出',row:'切换到 7 列、一维索引'})[k]}">
    ${k==='original'?'原始版':v.name}</button>`);
  const toggle=(key,value,disabled,label,tip)=>`<label class="switch" title="${tip}"><input type="checkbox" id="${key}" ${value?'checked':''} ${disabled?'disabled':''}><span></span>${label}</label>`;
  return `<div class="paths" role="group" aria-label="切换示例执行路径">${pair?'<b>基准 · 原始版</b>':buttons[0]}<span>优化版</span>${buttons.slice(1).join('')}</div>
    <div class="switches">
      <label class="cols" title="更换物理行宽，按 Host 策略重新计算分块">列数
        <select id="width" aria-label="列数">${[4,7,512].map(n=>`<option value="${n}" ${s.width===n?'selected':''}>${n}</option>`).join('')}</select></label>
      ${toggle('compact',config.compact,orig||!broadcastable(m.input),'紧凑索引',orig?'原始版仅读二维 index':broadcastable(m.input)?'按输入行共享 index，可改变 Tiling Key':'当前每行的目标不一致，无法压缩为一维')}
      ${toggle('self',config.includeSelf,orig,'include_self',orig?'原始版没有该属性':'打开后，初始 self 参与最大值比较')}
    </div>`;
}
