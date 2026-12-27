import {examples,strategies,broadcastable} from './inputs.js';
import {decode,derive,encode,loadExample,setPath} from './state.js';
import {requirements} from './policy.js';
import {toDocument} from './portable.js';
import {excerpts} from './lines.js';
import {editor,edited,help,rowWarning} from './modals.js';
import {hostForm,plans,readConfig,hostCases} from './host.js';
import {compare} from './compare.js';
import {detail} from './detail.js';
import {toolbar} from './toolbar.js';
import {flow,legend} from './flow.js';
import {icon,esc} from '../../ui/shared.js';

function click(d,api) {
  const {s,m,steps,current,open,close,rebuild,seek,notify,paint,go}=api;
  if (d.action==='merge') return seek(steps.findIndex(e=>e.anchor==='merge'));
  if (d.action==='edit') return open(editor(m.input,s),'edit-modal');
  if (d.action==='swap-example') {
    close(); loadExample(s,'broadcast'); s.original=false; return rebuild();
  }
  if (d.action==='why') {
    s.host=m.config.spec;
    return go('routes');
  }
  if (d.path) {
    if (d.path==='row'&&!broadcastable(m.input)) return open(rowWarning());
    if (d.path===m.config.path) return;
    const msg=setPath(s,d.path);
    rebuild(current.anchor);
    return notify(msg||`Host → ${strategies[d.path].short}`);
  }
  if (d.focus) {
    s.focus=d.focus.split(',').map(Number);
    return rebuild();
  }
  if (d.input) {
    const [i,c]=d.input.split(',').map(Number);
    s.focus=[m.input.index[i][c],c];
    return rebuild('input:'+i);
  }
  if (d.core) {
    const core=Number(d.core);
    const first=steps.findIndex(e=>e.core===core&&e.anchor?.startsWith('input:'));
    return seek(first<0?steps.findIndex(e=>e.core===core):first);
  }
  if (d.version||d.inspect) {
    if (d.version) s.original=d.version==='original';
    s.page='trace';
    rebuild(d.row||d.inspect?'input:'+(d.row??d.inspect):undefined);
    return api.reveal();
  }
  if (d.case) {
    s.host=d.case==='current'?m.config.spec:requirements(...hostCases[d.case].map((v,i)=>i===6?v*1024:v));
    return paint();
  }
}
function change(t,{s,m,current,rebuild,notify}) {
  if (t.id==='sample'&&t.value!=='custom') {
    loadExample(s,t.value);
    if(t.value==='broadcast'||t.value==='dense') s.original=false;
    return rebuild();
  }
  if (['width','compact','self'].includes(t.id)) {
    const old=m.config.path;
    if(t.id==='width') s.width=Number(t.value);
    if(t.id==='compact') s.compact=t.checked;
    if(t.id==='self') s.includeSelf=t.checked;
    const next=rebuild(current.anchor).config.path;
    if(next!==old) notify(`Host 重新选路 → ${strategies[next].short}`);
  }
}
function submit(form,{s,m,close,rebuild}) {
  if(form.id==='editor') {
    try {
      const compact=s.page==='compare'?s.compact:m.config.compact;
      s.custom=edited(form,compact);
      s.compact=compact;
      close();
      rebuild();
    } catch(error) { form.querySelector('#form-error').textContent=error.message; }
  }
  if(form.id==='planner') {
    const target=document.getElementById('plans');
    try {
      s.host=readConfig(form);
      target.innerHTML=plans(s.host);
    } catch(error) { target.innerHTML=`<p role="alert" class="panel danger">${esc(error.message)}</p>`; }
  }
}
function actions(m,s) {
  const names=Object.entries(examples).map(([k,v])=>`<option value="${k}" ${!s.custom&&k===s.sample?'selected':''}>${v.label}</option>`).join('');
  return `<div class="pick">
      ${icon('database')}<select id="sample" aria-label="输入样例">${names}${s.custom?'<option value="custom" selected>自定义输入</option>':''}</select>${icon('down')}
    </div><button class="bordered" data-action="edit">${icon('edit')}编辑输入</button>`;
}
export const scatter={
  id:'scatter-reduce',name:'ScatterReduce',target:'Ascend A2',tag:'amax',
  help, sources:excerpts, views:{out:'输出',self:'self',hits:'命中数'},routesLabel:'Host 选路',
  decode:hash=>decode(hash,requirements), encode, toDocument,
  derive(s,anchor) {s.host=null;return derive(s,anchor);},
  click,change,submit,actions,
  summary(m,s) {
    return s.page==='routes'?'op_host → TilingData → op_kernel  ·  ascend910b':
      `dim = 0   /   FP32   /   src [8, ${s.width}]   →   out [4, ${s.width}]${s.width>4?'   ·   显示 0–3 列，按 4 列循环展开':''}`;
  },
  toolbar(m,s) {
    return toolbar(m,s)+(s.page==='trace'?`<button class="host-key" data-action="why" title="查看当前参数的 Host 决策">Key ${m.layout.key} ${icon('right',13)}</button>`:'');
  },
  focus:m=>`out[${m.r}, ${m.c}]`,
  draw:(m,e,s)=>flow(m,e,s.mode),
  legend,detail:(m,s)=>detail(m,s.detail),compare:(m,s)=>compare(m.input,s),
  routes:(m,s)=>hostForm(s.host??m.config.spec)
};
