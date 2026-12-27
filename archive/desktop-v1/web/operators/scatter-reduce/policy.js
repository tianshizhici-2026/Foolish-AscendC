// Port of the supplied op_host/scatter_reduce_policy.h. Bytes are counted per TBuf.
export const types = {FP32:4, FP16:2, BF16:2};
const typeIndex = {FP32:0,FP16:1,BF16:2};
export const keyTable = {atomic:[1,4,5],owner:[0,2,3],row:[12,13,14]};
const MAX32=4294967295;
const align=(n,a)=>Math.ceil(n/a)*a, B=n=>align(n,32);
const gcd=(x,y)=>y?gcd(y,x%y):x;
const tile=2048, indexTile=1024;
const reserve=8192;
export const demoHardware={aiv:2,ub:192*1024};
export function requirements(n,e,c,dtype,compact,aiv=demoHardware.aiv,ub=demoHardware.ub) {
  if (![n,e,c,aiv,ub].every(v=>Number.isSafeInteger(v)&&v>0) || !Object.hasOwn(types,dtype)
    || n*c>MAX32 || e*c>MAX32 || aiv>MAX32 || ub>MAX32) {
    throw new Error('行数、列数、核数和 UB 必须为正整数，输入与输出元素数不能超过 2³² − 1。');
  }
  return {n,e,c,dtype,compact,aiv,ub};
}
export function basePlan({n,e,c,dtype,compact,aiv}) {
  if (compact || dtype!=='FP32') return {valid:false,reason:'原始版只支持 FP32 与二维 index。'};
  const output=n*c;
  // The original Host uses uint32_t in its ceil/align numerators.
  if (output>MAX32-7) return {valid:false,reason:'原始版 uint32_t 对齐中间量可能溢出，此范围不推演。'};
  const cores=Math.min(aiv, Math.ceil(output/8));
  if (output+cores-1>MAX32) return {valid:false,reason:'原始版 rawChunk 分子可能溢出。'};
  return {path:'original',valid:true,key:0,cores,chunk:align(Math.ceil(output/cores),8),
    tile:256,ubBytes:256*4,userWorkspace:0,alignment:8,input:e*c,output};
}
export const atomicBytes=(o,b)=>B(o*b)+2*B(o*4)+B(tile*8)+B(tile*b);
export const elementBytes=(chunk,b)=>B(chunk*b)+B(chunk*4)+B(tile*8)+B(tile*b)+3*B(tile*4)+B(tile/4);
export function rowBytes(rows,c,b) {
  const stride=align(c,64);
  return B(rows*stride*b)+B(rows*4)+B(stride*b)+(b===4?0:2*B(stride*4))+
    3*B(stride/8)+B(indexTile*8)+3*B(indexTile*4)+2*B(indexTile/8);
}
export function selectPlan({n,e,c,dtype,compact,aiv,ub}) {
  const bytes=types[dtype],input=e*c,output=n*c,alignment=32/bytes;
  const available=ub-reserve;
  const checks=[];
  const meta={input,output,alignment,available,bytes,checks};
  const check=(name,pass,actual,ref)=>checks.push({name,pass,actual,ref});
  const fail=reason=>({...meta,valid:false,reason});
  const plan=(path,cores,chunk,ubBytes,reason)=>({...meta,valid:true,path,
    key:keyTable[path][typeIndex[dtype]],cores,chunk,ubBytes,reason,
    tile:path==='row'?indexTile:tile,userWorkspace:path==='atomic'?output*(8+bytes):0});
  check('预留运行时空间',available>0,`${ub} − 8192 = ${available} B`,'pReserve');
  if (available<=0) return fail('UB 不足以预留 8 KiB 运行时空间。');
  const aligned=output%alignment===0, inRange=input<=1073741823;
  const atomic=atomicBytes(output,bytes);
  check('Atomic · 输出对齐',aligned,`${output} mod ${alignment} = ${output%alignment}`,'pAtomic');
  check('Atomic · 零值编码范围',inRange,`${input} ${inRange?'≤':'>'} 1,073,741,823`,'pAtomic');
  check('Atomic · 缓冲容量',atomic<=available,`${atomic} ${atomic<=available?'≤':'>'} ${available} B`,'pAtomicBytes');
  if (aligned && inRange && atomic<=available) {
    const cores=Math.min(aiv,Math.ceil(input/tile));
    return plan('atomic',cores,Math.ceil(input/cores),atomic,'AtomicFits');
  }
  let reason=!aligned?'AtomicAlignment':!inRange?'AtomicIndexRange':'AtomicCapacity';
  check('Row Owner · 索引形状',compact && n<=16777216,
    `${compact?'一维':'二维'} index，${n} ${n<=16777216?'≤':'>'} 2²⁴`,'pRow');
  if (compact && n<=16777216) {
    const unit=32/gcd(c*bytes,32),groups=Math.ceil(n/unit);
    const desired=Math.ceil(groups/Math.min(groups,aiv))*unit;
    let low=0,high=Math.ceil(desired/unit);
    while (low<high) {
      const mid=Math.floor((low+high+1)/2);
      if (rowBytes(Math.min(n,mid*unit),c,bytes)<=available) low=mid;
      else high=mid-1;
    }
    const chunk=Math.min(n,low*unit);
    check('Row Owner · 可缓冲行数',low>0,`对齐步长 ${unit}，可用 ${chunk} 行`,'pSearch');
    if (low) return {...plan('row',Math.min(aiv,Math.ceil(n/chunk)),chunk,rowBytes(chunk,c,bytes),reason),
      stride:align(c,64),rowAlignment:unit};
    reason='RowBufferCapacity';
  }
  const fixed=elementBytes(0,bytes);
  const capacity=Math.max(0,Math.floor((available-fixed)/(bytes+4)/alignment)*alignment);
  check('Owner · 可容纳元素',capacity>0,`固定 ${fixed} B，可用 ${capacity} 项`,'pCapacity');
  if (!capacity) return fail('Owner 无法放下最小对齐块，Host 返回 GRAPH_FAILED。');
  const cores=Math.min(aiv,Math.ceil(output/alignment));
  const chunk=Math.min(capacity,align(Math.ceil(output/cores),alignment));
  const size=elementBytes(chunk,bytes);
  if (size>available) return fail('缓冲区分别对齐后的总量超过可用 UB。');
  return plan('owner',cores,chunk,size,reason);
}
