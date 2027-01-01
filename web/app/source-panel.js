import {byId} from './controls.js'
import {read as readData} from './library.js'
import {escape} from './svg.js'
import {captureSync,resolveSync,syncAnchors} from './timeline-sync.js'

const token=/\/\/.*|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)[uUlLfF]*\b|[a-zA-Z_]\w*/g
const keyword=/^(?:auto|bool|break|case|class|const|constexpr|continue|double|else|false|float|for|half|if|inline|int|u?int\d+_t|return|sizeof|static|static_cast|reinterpret_cast|struct|template|true|typename|using|void|while|__\w+__)$/
function highlight(line) {
  let html='',start=0
  for (const {0:word,index} of line.matchAll(token)) {
    html+=escape(line.slice(start,index))
    const type=word.startsWith('/')?'comment':keyword.test(word)?'keyword':
      /^[0-9"]/.test(word)?'number':/^(?:[A-Z]|asc_)/.test(word)?'api':null
    html+=type?'<span class="src-'+type+'">'+escape(word)+'</span>':escape(word)
    start=index+word.length
  }
  return html+escape(line.slice(start))
}

// Match only recorded metadata. Keywords separated by | are alternatives,
// with exact port and route selectors to disambiguate adjacent transfers.
function score(mark,sync,op,route,event) {
  if (mark.stage!==sync.stage) return 0
  const exact=mark.substage===sync.substage
  if (!exact && sync.substage && mark.match) return 0
  if (!mark.match) return exact?4:mark.substage===mark.stage?2:1
  const text=[op?.label,op?.name,op?.code,op?.kind,op?.engine,event?.tag,event?.op].join(' ')
  const found=mark.match.split('|').some(key=>key.startsWith('port=')?
    key===('port='+sync.port).toLowerCase():key.startsWith('route=')?key==='route='+route:text.includes(key))
  return found?(exact?8:6):0
}

export function sourcePanel(seek) {
  const legend=byId('block-legend'),toggle=byId('source-toggle'),panel=byId('source-panel')
  const code=byId('source-code'),file=byId('source-file'),menu=byId('source-snippets')
  let wanted=false,library,loading,context,timeline,view,clock
  let snippets=[],marks=[],shown,active,manual,anchors,address
  const links=new Map()
  function center() {
    const line=code.querySelector('.active')
    if (!line) return
    code.scrollTop=line.offsetTop-(code.clientHeight-line.offsetHeight)/2
  }
  function display() {
    const open=wanted && snippets.length>0
    toggle.setAttribute('aria-pressed',String(open))
    panel.hidden=!open
    if (open && legend.hidden) legend.dispatchEvent(new Event('legendopen'))
    if (open) {
      const {time,overview}=clock()
      update(time,overview)
      center()
    }
  }
  function configure() {
    snippets=library?.[context.id]?.snippets.filter(s=>!s.routes || s.routes.includes(context.route))??[]
    toggle.disabled=!snippets.length
    marks=snippets.flatMap(snippet=>snippet.marks.map(m=>({...m,snippet})))
    shown=active=manual=address=anchors=null
    links.clear()
    code.replaceChildren()
    menu.replaceChildren(...snippets.map(s=>new Option(s.title,s.id)))
    menu.hidden=snippets.length<2
    display()
  }
  async function change(open) {
    wanted=open
    if (open && !library) {
      loading??=readData('source-snippets.json')
      try { library=await loading }
      catch {
        wanted=false
        loading=null
        toggle.title='源码加载失败，点击重试'
        return
      }
      toggle.title='展开或收起对应 AscendC 源码 · C'
      configure()
    } else display()
  }
  toggle.onclick=()=>change(!wanted)
  byId('source-close').onclick=()=>{change(false);toggle.focus({preventScroll:true})}
  legend.addEventListener('legendcollapse',()=>change(false))
  menu.onchange=()=>{
    manual=snippets.find(s=>s.id===menu.value)
    render(manual,manual===active?.snippet?active:null)
  }
  if (typeof ResizeObserver==='function') new ResizeObserver(center).observe(code)

  function bind(source,next,nextView,getClock) {
    context=source
    timeline=next
    view=nextView
    clock=getClock
    if (library) return configure()
    toggle.disabled=source.id.startsWith('local:')
  }

  function index(state) {
    anchors=syncAnchors(timeline,state)
    links.clear()
    for (const mark of marks) {
      if (mark.stage==='host' && score(mark,mark,null,context.route)) links.set(mark,null)
    }
    // Only link a line if that instruction exists on this route and tile.
    // A specific match (e.g. normalization) takes precedence over the general one.
    for (const span of anchors) {
      const op=span.op??span.step
      const ranks=marks.map(mark=>score(mark,span,op,context.route,span.events?.[0].event))
      const best=Math.max(...ranks)
      marks.forEach((mark,i)=>{
        if (ranks[i]===best && best && !links.has(mark)) links.set(mark,span)
      })
    }
  }
  function jump(mark) {
    const anchor=links.get(mark),point=context.point()
    const target=resolveSync(timeline,{...mark,fraction:.5,changed:true},
      {point,lane:view.lane(),anchor})
    const committed=anchor?.events?.filter(e=>e.event.end===target.time)
    const chosen=committed?.reduce((best,e)=>!best || e.score>best.score?e:best,null)
    view.pinSource?.(chosen?.event)
    manual=mark.snippet
    active=null
    seek(target.time)
  }
  function render(snippet,mark) {
    if (shown!==snippet) {
      shown=snippet
      menu.value=snippet.id
      const {file:path,lines,startLine}=snippet
      const range=startLine+'–'+(startLine+lines.length-1)
      const filename=document.createElement('span')
      filename.textContent=path.split('/').at(-1)
      const numbers=document.createElement('span')
      numbers.textContent=range
      file.replaceChildren(filename,numbers)
      file.title=path+' · '+range
      const clickable=marks.filter(m=>m.snippet===snippet && links.has(m))
      const rows=lines.map((line,i)=>{
        const link=clickable.find(m=>m.lines.includes(i))
        const row=document.createElement(link?'button':'div')
        row.className=link?'src-line linked':'src-line'
        row.innerHTML='<span class="src-num">'+(startLine+i)+'</span><code>'+highlight(line)+'</code>'
        if (link) {
          row.type='button'
          row.title='跳到对应步骤'
          row.onclick=()=>jump(link)
        }
        return row
      })
      code.replaceChildren(...rows)
      code.scrollTop=code.scrollLeft=0
    }
    for (const row of code.querySelectorAll('.active')) row.classList.remove('active')
    if (mark) {
      for (const i of mark.lines) code.children[i].classList.add('active')
      center()
    }
  }
  function update(time,overview) {
    const point=context.point(),lane=view.lane()
    const key=[lane,point?.core,point?.round,point?.tile,point?.out].join('/')
    const state={time,overview,lane,point,core:point?.core}
    if (key!==address) {
      index(state)
      address=key
      shown=null
    }
    state.anchors=anchors
    state.event=view.current?.()
    state.frame=timeline.at(time)
    const sync=captureSync(timeline,state)
    const op=state.frame.event?.op??state.frame.step
    let best=0,next
    for (const mark of marks) {
      const rank=score(mark,sync,op,context.route,state.event)
      if (rank>best) { next=mark;best=rank }
    }
    next??=marks.find(m=>m.stage===sync.stage)??marks.find(m=>m.stage!=='host')
    if (next===active && shown) return
    if (active && next!==active) manual=null
    active=next
    const snippet=manual??next.snippet
    render(snippet,snippet===next.snippet?next:marks.find(m=>m.snippet===manual &&
      score(m,sync,op,context.route,state.event)===best))
  }
  return {bind,update,get open(){return !panel.hidden}}
}
