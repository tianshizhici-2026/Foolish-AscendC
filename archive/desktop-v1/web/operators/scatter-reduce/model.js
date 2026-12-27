import { N, C, R, matrix, range } from './inputs.js';

export const STATES = ['Unseen','−∞ only','Finite','+∞','NaN'];
export const INT_MAX = 2147483647;
const replace = (acc,v) => !Number.isNaN(acc) && (Number.isNaN(v) || v>acc);
const newPartial = () => ({partial:-Infinity, state:0, zero:INT_MAX});
const classify = v => Number.isNaN(v) ? 4 : v===Infinity ? 3 : v===-Infinity ? 1 : 2;
export function accumulate(a,v,pos) {
  const state=Math.max(a.state,classify(v));
  const partial=v>a.partial?v:a.partial;
  const zero=v===0?Math.min(a.zero,2*pos+Number(Object.is(v,-0))):a.zero;
  return {partial,state,zero};
}
export function combine(partials) {
  // The order of equal zeros from AtomicMax is not relied upon; Finalize uses zero.
  return {partial:Math.max(...partials.map(p=>p.partial)), state:Math.max(...partials.map(p=>p.state)),
    zero:Math.min(...partials.map(p=>p.zero))};
}
export function finalize({partial,state,zero},self,includeSelf) {
  if (state===0) return self;
  const value = state===4 ? NaN : state===3 ? Infinity : state===1 ? -Infinity
    : partial===0 ? (zero&1 ? -0 : 0) : partial;
  return includeSelf && (Number.isNaN(self) || (!Number.isNaN(value) && self>=value)) ? self : value;
}
function tasksFor({path,plan,width}) {
  const {chunk,cores}=plan;
  const length=path==='atomic'?N*width:path==='row'?R:R*width;
  return range(Math.ceil(length/chunk)).map(id=>{
    const start=id*chunk, end=Math.min(start+chunk,length);
    const first=path==='row'?start:Math.floor(start/width);
    const stop=path==='row'?end:Math.ceil(end/width);
    return {id,core:id%cores,start,end,first,stop};
  });
}
const createCells = (self,includeSelf) => matrix(R,(r,c)=>({
  value:self[r][c], seen:includeSelf, hits:[], scans:[]
}));
function collect(cell,item) {
  const before=cell.value, seen=cell.seen;
  const changed=!seen || replace(before,item.value);
  if (changed) cell.value=item.value;
  cell.seen=true;
  const hit={...item, before, seen, changed, after:cell.value};
  cell.hits.push(hit);
  return hit;
}
function runOriginal({self,src,index},tasks,{width}) {
  const cells=createCells(self,false);
  for (const t of tasks) {
    for (let p=t.start;p<t.end;p++) {
      const r=Math.floor(p/width),c=p%width;
      if (c>=C) continue;
      const cell=cells[r][c];
      cell.task=t;
      for (let i=0;i<N;i++) {
        const target=index[i][c],match=target===r;
        const before=cell.value,seen=cell.seen;
        const hit=match ? collect(cell,{i,core:t.core,value:src[i][c]}) : null;
        cell.scans.push({i, match, target, before, seen, after:cell.value, hit});
      }
    }
  }
  return cells;
}
function runOwner({self,src,index},tasks,{includeSelf,compact,width}) {
  const cells=createCells(self,includeSelf);
  for (const t of tasks) {
    for (let p=t.start;p<t.end;p++) if (p%width<C) cells[Math.floor(p/width)][p%width].task=t;
    t.candidates=[];
    t.accepted=[];
    for (let j=0;j<N*width;j++) {
      const i=Math.floor(j/width),c=j%width;
      const r=index[i][compact?0:c%C];
      if (!compact && (r<t.first||r>=t.stop)) continue;
      t.candidates.push(j);
      const dest=r*width+c;
      if (dest<t.start || dest>=t.end) continue;
      t.accepted.push(j);
      if (c>=C) continue;
      collect(cells[r][c],{i,core:t.core,value:src[i][c],dest,j});
    }
  }
  return cells;
}
function runRow({self,src,index},tasks,{includeSelf}) {
  const cells=createCells(self,includeSelf);
  for (const t of tasks) {
    for (let r=t.first;r<t.stop;r++) for (const cell of cells[r]) cell.task=t;
    t.accepted=[];
    for (let i=0;i<N;i++) {
      const r=index[i][0];
      if (r<t.first || r>=t.stop) continue;
      t.accepted.push(i);
      const previous=cells[r].map(cell=>cell.value);
      const hits=cells[r].map((cell,c)=>collect(cell,{i,core:t.core,value:src[i][c]}));
      const mask=hits.map(h=>Number(h.changed)), next=hits.map(h=>h.after);
      for (const hit of hits) Object.assign(hit,{previous,mask,next});
    }
  }
  return cells;
}
function runAtomic({self,src,index},tasks,{includeSelf,compact,width,plan}) {
  const cells=matrix(R,()=>({hits:[],locals:range(plan.cores).map(newPartial)}));
  for (const t of tasks) {
    for (let j=t.start;j<t.end;j++) {
      const i=Math.floor(j/width), c=j%width;
      if (c>=C) continue;
      const r=index[i][compact?0:c];
      const cell=cells[r][c], value=src[i][c], before=cell.locals[t.core];
      const after=accumulate(before,value,j);
      cell.locals[t.core]=after;
      cell.hits.push({i,core:t.core,j,value,before,after});
    }
  }
  for (let r=0;r<R;r++) for (let c=0;c<C;c++) {
    const cell=cells[r][c];
    cell.global=combine(cell.locals);
    cell.source=finalize(cell.global,self[r][c],false);
    cell.value=finalize(cell.global,self[r][c],includeSelf);
    cell.finalChunk=Math.ceil(Math.ceil(R*width/8)/plan.cores)*8;
    cell.finalCore=Math.floor((r*width+c)/cell.finalChunk);
  }
  return cells;
}
function metrics({path,compact,width,plan},tasks) {
  const passes=path==='original'?R:path==='atomic'?1:tasks.length;
  // The three demo shapes have whole rows per input tile, except for the last short tile.
  const indexReads=passes*(compact?N:N*width);
  const srcReads=path==='owner'?N*width*tasks.length:N*width;
  const inputBytes=indexReads*8 + srcReads*4;
  return {passes,indexReads,srcReads,inputBytes,ubBytes:plan.ubBytes};
}
export function run(input,config) {
  const tasks=tasksFor(config);
  const kernel={original:runOriginal,atomic:runAtomic,owner:runOwner,row:runRow}[config.path];
  const cells=kernel(input,tasks,config);
  return {input,config,cells,tasks,layout:config.plan,metrics:metrics(config,tasks)};
}
export function project(result,focus) {
  const [r,c]=focus;
  const cell=result.cells[r][c];
  const p=r*result.config.width+c;
  const contributors=cell.hits.map(h=>h.i);
  return {...result,cell,focus,r,c,p,contributors,self:result.input.self[r][c],out:cell.value};
}
