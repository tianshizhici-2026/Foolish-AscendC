import {outputName,interval} from './format.js'

// Round a binary32 value to bfloat16, including ties to an even mantissa.
function bf16(value) {
  const f=new Float32Array([value]),bits=new Uint32Array(f.buffer)
  bits[0]=(bits[0]+0x7fff+((bits[0]>>>16)&1))&0xffff0000
  return f[0]
}

function windowOf(range,at,size) {
  const length=Math.min(range.size,size)
  const start=Math.max(range.start,Math.min(at,range.end-length))
  return Array.from({length},(_,i)=>start+i)
}

// The record owns the arithmetic DAG, timestamps, physical routes and
// formula tags. Rebind its 3×3×3 example to a local window without changing
// the examples shared by other sessions. Crop all three axes independently.
export function matrixProbe(plan,w) {
  const {doc,p,model,choice}=plan
  const {out,core}=w.point,{task,block}=w.selected
  const source=doc.runs.find(run=>run.dispatch.selected===choice.id)
  const run=structuredClone(source)
  const tensors=structuredClone(source.tensors??doc.tensors)
  const spec=model.matmul.projection
  const [m,n]=tensors.find(b=>b.output).shape
  const k=tensors.find(b=>p.ports[b.id].axes[1]==='k').shape[1]
  const focusRow=Math.floor(out/p.n)
  // Keep rows on their real AIV, even when zooming into the lower half.
  // A small projection may have fewer rows than the original example.
  const split=plan.r.ratio===2
  const halves=block.stripes??task.halves
  const windows=split?halves.map((h,i)=>windowOf(h,focusRow,i?Math.floor(m/2):Math.ceil(m/2))):[]
  const sourceRows=windows.flatMap((win,i)=>win.map((_,j)=>i*Math.ceil(m/2)+j))
  const rows=split?windows.flat():windowOf(block.m,focusRow,m),cols=windowOf(task.n,out%p.n,n)
  const depth=windowOf(block.input,block.input.start,k)
  const dims={m:rows,n:cols,k:depth}
  const addresses=new Map()
  function bind(bank,port,localRows=rows) {
    const ws=port.prop==='workspace'
    const [a,b]=ws?['m','n']:port.axes
    const indices=[],offsets=[],values=[]
    const along=a==='m'?localRows:dims[a]
    for (const [i,x] of along.entries()) {
      for (const [j,y] of (dims[b]??[0]).entries()) {
        const original=a==='m' && split && localRows===rows?sourceRows[i]:i
        const old=b?bank.shape[1]*original+j:original
        addresses.set(bank.id+':'+old,bank.id+':'+indices.length)
        indices.push(b?x+','+y:String(x))
        offsets.push(ws?task.slot*p.baseM*p.baseN+(x-task.m.start)*task.n.size+y-task.n.start:b?x*p[b]+y:x)
        if (bank.values) values.push(bank.values[old])
      }
    }
    if (bank.values) bank.values=values
    bank.size=indices.length
    bank.shape=b?[along.length,dims[b].length]:[1,indices.length]
    bank.indices=indices
    bank.coordinates=indices
    bank.offsets=offsets
    if (bank.output || bank.id===run.primary || plan.directToUb && port.prop==='output' && bank.dtype==='FP16') bank.dtype=p.type
    bank.detail=(ws?task.buffer:port.shape)+(bank.dtype?' · '+bank.dtype:'')
  }
  for (const bank of tensors) bind(bank,p.ports[bank.id])
  for (const c of run.cores) {
    const vector=split && c.kind==='aiv'
    const localRows=vector?windows[c.number]:rows
    c.number=vector?core*2+c.number:core
    if (!localRows?.length) continue
    if (vector) c.note='行 '+localRows.join('、')+' · '+choice.id
    for (const bank of c.banks) bind(bank,p.ports[spec.banks[bank.id]],localRows)
  }
  const mapped=ref=>addresses.get(ref)
  const type=text=>plan.directToUb?text?.replace('→ FP16','→ '+p.type).replace('舍入到 FP16','舍入到 '+p.type):
    text?.replace(/\bFP16\b/g,p.type)
  const quant=doc.mathTemplate==='quant-matmul-fused'
  const values=new Map()
  for (const bank of tensors) bank.values?.forEach((v,i)=>values.set(bank.id+':'+i,v))
  for (const step of run.steps) {
    step.note=type(step.note).replace('三项',depth.length+' 项')
    if (plan.directToUb) {
      step.code=type(step.code)
      if (step.substage==='fix') step.note='按原输出块的行号分发到配对 AIV，只展示当前窗口内的有效行。'
    }
    for (const e of step.events) {
      if (e.note) e.note=type(e.note)
      if (e.code) e.code=type(e.code)
      e.rows=e.rows.filter(row=>{
        if (row.to && !addresses.has(row.to)) return false
        if (row.to) row.to=mapped(row.to)
        if (e.op==='mmad') row.read=[...row.read.slice(0,2*depth.length),...row.read.slice(2*k)]
        row.read=(row.read??[]).map(mapped)
        const args=row.read.map(ref=>values.get(ref))
        if ((quant || plan.directToUb) && depth.length<k && e.op!=='copy') row.value=evaluate(e,args,run.math)
        if (e.tag==='cast' && p.type==='BF16') row.value=bf16(args[0])
        if (row.to) values.set(row.to,row.value??args[0])
        return true
      })
    }
    step.events=step.events.filter(e=>e.rows.length)
  }
  run.tensors=tensors
  const focus=tensors.find(b=>b.output).offsets.indexOf(out)
  const summary=outputName(p,out)+' · K'+interval({start:depth[0],end:depth.at(-1)+1,size:depth.length})
  const hint=summary+' · 合成小矩阵仅展开选中窗口的点积，未计入其余 K 项。'
  if (plan.directToUb) run.expression=run.expression.replace('FP16(',p.type+'(')
  run.hint=hint
  run.meta=rows.length+'×'+cols.length+' · '+p.type
  run.dispatch=structuredClone(plan.dispatch.spec)
  run.dispatch.note=summary+' · '+plan.choice.name+' · 合成窗口，仅展开其中的点积。'
  const record={schema:'ascendc-flow/1',arch:doc.arch,name:doc.name,mathTemplate:doc.mathTemplate,meanings:doc.meanings,
    hostPolicies:doc.hostPolicies,tensors,focus,runs:[run]}
  return {record,summary,hint}
}

// Short K tails use the sample's small integral inputs. The positive
// series avoids cancellation when reconstructing the binary32 Erf result.
function erf(x) {
  let term=x,sum=x
  for (let i=1;i<=96;i++) {
    term*=2*x*x/(2*i+1)
    sum+=term
    if (Math.abs(term)<=Number.EPSILON*Math.abs(sum)) break
  }
  return 2/Math.sqrt(Math.PI)*Math.exp(-x*x)*sum
}

function evaluate(e,args,math) {
  const [a,b]=args
  const f=Math.fround,c=f(e.scalar)
  switch (e.op==='mmad'?e.op:e.tag??e.op) {
    case 'mmad': return args.reduce((sum,v,i)=>i%2?sum:f(sum+v*(args[i+1]??1)),0)
    case 'scale': case 'half': return f(a*c)
    case 'erf': return f(erf(a))
    case 'plus': return f(a+c)
    case 'deq': case 'z': case 'square': case 'cube': return f(a*b)
    case 'beta': return f(a*c)
    case 'sum': return f(a+b)
    case 'lower': return Math.max(a,c)
    case 'clip': case 'again': return Math.min(a,c)
    case 'poly': return math.coeffs.map(f).reduce((x,y)=>f(f(x*a)+y))
    case 'u': return f(a*(b??c))
    case 'exp': return f(Math.exp(a))
    case 'den': return f(a+1)
    case 'gelu': return e.op==='×'?f(a*b):f(a/b)
    case 'cast': {
      if (!a) return a
      const step=2**Math.max(-24,Math.floor(Math.log2(Math.abs(a)))-10)
      const x=a/step,lo=Math.floor(x)
      return step*(x-lo===.5?lo+(lo&1):Math.round(x))
    }
    default: throw Error('未知投影操作 '+e.op)
  }
}
