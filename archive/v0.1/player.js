'use strict';
const $ = id => document.getElementById(id);
const el = (tag, text, cls='') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  return node;
};
const kinds = {plan:'分工',read:'搬入',compute:'计算',write:'搬出',sync:'同步',unknown:'待确认'};
const bases = {source:'源码引用',inferred:'推断',demo:'教学示意',unknown:'待确认'};
let book, version, index, timer, files = [], connected = false, remote = false, revision = 0;
const current = () => version.events[index];
function stop() {
  clearInterval(timer);
  timer = null;
  $('play').textContent = '▶ 播放';
}
function load(data, sources=[], example=false, useModel=false) {
  validateReplay(data);
  book = data;
  files = sources;
  remote = useModel;
  $('mode').textContent = remote ? '模型问答' : '本地规则问答';
  $('op').textContent = 'ASCEND C  /  '+book.op;
  $('goal').textContent = book.goal;
  $('sample').textContent = book.sample;
  $('status').textContent = '';
  $('versions').replaceChildren();
  for (const v of book.versions) {
    const btn = el('button',v.name);
    btn.append(el('small',v.target));
    btn.onclick = () => choose(v, current()?.anchor);
    $('versions').append(btn);
  }
  choose(book.versions[example?1:0],example?'relu[0]':null);
}
function choose(v, anchor) {
  version = v;
  [...$('versions').children].forEach((btn,i)=>btn.setAttribute('aria-pressed',book.versions[i]===v));
  const match = v.events.findIndex(e=>e.anchor===anchor);
  $('change').textContent = v.change;
  $('scope').textContent = '展示范围 · '+v.scope;
  $('path').textContent = v.target+' / '+v.path;
  $('seek').max = Math.max(0,v.events.length-1);
  const timeline = $('timeline');
  timeline.replaceChildren();
  const lanes = new Map();
  timeline.style.gridTemplateColumns = v.events.length ? 'max-content repeat('+v.events.at(-1).frame+', minmax(54px,1fr))' : '';
  v.events.forEach((e,i)=>{
    let key = e.tile, j=1;
    while (lanes.get(key)?.has(e.frame)) key=e.tile+' · '+ ++j;
    if (!lanes.has(key)) lanes.set(key,new Set());
    lanes.get(key).add(e.frame);
    const b = el('button',kinds[e.kind],e.kind);
    b.title = e.tile+' / '+e.title+' / '+e.unit;
    b.style.gridArea = ([...lanes.keys()].indexOf(key)+1)+' / '+(e.frame+1);
    b.onclick = ()=>go(i);
    timeline.append(b);
  });
  [...lanes.keys()].forEach((k,i)=>{
    const label = el('span',k,'label');
    label.style.gridArea = (i+1)+' / 1';
    timeline.append(label);
  });
  go(Math.max(0,match));
  if (anchor && match<0) $('alignment').textContent='这一版没有对应动作，已回到开头。';
}
function board(e) {
  const area = el('div','','board');
  const route = el('div',e.from,'route');
  route.append(el('span','→  '+e.unit+'  →'),el('div',e.to));
  area.append(route);
  const grid = el('div','','numbers');
  const cols = Math.max(e.after.length,...e.before.map(r=>r.length));
  if (!cols) return area;
  grid.style.gridTemplateColumns = 'max-content repeat('+cols+', minmax(40px,1fr))';
  function row(label,values,result=false) {
    grid.append(el('div',label,'label'));
    for (let i=0;i<cols;i++) {
      grid.append(el('div',values[i]??'·','cell'+(result?' result':values[i]<0?' neg':'')));
    }
  }
  e.before.forEach((r,i)=>row('输入 '+(i+1),r));
  if (e.after.length) row('结果',e.after,true);
  area.append(grid);
  return area;
}
function go(i, playing=false) {
  if (!playing) stop();
  revision++;
  index=i;
  const e=current(), n=version.events.length;
  $('prev').disabled = !i;
  $('next').disabled = i>=n-1;
  $('play').disabled = $('seek').disabled = n<2;
  $('seek').value = i;
  $('step').textContent = (e?i+1:0)+' / '+n;
  $('tile').textContent = e?.tile || '待补充';
  $('count').textContent = e ? bases[e.basis]+' · 第 '+e.frame+' 帧' : '';
  $('stage').replaceChildren(el('h2',e?.title || '缺少可回放的步骤'), el('p',e?.say || version.scope));
  $('stage').lastChild.id='say';
  if (e) $('stage').append(board(e));
  $('links').replaceChildren();
  $('alignment').textContent='';
  if (e && book.versions.length>1) {
    $('alignment').textContent='同一动作 · '+e.anchor;
    for (const v of book.versions) {
      const peer=v.events.find(t=>t.anchor===e.anchor);
      const btn=el('button',v.name);
      btn.append(el('small',peer ? peer.from+' → '+peer.to : '无对应动作'));
      btn.disabled=!peer;
      btn.setAttribute('aria-pressed',v===version);
      btn.onclick=()=>choose(v,e.anchor);
      $('links').append(btn);
    }
  }
  $('detail').textContent=e ? e.detail+'  前置动作 · '+(e.deps.join('、')||'无') : '';
  $('ref').textContent=e ? e.id+' / '+e.ref : '';
  $('snippet').hidden=true;
  if (e?.basis==='source') {
    const [,name,start,end]=e.ref.match(/^(.+):(\d+)-(\d+)$/);
    const file=files.find(f=>f.name===name && f.version===version.name);
    if (file) {
      $('snippet').textContent=file.text.split('\n').slice(+start-1,+end).join('\n');
      $('snippet').hidden=false;
    }
  }
  const tl=$('timeline');
  version.events.forEach((ev,j)=>{
    const btn=tl.children[j];
    btn.classList.toggle('active',i===j);
    btn.classList.toggle('same',i!==j && ev.frame===e.frame);
    btn.setAttribute('aria-current',i===j?'step':'false');
  });
  if (e) {
    const b=tl.children[i];
    const x=b.getBoundingClientRect().left-tl.getBoundingClientRect().left;
    if (x<100 || x+b.offsetWidth>tl.clientWidth) tl.scrollLeft+=x-tl.clientWidth/2;
  }
  $('messages').replaceChildren(el('p',remote?'我会结合当前动作和关联源码片段回答。切换动作会清空对话。':'试试问我这一步怎么算、数据去哪了，或这一版改了什么。'));
  $('quick').replaceChildren();
  for (const q of ['怎么算？','数据去哪了？','和上一版比呢？']) {
    const btn=el('button',q);
    btn.onclick=()=>ask(q);
    $('quick').append(btn);
  }
  if (i>=n-1) stop();
}
$('prev').onclick=()=>go(index-1);
$('next').onclick=()=>go(index+1);
$('seek').oninput=()=>go(+$('seek').value);
$('play').onclick=()=>{
  if (timer) return stop();
  if (index===version.events.length-1) go(0);
  $('play').textContent='Ⅱ 暂停';
  timer=setInterval(()=>go(index+1,true),2400);
};
function localAnswer(q,e) {
  if (/版本|优化|改|快|比|省/.test(q)) return version.change+' 教学帧不能用于比较耗时。';
  if (!e) return version.scope;
  if (/搬|去哪|哪来|位置|仓库|UB|GM/i.test(q)) return '从 '+e.from+' 到 '+e.to+'，由 '+e.unit+' 处理。GM 是大仓库，UB 是工作台，Reg 是手边的小算盘。';
  if (/同时|一起|重叠/.test(q)) return '本帧的动作有 '+version.events.filter(t=>t.frame===e.frame).map(t=>t.tile+' '+t.title).join('、')+'。实际时序未知。';
  if (/怎么|算|结果|为什么|意思/.test(q)) return e.say+' '+e.detail+(e.after.length?' 这一行得到 '+e.after.join('、')+'。':'');
  return '本地模式能解释当前计算、数据位置、同帧动作和版本变化。';
}
async function api(path,body) {
  const resp=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await resp.json();
  if (!resp.ok) throw new Error(data.error||'请求失败');
  return data;
}
async function ask(q) {
  stop();
  const e=current(), log=$('messages'), at=revision;
  const history=[...log.children].slice(1).slice(-6).map(n=>n.textContent.slice(0,800));
  const reply=el('p','正在回答…');
  log.append(el('p',q,'question'),reply);
  log.scrollTop=log.scrollHeight;
  try {
    const answer=remote ? (await api('chat',{question:q,history,goal:book.goal,sample:book.sample,
      version:version.name,scope:version.scope,change:version.change,event:e,
      related:version.events.filter(t=>e?.deps.includes(t.id)||t.frame===e?.frame).slice(0,8),
      snippet:$('snippet').hidden?'':$('snippet').textContent.slice(0,2500)})).answer : localAnswer(q,e);
    if (revision===at) reply.textContent=answer;
  } catch(err) { reply.textContent=err.message; }
  log.scrollTop=log.scrollHeight;
}
$('ask').onsubmit=evt=>{
  evt.preventDefault();
  const q=$('question').value.trim();
  if (q) ask(q);
  $('question').value='';
};
$('reset').onclick=()=>load(makeLesson(),[],true);
$('save').onclick=()=>{
  const a=el('a','');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(book,null,2)],{type:'application/json'}));
  a.download='replay.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
$('importBtn').onclick=()=>$('import').click();
$('import').onchange=async evt=>{
  stop();
  try {
    const f=evt.target.files[0];
    if (!f) return;
    if (f.size>1500000) throw new Error('回放文件超过 1.5 MB');
    load(JSON.parse(await f.text()));
  } catch(err){ $('status').textContent='无法导入 · '+err.message; }
  evt.target.value='';
};
function addVersion(){
  const label=el('label','V'+($('files').children.length+1)+' · 同一版可多选 Host、Tiling 和 Kernel');
  const select=el('select','');
  for (const value of ['unknown','A2','A5']) select.add(new Option(value,value));
  const input=el('input','');
  input.type='file';
  input.multiple=true;
  input.accept='.cpp,.cc,.h,.hpp,.asc,.cxx,.c,.inl';
  label.append(' ',select,input);
  $('files').append(label);
  $('more').disabled=$('files').children.length>=6;
}
$('more').onclick=addVersion;
$('close').onclick=()=>$('dialog').close();
$('upload').onclick=async()=>{
  stop();
  $('error').textContent='';
  $('submit').disabled=true;
  $('files').replaceChildren();
  addVersion();
  $('dialog').showModal();
  connected=false;
  if (/^https?:$/.test(location.protocol)) {
    try { connected=(await (await fetch('/api/status')).json()).configured===true; } catch {}
  }
  $('notice').textContent=connected?'提交后源码和输入条件会发往服务端配置的模型。请只提交获准发送的内容。总计最多 48 KiB。':'当前未连接分析服务。可用 ascendc-explain Skill 在受信环境生成回放，再点「导入 JSON」。';
  $('submit').disabled=!connected;
};
$('submit').onclick=async()=>{
  if (!connected) return;
  $('submit').disabled=true;
  $('error').textContent='正在分析…';
  try {
    const sources=[];
    let size=0;
    for (const [i,label] of [...$('files').children].entries()) {
      for (const f of label.querySelector('input').files) {
        size+=f.size;
        if (size>49152) throw new Error('源码超过 48 KiB，请缩小到相关文件。');
        sources.push({name:f.name,version:'V'+(i+1),target:label.querySelector('select').value,text:await f.text()});
      }
    }
    if (!sources.length) throw new Error('请先选择源码文件。');
    const data=await api('analyze',{sources,context:$('context').value});
    load(data,sources,false,true);
    $('dialog').close();
  } catch(err) { $('error').textContent=err.message; }
  finally { $('submit').disabled=!connected; }
};
$('reset').click();
