import {esc,icon,label} from '../../ui/shared.js';
import {byAnchor} from '../../core/replay.js';

export function dependencies(version) {
  const index=new Map(version.events.map((e,i)=>[e.id,i]));
  return `<div class="dependency-list">${version.events.map((e,i)=>`<div class="dependency">
    <button data-dep="${i}"><small>${i+1} · ${esc(e.layer)} / ${esc(e.phase)}</small><b>${esc(e.title)}</b></button>
    <div>${e.deps.length?'前置步骤 '+e.deps.map(dep=>`<button data-dep="${index.get(dep)}">${index.get(dep)+1}</button>`).join(''):'无前置步骤'}</div>
  </div>`).join('')}</div>`;
}
function link(e,i,j) {
  return `<button class="event-link" data-event-target="${i},${j}">
    <small>${j+1} · ${esc(e.layer)} / ${esc(e.unit)}</small><b>${esc(e.title)}</b>
    <span>${esc(e.writes.map(t=>t.values.map(row=>row.join(' ')).join(' / ')).join(' · ').slice(0,120))}</span></button>`;
}
export function comparison(doc,s) {
  if (doc.versions.length===1) return `<div class="panel empty-compare">${label('compare','当前回放只有一个版本')}
    <p>在同一份回放的 versions 中加入另一个版本，并使用相同的 anchor 标注对应事件，即可对齐。</p></div>`;
  const entries=[];
  const seen=new Set();
  doc.versions.forEach((v,i)=>v.events.forEach((e,j)=>{
    if (e.anchor&&seen.has(e.anchor)) return;
    if (e.anchor) seen.add(e.anchor);
    entries.push({e,i,j});
  }));
  const active=doc.versions[s.version].events[s.step];
  return `<div class="panel doc-table">
    <div class="panel-top">${label('compare','跨版本语义对齐')}<span class="subtle">缺项表示未建立对应关系</span></div>
    <div class="table-scroll"><table><thead><tr><th>语义坐标</th>${doc.versions.map(v=>`<th>${esc(v.name)}</th>`).join('')}</tr></thead>
    <tbody>${entries.map(({e,i,j})=>`<tr class="${e===active||e.anchor&&e.anchor===active.anchor?'is-current':''}">
      <td>${esc(e.anchor??'独立事件')}</td>
      ${doc.versions.map((v,k)=>{
        const idx=k===i?j:byAnchor(v.events,e.anchor);
        return `<td>${idx<0?'—':link(v.events[idx],k,idx)}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div>
  </div>`;
}
export function layerTable(doc) {
  return doc.versions.map((v,i)=>{
    const layers=[...new Set(v.events.map(e=>e.layer))];
    return `<section class="panel layer-panel"><div class="panel-top">${label('layers',esc(v.name))}
      <span class="subtle">${v.events.length} 个事件</span></div>
      ${layers.map(layer=>`<div class="layer-row"><b>${esc(layer)}</b><div>
        ${v.events.map((e,j)=>e.layer===layer?link(e,i,j):'').join('')}
      </div></div>`).join('')}</section>`;
  }).join('');
}
