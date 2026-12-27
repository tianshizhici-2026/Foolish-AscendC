const shapes = {
  export:'M4 14v6h16v-6M12 3v12m-5-5 5 5 5-5',
  nodes:'M5 8v8m4-11h6m-6 14h6M5 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm14 0a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM5 16a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm14 0a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM19 8v8',
  compare:'M4 4v16h16M8 15V9m5 6V4m5 11v-4',
  tree:'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zm-3-8v4m-6 4v-4h12v4',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4 2.83c-1 .4-1 1-1 2.17m0 3h.01',
  link:'M10 13a5 5 0 0 0 7.5.6l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.6l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  chip:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  database:'M21 5c0 4-18 4-18 0s18-4 18 0v14c0 4-18 4-18 0V5m0 7c0 4 18 4 18 0',
  down:'m6 9 6 6 6-6',
  edit:'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4M13 21h8',
  reset:'M3 11a9 9 0 1 1 2 7M3 5v6h6',
  matrix:'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5m0-9v.2',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  play:'M7 4l13 8L7 20z',pause:'M6 5h4v14H6zm8 0h4v14h-4z',
  prev:'M5 5v14M19 5 9 12l10 7z',next:'M19 5v14M5 5l10 7-10 7z',
  first:'M4 5v14M12 6l-6 6 6 6m8-12-6 6 6 6',
  code:'m7 6-5 6 5 6m10-12 5 6-5 6M14 3l-4 18',
  arrow:'M4 12h16m-7-7 7 7-7 7',right:'m9 6 6 6-6 6',left:'m15 6-6 6 6 6',
  close:'M5 5l14 14M19 5 5 19',
  flow:'M3 6h8m-8 6h12M3 18h18M17 3v6h4V3z',
  layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  target:'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm-3-8V2m0 18v2m8-10h2M4 12H2',
  check:'m4 12 5 5L20 6', list:'M8 6h13M8 12h13M8 18h13M3 6h.2M3 12h.2M3 18h.2',
  copy:'M9 9h12v12H9zM4 15H3V3h12v1',
  pointer:'m5 3 15 9-7 1.5L10 21z'
};
export function icon(name,size=17) {
  return `<svg aria-hidden="true" class="icon icon-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${['play','pause'].includes(name)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${shapes[name]}"/></svg>`;
}
export function esc(text) {
  return String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
export const pressed=ok=>`aria-pressed="${ok?'true':'false'}"`;
export const button=(action,title,symbol,extra='')=>`<button class="icon-only" data-action="${action}" title="${title}" aria-label="${title}" ${extra}>${icon(symbol,18)}</button>`;
export const pill=(core)=>`<span class="core k${core%2}"><b></b>Core ${core}</span>`;
export function segments(options,value,attr,aria='切换视图') {
  return `<div class="segments" role="group" aria-label="${aria}">${Object.entries(options).map(([k,l])=>
    `<button data-${attr}="${k}" ${pressed(k===value)}>${l}</button>`).join('')}</div>`;
}
export const label=(i,title)=>`<h2>${icon(i,18)}${title}</h2>`;
export const fmt = n => n.toLocaleString('en-US');
export const facts = items=>`<dl class="facts">${items.map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
