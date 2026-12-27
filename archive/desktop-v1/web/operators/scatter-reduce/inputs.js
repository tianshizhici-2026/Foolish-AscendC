// C is the visible period, not the physical row stride. No reduction crosses columns.
import {keyTable, basePlan, selectPlan, requirements} from './policy.js';
export const N = 8, R = 4, C = 4;
export const strategies = {
  original: { name: '原始版', short: 'ReduceOne', tag: '逐元素扫描', keys: [0], layout: 'dense',
    title: '输出元素独占', note: '每个输出格独立扫描整列 index，只在行号相等时读取 src。' },
  atomic: { name: 'Atomic', short: 'Atomic', tag: '分核归并', keys: keyTable.atomic, layout: 'either',
    title: '输入分核，原子归并', note: '按输入地址分核。每核保留全量输出的局部状态，最后合并到 GM。' },
  owner: { name: 'Owner', short: 'Owner', tag: '输出分块', keys: keyTable.owner, layout: 'either',
    title: '输出块独占', note: '每个输出块重新读取输入。先筛候选，再检查精确的目标偏移。' },
  row: { name: 'Row Owner', short: 'Row Owner', tag: '整行向量化', keys: keyTable.row, layout: 'compact',
    title: '输出行组独占', note: '每个行组扫描一次紧凑索引，只搬入命中的整行，按通道向量更新。' }
};
const src = [
  [ 5, 3, 4, 8], [ 1, 8,-2, 3], [ 8,-3, 7, 2], [-4, 2, 3, 6],
  [ 7, 4,12, 1], [ 3, 6, 9,-2], [ 2, 5, 5, 9], [ 6, 1, 6, 5]
];
const self = [[4,1,7,0], [0,8,11,1], [3,0,2,9], [6,-1,4,2]];
export const broadcast = rows => rows.map(v => Array(C).fill(v));
export const broadcastable = input => input.index.every(row => row.every(v => v===row[0]));
const shared = broadcast([1,0,1,2,2,1,0,1]);
export const examples = {
  collision: { label: '跨核归约', focus: [1,2], width:512, src, index: shared, self },
  dense: { label: '跨行输出块', focus: [2,1], width:7, src, self, index: [
    [0,1,1,3], [2,0,0,1], [3,3,1,2], [2,0,2,1],
    [1,2,2,0], [0,1,1,2], [0,3,0,1], [2,0,1,3]
  ] },
  broadcast: { label: '整行广播', focus: [1,2], width:7, compact:true, src, index: shared, self },
  tiny: { label: '单核归约', focus: [1,2], width:4, src, index: shared, self },
  empty: { label: '未命中保留 self', focus: [3,1], src, index: shared, self },
  special: { label: 'NaN 与无穷', focus: [1,2], self, index: shared, src: [
    [ 1,-Infinity, 4, Infinity], [ 0,1,-1, 3], [ 6,-Infinity,NaN,3], [8,5,2,4],
    [ 4, 2,-4, 6], [ 3,-Infinity,9,-8], [ 6,1,0, 8], [ 9,-Infinity,Infinity, 2]
  ] },
  zeros: { label: '有符号零', focus: [1,2], self, index: shared, src: [
    [2,+0,-0,3], [5,3,8,2], [7,-2,-2,1], [1,2,3,6],
    [1,9,0,8], [3,-0,+0,1], [2,3,4,5], [7,-1,-3,6]
  ] }
};
export const matrix = (n, fn) => Array.from({length:n},(_,i)=>Array.from({length:C},(_,j)=>fn(i,j)));
export const range = n => Array.from({length:n},(_,i)=>i);
export const same = Object.is;
export function num(v) {
  if (v===undefined || v===null) return '—';
  if (v===Infinity) return '+∞';
  if (v===-Infinity) return '−∞';
  if (Object.is(v,-0)) return '−0';
  if (Number.isNaN(v)) return 'NaN';
  return String(v).replace('-', '−');
}
export function parseValue(s, isIndex=false) {
  const text=String(s).normalize('NFKC').trim().replaceAll('−','-').replace('∞','inf');
  if (isIndex) {
    if (!/^[0-3]$/.test(text)) throw new Error('index 只接受 0 到 3 的整数');
    return Number(text);
  }
  if (/^nan$/i.test(text)) return NaN;
  if (/^[+-]?inf(inity)?$/i.test(text)) return text.startsWith('-') ? -Infinity : Infinity;
  if (!/^[+-]?\d{1,2}$/.test(text)) throw new Error('本例支持 −99 到 99 的整数、NaN、±∞ 和 ±0');
  return Number(text);
}
export function parseGrid(text,n,isIndex=false,compact=false) {
  const fields=text.trim().split(/[\s,，;；]+/);
  const width=compact ? 1 : C;
  if (fields.length!==n*width) throw new Error(`需要 ${n*width} 个数，当前有 ${text.trim()?fields.length:0} 个`);
  return matrix(n,(r,c)=>parseValue(fields[r*width+(compact?0:c)],isIndex));
}
export const gridText = (grid,compact=false) => grid.map(r=>(compact?r.slice(0,1):r).map(num).join('  ')).join('\n');
export function configure(input,{original=false,includeSelf=false,compact=false,width=512}={}) {
  if (![4,7,512].includes(width)) throw new Error('当前投影支持 4、7 或 512 列');
  const isCompact=!original && compact && broadcastable(input);
  const spec=requirements(R,N,width,'FP32',isCompact);
  const plan=original?basePlan(spec):selectPlan(spec);
  if (!plan.valid) throw new Error(plan.reason);
  return {path:plan.path,includeSelf: !original && includeSelf, compact:isCompact, width, spec, plan};
}
