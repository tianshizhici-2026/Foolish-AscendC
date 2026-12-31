import {dispatchFor,matchingChoice} from '../dispatch.js'
import {align,div,gcd,part,span,whole} from './regions.js'
import {bytes,interval} from './format.js'
import {matrixProgram} from './matmul-clock.js'

const check=(ok,message)=>{if (!ok) throw Error(message)}
const extent=(axes,dims)=>axes.reduce((v,k)=>v*dims[k],1)
export const matrixRange=t=>'M'+interval(t.m)+' × N'+interval(t.n)
export const bufferName=(i,count)=>count===2?['Ping','Pong'][i%2]:'槽 '+(i%count+1)

function budget(p,s,rule) {
  const {baseM:m,baseN:n,baseK:k,ports}=p
  const operand=axes=>Object.values(ports).find(t=>t.axes.join('')===axes).size
  const l0a=m*k*operand('mk'),l0b=k*n*operand('kn')
  const cube={l0a,l0b,l0c:m*n*s.accBytes,l1:l0a+l0b}
  for (const [key,v] of Object.entries(cube))
    check(v<=s[key]*1024,key.toUpperCase()+' 超出容量，请减小基块')
  function layout(rows) {
    const dims={mn:rows*align(n,16),n:align(n,16),m:align(rows,8),fixed:1}
    const parts=(rule.buffers??s.buffers??[]).map(([name,axis,size,count])=>({
      name,bytes:align(dims[axis]*(size==='value'?p.bytes:size),32)*count
    }))
    const sum=list=>list.reduce((a,b)=>a+b.bytes,0)
    return {parts,used:sum(parts),scratchBytes:sum(parts.filter(b=>rule.scratch?.includes(b.name)))}
  }
  let lo=0,hi=m
  while (lo<hi) {
    const mid=div(lo+hi,2)
    if (layout(mid).used<=p.usable) lo=mid
    else hi=mid-1
  }
  check(lo,'UB 放不下一行，请减小 baseN 或增大 UB')
  return {...layout(lo),cube,ubCalcM:lo}
}

// A rotation visits the last N column every cols/gcd(cols,cores) turns.
// Only the last M row can change the number of UB iterations. Four shapes
// suffice to price any prefix, including a seek into a very large matrix.
function workers(r,task) {
  const {blocks,cols,rows}=r
  const period=cols/gcd(cols,blocks)
  const firstTail=new Map()
  for (let j=1;j<=blocks;j++) {
    const i=j*cols-1,id=i%blocks
    if (!firstTail.has(id)) firstTail.set(id,Math.floor(i/blocks))
  }
  return Array.from({length:blocks},(_,id)=>{
    const rounds=div(r.tasks-id,blocks),first=task(id),last=task(id,rounds-1)
    const full=Math.max(0,div((rows-1)*cols-id,blocks))
    const tails=n=>Math.max(0,div(n-(firstTail.get(id)??n),period))
    const prefix=n=>{
      const a=Math.min(full,n),b=tails(a),d=tails(n)-b
      return [a-b,b,n-a-d,d]
    }
    return {id,rounds,first,last,prefix}
  })
}

export function matmulPlan(doc,model,raw,ports) {
  const s=model.matmul,p={...model.defaults,...raw,ports}
  for (const key of ['baseM','baseN','baseK','ub']) p[key]??=s[key]
  for (const k of ['m','n','k','cores','baseM','baseN','baseK','ub']) {
    const max=k==='cores'?128:k==='ub'?1024:1048576
    check(Number.isInteger(p[k]) && p[k]>0 && p[k]<=max,k+' 需要 1 至 '+max+' 之间的整数')
  }
  const {m,n,k,baseM,baseN,baseK,cores,type,version}=p
  const info=model.versions.find(v=>v.id===version)
  check(info && Object.hasOwn(model.types,type),'未知路径或输出类型')
  const facts={...info.facts,m,n,k,cores,type,baseM,baseN,baseK,ub:p.ub}
  const policy=info.policy??version
  const choice=matchingChoice(doc.hostPolicies[policy],facts)
  const rule=model.strategies[choice?.id]
  check(rule,'没有可用的矩阵调度策略')
  const rows=div(m,baseM),cols=div(n,baseN),depth=div(k,baseK)
  const tasks=rows*cols,blocks=Math.min(tasks,cores)
  const buffers=s.workspaceBuffers
  const list=Object.values(ports)
  const ws=list.find(t=>t.prop==='workspace')
  Object.assign(p,{versionInfo:info,rank:0,bytes:model.types[type],usable:p.ub*1024,
    output:m*n,input:k,primary:list.find(t=>t.prop==='output'),ws:blocks*buffers*baseM*baseN})
  for (const t of list) {
    t.size=t.bytes==='value'?p.bytes:t.bytes
    t.count=extent(t.axes,p)
    check(t.count<=2147483647,'单张量最多 2,147,483,647 项，请缩小矩阵')
    t.shape=t.axes.map(k=>p[k]).join(' × ')
  }
  const workspace=ws?ws.count*ws.size:0
  const r={...rule,...budget(p,s,rule),workspace,rows,cols,depth,tasks,blocks,buffers,
    split:'matmul',owner:'输出',unit:'块',tile:baseK,chunk:1,sizing:{probes:[]}}
  const {ubCalcM}=r
  const cv=s.mix==='1:1'
  const label=cv?'CV':'AIC'
  function task(core,round=0) {
    const index=round*blocks+core
    if (index>=tasks) return null
    const row=Math.floor(index/cols),col=index%cols
    const a=part(m,row,baseM),b=part(n,col,baseN)
    const loops=cv?div(a.size,ubCalcM):0
    const slot=cv?core*buffers+round%buffers:0
    return {index,core,round,row,col,m:a,n:b,slot,buffer:cv?bufferName(round,buffers):'',
      range:span(index,index+1),input:whole(k),output:span(a.start*n+b.start,(a.end-1)*n+b.end),
      loops,tiles:depth+loops,iterations:depth+loops}
  }
  function slice(t,first,last=first+1) {
    const vector=first>=depth
    const a=vector?span(t.m.start+(first-depth)*ubCalcM,Math.min(t.m.end,t.m.start+(last-depth)*ubCalcM)):t.m
    const input=vector?t.input:span(first*baseK,Math.min(k,last*baseK))
    return {task:t,first,end:last,m:a,n:t.n,input,vector,sub:vector?a:input,
      output:span(a.start*n+t.n.start,(a.end-1)*n+t.n.end)}
  }
  const contains=(b,out)=>out>=b.output.start && out<b.output.end && out%n>=b.n.start && out%n<b.n.end
  function locate(out,source=0) {
    const index=Math.floor(out/n/baseM)*cols+Math.floor(out%n/baseN)
    return {out,core:index%blocks,round:Math.floor(index/blocks),tile:Math.floor(source/baseK)}
  }
  const lanes=workers(r,task)
  const map={contributors:(_,range)=>({first:range.start,count:range.size,stride:1})}
  const origin='baseM × baseN × baseK = '+[baseM,baseN,baseK].join(' × ')
  const loop={axis:cv?'K / UB':'K',progressUnit:'个输出块',symbol:'P',action:'按块写回',
    tileName:cv?'K 块与 UB 行块':'K 块',origin,setting:origin+' · ubCalcM = '+ubCalcM,
    why:cv?'扫完 K 后写入 GM 中转槽，AIV 分行写回。按依赖顺序演示，省略流水重叠。':'沿 K 累加完成后写回输出。',
    output:p.primary,inputNames:list.filter(t=>t.prop==='input').map(t=>t.name).join('、')}
  const spec={policy,selected:choice.id,facts,inputs:[['M × N',m+' × '+n],['K',k],['输出',type]],
    resources:[[label,cores],['UB',p.ub+' KiB'],['L0C',s.l0c+' KiB']],
    emit:{blocks,fields:[['P',rows+' × '+cols],['Workspace',bytes(workspace)]]},note:loop.why}
  const dispatch=dispatchFor({hostPolicies:doc.hostPolicies,runs:[]},{dispatch:spec},null,Math.min(blocks,3),0)
  dispatch.spec=spec
  const plan={matmul:true,cv,label,doc,model,p,r,choice,dispatch,loop,map,lanes,task,slice,locate,contains,
    activeCores:blocks,taskSpan:i=>span(i,i+1),experimental:['ub','baseM','baseN','baseK'].some(k=>p[k]!==s[k])}
  matrixProgram(plan,rule.program??s.program)
  return plan
}

// Each bank is indexed by its own tile coordinates, in row-major order.
// Preserve the other operand's row/column where possible for shared inputs.
export function matrixAxis(plan,t) {
  const {p,r}=plan
  const dims={m:r.rows,n:r.cols,k:r.depth,ws:r.blocks*r.buffers}
  const [a,b]=t.axes,width=dims[b]??1,n=extent(t.axes,dims)
  const at=({row:m,col:n,slot:ws},tile)=>{
    const coord={m,n,ws,k:Math.min(tile,r.depth-1)}
    return coord[a]*width+(coord[b]??0)
  }
  function point(i,current) {
    const pos={[a]:Math.floor(i/width)}
    if (b) pos[b]=i%width
    if (a==='ws') {
      const core=Math.floor(i/r.buffers),slot=i%r.buffers
      const round=Math.min(current.round,plan.lanes[core].rounds-1)
      const value=round-(round-slot+r.buffers)%r.buffers
      return slot<plan.lanes[core].rounds?{core,round:value<0?slot:value,tile:r.depth}:null
    }
    const index=(pos.m??current.row)*r.cols+(pos.n??current.col)
    const vector=t.prop==='input' && !t.axes.includes('k') && plan.cv
    return {core:index%r.blocks,round:Math.floor(index/r.blocks),tile:pos.k??(vector?r.depth:0)}
  }
  function describe(i) {
    if (a==='ws') return plan.label+' '+Math.floor(i/r.buffers)+' · '+bufferName(i,r.buffers)
    const range=(d,j)=>d.toUpperCase()+interval(part(p[d],j,p['base'+d.toUpperCase()]))
    return range(a,Math.floor(i/width))+(b?' × '+range(b,i%width):'')
  }
  return {n,unit:'块',at,point,describe,address:i=>i,start:id=>id,stride:r.blocks}
}
