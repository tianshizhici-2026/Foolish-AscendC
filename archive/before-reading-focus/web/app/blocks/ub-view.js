import {setText} from '../controls.js'
import {bytes,integer,interval} from './format.js'
import {identify} from './identities.js'
import {bufferSnapshot,feedGroups} from './storage.js'

const toggle=(el,key,value)=>el.classList.toggle(key,!!value)
const all=(el,q)=>Array.from(el.querySelectorAll(q))
const fit=(el,text,space)=>{
  setText(el,text)
  const width=[...text].reduce((s,c)=>s+(c.codePointAt(0)>255?16:9.7),0)
  if (width<=space) el.removeAttribute('textLength')
  else {
    el.setAttribute('textLength',space)
    el.setAttribute('lengthAdjust','spacingAndGlyphs')
  }
}
function capacity(node,geo) {
  const heading=node.querySelector('.b-ub .b-num')
  const allocation=heading.textContent
  let hover
  function report() {
    fit(heading,hover?.readout??allocation,189)
  }
  const bindings=all(node,'[data-allocation]').map(el=>{
    const tone=el.dataset.allocation
    const binding={el,tone,group:geo.buffers[tone],title:el.querySelector('title'),cells:all(el,'.b-used')}
    el.onpointerenter=()=>{hover=binding;report()}
    el.onpointerleave=()=>{hover=null;report()}
    return binding
  })
  return (sums,lane,overview)=>{
    for (const binding of bindings) {
      const {el,tone,title,cells,group}=binding
      const n=Math.min(sums.get(tone)??0,group.size)
      toggle(el,'b-occupied',n>0)
      toggle(el,'b-lit',lane.item && !lane.item.skip && lane.item.affected.includes(tone))
      const used=overview?'分配 '+bytes(group.size):'有效 '+bytes(n)+' / '+bytes(group.size)
      binding.readout=group.name+' · '+(overview?'分配 ':'有效 ')+bytes(overview?group.size:n)
      const desc=group.name+' · '+used+'\n'+group.detail
      setText(title,desc)
      el.setAttribute('aria-label',desc)
      let left=overview?0:n
      cells.forEach((cell,i)=>{
        const {width,bytes}=group.cells[i]
        const ratio=Math.min(1,left/bytes)
        cell.setAttribute('width',ratio?Math.min(width,Math.max(1,ratio*width)):0)
        left=Math.max(0,left-bytes)
      })
    }
    if (hover) report()
  }
}

function feedView(node) {
  const root=node.querySelector('.ub-feed')
  const title=root.querySelector('title'),tag=root.querySelector('.ub-tile-no')
  const note=root.querySelector('.ub-feed-note')
  const members=all(root,'[data-operand]').map(el=>({el,name:el.querySelector('.ub-name'),title:el.querySelector('title')}))
  return ({ref,note:hint,operands},overview)=>{
    identify(root,ref)
    toggle(root,'quiet',!!hint)
    toggle(root,'loaded',!hint && operands.some(m=>m.size))
    setText(note,hint)
    fit(tag,ref?.tag??'',55)
    const lines=[]
    for (const [i,{el,name,title}] of members.entries()) {
      const current=operands[i]
      if (!current || hint) {
        toggle(el,'off',true)
        continue
      }
      const {tone,reading,ready,size,detail}=current
      el.setAttribute('class',`ub-operand ${tone}${reading?' reading':''}${ready?' ready':''}`)
      fit(name,current.name,65)
      const label=detail+' · '+(reading?'搬入中':size?bytes(size):overview?'按块换入':'待搬入')
      setText(title,label)
      lines.push(label)
    }
    const msg=hint || [ref?.tag+' · '+interval(ref?.range),...lines].join('\n')
    setText(title,msg)
    root.setAttribute('aria-label',msg)
  }
}

function resultView(node,plan) {
  const root=node.querySelector('.ub-result')
  const title=root.querySelector('title'),code=root.querySelector('.ub-id')
  const amount=root.querySelector('.ub-size'),status=root.querySelector('.ub-state')
  return result=>{
    const {ref,held,range,state,id,updating,locked,draining,written,local}=result
    identify(root,ref)
    toggle(root,'occupied',!!held)
    toggle(root,'locked',locked)
    toggle(root,'updating',updating)
    toggle(root,'draining',draining)
    toggle(root,'released',written)
    root.dataset.status=state
    root.dataset.items=held?.count??0
    fit(code,id,locked?49:72)
    code.setAttribute('x',locked?861:848)
    const n=range?.size??0
    const count=plan.byRow?n/plan.p.c:n
    const size=written?'已释放':id==='—'?'':integer(count)+(plan.byRow?' 行':' 项')
    fit(amount,size,93)
    fit(status,state,72)
    const source=plan.loop.initial?.port.name
    const route=(source?source+' → ':'')+'UB → '+plan.loop.output.name
    const info=held?`有效 ${integer(held.count)} 项 · ${bytes(held.bytes)}`:written?'本次写回已到达 GM。':'尚无有效结果。'
    const message=id==='—'?state:[local?'本核局部副本':id+' · '+route,interval(range)+' · '+state,info,
      plan.loop.why].join('\n')
    setText(title,message)
    root.setAttribute('aria-label',message)
  }
}

export function bindBuffer(node,geo,plan) {
  const normal=feedGroups(plan),final=feedGroups(plan,true)
  const fill=capacity(node,geo),feed=feedView(node),result=resultView(node,plan)
  geo.operands={normal,final}
  return (lane,overview,time)=>{
    const groups=lane.section==='finish'?final:normal
    const snapshot=bufferSnapshot(plan,lane,overview,time,groups)
    fill(snapshot.occupancy,lane,overview)
    feed(snapshot.feed,overview)
    result(snapshot.result)
  }
}
