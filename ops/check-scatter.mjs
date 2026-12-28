// Run with node ops/check-scatter.mjs. Use the same compiler and trace graph as the element view.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compile, snapshot} from '../web/app/execution.js'
import {traceTarget} from '../web/app/provenance.js'
import {planBlocks} from '../web/app/blocks/plan.js'

const read=name=>JSON.parse(readFileSync(new URL('../web/data/'+name+'.json',import.meta.url)))
const doc=read('scatter-reduce'), model=read('scatter-reduce.blocks')
const expected=[[2,8,7,6],[8,6,4,-1],[5,9,12,4],[9,8,6,2]]
const values=bank=>bank.cells.map(c=>snapshot(c).value)
const load=['gm','l2','mte2','ub']

function checkOwner(flow,plan,c) {
  const rows=plan.byRow
  const [idx,src,base,out]=flow.global
  const index=values(idx), input=values(src)
  for (const bank of flow.global) {
    const vector=rows && bank===idx
    const shape=vector?'8':bank.size+' × 4096'
    assert.equal(bank.detail,shape+' · '+(bank===idx?'INT64':'FP32'))
    for (const cell of bank.cells) {
      assert.equal(cell.index,vector?String(cell.i):[cell.i,c].join(','))
      assert.equal(cell.offset,vector?cell.i:cell.i*4096+c)
    }
  }
  for (const core of flow.cores) {
    const {start,end}=plan.task(core.number).output
    const mask=index.map(r=>Number(start<=r*4096+c && r*4096+c<end))
    const hits=index.map((_,i)=>i).filter(i=>mask[i])
    const local=id=>core.banks.find(b=>b.key===id)
    assert.deepEqual(values(local('k')),index)
    assert.deepEqual(values(local('mask')),mask)
    const copies=core.events.flatMap(e=>e.updates).filter(u=>u.inputs.some(cell=>cell.bank===src))
    const sources=rows?hits:index.map((_,i)=>i)
    assert.deepEqual(copies.map(u=>u.inputs[0].i),sources)
    for (const [j,u] of copies.entries()) {
      assert.deepEqual(u.event.via,load)
      assert.equal(u.dest,local('s').cells[j])
      assert.equal(u.dest.index,String(sources[j]))
      assert.equal(u.value,input[sources[j]])
      if (rows) assert.equal(u.controls[0],local('mask').cells[sources[j]])
    }
    const updates=core.events.flatMap(e=>e.updates).filter(u=>u.key)
    assert.deepEqual(updates.map(u=>u.key.i),hits)
    for (const u of updates) {
      assert.equal(u.dest.index,String(index[u.key.i]))
      assert.equal(u.controls[0],local('mask').cells[u.key.i])
      assert.deepEqual(u.event.via,['ub',rows?'vector':'scalar','ub'])
    }
  }
  for (const cell of out.cells) {
    const r=cell.i, trace=traceTarget(cell)
    const terms=src.cells.filter(s=>index[s.i]===r)
    const data=terms.map(s=>input[s.i])
    const result=data.length?Math.max(...data):values(base)[r]
    assert.equal(snapshot(cell).value,result)
    assert.equal(cell.changes.length,1)
    assert.deepEqual(snapshot(cell).event.via,['ub','mte3','l2','gm'])
    assert.deepEqual([...trace.owners],[Math.floor(r/2)])
    const sources=bank=>bank.cells.filter(s=>trace.ids.has(s.uid)).map(s=>s.i)
    assert.deepEqual(sources(src),terms.map(s=>s.i))
    assert.deepEqual(sources(idx),sources(src))
    assert.deepEqual(sources(base),data.length?[]:[r])
    const formula=data.length>1?'max('+data.join(', ')+') = '+result:
      (data.length?'src['+terms[0].index:'self['+cell.index)+'] → '+result
    assert.equal(trace.equation,formula)
  }
}

assert.deepEqual(doc.samples.map(s=>s.label),['0','1','2','3'])
assert.equal(doc.runs.length,5)
for (const [i,run] of doc.runs.entries()) {
  // The legacy point scan has no block model. Atomic traces record only the facts they use.
  const plan=i && planBlocks(doc,model,{e:8,n:4,c:i>=3?4096:512,cores:2,ub:192,
    rank:i===4?1:2,type:'FP32',self:i===2,version:'optimized'})
  for (const [c,sample] of doc.samples.entries()) {
    const flow=compile(doc,i,c)
    const [idx,src,base]=flow.global
    assert.deepEqual([idx,src,base].map(values),sample.tensors.slice(0,3).map(t=>t.values))
    const result=flow.targets.map(cell=>snapshot(cell).value)
    assert.deepEqual(result,expected[c].map((v,r)=>i===2?Math.max(v,values(base)[r]):v))
    assert.equal(flow.cores.length,2)
    if (!plan) continue
    const d=flow.dispatch
    assert.equal(d.choices[d.selected].id,plan.choice.id)
    assert.deepEqual([d.blocks,d.key],[plan.r.blocks,plan.key])
    assert.deepEqual(d.fields,[['chunk',plan.r.chunk+(plan.byRow?' 行':' 项')],['tile',String(plan.r.tile)]])
    for (const [k,v] of Object.entries(d.facts)) assert.equal(v,plan.dispatch.facts[k],k)
    if (i>=3) {
      assert.deepEqual(d.facts,plan.dispatch.facts)
      checkOwner(flow,plan,c)
    }
  }
  console.log(run.label,'4 columns OK')
}
