import {icon,esc,segments} from '../ui/shared.js';
import {dependencies,depLegend} from '../ui/dependencies.js';
import {tensorView} from '../ui/tensors.js';
import {modeTools,inspector,transport,stepList,codeBlock} from '../ui/playback.js';
import {shell,sources} from '../ui/modals.js';
import {defaultId,library,local,resolve} from './catalog.js';
import {validateEvents,validateDocument,MAX_FILE} from '../core/replay.js';

const $=id=>document.getElementById(id);
const modal=$('modal');
let op,s,m,steps,timer,toastTimer,revision=0;
const current=()=>steps[s.step];
function notify(message) {
  if (!message) return;
  clearTimeout(toastTimer);
  $('toast').textContent=message;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3200);
}
function stop() {
  clearTimeout(timer);
  if (s?.playing) {
    s.playing=false;
    updateTransport();
  }
}
function updateTransport() {
  $('transport').innerHTML=transport(steps,s);
  $('canvas').classList.toggle('playing',s.playing);
}
function showStep(keepRange=false) {
  const e=current();
  const graph=s.diagram==='deps',snapshot=s.diagram==='snap';
  $('canvas').innerHTML=graph?dependencies(steps,s.step):snapshot?tensorView(e,steps):op.draw(m,e,s);
  $('legend').innerHTML=graph?depLegend(steps,s.step):snapshot?
    '<span>'+esc(e.layer)+' / '+esc(e.phase)+'</span><span>所选位置的逻辑快照 · 非芯片转储</span>':op.legend(m,s);
  for(const b of $('detail').querySelectorAll('[data-dep]')) {
    if(b.parentElement.classList.contains('dependency'))
      b.parentElement.classList.toggle('is-current',Number(b.dataset.dep)===s.step);
  }
  if(graph) {
    const area=$('canvas').firstElementChild;
    const selected=area.querySelector('.dep-event.selected');
    const rect=selected.getBoundingClientRect(),outer=area.getBoundingClientRect();
    if (rect.left<outer.left||rect.right>outer.right) area.scrollLeft+=rect.left-outer.left-outer.width/2;
    if (rect.top<outer.top||rect.bottom>outer.bottom) area.scrollTop+=rect.top-outer.top-outer.height/2;
  }
  $('inspector').innerHTML=inspector(op.sources,e,s.step,steps.length);
  if (keepRange) {
    // Keep the captured range element during a drag.
    const fragment=document.createElement('template');
    fragment.innerHTML=transport(steps,s);
    $('transport').querySelector('.chapters').replaceWith(fragment.content.querySelector('.chapters'));
    $('transport').querySelector('.index').textContent=fragment.content.querySelector('.index').textContent;
    for (const key of ['prev','next']) {
      const sel=`[data-action="${key}"]`;
      $('transport').querySelector(sel).disabled=fragment.content.querySelector(sel).disabled;
    }
    $('seek').setAttribute('aria-valuetext',`第 ${s.step+1} 步，${e.title}`);
  } else updateTransport();
}
function paint() {
  const page=s.page, trace=page==='trace', host=page==='routes';
  document.querySelectorAll('[data-page]').forEach(b=>{
    if (b.dataset.page===page) b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  });
  for(const el of document.querySelectorAll('.view')) el.hidden=el.id!==page;
  $('toolbar').hidden=host;
  document.querySelector('.actions').hidden=host;
  document.body.classList.toggle('wide',s.expanded&&trace);
  $('op-name').textContent=op.name;
  $('op-tag').textContent=op.tag;
  $('op-target').textContent=op.target;
  $('route-name').textContent=op.routesLabel;
  document.title=op.name+' · '+op.target+' | Foolish AscendC';
  $('summary').textContent=op.summary(m,s);
  $('op-actions').innerHTML=op.actions(m,s);
  if (host) {
    $('routes').innerHTML=op.routes(m,s);
    return;
  }
  $('toolbar').innerHTML=op.toolbar(m,s);
  if(!trace) {
    $('compare').innerHTML=op.compare(m,s);
    return;
  }
  $('focus').textContent=op.focus(m,s);
  const tabs=op.views?{flow:'数据流',snap:'读写快照',deps:'依赖图'}:{flow:'读写快照',deps:'依赖图'};
  $('view-tabs').innerHTML=segments(tabs,s.diagram,'diagram','数据视图');
  $('mode').innerHTML=modeTools(s.mode,s.expanded,s.diagram==='flow'?op.views:null);
  $('detail').innerHTML=op.detail(m,s);
  showStep();
}
function rebuild(anchor) {
  stop();
  ({m,steps}=op.derive(s,anchor));
  validateEvents(steps,op.sources);
  paint();
  return m;
}
function fail(err) {
  $('problem').textContent='无法载入 · '+err.message;
  $('problem').hidden=false;
}
function activate(adapter,hash='') {
  stop();
  const data=adapter.decode(hash);
  validateEvents(data.steps,adapter.sources);
  op=adapter;
  ({s,m,steps}=data);
  const view=new URLSearchParams(hash.replace(/^#/,'')).get('diagram');
  s.diagram=view==='deps'||(op.views&&view==='snap')?view:'flow';
  modal.close();
  $('problem').hidden=true;
  paint();
}
async function restore(hash) {
  const id=new URLSearchParams(hash.replace(/^#/,'')).get('op')||defaultId;
  const request=++revision;
  try {
    const adapter=await resolve(id);
    if(request===revision) activate(adapter,hash);
  } catch(error) {
    if(request!==revision) return;
    activate(await resolve(defaultId));
    notify('已恢复默认算子 · '+error.message);
  }
}
function seek(i,drag=false) {
  if (s.playing) stop();
  s.step=Math.min(steps.length-1,Math.max(0,i));
  showStep(drag);
}
function schedule() {
  clearTimeout(timer);
  timer=setTimeout(()=>{
    if(!s.playing) return;
    s.step++;
    if (s.step>=steps.length-1) s.playing=false;
    showStep();
    if(s.playing) schedule();
  },2200/s.speed);
}
function play() {
  if (s.playing) return stop();
  if (s.step===steps.length-1) s.step=0;
  s.playing=true;
  showStep();
  schedule();
}
function open(html,size='') {
  stop();
  modal.className=size;
  modal.innerHTML=html;
  if (!modal.open) modal.showModal();
  modal.scrollTop=0;
}
function changePage(page) {
  stop();
  s.page=page;
  paint();
  window.scrollTo(0,0);
}
function download() {
  stop();
  const doc=validateDocument(op.toDocument(m,s));
  const file=new Blob([JSON.stringify(doc,null,2)],{type:'application/json'});
  const payload=file.size>MAX_FILE?new Blob([JSON.stringify(doc)],{type:'application/json'}):file;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(payload);
  a.download=op.id+'.replay.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function api() {
  return {s,m,steps,current:current(),open,close:()=>modal.close(),rebuild,seek,notify,paint,go:changePage,
    reveal:()=>window.scrollTo(0,0)};
}
async function share() {
  stop();
  const url=new URL(location.href);
  if(op.id==='local') return notify('本地文件只存在于此标签页，请导出回放文件分享。');
  const params=new URLSearchParams(op.encode(s));
  params.set('op',op.id);
  params.set('diagram',s.diagram);
  url.hash=params.toString();
  try {
    await navigator.clipboard.writeText(url.href);
    notify(s.custom?'链接已复制，包含当前自定义输入':'已复制当前视图链接');
  } catch {
    open(shell('复制当前视图链接',`<p>链接包含当前视图和输入数据。</p><textarea id="share-value" readonly>${esc(url.href)}</textarea>`));
    $('share-value').select();
  }
}
function action(name) {
  switch(name) {
    case 'play': return play();
    case 'prev': return seek(s.step-1);
    case 'next': return seek(s.step+1);
    case 'begin': stop(); s.step=0; return play();
    case 'library': return open(library(op.id));
    case 'import': return $('open-doc').click();
    case 'export': return download();
    case 'steps': return open(shell('执行步骤',stepList(steps,s.step)));
    case 'expand': s.expanded=!s.expanded; return paint();
    case 'help': return open(op.help());
    case 'code': return open(sources(op.sources,current()),'code-modal');
    case 'dismiss': return modal.close();
    case 'reset':
      history.replaceState(null,'',location.pathname+(op.id===defaultId||op.id==='local'?'':'#op='+op.id));
      return activate(op);
    case 'share': return share();
    default: return op.click({action:name},api());
  }
}
function click(b) {
  const d=b.dataset;
  if(d.load) {
    const hash=d.load===defaultId||d.load==='local'?'':'#op='+d.load;
    history.replaceState(null,'',location.pathname+hash);
    return restore('#op='+d.load).catch(fail);
  }
  if (d.action) return action(d.action);
  if (d.page) return changePage(d.page);
  if (d.diagram) { s.diagram=d.diagram; return paint(); }
  if (d.mode) { s.mode=d.mode; return paint(); }
  if (d.detail) { s.detail=d.detail; $('detail').innerHTML=op.detail(m,s); return; }
  if (d.step) return seek(Number(d.step));
  if (d.jump) {modal.close();return seek(Number(d.jump));}
  if (d.ref) return open(shell('源码依据',codeBlock(op.sources,d.ref)),'code-modal');
  stop();
  return op.click(d,api());
}
document.addEventListener('click',e=>{
  if(e.target===modal) {
    const r=modal.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) modal.close();
    return;
  }
  const b=e.target.closest('button, [role="button"]');
  if (op&&b&&!b.disabled) click(b);
});
document.addEventListener('change',e=>{
  const t=e.target;
  if(t.id==='open-doc') {
    const f=t.files[0];
    t.value='';
    if(!f) return;
    const request=++revision;
    local(f).then(adapter=>{
      if (request!==revision) return;
      activate(adapter);
      history.replaceState(null,'',location.pathname);
      notify('已在本页打开 '+op.name);
    }).catch(err=>{
      if($('import-error')&&modal.open) $('import-error').textContent=err.message;
      else notify(err.message);
    });
    return;
  }
  if(t.id==='speed') {
    s.speed=Number(t.value);
    if(s.playing) schedule();
    return;
  }
  op.change?.(t,api());
});
document.addEventListener('input',e=>{
  if(e.target.id==='seek') {
    const v=Number(e.target.value);
    if(s.playing) {
      clearTimeout(timer);
      s.playing=false;
      $('play').innerHTML=icon('play',16);
      $('play').setAttribute('aria-label','播放');
      $('canvas').classList.remove('playing');
    }
    seek(v,true);
  }
});
document.addEventListener('submit',e=>{
  e.preventDefault();
  op.submit?.(e.target,api());
});
document.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||modal.open) return;
  if (e.target.matches('select, input, textarea')) return;
  if (op&&e.target.matches('[role="button"]')&&['Enter',' '].includes(e.key)) {
    e.preventDefault(); click(e.target); return;
  }
  if(!s||s.page!=='trace') return;
  if(e.key===' ' && !e.target.closest('button, a')) {e.preventDefault();play();}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
    e.preventDefault();seek(s.step+(e.key==='ArrowLeft'?-1:1));
  }
});
document.addEventListener('visibilitychange',()=>{if (document.hidden) stop();});
window.addEventListener('hashchange',()=>restore(location.hash).catch(fail));
for(const item of document.querySelectorAll('[data-icon]')) item.outerHTML=icon(item.dataset.icon);
$('problem').hidden=true;
restore(location.hash).catch(fail);
