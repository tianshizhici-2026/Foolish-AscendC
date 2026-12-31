import {matrixAxis} from './matmul.js'
import {div,span} from './regions.js'
import {gm} from '../chip.js'
export {gm}

// Every coordinate is in the SVG's unscaled world space. Slots are in
// address order even if cores commit their partitions out of order.
export const states=[
  ['pending','待处理'],['held','搬入 / 暂存'],['compute','计算中'],['writing','写回中'],['done','已写回']
]

function regular(count,step,unit,stride=1) {
  const n=div(count,step)
  return {n,unit,step,stride,
    start:id=>id,
    at:address=>Math.min(n-1,Math.floor(address/step)),
    address:k=>Math.min(count,k*step)}
}

// A core's tail is a block in its own right. Do not let it swallow the
// beginning of the next core's slice, even if both fit in a single Tile.
function contiguous(plan,prop) {
  const width=plan.r.tile
  const starts=[]
  const parts=[]
  let n=0
  for (const lane of plan.lanes) {
    starts.push(n)
    const r=lane.first?.[prop]
    if (!r?.size) continue
    parts.push({first:n,begin:r.start,end:r.end,task:lane.first})
    n+=div(r.size,width)
  }
  function part(key,x) {
    let low=0,high=parts.length-1
    while (low<high) {
      const mid=Math.ceil((low+high)/2)
      if (parts[mid][key]<=x) low=mid
      else high=mid-1
    }
    return parts[low]
  }
  return {n,unit:'块',stride:1,start:id=>starts[id],scope:k=>part('first',k),
    at(address) {
      const p=part('begin',address)
      return Math.min(n-1,p.first+Math.floor((address-p.begin)/width))
    },
    address(k) {
      if (k>=n) return parts.at(-1).end
      const p=part('first',k)
      return p.begin+(k-p.first)*width
    }}
}

function segmentAxis(plan,t) {
  const {p,r}=plan
  if (t.prop==='output') return regular(t.count,t.unit,'块',r.blocks)
  if (t.prop==='indices') return regular(t.count,1,'指针')
  const groups=[]
  let n=0
  for (let i=0;i<p.n;i++) {
    const size=p.ptr[i+1]-p.ptr[i]
    if (size) groups.push({first:n,begin:p.ptr[i]*t.stride,segment:i})
    n+=div(size,r.tile)
  }
  function before(key,value) {
    let a=0,b=groups.length-1
    while (a<b) {
      const m=Math.ceil((a+b)/2)
      if (groups[m][key]<=value) a=m
      else b=m-1
    }
    return groups[a]
  }
  const step=r.tile*t.stride
  return {n,unit:'块',start:()=>0,stride:1,group:k=>before('first',k),
    address(k) {
      const g=before('first',k)
      return k>=n?t.count:g.begin+(k-g.first)*step
    },
    at(x) {
      const g=before('begin',x)
      return Math.min(n-1,g.first+Math.floor((x-g.begin)/step))
    }}
}

function axisFor(plan,t) {
  if (plan.matmul) return matrixAxis(plan,t)
  if (plan.segmented) return segmentAxis(plan,t)
  const {r,p,program,byRow,byInput}=plan
  if (t.prop==='output') {
    return program.commit.section==='leave'?
      regular(t.count,r.chunk*(byRow?p.c:1),'块',r.blocks):contiguous(plan,'owned')
  }
  if (byRow && t.prop==='input' || program.gate==='dcache') return regular(t.count,p.c,'行')
  if (p.rank===1 && t.prop==='indices' && !byRow)
    return regular(t.count,1,'行号')
  return byInput?contiguous(plan,'input'):regular(t.count,r.tile,'块')
}

export function gridFor(plan,t,top,height,maxRows) {
  const axis=axisFor(plan,t)
  const output=plan.program.commit.targets.includes(t.key)
  const per=Math.max(1,div(axis.n,(t.compact?8:16)*maxRows))
  const count=div(axis.n,per)
  // When local tiles fit one P per row, line up the restarted T numbers.
  // Unused slots at the row ends never acquire a GM address.
  const local=!t.compact && output && plan.program.commit.section==='tile' && per===1 &&
    plan.activeCores<=maxRows && plan.lanes[0].first.tiles<=11
  const groups=local?plan.lanes.slice(0,plan.activeCores).map(m=>m.first):[]
  const inset=local?64:0
  const cols=t.compact?Math.max(6,Math.min(12,count)):local?Math.max(4,...groups.map(t=>t.tiles)):output?(count<=12?6:count<=24?8:count<=36?12:16):
    count<=8?8:count<=12*maxRows?12:16
  const rows=local?groups.length:div(count,cols)
  const gap=rows>2?4:6
  const w=(gm.width-inset+gap)/cols-gap
  const h=Math.min(output?57:37,(height+gap)/rows-gap)
  const y0=top+(height-(h+gap)*rows+gap)/2
  const headings=groups.map((task,row)=>({task,y:y0+row*(h+gap),h,w:inset-9}))
  const slots=Array.from({length:cols*rows},(_,idx)=>{
    const col=idx%cols,row=Math.floor(idx/cols)
    const task=groups[row]
    const i=local?(col<task.tiles?axis.start(task.core)+col:count+idx):idx
    const x=gm.left+inset+col*(w+gap),y=y0+row*(h+gap)
    const box={i,x,y,w,h,cx:x+w/2,cy:y+h/2}
    if (i>=count) return box
    const first=i*per,end=Math.min(axis.n,first+per)
    return {...box,first,end,n:end-first,range:span(axis.address(first),axis.address(end))}
  })
  const cells=slots.filter(s=>s.range)
  const at=k=>cells[Math.min(count-1,Math.floor(k/per))]
  const address=x=>at(axis.at(x))
  return {axis,per,count,cols,rows,slots,cells,at,address,output,headings}
}
