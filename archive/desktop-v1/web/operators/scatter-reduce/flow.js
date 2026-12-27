import {C,N,R,range,num} from './inputs.js';
import {esc,icon,pill} from '../../ui/shared.js';

import {ink,text,box,interactive,line,wire,definitions,cell as gridCell} from '../../ui/diagram.js';
const ys=i=>77+i*37;
const yo=r=>146+r*39;
const cell=(x,y,w,h,v,...rest)=>gridCell(x,y,w,h,num(v),...rest);
function inputGrid(m,event,field) {
  const {input,r,c,config,cell:target}=m;
  const index=field==='index', compact=index&&config.compact;
  const x=index?(compact?295:264):38, w=index?(compact?76:38):44;
  const columns=compact?[c]:range(C);
  const shape=compact?'[8]':`8 × ${config.width}`;
  let g=text(x,26,field,'name','start')+text(x+columns.length*w,26,shape,'sub','end');
  g+=columns.map((j,k)=>text(x+(k+.5)*w,50,compact?'row':j,j===c?'axis picked':'axis')).join('');
  for (let i=0;i<N;i++) {
    const hit=target.hits.find(h=>h.i===i), here=event.rows.includes(i);
    const y=ys(i);
    if(!index) g+=text(21,y+4,i,'axis'+(here?' picked':''));
    g+=columns.map((j,k)=>{
      const source=input[field][i][j];
      const tone=j!==c?'':hit?`matched k${hit.core}${here?' now':''}`:here?'excluded':'track';
      const label=compact?`index[${i}]`:`${field}[${i}, ${j}]`;
      return cell(x+k*w,y,w,31,source,tone,`data-input="${i},${j}"`,
        `${label} = ${num(source)} · 跟踪 out[${input.index[i][j]}, ${j}]`);
    }).join('');
    if(!hit && here) g+=text(x+w*columns.length+15,y+5,'×','excluded-x');
  }
  return g;
}
function outputGrid(m,mode) {
  const x=787,w=38;
  const name={out:'out',self:'self',hits:'命中数'}[mode];
  let g=text(x,87,name,mode==='hits'?'title':'name','start')+text(x+4*w,87,`4 × ${m.config.width}`,'sub','end');
  g+=range(C).map(j=>text(x+(j+.5)*w,117,j,j===m.c?'axis picked':'axis')).join('');
  for (let r=0;r<R;r++) {
    g+=text(x-13,yo(r)+4,r,'axis'+(r===m.r?' picked':''));
    for (let j=0;j<C;j++) {
      const cellInfo=m.cells[r][j];
      const n=cellInfo.hits.length;
      const val=mode==='hits'?n:mode==='self'?m.input.self[r][j]:cellInfo.value;
      const selected=m.c===j && r===m.r;
      g+=cell(x+j*w,yo(r),w,33,val,'dest '+(selected?'focused':n===0?'empty':j===m.c?'track':''),
        `data-focus="${r},${j}" aria-pressed="${selected}"`,`${name}[${r}, ${j}] = ${num(val)} · ${n} 次命中 · 点击反查`);
    }
  }
  const fallback=!m.cell.hits.length;
  const role=fallback?'未命中 · 保留 self':m.config.includeSelf?'self 参与比较':'self 不参与比较';
  g+=box(x,299,152,53,8,'output-caption');
  g+=text(x+76,320,`self ${num(m.self)} → out ${num(m.out)}`,'caption-value');
  g+=text(x+76,340,role,'caption-note');
  return g;
}
function node(m,e,{x,y,w,h,core,slot}) {
  const path=m.config.path, atomic=path==='atomic';
  const hits=m.cell.hits.filter(hit=>hit.core===core);
  const awake=e.core===core || e.anchor==='merge';
  const tag={original:'Scalar',atomic:'UB',owner:'UB',row:'Vector'}[path];
  const label={original:'result',atomic:'partial',owner:'output',row:'acc'}[path];
  const sub={original:'ReduceOne',atomic:'ReduceLocal',owner:'SelectOwned',row:'Compare + Select'}[path];
  const count=hits.length;
  const values=hits.map(hit=>num(hit.value));
  const expr=!count?'无匹配输入':values.join(', ').length>16 ? `${count} 个匹配输入`:values.join(', ');
  const value=num(e.slots[slot]);
  const active=awake?' live':'';
  const content=box(x,y,w,h,11,'node-shell')+box(x+12,y+13,8,8,3,'node-dot')+
    text(x+27,y+22,`Core ${core}`,'core-id','start')+text(x+w-13,y+22,tag,'node-type','end')+
    `<path d="M${x+12} ${y+34}h${w-24}" class="separator"/>`+
    text(x+13,y+57,expr,'node-values','start')+
    text(x+13,y+85,label,'node-label','start')+
    text(x+w-14,y+87,value,'node-value','end')+
    (h>115 ? text(x+w/2,y+h-13,sub,'sub'):'');
  return interactive(content,`data-core="${core}"`,`Core ${core} · ${sub} · 点击跳到本核步骤`,`process k${core}${active}`);
}
export function flow(m,e,mode='out') {
  const path=m.config.path, atomic=path==='atomic', dual=atomic&&m.layout.cores===2;
  const nodes=dual?[{x:488,y:71,h:105,w:170,core:0,slot:0},{x:488,y:224,h:105,w:170,core:1,slot:1}]:
    [{x:479,y:135,h:129,w:188,core:m.cell.task?.core??0,slot:0}];
  const header={atomic:'核内归约',owner:'输出块归约',row:'整行归约',original:'逐元素归约'}[path];
  const ix=m.config.compact?295:264, ex=m.config.compact?371:416;
  let lines='', ports='';
  for (const h of m.cell.hits) {
    const k=h.core;
    const target=nodes.find(n=>n.core===k);
    const here=e.rows.includes(h.i);
    const y=ys(h.i);
    const peers=m.cell.hits.filter(hit=>hit.core===k);
    const off=(peers.indexOf(h)-(peers.length-1)/2)*Math.min(15,70/peers.length);
    lines+=wire(line(218,y,ix-5,y),k,here);
    lines+=wire(line(ex+4,y,target.x-4,target.y+target.h/2+off),k,here);
    ports+=`<circle cx="${ex+4}" cy="${y}" r="3" fill="${ink[k]}"/>`;
  }
  const done=e.phase==='写回'||e.anchor==='merge';
  const outputY=yo(m.r);
  if(dual) {
    for (const n of nodes) lines+=wire(line(658,n.y+52,694,n.core===0?184:216),n.core,done||e.phase==='原子合并'&&e.core===n.core);
    lines+=wire(line(731,200,761,outputY),2,done);
    ports+=interactive(`<circle class="junction" cx="707" cy="200" r="23"/>`+
      text(707,204,'MAX','merge-label'), 'data-action="merge"', '查看原子合并步骤','merge');
  } else {
    lines+=wire(line(667,200,761,outputY),2,done);
  }
  const label=`${header} · 输出 [${m.r}, ${m.c}] · ${m.cell.hits.length} 项命中 · 结果 ${num(m.out)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="network" viewBox="0 0 960 372" role="group" aria-label="${label}">
    ${definitions()}${lines}${ports}${inputGrid(m,e,'src')}${inputGrid(m,e,'index')}
    ${text(573,26,header,'title')}${text(573,50,dual?'UB × 2':`Core ${nodes[0].core}`,'axis')}
    ${nodes.map(n=>node(m,e,n)).join('')}${outputGrid(m,mode)}
  </svg>`;
}
export function legend(m) {
  const cores=m.config.path==='atomic'?m.tasks.map(t=>t.core):[m.cell.task.core];
  return `<div class="inline">${cores.map(pill).join('')}<span class="key-selected">当前目标</span></div>
    <span class="tip">${icon('pointer',14)}点输入看去向，点输出查来源</span>`;
}
