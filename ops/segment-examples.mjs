// Regenerate just the three built-in element projections after editing
// the CSR descriptor. The ordered kernel predicates live in the flow file.
import {readFileSync,writeFileSync} from 'node:fs'
import {planBlocks} from '../web/app/blocks/plan.js'
import {softmaxRun} from '../web/app/blocks/softmax.js'
import {compile} from '../web/app/execution.js'

const data=suffix=>new URL('../web/data/segment-softmax-aggregate'+suffix+'.json',import.meta.url)
const read=suffix=>JSON.parse(readFileSync(data(suffix),'utf8'))
const doc=read(''),model=read('.blocks')
doc.runs=model.segment.examples.map(config=>{
  const plan=planBlocks(doc,model,config)
  const points=Array.from({length:plan.p.n},(_,s)=>plan.locate(s*plan.p.width))
  return softmaxRun(plan,points)
})
doc.runs.forEach((_,i)=>compile(doc,i))
const json=JSON.stringify(doc,null,2).replace(/\[\s+("[^"\n]+"|[-\d.]+)(,\s+("[^"\n]+"|[-\d.]+))*\s+\]/g,
  m=>JSON.stringify(JSON.parse(m)))
writeFileSync(data(''),json+'\n')
