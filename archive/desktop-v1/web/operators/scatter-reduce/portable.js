import {FORMAT,validateDocument} from '../../core/replay.js';
import {num,strategies,configure,range} from './inputs.js';
import {run,project,INT_MAX} from './model.js';
import {eventsFor} from './trace.js';
import {excerpts} from './lines.js';

const tensor=(label,space,values)=>({label,space,values:[values.map(x=>typeof x==='string'?x:num(x))]});
const zero=z=>z===INT_MAX?'INT_MAX':z;
function snapshots(m,e,layer) {
  const {width,compact,plan,path}=m.config;
  const {anchor:k,rows}=e;
  const reads=[],writes=[];
  const put=(label,space,...data)=>writes.push(tensor(label,space,data));
  const get=(label,space,...data)=>reads.push(tensor(label,space,data));
  if (layer==='Host') {
    if(k==='shape') {
      get('src.shape','Host',8,width);
      get('index.shape','Host',...(compact?[8]:[8,width]));
      get('self.shape','Host',4,width);
      put('out.shape','Host',4,width);
    } else if(k==='plan') {
      get('输入 / 输出元素','Host',plan.input,plan.output);
      get('AIV / UB (KiB)','平台假设',m.config.spec.aiv,m.config.spec.ub/1024);
      put('blockDim / chunk / tile','分块方案',plan.cores,plan.chunk,plan.tile);
    } else {
      get('blockDim / chunk / tile','Host',plan.cores,plan.chunk,plan.tile);
      put('Key / blockDim','Kernel',plan.key,plan.cores);
      put('用户工作区 (B)','GM',plan.userWorkspace);
    }
  } else if (k==='assign') {
    get('Key / blockDim','Host',plan.key,plan.cores);
    for (const t of m.tasks) put(`Core ${t.core} · 起点 / 右开端点`,path==='row'?'行':'元素',t.start,t.end);
  } else if (k==='init') {
    if(path==='atomic') put('partial / state / zero','各核 UB',-Infinity,0,'INT_MAX');
    else {
      get('self','GM',m.self);
      put('初始值 / 已见','核内',m.self,Number(m.config.includeSelf));
    }
  } else if(k==='merge') {
    const locals=m.cell.locals,g=m.cell.global;
    get('partial','各核',...locals.map(p=>p.partial));
    get('state','各核',...locals.map(p=>p.state));
    get('zero','各核',...locals.map(p=>zero(p.zero)));
    put('已合并的三项','GM',g.partial===0?'±0':g.partial,g.state,zero(g.zero));
  } else if (k?.startsWith('atomic')) {
    const l=m.cell.locals[e.core];
    if(k.startsWith('atomicMax')) {
      get('取 partial / state','UB',l.partial,l.state,zero(l.zero));
      put('原子操作','GM','max','max');
    } else {
      get('取 zero（第 3 项）','UB',l.partial,l.state,zero(l.zero));
      put('原子操作','GM','min');
    }
  } else if (k==='write') {
    get('当前输出值','UB',m.out);
    put(`out[${m.r}, ${m.c}]`,'GM',m.out);
  } else if (k==='resolve') {
    if(path==='atomic') {
      const g=m.cell.global;
      get('partial / state / zero','GM',g.partial===0?'±0':g.partial,g.state,zero(g.zero));
      get('self','GM',m.self);
      put('恢复后的值','UB',m.cell.source);
    } else {
      get('result','Scalar',m.out);
      put('output','UB',m.out);
    }
  } else if(k==='self') {
    get('src 归约值','UB',m.cell.source);
    get('self','UB',m.self);
    put('最终值','UB',m.out);
  } else if (k?.startsWith('input:')) {
    const i=rows[0],h=m.cell.hits.find(hit=>hit.i===i);
    get('目标行 / 当前行',path==='original'?'GM':'UB',m.input.index[i][m.c],m.r);
    if(e.miss) put('保持 result','Scalar',e.slots[0]);
    else if(path==='row') {
      get('输入行 · 前 4 列','UB',...m.input.src[i]);
      get('累加行 · 前 4 列','UB',...h.previous);
      put('写入掩码 · 前 4 列','Vector',...h.mask);
      put('更新结果 · 前 4 列','UB',...h.next);
    } else if(path==='atomic') {
      get('当前值','UB',h.value);
      get('partial / state / zero','UB',h.before.partial,h.before.state,zero(h.before.zero));
      put('partial / state / zero','UB',h.after.partial,h.after.state,zero(h.after.zero));
    } else {
      get('当前值 / 累加值','核内',h.value,h.before);
      put('更新结果 / 已见','核内',h.after,1);
    }
  } else if (k?.startsWith('tile:')) {
    get('代表列 index','GM',...rows.map(i=>m.input.index[i][m.c]));
    get('代表列 src','GM',...rows.map(i=>m.input.src[i][m.c]));
    const relevant=m.contributors.filter(i=>rows.includes(i));
    put('当前坐标命中行','逻辑匹配',...(relevant.length?relevant:['∅']));
  } else if(k==='filter' || e.refs.includes('gFilter') || e.refs.includes('rIndex')) {
    const t=m.cell.task;
    get('目标行号 · 代表列','UB',...range(8).map(i=>m.input.index[i][m.c]));
    if(path==='row') put('行组接收位置','UB',...t.accepted);
    else if(k==='filter') put('本块候选 / 接收 / 本坐标命中','核内',t.candidates.length,t.accepted.length,m.contributors.length);
    else put('候选位置数','UB',t.candidates.length);
  } else if(e.refs.includes('rLoad')) {
    const values=m.input.src[rows[0]];
    get('src · 前 4 列','GM',...values);
    put('value · 前 4 列','UB',...values);
  } else if(e.refs.includes('gTile')) {
    get('index / src 数量','GM',plan.input,plan.input);
    put('index / src 数量','UB',plan.input,plan.input);
  } else if(e.barrier) {
    get('全部初始化完成','各核',...m.tasks.map(t=>'Core '+t.core));
    put('下一阶段','Kernel','ReduceLocal');
  }
  // Track logical versions, never equate two values just because they share an address.
  if(k==='plan') writes[0].valueId='plan';
  if(k==='key') {
    reads[0].valueId='plan';
    writes[0].valueId='launch';
  }
  if(k==='assign') reads[0].valueId='launch';
  if(path==='atomic') {
    const local=m.cell.hits.filter(h=>h.core===e.core);
    const prior=h=>h?'partial.'+h.i:'init';
    if(k==='init') writes[0].valueId='init';
    if(k?.startsWith('input:')) {
      const pos=local.findIndex(h=>h.i===rows[0]);
      reads.at(-1).valueId=prior(local[pos-1]);
      writes[0].valueId=prior(local[pos]);
    }
    if(k?.startsWith('atomic')) reads[0].valueId=prior(local.at(-1));
    if(k==='merge') writes[0].valueId='merged';
    if(k==='resolve') reads[0].valueId='merged';
    if(k==='self') {
      reads[0].valueId='resolved';
      writes[0].valueId='withSelf';
    }
  }
  if(k==='resolve') writes[0].valueId='resolved';
  if(k==='write' && (path==='atomic'||path==='original')) {
    reads[0].valueId=path==='atomic'&&m.config.includeSelf&&m.cell.global.state!==0?'withSelf':'resolved';
  }
  if(path==='row' && e.refs[0]==='rLoad') writes[0].valueId='row.'+rows[0];
  if(path==='row' && k?.startsWith('input:')) reads[1].valueId='row.'+rows[0];
  return {reads,writes};
}

// Playback is one topological traversal. Atomic writes follow each core's local
// reduction independently; only the second SyncAll joins the per-core chains.
export function asEvents(m) {
  let previous=null,fork=null;
  const tails=new Map();
  return eventsFor(m).map((e,i)=>{
    const id='e'+i,layer=e.phase==='Host'?'Host':'Kernel';
    let deps=previous?[previous]:[];
    if(e.barrier) {
      if(fork) {
        deps=[...tails.values()];
        fork=null;
      } else fork=id;
    } else if(fork && e.core!=null) {
      deps=[tails.get(e.core)??fork];
      tails.set(e.core,id);
    }
    previous=id;
    return {...e,id,layer,deps,...snapshots(m,e,layer)};
  });
}
export function toDocument(m,s) {
  const keys=new Set();
  const versions=[true,false].map(original=>{
    const view=project(run(m.input,configure(m.input,{...s,original})),s.focus);
    const {path,includeSelf,compact}=view.config;
    const st=strategies[path];
    const events=asEvents(view).map(({id,layer,anchor,unit,phase,core,title,body,facts,refs,reads,writes,deps})=>{
      refs.forEach(key=>keys.add(key));
      return {id,layer,anchor,unit,phase,core,title,body,facts,refs,reads,writes,deps};
    });
    return {id:path,name:original?'原始版 · ReduceOne':'优化版 · '+st.name,
      description:`${st.note} · include_self=${includeSelf} · ${compact?'一维':'二维'} index`,events};
  });
  return validateDocument({schema:FORMAT,name:'ScatterReduce',target:'Ascend A2',tag:'amax',
    summary:`out[${m.r}, ${m.c}] · FP32 · src [8, ${s.width}] · 2 AIV / 192 KiB · 单坐标推演快照`,
    sources:Object.fromEntries([...keys].map(key=>[key,excerpts[key]])),versions});
}
