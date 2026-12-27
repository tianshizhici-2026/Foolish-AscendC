import {createDocumentAdapter} from '../operators/document/index.js';
import {validateDocument,MAX_FILE} from '../core/replay.js';
import {icon,esc} from '../ui/shared.js';
import {shell} from '../ui/modals.js';

// Registration boundary. A static document requires only a catalog entry and JSON.
const items=[
  {id:'scatter-reduce',name:'ScatterReduce',description:'Ascend A2 · Host 选路、矩阵追踪与双版本比较',
    load:async()=> (await import('../operators/scatter-reduce/index.js')).scatter},
  {id:'reduce-sum',name:'ReduceSum',description:'通用回放示例 · 连续归约与分段归约 · 示意数据',url:'./samples/reduce-sum.json'}
];
export const defaultId=items[0].id;
const selected=id=>items.find(item=>item.id===id);
export async function resolve(id) {
  const item=selected(id);
  if(!item) throw new Error('找不到这个算子');
  if(!item.adapter&&item.load) item.adapter=await item.load();
  if(!item.adapter) {
    const reply=await fetch(item.url);
    if(!reply.ok) throw new Error('示例回放加载失败');
    item.adapter=createDocumentAdapter(validateDocument(await reply.json()),item.id);
  }
  return item.adapter;
}
export async function local(file) {
  if(file.size>MAX_FILE) throw new Error('单个回放不能超过 1 MiB');
  let data;
  try { data=JSON.parse(await file.text()); }
  catch { throw new Error('请检查文件是否为 UTF-8 JSON。'); }
  const adapter=createDocumentAdapter(validateDocument(data),'local');
  const item={id:'local',name:data.name,description:'本地回放 · 仅当前标签页',adapter};
  const index=items.findIndex(i=>i.id==='local');
  if(index<0) items.push(item); else items[index]=item;
  return adapter;
}
export function library(active) {
  return shell('算子库',`<div class="library">${items.map(item=>`<button data-load="${item.id}" aria-pressed="${item.id===active}">
    ${icon('layers',22)}<span><b>${esc(item.name)}</b><small>${esc(item.description)}</small></span>${icon('right')}</button>`).join('')}</div>
    <div class="import-row"><div><b>导入本地回放</b><p>ascendc.replay/1 · JSON · 最大 1 MiB。仅在本页读取。</p>
      <div class="format-links">
        <a href="./samples/replay.schema.json" download>下载 JSON Schema</a>
        <a href="./samples/reduce-sum.json" download>下载示例数据</a>
      </div>
    </div>
    <button class="primary" data-action="import">选择文件</button></div>
    <input id="open-doc" type="file" accept=".json,application/json" hidden>
    <p role="alert" id="import-error"></p>`);
}
