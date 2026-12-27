import {text,box,interactive,line} from './diagram.js';
import {icon,esc} from './shared.js';

// Layout comes from the dependency graph, never durations or the playback index.
// Independent events in a lane get separate columns only to avoid overlap.
export function positionEvents(events) {
  const lanes=[],byId=new Map(),occupied=new Set();
  const nodes=events.map((e,i)=>{
    let lane=lanes.findIndex(l=>l.layer===e.layer&&l.core===(e.core??null));
    if(lane<0) lane=lanes.push({layer:e.layer,core:e.core??null})-1;
    const parents=e.deps.map(id=>byId.get(id));
    let col=Math.max(0,...parents.map(n=>n.col+1));
    while(occupied.has(`${lane}/${col}`)) col++;
    occupied.add(`${lane}/${col}`);
    const n={e,i,parents,lane,col};
    byId.set(e.id,n);
    return n;
  });
  const cols=1+Math.max(...nodes.map(n=>n.col));
  const height=Math.max(346,lanes.length*76+44),width=Math.max(960,116+54*cols);
  const dx=(width-116)/cols,dy=(height-44)/lanes.length;
  for(const n of nodes) {
    n.x=108+(n.col+.5)*dx;
    n.y=30+(n.lane+.5)*dy;
  }
  return {lanes,nodes,width,height,dx,dy};
}
const short=(s,n)=>s.length<=n?s:s.slice(0,n-1)+'…';
export function dependencies(steps,step) {
  const {lanes,nodes,width,height,dx,dy}=positionEvents(steps);
  const focus=nodes[step], parents=new Set(focus.parents);
  const children=new Set(nodes.filter(n=>n.parents.includes(focus)));
  const defs=`<defs><marker id="arrow-dep" markerWidth="5" markerHeight="5" viewBox="0 0 10 10" refX="9" refY="5" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#8c9bb5"/></marker></defs>`;
  const bands=lanes.map(({layer,core},i)=>{
    const y=30+i*dy;
    return `<g><title>${esc(layer)}${core==null?'':' / Core '+core}</title>${box(4,y,width-8,dy-4,7,'dep-lane')}
      ${text(54,y+dy/2+(core==null?3:-6),short(layer,10),'lane-name')}
      ${core==null?'':text(54,y+dy/2+13,'Core '+core,'lane-core')}
      <path d="M100 ${y+9}v${dy-22}" stroke="#dce3ef"/></g>`;
  }).join('');
  const edges=nodes.map(n=>n.parents.map(p=>{
    const d=line(p.x+16,p.y,n.x-18,n.y);
    return `<path d="${d}" marker-end="url(#arrow-dep)" class="edge ${p===focus||n===focus?'selected':''}"/>`;
  }).join('')).join('');
  const items=nodes.map(n=>{
    const {x,y,e,i}=n;
    const name=e.unit==='AtomicMax'?'A.Max':e.unit==='AtomicMin'?'A.Min':short(e.unit,Math.max(5,Math.min(11,Math.floor(dx/8))));
    const desc=`步骤 ${i+1} · ${e.title} / ${e.unit}`;
    const cls=n===focus?'selected':parents.has(n)?'prior':children.has(n)?'following':'';
    const shape=`<circle cx="${x}" cy="${y}" r="15.5"/>`+text(x,y+4.5,i+1,'seq')+text(x,y+32,name,'unit');
    return interactive(shape,`data-step="${i}" aria-pressed="${n===focus}"`,desc,'dep-event '+cls);
  }).join('');
  return `<div class="dep-scroll"><svg class="dep-chart" viewBox="0 0 ${width} ${height}" style="min-width:${width>960?width*.82:0}px"
    role="group" aria-label="执行依赖关系">${defs}${text(11,19,'事件依赖  →  数字为播放序号，不表示耗时','dep-caption','start')}
    ${bands}${edges}${items}</svg></div>`;
}
export function depLegend(steps,step) {
  const parents=steps[step].deps.map(id=>steps.findIndex(e=>e.id===id)+1);
  return `<div class="inline"><span class="dot-key prior">前置 ${parents.join('、')||'无'}</span><span class="dot-key current">当前 ${step+1}</span><span class="dot-key next">后继</span></div>
    <span class="tip">${icon('pointer',14)}点击节点定位</span>`;
}
