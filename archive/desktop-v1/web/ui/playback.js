import {esc, button, icon, segments, pressed, facts, pill} from './shared.js';
import {chapters} from '../core/replay.js';
export function modeTools(mode,expanded,views) {
  return (views?segments(views,mode,'mode','切换矩阵'):'')+
    button('expand',expanded?'退出宽屏':'宽屏查看','expand',pressed(expanded));
}
const keywords=/(\b(?:if|else|break|continue|return|while|for|const|constexpr|auto|void|bool|int|uint\d+_t|int\d+_t|float|true|false|static_cast|T|template|inline)\b|\b\w+(?=\s*[(<])|\b\d+U?\b)/g;
function syntax(source) {
  return source.split(keywords).map((s,i)=>{
    if (i%2===0) return esc(s);
    const cls=/^\d/.test(s)?'numeric':/^[A-Z]/.test(s)?'function':'keyword';
    return `<span class="${cls}">${esc(s)}</span>`;
  }).join('');
}
export function codeBlock(excerpts,key,brief=false) {
  const {start,lines,file}=excerpts[key];
  const nonempty=lines.filter(l=>l.trim());
  const indent=Math.min(...nonempty.map(l=>l.match(/^\s*/)[0].length));
  const name=file.split('/').at(-1);
  return `<div class="codebox ${brief?'brief':''}">
    <div class="codetop"><span>${icon('code',16)}${esc(brief?name:file)}</span>
    <span>L${start}–${start+lines.length-1}</span></div>
    <pre tabindex="0" aria-label="${esc(name)} 源码">${lines.map((line,i)=>`<code><b>${start+i}</b><span>${syntax(line.slice(indent))}</span></code>`).join('')}</pre>
  </div>`;
}
export function inspector(excerpts,event,i,n) {
  return `<div class="inspect-body">
    <div class="step-no"><div class="inline"><span class="phase">${esc(event.phase)}</span>${event.core!=null?pill(event.core):''}</div>
      <span class="mono">${String(i+1).padStart(2,'0')} / ${n}</span>
    </div>
    <h2>${esc(event.title)}</h2>
    <p class="explanation">${esc(event.body)}</p>
    ${facts([['执行单元',event.unit],...event.facts])}
  </div>
  <div class="evidence">
    ${event.refs.length?`<div class="between"><b>源码依据</b><button class="text-btn" data-action="code">查看片段 (${event.refs.length})${icon('right',14)}</button></div>
    ${codeBlock(excerpts,event.refs[0],true)}`:`<div class="no-code">该步骤未提供源码片段 · ${esc(event.layer)}</div>`}
  </div>`;
}
export function transport(steps,s) {
  const {step:i,playing,speed}=s;
  const groups=chapters(steps);
  const bars=groups.map(g=>{
    const active=i>=g.first&&i<g.first+g.length;
    const past=i>=g.first+g.length;
    const percent=Math.min(100,Math.max(0,(i-g.first+1)*100/g.length));
    return `<button class="chapter ${past?'past':''}" data-step="${g.first}" aria-current="${active?'step':'false'}" title="转到第 ${g.first+1} 步">
        <span>${esc(g.name)}</span><span class="rail"><i style="width:${percent}%"></i></span>
      </button>`;
  }).join('');
  return `<div class="chapters">${bars}</div>
    <div class="tools">
      <button class="play-all" data-action="begin" title="从第 1 步开始播放">${icon('first',16)}从头播放</button>
      ${button('prev','上一步 (←)','prev',!i?'disabled':'')}
      <button id="play" aria-label="${playing?'暂停':'播放'}" title="播放或暂停（空格）" data-action="play">${icon(playing?'pause':'play',16)}</button>
      ${button('next','下一步 (→)','next',i===steps.length-1?'disabled':'')}
      <input type="range" id="seek" min="0" max="${steps.length-1}" value="${i}" aria-label="浏览步骤" aria-valuetext="第 ${i+1} 步，${esc(steps[i].title)}">
      <span class="index mono">${String(i+1).padStart(2,'0')} / ${steps.length}</span>
      <select id="speed" aria-label="播放倍速">${[.5,1,1.5,2].map(v=>`<option value="${v}" ${speed===v?'selected':''}>${v}×</option>`).join('')}</select>
      ${button('steps','全部步骤','list')}
    </div>`;
}
export function stepList(steps,i) {
  return `<div class="step-list">${steps.map((e,j)=>`<button data-jump="${j}" aria-current="${i===j?'step':'false'}">
    <span class="mono">${String(j+1).padStart(2,'0')}</span><span>${esc(e.phase)}</span><b>${esc(e.title)}</b>
    <span class="mono">${esc(e.unit)}</span>${icon('right',14)}</button>`).join('')}</div>`;
}
