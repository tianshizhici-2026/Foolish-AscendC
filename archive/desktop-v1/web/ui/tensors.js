import {esc,pill,icon} from './shared.js';
import {relatedSteps} from '../core/replay.js';

function links(steps,side,t) {
  const linked=relatedSteps(steps,side,t.valueId);
  if(!linked.length) return '';
  return `<div class="value-links">${side==='reads'?'来自':'用于'} ${linked.map(i=>
    `<button data-step="${i}" title="${esc(steps[i].title)}">步骤 ${i+1}${icon(side==='reads'?'left':'right',11)}</button>`).join('')}</div>`;
}
function snapshots(items,steps,side) {
  if (!items.length) return '<span class="no-values">未记录数值</span>';
  return items.map(t=>`<section class="tensor-box">
    <div class="between"><strong>${esc(t.label)}</strong><span>${esc(t.space)}</span></div>
    <div class="tensor-values" style="--columns:${t.values[0].length}">
      ${t.values.map((row,r)=>row.map((v,c)=>`<span title="${esc(t.label)}[${r}, ${c}] = ${esc(v)}">${esc(v)}</span>`).join('')).join('')}
    </div>
    ${links(steps,side,t)}
  </section>`).join('');
}
export function tensorView(event,steps=[]) {
  return `<div class="tensor-flow">
    <div class="snapshots left">${snapshots(event.reads,steps,'reads')}</div>
    <div class="bridge">${icon('arrow',26)}</div>
    <div class="operation"><small>${esc(event.layer)}</small><h3>${esc(event.unit)}</h3>
      ${event.core!=null?pill(event.core):''}<span>${esc(event.title)}</span></div>
    <div class="bridge">${icon('arrow',26)}</div>
    <div class="snapshots right">${snapshots(event.writes,steps,'writes')}</div>
  </div>`;
}
