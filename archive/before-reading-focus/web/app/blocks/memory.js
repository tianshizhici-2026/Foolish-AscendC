import {escape,rect,label,path,icon,glyph,unit,shell,centerText,fitted} from '../svg.js'
import {bytes,integer,short,percent,comparison} from './format.js'
import {gm,gridFor,states} from './gm-grid.js'
import {gridRef,partitionId} from './identities.js'
import {gridRole} from './loop.js'
import {lockIcon} from './ub-art.js'

const end=(x,y,v,clazz)=>label(x,y,v,clazz,'end')
const tooltip=(msg,art)=>`<g><title>${escape(msg)}</title>${art}</g>`

export function tensors(plan) {
  const {p,model,program}=plan
  const full=p.rank?`${integer(p.e)} × ${integer(p.c)}`:integer(p.input)
  const out=p.rank?`${integer(p.n)} × ${integer(p.c)}`:integer(p.output)
  const axes={input:[full,p.input,p.bytes],output:[out,p.output,p.bytes],
    indices:[p.rank===1?integer(p.e):full,p.rank===1?p.e:p.input,model.indexBytes]}
  const ops=Object.values(program.ops).flatMap(b=>b.sequence)
  const ports=Object.values(p.ports)
  const inputs=ports.length-1
  let j=0
  return ports.map(port=>{
    const {key,prop}=port
    const [shape,count,size]=axes[prop]
    const output=key===program.commit.at
    const height=output?207:306/inputs-7
    const y=output?273:488+306/inputs*j++
    const read=ops.find(op=>op.kind==='load' && op.key===key)
    const t={...port,shape,count,size,y,height,read}
    const top=output?y+82:y+31
    const room=output?91:height-57
    t.grid=gridFor(plan,t,top,room,output?4:inputs===2?3:2)
    if (t.grid.axis.unit==='块') t.role=gridRole(plan,port)
    for (const cell of t.grid.cells) cell.ref=gridRef(plan,t,cell.first,cell.end)
    t.port=top+room/2
    return t
  })
}

function gridCell(t,s) {
  const {i,x,y,w,h,cx,cy}=s
  if (!s.range) return rect(x,y,w,h,'gm-empty',4)
  const {grid,key}=t
  const text=s.n===1?s.ref?.tag??(grid.axis.unit==='块'?'':'行'+s.first):''
  const room=grid.output?w-10:w-6
  const radius=Math.min(6,h*.2)
  const name=`${t.name} · ${grid.per===1?'第 '+(i+1)+grid.axis.unit:'第 '+(s.first+1)+'–'+s.end+grid.axis.unit}`
  const attrs=`data-bank-key="${key}" data-slot="${i}" role="button" tabindex="${i===0?'0':'-1'}" aria-label="${escape(name)}"`
  return `<g class="gm-cell pending" ${attrs}><title>${escape(name)}</title>`+
    rect(x,y,w,h,'gm-face',radius)+
    rect(x,y,0,h,'gm-portion',radius)+
    (s.n>1 && grid.output?['held','compute','writing'].map(k=>rect(x,y,0,h,`gm-slice ${k}`,1.5)).join(''):'')+
    rect(x+1,y+1,w-2,h-2,'gm-rim',radius)+
    (text && text.length*6.5<=room?fitted(cx+(grid.output?2:0),cy+5,text,'gm-number',room,9,'middle'):'')+
    (grid.output && grid.per===1?rect(x+3,y+h*.22,3,h*.56,'gm-owner off',1.5):'')+
    (grid.output && grid.per===1 && h>=25?rect(x+5,y+h-6,0,3,'gm-inner-done',1.5):'')+
    (w>=61 && grid.output && s.n===1?
      path(`M${x+w-12} ${cy-6}v11m-4-4 4 4 4-4`,'gm-sign gm-down')+
      path(`M${x+w-16} ${cy+4}l9-9m-8 0h8v8`,'gm-sign gm-up')+
      `<g class="gm-lock" transform="translate(${x+w-17} ${cy-7}) scale(.66)">${lockIcon(0,0)}</g>`:'')+
    (grid.output?path(`M${cx-4} ${cy}l3 3 6-7`,'gm-check'):'')+
    path(`M${x+1} ${y+1}h8l-8 8Z`,'gm-pin')+'</g>'
}

function stateCounts() {
  const positions=[44,135,259,355,453]
  const widths=[82,116,86,89,89]
  const legend=states.map(([key,text],i)=>{
    const x=positions[i]
    return `<g class="gm-total ${key}" data-total="${key}"><title></title>`+
      rect(x,312,11,11,'gm-swatch',3)+label(x+17,323,text,'gm-state-name')+
      fitted(x,346,'0','gm-state-count',widths[i],11)+'</g>'
  }).join('')
  const bar=['done','writing','compute','held','pending'].map(key=>
    `<g class="${key}" data-share="${key}"><title></title>${rect(44,334,0,9,'gm-share',0)}</g>`).join('')
  return legend+'<g class="gm-summary">'+label(44,322,'','gm-complete')+
    end(542,322,'','gm-inflight')+bar+'</g>'
}

function bank(t) {
  const {key,name,tone,shape,count,size,y,height,grid,role}=t
  const full=BigInt(count)*BigInt(size)
  const {output,per,axis}=grid
  const mark=role?.symbol??axis.unit
  const scale=per===1?`每格 1 ${mark}`:`每格 ≤ ${integer(per)} ${mark}`
  const summary=`${role?.action??(integer(axis.n)+' '+axis.unit)} · ${scale}`
  const desc=[`${name} · ${shape} · ${integer(full)} B`,`${integer(axis.n)} ${mark} · ${scale}`,
    role?.why,'格子按地址从左到右、从上到下排列。点格子可跳到对应位置。'].filter(Boolean).join('\n')
  const headings=grid.headings.map(({task,y,h,w})=>{
    const tag=partitionId(task.index)
    const title=`${tag} · AIV ${task.core} · ${task.tiles} 个 T\n点击定位到分区开头`
    return `<g class="gm-parent" data-task="${task.index}" tabindex="0" role="button" aria-label="${title}"><title>${title}</title>`+
      rect(gm.left,y,w,h,'gm-parent-bg',5)+centerText(gm.left+w/2,y+h/2+5,tag,'gm-parent-id')+'</g>'
  }).join('')
  const few=!output && t.prop!=='output' && grid.count<=8 && axis.unit==='块' || grid.headings.length && grid.cols<=6
  const titleY=y+(output?26:22)
  const rawY=y+36,rawH=height-61
  return `<g class="b-bank gm-bank ${tone}${output?' gm-result':''}" data-bank="${key}"><title>${escape(desc)}</title>`+
    rect(30,y,526,height,'b-bank-bg',10)+
    fitted(44,titleY,name,'tensor-tag',65,10.4)+
    fitted(114,titleY,shape,'b-shape',152,8.8)+
    fitted(351,titleY,bytes(full),'b-num',82,8.8,'end')+
    fitted(542,titleY,summary,'gm-scale',179,8.8,'end')+
    (output?stateCounts():'')+
    `<g class="gm-matrix${few?' few-tiles':''}" data-grid="${key}" role="group" aria-label="${escape(name)} 数据块">`+
      headings+grid.slots.map(s=>gridCell(t,s)).join('')+'</g>'+
    '<g class="gm-raw off">'+rect(gm.left,rawY,gm.width,rawH,'gm-raw-body',6)+
      centerText(gm.left+gm.width/2,rawY+rawH/2+5,`${integer(count)} 项 · 等待划分访问区间`,'gm-raw-label')+'</g>'+
    label(44,y+height-11,'','gm-info')+end(542,y+height-11,'','gm-range')+'</g>'
}

export function sharedMemory(plan,banks,peer) {
  const {p,r}=plan
  const text=r.auxBytes ? `状态区 ${bytes(BigInt(p.output)*BigInt(r.auxBytes))} · 两份 int32` : '悬停查看区间，点击格子定位'
  let footer=tooltip(plan.map.description,label(35,819,text,'small-label'))
  if (peer) {
    const amount=peer.plan.traffic.total
    const title=`切换到等价 ${peer.name} 索引，保持相同的目标地址和输出偏移。\n${peer.plan.choice.name} · 逻辑读写 ${integer(amount)} B\n${text}`
    footer=`<g data-equivalent="" role="button" tabindex="0" aria-label="${escape(title)}"><title>${escape(title)}</title>`+
      rect(30,797,299,32,'b-peer-bg',7)+
      fitted(41,818,`等价 ${peer.name} → ${peer.plan.choice.name}`,'b-peer-label',164,8.6)+
      end(318,818,`${bytes(amount)} ↗`,'b-peer-label')+'</g>'
  }
  footer+=rect(350,808,12,12,'gm-read-key',2)+label(368,819,'输入已读','small-label')+
    rect(451,808,12,12,'gm-empty',2)+label(469,819,'空位','small-label')+
    path('M512 808h10l-10 10Z','gm-pin-key')+label(527,819,'定位','small-label')
  return unit('gm',shell(gm.x,222,gm.w,618,'body main-store',14)+icon(34,239,glyph.gm)+
    label(69,259,'GM','large-title')+label(120,258,'全部核心','detail')+
    label(220,258,'Shift + 点击输出格跳到写回','small-label')+
    end(550,258,`${p.type}${p.rank?'  ·  index I64':''}`,'detail')+
    banks.map(bank).join('')+footer,'b-gm')
}

// Full-run figures remain below GM. The space reclaimed by the wider
// device places traffic and per-core load next to one another.
export function ledger(plan,selection,alternative,reason) {
  const {traffic:t,r}=plan
  const current=selection.point.core
  const total=t.total,other=alternative?.traffic.total??0n
  const peak=Number(total>other?total:other)
  const title=`逻辑读 ${integer(t.reads)} B，写 ${integer(t.writes)} B\n源数据 ${integer(t.data)} B，索引 ${integer(t.indices)} B\n初值 ${integer(t.base)} B，附加读回 ${integer(t.extraRead)} B\n附加写 ${integer(t.extraWrite)} B，其中原子写 ${integer(t.atomic)} B\n不估算缓存、总线补齐、同步代价或运行时间。`
  let art=rect(gm.x,851,gm.w,179,'body',13)+label(33,882,'逻辑读写','unit-title')+
    end(307,882,bytes(total),'b-total')+
    label(34,910,`读 ${bytes(t.reads)}`,'b-read')+end(307,910,`写 ${bytes(t.writes)}`,'b-write')
  function line(y,target) {
    const w=208,traffic=target.traffic
    const read=w*Number(traffic.reads)/peak,write=w*Number(traffic.writes)/peak
    const name=target.p.versionInfo.name
    return tooltip(`${name} · ${target.choice.name}\n读 ${integer(traffic.reads)} B\n写 ${integer(traffic.writes)} B`,
      fitted(34,y+5,name,'small-label',59,8.7)+rect(99,y-6,w,12,'b-track',3)+
      rect(99,y-6,Math.max(1,read),12,'b-read',2)+rect(99+Math.max(1,read),y-6,Math.max(.7,write),12,'b-write',2))
  }
  if (alternative) {
    const both=plan.model.versions.map(v=>v.id===plan.p.version?plan:alternative)
    art+=line(936,both[0])+line(961,both[1])+
      fitted(34,1003,`相同输入 · ${alternative.p.versionInfo.name} ${bytes(other)}`,'small-label',184,8.4)+
      fitted(307,1003,comparison(plan,alternative),'b-ratio',85,8.4,'end')
  } else {
    art+=line(936,plan)+
      label(34,969,plan.p.rank?`索引读 ${bytes(t.indices)} · ${percent(t.indices,t.reads)}`:`源张量读取 ${bytes(t.data)}`,'detail')+
      fitted(34,1003,reason || '按有效项计量 · 不含对齐补位','small-label',271,8.4)
  }
  art+=path('M325 868v145','hairline')+label(344,882,t.workLabel,'b-head')+
    end(550,882,`${r.blocks} 核`,'small-label')+
    fitted(344,910,`AIV ${current} · ${short(t.work[current])} ${t.workUnit}`,'b-num',205,8.7)
  const max=Math.max(...t.work.map(Number))||1
  const gap=207/r.blocks
  for (const [i,n] of t.work.entries()) {
    const w=Math.min(32,gap*.76),h=Number(n)/max*46,x=344+i*gap
    const name=`AIV ${i} · ${t.workLabel} ${integer(n)} · ${plan.lanes[i].rounds} 轮`
    const enabled=i<plan.activeCores
    art+=`<g class="b-work${i===current?' chosen':''}" ${enabled?'data-core="'+i+'"':''}><title>${escape(name)}</title>`+
      rect(x,923,gap,57,'b-touch',0)+rect(x+(gap-w)/2,976-Math.max(2,h),w,Math.max(2,h),n?'b-bar':'b-idle',1.2)+'</g>'
  }
  art+=path('M344 979h207','hairline')+
    fitted(344,1003,`${plan.activeCores} 核有任务 · 点击换核`,'small-label',210,8.4)
  return tooltip(title,art)
}
