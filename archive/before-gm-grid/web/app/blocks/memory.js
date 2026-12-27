import {escape,rect,label,path,icon,glyph,unit,shell,fitted} from '../svg.js'
import {bytes,integer,short,percent,interval,comparison} from './format.js'
import {div,whole} from './regions.js'

export const ribbon={x:44,w:282}
const end=(x,y,v,clazz)=>label(x,y,v,clazz,'end')
const tooltip=(msg,art)=>`<g><title>${escape(msg)}</title>${art}</g>`
export function tensors(plan) {
  const {p,model}=plan
  const full=p.rank?`${p.e} × ${p.c}`:integer(p.input)
  const out=p.rank?`${p.n} × ${p.c}`:integer(p.output)
  const axes={input:[full,p.input,p.bytes],output:[out,p.output,p.bytes],
    indices:[p.rank===1?String(p.e):full,p.rank===1?p.e:p.input,model.indexBytes]}
  const ports=Object.values(p.ports)
  return ports.map((port,i)=>{
    const {prop}=port
    const [shape,count,size]=axes[prop]
    const y=278+(ports.length===4?i*106:i*149)
    const share=prop==='output' ? !plan.r.program.finish : plan.byInput
    return {...port,shape,count,size,y,port:y+50,share}
  })
}

// Cuts use the actual offsets of partitions and tiles. A tail occupies its
// true width. Thin ticks can be decimated, never evenly redistributed.
function cuts(plan,t) {
  const {r,p,byRow,byInput}=plan
  const output=t.prop==='output',indices=t.prop==='indices'
  const divisor=indices && p.rank===1?p.c:1
  const map=x=>Math.floor(x/divisor)*ribbon.w/t.count
  let major='',minor=''
  if (t.share) {
    const stride=div(r.tasks,32)
    for (let j=stride;j<r.tasks;j+=stride) major+=`M${map(plan.taskSpan(j).start)} 0v23`
  } else if (output && r.program.finish) {
    const stride=div(plan.lanes.length,32)
    for (let j=stride;j<plan.lanes.length;j+=stride) {
      const at=plan.lanes[j].first?.owned.start
      if (at && at<t.count) major+=`M${map(at)} 0v23`
    }
  }
  const linear=output ? !r.program.leave : r.program.gate!=='dcache'
  if (linear) {
    const regions=output || byInput?
      plan.lanes.map(l=>l.first?.[output?'owned':'input']).filter(Boolean):[whole(p.input)]
    const step=byRow?p.c*(indices?r.tile:1):r.tile
    const n=s=>Math.max(0,div(s.size,step)-1)
    const stride=Math.max(1,div(regions.reduce((a,s)=>a+n(s),0),48))
    let offset=0
    for (const s of regions) {
      const count=n(s)
      for (let k=1+(stride-offset%stride)%stride;k<=count;k+=stride) {
        const x=map(s.start+k*step)
        if (x>0 && x<ribbon.w) minor+=`M${x} 3v17`
      }
      offset+=count
    }
  }
  return path(minor,'b-tick')+path(major,'b-divider')
}
function bank(plan,selection,t) {
  const {selected}=selection
  const {key,name,tone,shape,count,size,prop,y,share}=t
  const region=selected.block[prop]
  const full=BigInt(count)*BigInt(size)
  const area=prop==='output'?'输出':'输入'
  const desc=`${name} · ${shape} · ${integer(full)} B\n点击长条定位${area}，区间左闭右开。`
  let strip=rect(0,0,ribbon.w,23,'b-track',3)+rect(0,0,0,23,'b-partition',2)+
    path('','b-delivered')+rect(0,0,0,23,'b-selection',2)
  strip+=cuts(plan,t)+path('','b-peer-ranges')+rect(0,0,0,23,'b-live-range',2)+path('','b-cut-frame')
  if (prop==='output') strip+=path('M0 -3v29m-4-29h8l-4 5Z','b-cursor')
  const labelText=share?'本核':'共享'
  const detail=interval(region)
  return `<g class="b-bank ${tone}" data-bank="${key}" transform="translate(0 ${y})">
    <title>${escape(desc)}</title>`+rect(31,0,308,96,'b-bank-bg',9)+
    fitted(44,25,name,'tensor-tag',58,11)+fitted(108,24,shape,'b-shape',115,8.8)+end(326,25,bytes(full),'b-num')+
    `<g transform="translate(${ribbon.x} 38)" data-strip="${key}" tabindex="0" role="button" aria-label="定位 ${escape(name)} 区间">${strip}</g>`+
    label(44,84,labelText,'small-label b-role')+end(326,84,detail,'b-range')+'</g>'
}
export function sharedMemory(plan,selection,banks,peer) {
  const {p,r}=plan
  const text=r.auxBytes ? `另有状态区 ${bytes(BigInt(p.output)*BigInt(r.auxBytes))} · 两份 int32` : '点击张量条定位分区与 Tile'
  let footer=tooltip(plan.map.description,label(34,721,text,'small-label'))
  if (peer) {
    const amount=peer.plan.traffic.total
    const title=`切换到等价 ${peer.name} 索引，保持相同的目标地址和输出偏移。\n${peer.plan.choice.name} · 逻辑读写 ${integer(amount)} B\n${text}`
    footer=`<g data-equivalent="" role="button" tabindex="0" aria-label="${escape(title)}"><title>${escape(title)}</title>`+
      rect(31,696,308,30,'b-peer-bg',7)+
      fitted(42,717,`等价 ${peer.name} → ${peer.plan.choice.name}`,'b-peer-label',162,8.6)+
      end(327,717,`${bytes(amount)} ↗`,'b-peer-label')+'</g>'
  }
  return unit('gm',shell(15,222,340,512,'body main-store',14)+icon(34,240,glyph.gm)+
    label(69,260,'GM','large-title')+end(336,258,`${p.type}${p.rank?'  ·  index I64':''}`,'detail')+
    banks.map(t=>bank(plan,selection,t)).join('')+
    footer,'b-gm')
}
export function ledger(plan,selection,alternative,reason) {
  const {traffic:t,p,r}=plan
  const current=selection.point.core
  const total=t.total
  const other=alternative?.traffic.total??0n, peak=Number(total>other?total:other)
  const names=plan.model.versions
  const title=`逻辑读 ${integer(t.reads)} B，写 ${integer(t.writes)} B\n源数据 ${integer(t.data)} B，索引 ${integer(t.indices)} B\n初值 ${integer(t.base)} B，附加读回 ${integer(t.extraRead)} B\n附加写 ${integer(t.extraWrite)} B，其中原子写 ${integer(t.atomic)} B\n不估算缓存、总线补齐、同步代价或运行时间。`
  let art=rect(15,749,340,281,'body',13)+label(33,780,'逻辑读写','unit-title')+
    end(337,780,bytes(total),'b-total')+
    label(34,807,`读 ${bytes(t.reads)}`,'b-read')+end(336,807,`写 ${bytes(t.writes)}`,'b-write')
  function line(y,target) {
    const w=206
    const traffic=target.traffic
    const read=w*Number(traffic.reads)/peak,write=w*Number(traffic.writes)/peak
    const name=target.p.versionInfo.name
    return tooltip(`${name} · ${target.choice.name}\n读 ${integer(traffic.reads)} B\n写 ${integer(traffic.writes)} B`,
      label(34,y+5,name,'small-label')+rect(113,y-6,w,12,'b-track',3)+
      rect(113,y-6,Math.max(1,read),12,'b-read',2)+rect(113+Math.max(1,read),y-6,Math.max(.7,write),12,'b-write',2))
  }
  if (alternative) {
    const both=names.map(v=>v.id===p.version ? plan : alternative)
    art+=line(833,both[0])+line(857,both[1])+
      label(34,886,`相同输入 · ${alternative.p.versionInfo.name} ${bytes(other)}`,'small-label')+
      end(336,886,comparison(plan,alternative),'b-ratio')
  } else {
    art+=rect(34,821,300,12,'b-track',3)+
      rect(34,821,300*Number(t.reads)/peak,12,'b-read',2)+
      rect(334-300*Number(t.writes)/peak,821,300*Number(t.writes)/peak,12,'b-write',2)+
      label(34,860,p.rank?`索引读 ${bytes(t.indices)} · ${percent(t.indices,t.reads)}`:`源张量读取 ${bytes(t.data)}`,'detail')+
      fitted(34,886,reason || '按有效项计量 · 不含对齐补位','small-label',298,8.4)
  }
  art+=path('M32 901H338','hairline')+label(34,926,t.workLabel,'b-head')+
    end(336,926,`AIV ${current} · ${short(t.work[current])} ${t.workUnit}`,'b-num')
  const max=Math.max(...t.work.map(Number))||1
  const gap=302/r.blocks
  for (const [i,n] of t.work.entries()) {
    const w=Math.min(32,gap*.8),h=Number(n)/max*42,x=34+i*gap
    const name=`AIV ${i} · ${t.workLabel} ${integer(n)} · ${plan.lanes[i].rounds} 轮`
    const enabled=i<plan.activeCores
    art+=`<g class="b-work${i===current?' chosen':''}" ${enabled?'data-core="'+i+'"':''}><title>${escape(name)}</title>`+
      rect(x,936,gap,51,'b-touch',0)+rect(x+(gap-w)/2,982-Math.max(2,h),w,Math.max(2,h),n?'b-bar':'b-idle',1.2)+'</g>'
  }
  art+=path('M34 986h302','hairline')+label(34,1012,`${r.blocks} 核 · 点击条形切换`,'small-label')+
    end(336,1012,`${plan.activeCores} 核有任务`,'small-label')
  return tooltip(title,art)
}
