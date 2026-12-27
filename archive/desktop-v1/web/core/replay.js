// Portable data boundary. The runtime consumes data only, never uploaded HTML or JS.
export const FORMAT='ascendc.replay/1';
export const MAX_FILE=1024*1024;
const idPattern=/^[a-zA-Z0-9_.:-]{1,96}$/;
const own=(obj,k)=>Object.hasOwn(obj,k);
function requireValue(condition,why) {
  if(!condition) throw new Error(why);
}
function id(value,field) {
  requireValue(typeof value==='string'&&idPattern.test(value),'无效标识符 · '+field);
}
function text(value,field,max=300) {
  requireValue(typeof value==='string'&&value.trim()&&value.length<=max,'缺失或过长 · '+field);
}
function list(value,max,field,min=0) {
  requireValue(Array.isArray(value)&&value.length>=min&&value.length<=max,'不符合长度限制 · '+field);
}
function scalar(v,field,max=100) {
  requireValue(Number.isFinite(v)||typeof v==='string'&&v.length<=max,'不支持的数值 · '+field);
}
function tensor(t) {
  text(t?.label,'tensor.label',60);
  text(t?.space,'tensor.space',60);
  if(t.valueId!==undefined) id(t.valueId,'tensor.valueId');
  list(t.values,8,'tensor.values',1);
  for(const row of t.values) {
    list(row,12,'tensor.row',1);
    requireValue(row.length===t.values[0].length,'矩阵各行宽度应一致');
    row.forEach(v=>scalar(v,'tensor.value',20));
  }
}
export function validateEvents(steps,sources) {
  list(steps,192,'events',1);
  const seen=new Set(),anchors=new Set(),ancestors=new Map(),writers=new Map();
  for (const e of steps) {
    id(e?.id,'event.id');
    requireValue(!seen.has(e.id),'重复事件 · '+e.id);
    for(const k of ['layer','unit','phase','title','body']) text(e[k],k,k==='body'?800:k==='title'?100:48);
    if(e.anchor!==undefined) {
      text(e.anchor,'anchor',120);
      requireValue(!anchors.has(e.anchor),'同版本出现重复 anchor · '+e.anchor);
      anchors.add(e.anchor);
    }
    if(e.core!=null) requireValue(Number.isInteger(e.core)&&e.core>=0&&e.core<=65535,'无效 core');
    list(e.facts,8,'facts');
    for(const pair of e.facts) {
      list(pair,2,'fact',2); text(pair[0],'fact.label',50); scalar(pair[1],'fact.value',200);
    }
    list(e.refs,8,'refs');
    for(const ref of e.refs) {
      id(ref,'ref');
      requireValue(own(sources,ref),'找不到源码引用 · '+ref);
    }
    list(e.deps,64,'deps');
    const reachable=new Set();
    for(const dep of e.deps) {
      id(dep,'dep');
      requireValue(seen.has(dep),'依赖必须在当前事件之前 · '+dep);
      reachable.add(dep);
      for(const prior of ancestors.get(dep)) reachable.add(prior);
    }
    ancestors.set(e.id,reachable);
    for(const side of ['reads','writes']) {
      list(e[side],4,side);
      e[side].forEach(tensor);
    }
    for(const {valueId:key} of e.reads) {
      if(key) requireValue(reachable.has(writers.get(key)), '读取的值没有可追溯的生产者 · '+key);
    }
    for(const {valueId:key} of e.writes) {
      if(!key) continue;
      requireValue(!writers.has(key), '同一个逻辑值有多个生产者 · '+key);
      writers.set(key,e.id);
    }
    seen.add(e.id);
  }
  return steps;
}
// valueId names one logical version of a slice, independent of physical buffer reuse.
export function relatedSteps(steps,side,valueId) {
  if (!valueId) return [];
  const field=side==='reads'?'writes':'reads';
  return steps.flatMap((step,i)=>step[field].some(t=>t.valueId===valueId)?[i]:[]);
}
export function validateDocument(doc) {
  requireValue(doc?.schema===FORMAT,'需要 '+FORMAT+' 格式');
  text(doc.name,'算子名',60); text(doc.target,'平台',48); text(doc.tag,'标签',36);
  text(doc.summary,'摘要',300);
  requireValue(doc.sources&&typeof doc.sources==='object'&&!Array.isArray(doc.sources),'缺少 sources 对象');
  const sources=Object.entries(doc.sources);
  list(sources,256,'sources');
  for(const [key,ref] of sources) {
    id(key,'sources');
    text(ref?.file,'file',180);
    requireValue(Number.isSafeInteger(ref.start)&&ref.start>0,'引用行号应从 1 开始');
    list(ref.lines,60,'lines',1);
    ref.lines.forEach(line=>requireValue(typeof line==='string'&&line.length<=800&&!/[\r\n]/.test(line),'请将代码按行拆开'));
  }
  list(doc.versions,8,'versions',1);
  const seen=new Set();
  for(const v of doc.versions) {
    id(v?.id,'version.id'); text(v.name,'version.name',72); text(v.description,'version.description',500);
    requireValue(!seen.has(v.id),'重复版本名 · '+v.id);
    seen.add(v.id);
    validateEvents(v.events,doc.sources);
  }
  return doc;
}
// An anchor is a semantic coordinate, unrelated to an event ordinal or source line.
export function byAnchor(steps,anchor) {
  return anchor==null?-1:steps.findIndex(e=>e.anchor===anchor);
}
export function chapters(steps) {
  const groups=[];
  steps.forEach((step,i)=>{
    if(groups.at(-1)?.name!==step.phase||groups.at(-1)?.layer!==step.layer)
      groups.push({name:step.phase,layer:step.layer,first:i,length:0});
    groups.at(-1).length++;
  });
  return groups;
}
export function jumpIndex(steps,anchor,defaults=[]) {
  for (const key of [anchor,...defaults]) {
    const i=byAnchor(steps,key);
    if (i!==-1) return i;
  }
  return 0;
}
