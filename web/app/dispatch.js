// A trace records the Host inputs and candidate order. Evaluate only small,
// explicit comparisons; never execute source text or a record as JavaScript.
const operators=new Map([
  ['==',(a,b)=>a===b],['!=',(a,b)=>a!==b],
  ['<',(a,b)=>a<b],['<=',(a,b)=>a<=b],
  ['>',(a,b)=>a>b],['>=',(a,b)=>a>=b],
  ['divisible',(a,b)=>a%b===0],
])
const symbols=new Map([['==','='],['!=','≠'],['>=','≥'],['<=','≤']])
const token=/^[A-Za-z][A-Za-z0-9_]{0,39}$/
function requireValue(ok,why) {
  if (!ok) throw Error(`Host 选路 · ${why}`)
}
function text(value,limit=40) {
  requireValue(typeof value==='string' && value.length>0 && value.length<=limit,'缺少文本或文本过长')
  return value
}
function key(value) {
  requireValue(token.test(text(value)),'标识应使用字母、数字或下划线')
  return value
}
function list(array,max,min=0) {
  requireValue(Array.isArray(array) && array.length>=min && array.length<=max,`需提供 ${min}–${max} 项`)
  return array
}
function scalar(value,facts) {
  if (typeof value==='string' && value.startsWith('$')) {
    const id=key(value.slice(1))
    requireValue(Object.hasOwn(facts,id),`缺少数值 ${id}`)
    value=facts[id]
  }
  requireValue(typeof value==='boolean' || Number.isSafeInteger(value) ||
    (typeof value==='string' && value.length>0 && value.length<=40), '参数应为安全整数、布尔值或简短文本')
  return value
}
function fields(items,max,facts) {
  return list(items,max,1).map(pair=>{
    const [name,value]=list(pair,2,2)
    return [text(name,20),String(scalar(value,facts))]
  })
}
function predicate(raw,facts,visited) {
  const label=text(raw.label,24)
  const op=raw.op, evaluate=operators.get(op)
  requireValue(evaluate,`不支持的比较符 ${String(op)}`)
  if (!visited) return {label,expression:'',pass:null,display:`${label}  未检查`}
  const a=scalar(raw.left,facts), b=scalar(raw.right,facts)
  requireValue(typeof a===typeof b,'比较值类型不同')
  if (!['==','!='].includes(op)) requireValue(typeof a==='number','大小与对齐比较需要整数')
  if (op==='divisible') requireValue(b>0,'对齐量应大于零')
  const pass=evaluate(a,b)
  const actual=pass ? op : ({'==':'!=','!=':'==','>':'<=','<':'>=','>=':'<','<=':'>'})[op]
  const expression=op==='divisible' ? `${a} % ${b} = ${a%b}` : `${a} ${symbols.get(actual)??actual} ${b}`
  const display=`${label}  ${expression}`
  const expected=op==='divisible' ? `${label}应能被 ${b} 整除` : `${label}要求 ${symbols.get(op)??op} ${b}`
  return {label,expression,pass,display,expected,short:op==='divisible'?expression:display}
}

// A procedural plan uses the same ordered checks as an element record.
export function matchingChoice(choices,facts) {
  return choices.find(item=>(item.checks??[]).every(c=>predicate(c,facts,true).pass))
}

function direct(route,count) {
  const [input,split,launch]=route
  return {
    capacity:3,selected:0,inputs:[['输入',input[1]]],resources:[['逻辑核',String(count)]],
    choices:[{name:split[0],method:split[1],checks:[],state:'hit',source:'',example:-1}],
    blocks:count,fields:[['启动',launch[0]],['参数',launch[1]]],note:split[1], legacy:true,
  }
}

export function dispatchFor(doc,run,route,count,sample) {
  const spec=run.dispatch
  if (!spec) return direct(route,count)
  const policy=key(spec.policy)
  const definitions=doc.hostPolicies
  requireValue(definitions && Object.hasOwn(definitions,policy),`未找到策略组 ${policy}`)
  const facts=spec.facts??{}
  const capacity=Math.max(3,...Object.values(definitions).map(value=>list(value,8,1).length))
  const ids=new Set()
  let selected=-1
  const choices=definitions[policy].map((entry,i)=>{
    const id=key(entry.id)
    requireValue(!ids.has(id),`候选策略重名 ${id}`)
    ids.add(id)
    const visited=selected<0
    let eligible=visited
    const checks=list(entry.checks??[],8).map(c=>{
      const result=predicate(c,facts,eligible)
      if (result.pass===false) eligible=false
      return result
    })
    if (eligible) selected=i
    // A jump switches to a complete recorded input, never to a forced branch.
    const example=eligible ? -1 : doc.runs.findIndex(r=>{
      const other=r.windows?.[sample]?.dispatch ?? r.dispatch
      return other?.policy===policy && other.selected===id
    })
    return {id,name:text(entry.name,26),method:text(entry.method,46),
      summary:entry.summary?text(entry.summary,32):'',
      source:entry.source ? text(entry.source,200) : '',checks,example,
      state:!visited?'skip':eligible?'hit':'miss'}
  })
  requireValue(selected>=0,'没有命中任何已记录策略')
  requireValue(choices[selected].id===spec.selected,`判断命中 ${choices[selected].name}，与本条 Kernel 记录不一致`)
  const emit=spec.emit
  requireValue(emit && Number.isInteger(emit.blocks) && emit.blocks>=count,'下发核数少于展示的逻辑核数')
  if (emit.key!=null) requireValue(Number.isSafeInteger(emit.key) && emit.key>=0,'无效的 Tiling Key')
  return {capacity,selected,choices,facts,inputs:fields(spec.inputs,3,facts),resources:fields(spec.resources,3,facts),
    resourceNote:spec.resourceNote ? text(spec.resourceNote,130) : '',
    source:spec.source?text(spec.source,130):'',
    blocks:emit.blocks,key:emit.key,fields:fields(emit.fields,2,facts),note:text(spec.note,130)}
}

// Only the leading Host time in a trace is subdivided. Kernel dependencies
// and times remain as recorded. These durations are explanatory weights.
export function commandSequence(dispatch,steps,end) {
  if (!end) return []
  const commands=[]
  let examined=0, ready=false
  function push(link,node,to,weight,extra={}) {
    commands.push({stage:commands.length,link,node,to,weight,examined,ready,...extra})
  }
  push('input','host','resources',.9)
  push('enter','resources','decision',.8)
  for (let i=0;i<=dispatch.selected;i++) {
    const option=dispatch.choices[i]
    const tests=option.checks.filter(c=>c.pass!==null)
    for (let k=0;k<Math.max(1,tests.length);k++) {
      if (k===tests.length-1 || !tests.length) examined=i+1
      push('probe'+i,'decision','decision',1.4,{choice:i,test:k})
    }
    if (i<dispatch.selected) push('next'+i,'decision','decision',.55,{choice:i})
  }
  push('emit'+dispatch.selected,'decision','launch',1.2,{choice:dispatch.selected})
  ready=true
  const boundary=commands.length
  push('pcie','launch','pcie',.85)
  push('ts','pcie','ts',.7)
  push('aiv','ts','aiv',1.1)
  const fit=(sequence,from,to)=>{
    const weight=sequence.reduce((n,item)=>n+item.weight,0)
    let total=0
    const at=()=>from+Math.round((to-from)*total/weight)
    for (const item of sequence) {
      item.begin=at()
      total+=item.weight
      item.finish=at()
    }
  }
  if (steps[0].finish<end) {
    fit(commands.slice(0,boundary),0,steps[0].finish)
    fit(commands.slice(boundary),steps[0].finish,end)
  } else fit(commands,0,end)
  return commands
}
