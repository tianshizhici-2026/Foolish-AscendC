import {byId} from './controls.js'

function groupRecords(records,repos) {
  const groups=new Map(repos.map(repo=>[repo.name,{...repo,branches:new Map()}]))
  for (const [id,entry] of records) {
    const name=entry.repo
    if (!groups.has(name)) groups.set(name,{name,branches:new Map()})
    const {branches}=groups.get(name)
    if (!branches.has(entry.arch)) branches.set(entry.arch,{items:[]})
    branches.get(entry.arch).items.push({id,entry})
  }
  return groups
}

const clone=id=>byId(id).content.firstElementChild.cloneNode(true)

export function operatorMenu({select,importFile,save}) {
  const trigger=byId('operator'), picker=trigger.parentElement
  const panel=byId('operator-menu'), input=byId('operator-filter')
  const list=byId('operator-list'), download=byId('operator-save')
  let groups, activeId, visible=[], cursor

  function highlight(row,center=false) {
    cursor?.classList.remove('highlight')
    cursor=row
    if (!row) {
      input.removeAttribute('aria-activedescendant')
      return
    }
    row.classList.add('highlight')
    input.setAttribute('aria-activedescendant',row.id)
    // Scroll only the list, never the page or the diagram behind it.
    const top=row.offsetTop, bottom=top+row.offsetHeight
    if (center) list.scrollTop=(top+bottom-list.clientHeight)/2
    else if (top<list.scrollTop) list.scrollTop=top
    else if (bottom>list.scrollTop+list.clientHeight) list.scrollTop=bottom-list.clientHeight
  }

  function filter() {
    const terms=input.value.trim().toLowerCase().split(/\s+/)
    visible=[]
    for (const group of groups.values()) {
      let count=0
      for (const branch of group.branches.values()) {
        const start=count
        for (const {row,keywords} of branch.items) {
          row.hidden=!terms.every(term=>keywords.includes(term))
          if (row.hidden) continue
          count++
          visible.push(row)
        }
        branch.section.hidden=count===start
      }
      group.section.hidden=!count
    }
    byId('operator-empty').hidden=!!visible.length
    list.scrollTop=0
    const current=visible.find(row=>row.dataset.id===activeId)
    highlight(current??visible[0],!!current)
  }

  function close(restoreFocus=true) {
    panel.hidden=true
    trigger.setAttribute('aria-expanded','false')
    input.value=''
    highlight(null)
    if (restoreFocus) trigger.focus({preventScroll:true})
  }
  function open() {
    if (trigger.getAttribute('aria-disabled')==='true') return
    panel.hidden=false
    trigger.setAttribute('aria-expanded','true')
    filter()
    input.focus({preventScroll:true})
  }
  trigger.onclick=()=>panel.hidden?open():close()
  trigger.onkeydown=event=>{
    if (panel.hidden && (event.key==='ArrowDown' || event.key==='ArrowUp')) {
      event.preventDefault()
      open()
    }
  }
  input.oninput=filter
  // Handle Escape before the document's legend shortcut, even after a
  // pointer click on a non-focusable group heading.
  document.addEventListener('keydown',event=>{
    if (panel.hidden || event.isComposing) return
    if (event.key==='Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault()
      input.focus({preventScroll:true})
      const index=visible.indexOf(cursor)+(event.key==='ArrowDown'?1:-1)
      if (visible.length) highlight(visible[(index+visible.length)%visible.length])
    } else if (event.key==='Enter' && event.target===input) {
      event.preventDefault()
      cursor?.click()
    }
  },true)
  function outside(event) {
    if (!panel.hidden && !picker.contains(event.target)) close(false)
  }
  document.addEventListener('pointerdown',outside)
  document.addEventListener('click',outside)
  document.addEventListener('focusin',outside)
  byId('operator-import').onclick=()=>{close();importFile()}
  download.onclick=()=>{close();save()}

  function update(records,repos,id) {
    activeId=id
    groups=groupRecords(records,repos)
    const current=records.get(id)
    const repo=groups.get(current?.repo)
    const badge=current?.arch??''
    byId('operator-repo').dataset.arch=badge
    byId('operator-repo').textContent=badge
    byId('operator-name').textContent=current?.name??'选择算子'
    trigger.setAttribute('aria-label',current?`切换算子，当前为 ${repo.name} 的 ${badge} ${current.name}`:'选择算子或导入数据')
    download.disabled=!current
    list.replaceChildren()
    let index=0
    for (const group of groups.values()) {
      const section=group.section=clone('operator-group')
      section.setAttribute('aria-label',group.name)
      section.querySelector('strong').textContent=group.name
      group.branches=new Map([...group.branches].sort(([a],[b])=>a.localeCompare(b)))
      for (const [arch,branch] of group.branches) {
        const sub=branch.section=clone('operator-arch')
        sub.dataset.arch=arch
        sub.setAttribute('aria-label',arch)
        sub.querySelector('span').textContent=arch
        for (const item of branch.items) {
          const {name}=item.entry
          const row=item.row=clone('operator-option')
          row.id='operator-item-'+index++
          row.dataset.id=item.id
          row.setAttribute('aria-selected',String(item.id===id))
          row.querySelector('strong').textContent=name
          item.keywords=[group.name,group.badge,arch,name,item.id].join(' ').toLowerCase()
          row.onclick=()=>{
            close()
            if (item.id!==activeId) select(item.id)
          }
          sub.append(row)
        }
        section.append(sub)
      }
      list.append(section)
    }
    trigger.disabled=false
    trigger.removeAttribute('aria-disabled')
  }
  return {update,busy:()=>trigger.setAttribute('aria-disabled','true')}
}
