import {examples,configure,broadcastable,gridText,parseGrid,N,R,C} from './inputs.js';
import {run,project} from './model.js';
import {asEvents} from './portable.js';
import {jumpIndex} from '../../core/replay.js';

export const inputOf=s=>s.custom??examples[s.sample];
export function initialState() {
  const s={page:'trace',original:false,includeSelf:false,expanded:false,
    playing:false,speed:1,mode:'out',detail:'map',step:0,host:null};
  loadExample(s,'collision');
  return s;
}
export function loadExample(s,key) {
  const sample=examples[key];
  Object.assign(s,{custom:null, sample:key, width:sample.width??512,
    compact:!!sample.compact,focus:[...sample.focus],mode:'out'});
}
export function setPath(s,key) {
  const before=s.width;
  s.original=key==='original';
  if (key==='atomic'&&s.width===7) s.width=512;
  if (key==='row'||key==='owner') {
    s.width=7;
    s.compact=key==='row';
  }
  if (before!==s.width) return `已调整为 ${s.width} 列，Host 重新选路`;
  if (s.original&&s.compact) return '原始版使用展开后的二维索引';
  return '';
}
export function derive(s,anchor) {
  const input=inputOf(s);
  const config=configure(input,s);
  const model=project(run(input,config),s.focus);
  const steps=asEvents(model);
  s.step=jumpIndex(steps,anchor,['merge','input:5','filter','resolve','write']);
  return {m:model,steps};
}
const pick=(value,list,fallback)=>list.includes(value)?value:fallback;
export function encode(s) {
  const q=new URLSearchParams({view:s.page,sample:s.sample,version:s.original?'v1':'v2',
    width:s.width,compact:Number(s.compact),self:Number(s.includeSelf),target:s.focus.join(','),
    step:s.step,mode:s.mode,detail:s.detail});
  if (s.custom) {
    for (const name of ['src','index','self']) q.set('grid-'+name,gridText(s.custom[name]));
  }
  if(s.page==='routes'&&s.host) {
    const {n,e,c,dtype,compact,aiv,ub}=s.host;
    q.set('host',[n,e,c,dtype,+compact,aiv,ub].join(','));
  }
  return q.toString();
}
export function decode(hash,requirements) {
  if (hash.length>6000) throw new Error('链接参数过长');
  const s=initialState(),q=new URLSearchParams(hash.replace(/^#/,''));
  if(q.has('sample')&&Object.hasOwn(examples,q.get('sample'))) loadExample(s,q.get('sample'));
  if(q.has('grid-src')) {
    s.custom={src:parseGrid(q.get('grid-src'),N),index:parseGrid(q.get('grid-index'),N,true),self:parseGrid(q.get('grid-self'),R)};
  }
  if (q.has('width')) s.width=pick(Number(q.get('width')),[4,7,512],s.width);
  if (q.has('compact')) s.compact=q.get('compact')==='1'&&broadcastable(inputOf(s));
  s.includeSelf=q.get('self')==='1';
  s.original=q.get('version')==='v1';
  s.page=pick(q.get('view'),['trace','compare','routes'],'trace');
  s.detail=pick(q.get('detail'),['map','sync','values'],'map');
  s.mode=pick(q.get('mode'),['self','hits','out'],'out');
  const rc=q.get('target')?.split(',').map(Number);
  if (rc?.length===2 && rc.every((v,i)=>Number.isInteger(v)&&v>=0&&v<(i?C:R))) s.focus=rc;
  if(q.has('host')) {
    const [n,e,c,dtype,compact,aiv,ub]=q.get('host').split(',');
    s.host=requirements(+n,+e,+c,dtype,compact==='1',+aiv,+ub);
  }
  const d=derive(s);
  if(q.has('step')) {
    const i=Number(q.get('step'));
    if (Number.isInteger(i)&&i>=0&&i<d.steps.length) s.step=i;
  }
  return {s,...d};
}
