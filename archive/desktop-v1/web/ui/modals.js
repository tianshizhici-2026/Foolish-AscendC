import {esc,button} from './shared.js';
import {codeBlock} from './playback.js';
export function shell(title,content) {
  return `<div class="modal-header"><h2 id="modal-title">${title}</h2>${button('dismiss','关闭','close')}</div>
    <div class="modal-content">${content}</div>`;
}
export function sources(excerpts,event) {
  return shell('源码依据',`<h3>${esc(event.title)}</h3><p>${esc(event.body)}</p>${event.refs.map(k=>codeBlock(excerpts,k)).join('')}`);
}
