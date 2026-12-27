import {jumpIndex,byAnchor} from '../../core/replay.js';
import {esc,icon,pressed,label} from '../../ui/shared.js';
import {shell} from '../../ui/modals.js';
import {tensorView} from '../../ui/tensors.js';
import {dependencies,layerTable,comparison} from './views.js';

// Any validated replay document enters through this adapter, without operator switches.
export function createDocumentAdapter(doc,id) {
  function derive(s,anchor) {
    const m=doc.versions[s.version],steps=m.events;
    s.step=jumpIndex(steps,anchor);
    return {m,steps};
  }
  function decode(hash) {
    const q=new URLSearchParams(hash.replace(/^#/,''));
    const s={page:['trace','compare','routes'].includes(q.get('view'))?q.get('view'):'trace',
      version:Math.max(0,doc.versions.findIndex(v=>v.id===q.get('v'))),speed:1,playing:false,expanded:false};
    const model=derive(s);
    const step=Number(q.get('step'));
    if(Number.isInteger(step)&&step>=0&&step<model.steps.length) s.step=step;
    return {s,...model};
  }
  function click(data,{s,current,rebuild,notify,go,seek}) {
    if (data.docVersion!==undefined) {
      s.version=Number(data.docVersion);
      const exact=byAnchor(doc.versions[s.version].events,current.anchor);
      rebuild(current.anchor);
      if(exact<0) notify('没有匹配的语义坐标，定位到版本开头');
    }
    if(data.eventTarget) {
      const [version,step]=data.eventTarget.split(',').map(Number);
      s.version=version;
      s.page='trace';
      rebuild();
      seek(step);
      go('trace');
    }
    if(data.dep) seek(Number(data.dep));
  }
  return {
    id,name:doc.name,target:doc.target,tag:doc.tag,sources:doc.sources,routesLabel:'执行层级',
    decode,derive,click,encode:s=>new URLSearchParams({view:s.page,v:doc.versions[s.version].id,step:s.step}).toString(),
    toDocument:()=>doc,
    summary:()=>doc.summary,actions:()=>'<span class="chip">标准回放</span>',
    toolbar:(_,s)=>`<div class="paths version-tabs">${doc.versions.map((v,i)=>`<button data-doc-version="${i}" ${pressed(i===s.version)}>${esc(v.name)}</button>`).join('')}</div>`,
    focus:m=>m.name,legend:m=>`<span class="subtle">${esc(m.description)}</span>`,
    draw:(m,e)=>tensorView(e,m.events),
    detail:m=>`<div class="panel-top">${label('layers','事件依赖')}<span class="subtle">点事件定位，可沿前置关系回溯</span></div>${dependencies(m)}`,
    compare:(m,s)=>comparison(doc,s),
    routes:()=>layerTable(doc),
    help:()=>shell('标准回放 · 使用指南',`<div class="manual">
      <h3>查看任意算子的执行事件</h3><p>左侧按当前事件显示输入、执行单元和输出快照。点击阶段、步骤列表或下方依赖项，可直接定位。方向键单步，空格播放。源码片段仅在回放提供时显示。</p>
      <h3>比较与定位</h3><p>同一 anchor 标记相同语义位置。切换版本会尝试保持当前语义位置，未匹配时回到开头。执行层级按提供的层名分组，支持 Host、Kernel 与其他层。</p>
      <h3>导入与导出</h3><p>在算子库选择本地 JSON 即可载入新回放。使用“导出回放”获取本页的协议示例。本地文件留在当前标签页，关闭后需要重新导入。</p></div>`)
  };
}
