import {esc} from './shared.js';
const ink=['#315ce6','#008777','#3d4f73'];
const text=(x,y,s,cls='',align='middle')=>
  `<text x="${x}" y="${y}" text-anchor="${align}" class="${cls}">${esc(s)}</text>`;
const box=(x,y,w,h,rx,cls)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${cls}"/>`;
function interactive(body,data,label,cls='') {
  return `<g role="button" tabindex="0" ${data} class="pickable ${cls}" aria-label="${esc(label)}"><title>${esc(label)}</title>${body}</g>`;
}


const line=(x,y,u,v)=>`M${x} ${y} C${x+(u-x)*.45} ${y} ${x+(u-x)*.55} ${v} ${u} ${v}`;
function wire(d,k,active,arrow=true) {
  return `<path d="${d}" stroke="${ink[k]}" class="wire ${active?'energized':''}" ${arrow?`marker-end="url(#tip${k})"`:''}/>`+
    (active?`<path d="${d}" class="pulse"/>`:'');
}
function definitions(){
  return `<defs>${ink.map((c,i)=>`<marker id="tip${i}" markerWidth="6" markerHeight="6" viewBox="0 0 10 10" refX="9" refY="5" orient="auto"><path d="M0 0L10 5L0 10Z" fill="${c}"/></marker>`).join('')}</defs>`;
}
const cell=(x,y,w,h,value,cls,attrs,tip)=>{
  const label=String(value);
  return interactive(box(x+1.75,y-h/2,w-3.5,h,5,'tile')+text(x+w/2,y+5,label,'digit'+(label.length>2?' small':'')),
    attrs,tip,'element '+cls);
};

export {ink,text,box,interactive,line,wire,definitions,cell};
