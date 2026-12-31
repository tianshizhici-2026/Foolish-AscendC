import { byId, setText } from './controls.js'
import {sourceAddress} from './provenance.js'
import {emptyGroup,lowest,routeLabel} from './copy.js'
import { operation } from './operations.js'

const phases = {
  example:'图中示例', read:'取数中', compute:'计算中', assign:'赋值中', return:'回传中',
  check:'检查中', transfer:'传输中', merge:'合并中', done:'已写入',
}
const toggle=(el,cls,value)=>el.classList.toggle(cls,!!value)
const fields=pairs=>pairs.map(([name,value])=>`${name} ${value}`).join('   ·   ')

export function instruction(plan,frame) {
  const {step,command}=frame
  if (!command) return [step.name,'等待',step.description,'']
  const d=plan.dispatch, choice=d.choices[command.choice]
  const test=choice?.checks[command.test]
  if (command.link==='input') return ['Host','读取参数',fields(d.inputs),'']
  if (command.link==='enter') return ['Host','核对资源',fields(d.resources),'']
  if (test) return [`Host · ${routeLabel(choice.name)}`,'判断',test.display,test.pass?'条件满足':'未满足']
  if (command.test!=null) return ['Host','选路',routeLabel(choice.name)+'   ·   '+choice.method,'']
  if (command.to==='decision') return ['Host','继续判断',`${routeLabel(choice.name)} → ${routeLabel(d.choices[command.choice+1]?.name ?? '')}`,'']
  const path=routeLabel(d.choices[d.selected].name)
  const route=[path,d.key==null ? '' : `Tiling Key = ${d.key}`,`BlockDim = ${d.blocks}`].filter(Boolean)
  return ['Host',command.ready?'下发':'选定',route.join('   →   '),fields(d.fields)]
}

function fit(el,text,limit) {
  setText(el,text)
  const units=[...text].reduce((n,c)=>n+(c.codePointAt(0)>255 ? 1.55 : 1),0)
  if (units*10>limit) {
    el.setAttribute('textLength',limit)
    el.setAttribute('lengthAdjust','spacingAndGlyphs')
  } else el.removeAttribute('textLength')
}

function showTokens(root,op,pick) {
  const terms=op.tokens.map(token=>{
    const {kind,text,rev}=token
    const symbol=(kind==='sign' && text!==',' && text!==')') || kind==='arrow'
    const el=document.createElement(symbol?'button':'span')
    el.className=`term ${kind}`
    if (!rev) {
      el.textContent=text
      if (symbol) {
        el.type='button'
        el.title=`定位到图中这一条 · ${op.short}`
        el.setAttribute('aria-label',el.title)
        el.onclick=()=>pick(op.u,false)
      }
      return el
    }
    const name=document.createElement('small')
    name.textContent=token.name
    const number=document.createElement('b')
    number.textContent=text
    el.append(name,number)
    el.classList.add(rev.cell.bank.color)
    el.dataset.term=rev.cell.uid
    const role={result:'写入值',key:'寻址',guard:'条件',input:'读取值'}[kind]
    el.title=`${role} · ${sourceAddress(rev.cell)} = ${text} · 在图中标出对应位置`
    return el
  })
  root.replaceChildren(...terms)
  root.scrollLeft=0
  return terms
}

// Reuse all SVG elements across frames. Only rebuild the small row of tokens
// when the displayed revision changes, never for the moving packet positions.
export function bindOperations(canvas,plan,nodes,pick) {
  const strip=byId('operation'), context=byId('op-context'), verb=byId('op-verb')
  const expression=byId('op-expression'), effect=byId('op-effect'), phase=byId('op-phase')
  const replay=byId('replay-op')
  const memory=canvas.querySelector('[data-memory-op]')
  const chips=Array.from(canvas.querySelectorAll('[data-op-core]'),el=>({
    el,id:Number(el.dataset.opCore),label:el.querySelector('.chip-verb'),
    formula:el.querySelector('.chip-formula'),title:el.querySelector('title'),
  }))
  for (const {el,edge} of nodes.edges) {
    setText(el.querySelector('title'),operation(edge.u).title+' · 点击查看这一条')
  }
  let current,terms=[],linked=[],hovered='',highlighted=false
  function highlight(id='',all=false) {
    if (id===hovered && all===highlighted) return
    hovered=id
    highlighted=all
    for (const el of linked) toggle(el,'op-hover',all || el.dataset.cell===id)
    for (const el of terms) toggle(el,'op-hover',id && el.dataset.term===id)
    toggle(strip,'op-highlight',all)
    toggle(canvas,'op-highlight',all)
  }
  function explore(node) {
    if (!current || !node) return highlight()
    const cell=node.closest('[data-cell],[data-term]')
    if (cell) return highlight(cell.dataset.term ?? cell.dataset.cell)
    highlight('',!!node.closest('.op-primary,#op-verb,button.term'))
  }
  strip.onpointerover=e=>explore(e.target)
  strip.onpointerleave=()=>highlight()
  verb.onclick=()=>current && pick(current.u,false)
  replay.onclick=()=>current && pick(current.u,true)
  function update(frame,mathBadge) {
    const {byCore,current:op,phase:stage}=frame.operations
    const u=op?.u
    const changed=current?.u!==u
    if (changed) highlight()
    current=op
    const store=u?.dest?.bank.space==='gm'
    toggle(memory,'off',!store)
    if (store) {
      fit(memory.querySelector('.chip-verb'),op.symbol,57)
      memory.dataset.opCore=String(op.core)
      memory.setAttribute('aria-label',op.title)
      setText(memory.querySelector('title'),op.title+' · 点击定位此次 GM 写入')
    }
    for (const chip of chips) {
      const {id,el}=chip, row=byCore[id]
      toggle(el,'off',!row)
      chip.u=row?.u
      if (!row) continue
      toggle(el,'op-primary',row===op)
      const title=row.title+' · 点击定位到此条完成时'
      setText(chip.title,title)
      el.setAttribute('aria-label',title)
      const badge=row===op?mathBadge:''
      fit(chip.label,badge||row.label,badge?74:63)
      fit(chip.formula,row.short,121)
    }
    for (const {el,edge} of nodes.edges) {
      toggle(el,'op-primary',edge.u===u)
      toggle(el,'op-active',byCore[edge.u.event.core.id]?.u===edge.u)
    }
    for (const el of linked) el.classList.remove('op-linked','op-hover')
    linked=[]
    strip.dataset.phase=stage
    replay.hidden=!u
    verb.disabled=!u
    if (!u) {
      const [owner,label,detail,outcome]=instruction(plan,frame)
      setText(context,owner)
      setText(verb,label)
      setText(expression,detail)
      setText(effect,outcome)
      setText(phase,'')
      expression.title=detail
      verb.removeAttribute('title')
      terms=[]
      return
    }
    // A cache slot reuses the address of its GM bank. Link its traffic only
    // when it belongs to this exact transfer. A previous value may already
    // have been overwritten; highlight its address without changing memory.
    const cells=new Set([...u.inputs,...u.controls,u.key,u.dest])
    const panel=nodes.edges.find(e=>e.edge.u===u)?.edge.panel
    for (const t of nodes.tiles) {
      const related=t.channel ? t.last?.update===u : cells.has(t.cell)
      if (!related || (t.panel && t.panel!==panel)) continue
      t.el.classList.add('op-linked')
      toggle(t.el,'op-hover',highlighted || t.cell.uid===hovered)
      linked.push(t.el)
    }
    if (changed) {
      setText(context,`${u.event.core.label} · ${op.unit}`)
      setText(verb,op.label)
      verb.title=op.title+' · 点击定位到此条完成时'
      setText(effect,op.effect)
      terms=showTokens(expression,op,pick)
      expression.title=[op.title,u.event.code || u.event.step.code,u.event.note].filter(Boolean).join('\n')
      if (u.dest?.bank.key==='logsumexp' && u.value===lowest) {
        setText(effect,emptyGroup)
        effect.title=emptyGroup
      } else effect.removeAttribute('title')
      replay.title=`慢放 ${u.event.core.label} 的这一条操作，完成后暂停`
    }
    const syncing=frame.step.barrier && !frame.overview && !frame.moving.length &&
      !plan.events.some(e=>e.step===frame.step && e.end>frame.time)
    const progress=stage==='done' && !u.dest ? '已检查' : phases[stage]
    const {batch,core}=u.event
    const count=!frame.overview && u.dest && batch.count>1 ?
      ` · 已到 ${core.events.filter(e=>e.batch===batch && e.end<=frame.time).length}/${batch.count}` : ''
    setText(phase,(syncing?'同步中':progress)+count)
  }
  return {update,explore,forCore:id=>chips.find(c=>c.id===Number(id))?.u}
}
