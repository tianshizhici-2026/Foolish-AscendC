import {zoomHint} from '../zoom-bridge.js'
import {centerText,escape,fitted,label,path,rect,glyph,icon,unit} from '../svg.js'
import {integer as n,interval} from './format.js'
import {axisDescription,partTitle,primaryDescription,segments,tileDomain} from './tiling.js'
import {partitionId,tileId} from './identities.js'

// Coordinates stay fixed through planning, the launch and Kernel loops.
// The two rulers have independent coordinate domains and true-width tails.
export const track={x:408,w:792,outer:44,inner:150,h:35}
export const rack={x:1244,y:48,h:43,pitch:49,start:1335,step:60}
export const capacity={x:35,w:330,y:70}
export const apiPositions=[275,627,1097,1632]
export const colorFor=(timeline,core)=>{
  const i=timeline.visible.findIndex(m=>m.id===core)
  return i<0?'remote':'unit-'+i
}
const title=t=>`<title>${escape(t)}</title>`
const end=(x,y,s,cls)=>label(x,y,s,cls,'end')
const button=(attrs,name,body,cls)=>`<g ${attrs} role="button" tabindex="0" aria-label="${escape(name)}" class="${cls}">${title(name)}${body}</g>`
export function planningLayout(model) {
  const header=model.api?59:0,top=header+171
  return {header,top,height:top+284}
}

// The device receives bounds, not an expanded list of work. The exact
// TilingData and decisions stay accessible from the three Host blocks.
export function hostBoxes(plan) {
  return (id,x,w,cy,name,symbol,rows)=>{
    const y=cy-70
    let art=title(rows.map(([k,v])=>k+'  '+v).join('\n'))+
      rect(x,y,w,140,'control-body',12)+icon(x+14,y+13,glyph[symbol])+
      label(x+46,y+32,name,'host-title')
    if (id==='host') {
      const ports=Object.values(plan.p.ports).filter(p=>!plan.program.commit.targets.includes(p.key))
      const cell=(w-24)/Math.max(1,ports.length)
      for (const [i,p] of ports.entries()) {
        const cx=x+12+(i+.5)*cell
        art+=`<g class="host-tensor ${p.tone}">`
        for (let j=0;j<6;j++)
          art+=rect(cx-Math.min(23,cell*.45)+(j%3)*Math.min(16,cell*.3),y+55+Math.floor(j/3)*15,Math.min(14,cell*.26),13,'host-pixel',2.2)
        art+=fitted(cx,y+113,p.name,'host-port',cell-4,10,'middle')+'</g>'
      }
    } else if (id==='resources') {
      for (const [i,key] of ['aiv','ub'].entries()) {
        const mid=x+w*(.25+.5*i)
        art+=rect(mid-27,y+50,54,40,'host-resource',8)+icon(mid-12,y+60,glyph[key])+
          centerText(mid,y+116,i?'每核 UB':plan.p.cores+(plan.cv?' 组 CV':' 个核'),'host-resource-name')
      }
    } else {
      const dx=(w-38)/2
      for (const [i,text] of [plan.r.owner+'分区',plan.loop.axis+'块'].entries()) {
        const mid=x+14+dx/2+i*(dx+10)
        art+=rect(mid-26,y+52,52,35,i?'host-t':'host-p',i?18:6)+
          centerText(mid,y+76,i?'T':'P','host-code')+
          centerText(mid,y+115,text,'host-resource-name')
      }
      art+=centerText(x+w/2,y+95,'等待切分','host-wait')
    }
    return unit('host',art,`host-box stage-${id}`,id)
  }
}

function apiStrip() {
  const labels=[
    ['查询','aclnnXxxGetWorkspaceSize','张量描述与属性'],
    ['准备','workspaceSize + executor','按需提供工作区'],
    ['执行','aclnnXxx','workspace · executor · stream']
  ]
  let art=rect(15,8,1641,47,'api-bg',10)+label(29,38,'aclnn','api-name')+
    label(99,37,'框架调用（了解即可）','api-note')+path('M251 17v29','hairline')
  for (let i=0;i<3;i++) {
    const x=apiPositions[i],end=apiPositions[i+1]
    const [step,name,desc]=labels[i]
    const w=end-x-26
    art+=button(`data-api="${i}"`,`${step} · ${name} · ${desc}。此处为通用接口示意，不推断内部调用时刻。`,
      rect(x-8,14,w+7,33,'api-node',6)+centerText(x+w/2,36,['查询工作区','准备工作区与执行器','提交流执行'][i],'api-no'),
      'api-step')
    if (i<2) art+=path(`M${end-22} 30h12m-5-5 5 5-5 5`,'api-arrow')
  }
  return '<g class="api-flow">'+art+rect(apiPositions[0],50,0,3,'api-progress',1.5)+'</g>'
}

// A slot can summarize multiple adjacent logical cuts. It remains clickable
// over its entire extent, even when the individual cuts cannot be drawn.
export function rulerArt(model,plan,timeline,axis,outer) {
  const parts=outer?model.parts:segments(axis)
  const y=outer?track.outer:track.inner
  let art=rect(track.x,y,track.w,track.h,'tl-blank',5)
  for (const [i,part] of parts.entries()) {
    const {first,end,range}=part
    const w=part.fraction*track.w
    const x=track.x+part.left*track.w
    const single=first+1===end
    const code=outer?partitionId(first,end):tileId(first,end)
    const block=plan.matmul && !outer && single?plan.slice(axis.task,first):null
    const hint=block?code+' · '+(block.vector?'UB 行'+block.stripes.map(interval).join(' + '):'K'+interval(block.sub)):outer && single?code+' · '+partTitle(model,plan,first):
      `${axis.name} ${code} · ${interval(range)}  共 ${n(range.size)} ${axis.unit}`
    const tone=outer?single?colorFor(timeline,first%plan.r.blocks):'remote':'inner-color'
    const t=plan.matmul && outer && single?plan.task(first%plan.r.blocks,Math.floor(first/plan.r.blocks)):null
    const tail=t?t.m.size<plan.p.baseM || t.n.size<plan.p.baseN:
      block?(block.vector?block.stripes.some(s=>s.size<block.task.limit):block.sub.size<plan.p.baseK):i===parts.length-1 && axis.tail
    const text=w>=code.length*6.5+8?fitted(x+w/2,y+23,code,'tl-piece-no',w-8,9.6,'middle'):''
    const edge=outer && single && w>11?rect(x+3,y+6,3.5,track.h-12,'tl-part-owner',1.75):''
    const marker=tail?path(`M${x+w-8} ${y}h8v8Z`,'tl-tail'):''
    art+=button(`data-${outer?'part':'slice'}="${i}" data-first="${first}" data-end="${end}"`,hint+'\n点击定位到对应区间 · 选中后'+zoomHint,
      rect(x,y,w,track.h,'tl-piece-bg',Math.min(w/3,outer?4:track.h/2))+edge+text+marker+
      (i?path(`M${x} ${y-1}v${track.h+2}`,'tl-break'):''),
      `tl-piece ${block?.vector?'matrix-vector ':''}${tone}${tail?' tail':''}`)
  }
  art+=rect(track.x,y,0,track.h,'tl-rest',0)+
    centerText(track.x+track.w/2,y+23,axis.name+' · 等待切分','tl-whole')+
    `<g class="tl-knife off">${path(`M0 ${y-3}v${track.h+6}`,'tl-cut-line')}${path(`M-6 ${y-6}h12l-6 8Z`,'tl-cut-tip')}</g>`
  return art
}

function rulerRelation(plan) {
  // Segmented loops retain a whole result but only read the current segment.
  const nested=plan.segmented || !plan.loop.whole
  const mid=track.x+track.w/2,y=(track.outer+track.h+track.inner)/2
  const art=nested?path('','tl-zoom-fill')+path('','tl-zoom-edges'):
    path(`M${track.x} ${y}h${track.w}`,'hairline')+
    rect(mid-152,y-15,304,30,'tl-shared-bg',15)+
    centerText(mid,y+5.5,'独立输入 · 每个 P 都要扫完下面全部 T','tl-shared-text')
  return `<g class="tl-relation off" data-relation="${nested?'nested':'shared'}">${art}</g>`
}

function ruler(plan,timeline,axis,outer) {
  const {host:{model}}=timeline
  // Keep both captions outside the fan, even for the first and last P.
  const name=outer?'primary':'inner',y=outer?27:208
  const summary=outer?primaryDescription(plan,axis):axisDescription(axis)
  const hint=outer?[model.sizing.reasoning,model.sizing.formula,model.packet.source]:
    [plan.loop.origin,axis.description,plan.loop.why]
  return `<g class="tl-ruler" data-ruler="${name}">`+
    title(hint.join('\n'))+
    label(track.x,y,outer?axis.name:axis.name+'小块','tl-heading')+
    end(834,y,summary,'tl-equation')+
    `<g class="tl-strip">${rulerArt(model,plan,timeline,axis,outer)}</g>`+
    centerText(956,y,'','tl-description')+
    button(`data-last="${name}"`,'跳至最后一块，按实际长度定位',
      rect(1080,y-19,120,27,'tl-link-bg',5)+centerText(1140,y,'','tl-jump-text'),'tl-jump')+'</g>'
}

export function binPlan(machine,round=0) {
  const n=machine.summary.cycles?machine.rounds:0
  if (n<=4) return Array.from({length:n},(_,i)=>i)
  const first=Math.min(Math.max(1,round-1),n-3)
  return [0,first,first+1,n-1]
}
export function binX(slot) { return rack.start+slot*rack.step }
export function binsArt(plan,timeline,m,round=0) {
  const {model}=timeline.host
  return binPlan(m,round).map((k,i)=>{
    const id=m.id+k*plan.r.blocks
    const hint=partitionId(id)+' · '+partTitle(model,plan,id)+'\n点击定位到这一轮 · 选中后'+zoomHint
    return button(`data-task="${id}"`,hint,rect(binX(i),7,52,29,'tl-bin-face',5)+
      fitted(binX(i)+26,27,partitionId(id),'tl-bin-label',44,9.4,'middle'),'tl-bin')
  }).join('')
}
function coreBins(plan,timeline) {
  let art=label(rack.x,29,'分配到核','tl-heading')+
    end(1635,29,`启动 ${plan.r.blocks} 核`,'tl-metric')
  for (let i=0;i<3;i++) {
    const m=timeline.visible[i],y=rack.y+i*rack.pitch
    const backing=rect(rack.x,0,391,rack.h,'tl-shelf',7)
    if (!m) {
      art+=`<g class="tl-rack vacant" transform="translate(0 ${y})">${backing}${centerText(1440,27,'未启动','tl-muted')}</g>`
      continue
    }
    const rounds=m.summary.cycles?m.rounds:0
    const desc=`${plan.label??'AIV'} ${m.id} · ${n(rounds)} 轮 · ${n(m.summary.cycles)} 个 Tile`+
      (m.rounds>4?'。仅展示首尾和中间两个分区。':'')
    art+=`<g class="tl-rack unit-${i}" transform="translate(0 ${y})" data-rack="${m.id}">${title(desc)}${backing}`+
      rect(rack.x+3,10,3.5,23,'tl-core-marker',1.75)+
      fitted(1254,27,(plan.label??'AIV')+' '+m.id,'tl-core',73,10)+
      `<g class="tl-bins">${binsArt(plan,timeline,m)}</g>`+
      fitted(1626,27,rounds?(rounds>4?'… ':'')+n(rounds)+' 区':'无分区','tl-amount',55,8.8,'end')+'</g>'
  }
  return art+label(rack.x,212,'','tl-assign-note')
}
function budgetArt(plan,timeline) {
  const {model}=timeline.host
  const {sizing,packet}=model
  const desc=`${sizing.reasoning}\n${sizing.formula}\n${plan.r.parts.map(v=>v.name+' '+n(v.bytes)+' B').join('\n')}\n${packet.source}`
  const {x,w,y}=capacity
  let art=label(x,30,'切分方案','tl-title')+
    fitted(129,29,sizing.title,'tl-subtitle',112,9.3)+
    button('data-replay-cuts=""','从 UB 计算开始重放切分，到下发参数时暂停',
      rect(248,9,117,29,'tl-link-bg',7)+centerText(306,29,'↻ 重放切分','tl-jump-text'),'tl-jump')
  art+=label(x,59,'每核 UB','tl-subtitle')+end(365,59,'','tl-budget')+
    rect(x,y,w,20,'tl-budget-base',4)+rect(x,y,0,20,'tl-fixed',3)+rect(x,y,0,20,'tl-variable',3)+
    rect(x,y,0,20,'tl-reserved',2)+path(`M0 ${y-4}v28`,'tl-cap')+
    label(x,111,'','tl-usage')+end(365,111,'','tl-demand')+
    path('M35 122h330','hairline')+
    label(x,145,'','tl-proposed')+label(x,171,'','tl-fit')+label(x,201,'','tl-result')+
    '<g class="tl-key">'+rect(x,139,14,14,'tl-fixed',3)+label(x+24,152,'固定缓冲','tl-subtitle')+
    rect(x+136,139,14,14,'tl-variable',3)+label(x+160,152,'分区缓冲','tl-subtitle')+
    rect(x+266,139,14,14,'tl-reserved',3)+label(x+290,152,'预留','tl-subtitle')+'</g>'
  return `<g class="tl-limit">${title(desc)}${rect(25,4,350,211,'trace-surface',8)}${art}</g>`
}

function localTrack({chapters}) {
  const step=1476/chapters.length
  let art=path('M35 222H1635','hairline')+label(35,255,'点刻度定位','tl-axis-hint')
  for (const [i,{id,name,actions}] of chapters.entries()) {
    const w=step-20,count=actions.length
    let ticks=''
    for (let j=1;j<count;j++) ticks+=`M${w*j/count} 24v8`
    const hint=`${name} · 共 ${count} 步。点某一格跳到该步结束，回车跳至最后一步。`
    const body=rect(-6,0,w+12,40,'tl-hit',5)+label(0,18,name,'tl-axis-name')+
      end(w,18,'','tl-axis-index')+rect(0,25,w,6,'tl-axis-bg',2)+
      rect(0,25,w,6,'tl-axis-live',2)+(ticks?path(ticks,'tl-axis-ticks'):'')
    art+=button(`data-planning-phase="${id}" transform="translate(${179+i*step} 227)"`,
      hint,body,'tl-phase')
  }
  return art
}

export function tilingArt(plan,timeline,layout) {
  const model=timeline.host.model
  const task=timeline.visible[timeline.chosen].first
  const inner=tileDomain(plan,task)
  return (model.api?apiStrip():'')+`<g class="tl-board" transform="translate(0 ${layout.top})">`+
    rect(15,0,1641,275,'tl-deck',13)+path('M386 13v202M1221 13v202','hairline')+
    budgetArt(plan,timeline)+rulerRelation(plan)+
    ruler(plan,timeline,model.primary,true)+ruler(plan,timeline,inner,false)+
    coreBins(plan,timeline)+localTrack(timeline.host)+'</g>'
}
