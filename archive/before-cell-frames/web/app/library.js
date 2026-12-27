import { inspectRecord } from './execution.js'
import { byId, picker } from './controls.js'

const limit = 1024 * 1024
async function read(path) {
  const response = await fetch(new URL(`../data/${path}`,import.meta.url), {cache:'no-cache'})
  if (!response.ok) throw Error(`${path} 加载失败（${response.status}）`)
  const bytes=await response.blob()
  if (bytes.size>limit) throw Error('单份记录最多 1 MiB')
  return JSON.parse(await bytes.text())
}
function showError(error) {
  const message=byId('notice')
  message.hidden=false
  message.textContent=`无法加载数据。${error.message}`
  const close=document.createElement('button')
  close.type='button'
  close.textContent='关闭'
  close.onclick=()=>{message.hidden=true}
  message.append(close)
}

export async function library(render) {
  const menu=byId('operator'), local=byId('local-file')
  const records=new Map()
  let active
  const options=()=>{
    menu.replaceChildren()
    for (const [id,entry] of records) menu.add(new Option(entry.name,id))
    menu.add(new Option('导入本地 JSON…','import:'))
    if (active) menu.add(new Option('保存当前记录…','save:'))
    menu.value=active?.id ?? ''
    menu.disabled=false
  }
  function controls() {
    if (!active) return
    const {id,doc,run,sample}=active
    picker(byId('paths'),doc.selector ?? '路径',doc.runs,run,i=>open(id,i,sample))
    picker(byId('samples'),doc.sampleLabel ?? '样例',doc.samples,sample,i=>open(id,run,i))
    menu.value=id
  }
  function open(id,run,sample) {
    const doc=records.get(id).doc
    run ??= doc.default ?? 0
    sample ??= doc.defaultSample ?? 0
    try {
      const same=active?.id===id
      render(doc,run,sample,same,same && active.run===run,i=>open(id,i,sample))
    } catch (error) {
      controls()
      showError(error)
      return false
    }
    active={id,doc,run,sample}
    byId('notice').hidden=true
    document.title=`${doc.name} · ${doc.runs[run].label} | Ascend 910B`
    controls()
    const url=new URL(location.href)
    if (!id.startsWith('local:')) {
      url.searchParams.set('op',id)
      url.searchParams.set('run',run)
      if (doc.samples) url.searchParams.set('sample',sample)
      else url.searchParams.delete('sample')
    } else {
      for (const key of ['op','run','sample']) url.searchParams.delete(key)
    }
    if (url.href!==location.href) history.replaceState(null,'',url)
    return true
  }
  // Only fetch the chosen record. Adding more operators increases the
  // catalog length, not the number of traces downloaded on first load.
  async function load(id,params) {
    menu.disabled=true
    try {
      const entry=records.get(id)
      entry.doc ??= inspectRecord(await read(entry.file))
      const readIndex=(name,items)=>{
        const str=params?.get(name)
        return /^\d+$/.test(str) && items?.[+str] ? +str : undefined
      }
      open(id,readIndex('run',entry.doc.runs),readIndex('sample',entry.doc.samples))
    } catch (error) { showError(error) }
    finally { options() }
  }
  menu.onchange=()=>{
    const id=menu.value
    if (id==='import:' || id==='save:') {
      menu.value=active?.id ?? ''
      if (id==='import:') local.click()
      else {
        const json=new Blob([JSON.stringify(active.doc,null,2)],{type:'application/json'})
        const data=json.size<=limit ? json : new Blob([JSON.stringify(active.doc)],{type:'application/json'})
        const link=document.createElement('a')
        link.href=URL.createObjectURL(data)
        link.download=`${active.doc.name}.json`
        link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),1000)
      }
      return
    }
    load(id)
  }
  local.onchange=async()=>{
    const file=local.files[0]
    local.value=''
    if (!file) return
    try {
      if (file.size>limit) throw Error('请将数据记录控制在 1 MiB 以内')
      const doc=inspectRecord(JSON.parse(await file.text()))
      const id='local:'+records.size
      records.set(id,{doc,name:doc.name+' · 本地'})
      if (!open(id)) records.delete(id)
      options()
    } catch (error) { showError(error) }
  }
  try {
    const catalog=await read('catalog.json')
    for (const {name,file} of catalog.records) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*\.json$/.test(file)) continue
      records.set(file.slice(0,-5),{name,file})
    }
    if (!records.size) throw Error('目录里没有可用的记录')
    const params=new URLSearchParams(location.search)
    const id=records.has(params.get('op')) ? params.get('op') : records.keys().next().value
    await load(id,params)
  } catch (error) {
    showError(error)
    options()
  }
}
