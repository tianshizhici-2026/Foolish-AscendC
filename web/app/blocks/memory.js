import {bufferName,directNote} from './matmul.js'
import {escape,rect,label,path,unit,centerText,fitted,tensorTag} from '../svg.js'
import {memoryShell} from '../chip.js'
import {integer} from './format.js'
import {gm,gridFor,states} from './gm-grid.js'
import {gridRef,partitionId} from './identities.js'
import {gridRole} from './loop.js'
import {lockIcon} from './ub-art.js'

const end=(x,y,v,clazz)=>label(x,y,v,clazz,'end')

export function tensors(plan) {
  const {p,model,program}=plan
  const full=p.rank?`${integer(p.e)} × ${integer(p.c)}`:integer(p.input)
  const out=p.rank?`${integer(p.n)} × ${integer(p.c)}`:integer(p.output)
  const axes={input:[full,p.input,p.bytes],output:[out,p.output,p.bytes],
    indices:[p.rank===1?integer(p.e):full,p.rank===1?p.e:p.input,model.indexBytes]}
  const ops=Object.values(program.ops).flatMap(b=>b.sequence)
  const ports=Object.values(p.ports)
  const outputs=program.commit.targets
  const compact=plan.matmul || ports.length>4 || outputs.length>1 || ports.length===1
  const inputs=ports.length-1
  const rank=port=>outputs.includes(port.key)?0:port.prop==='output'?1:port.prop==='indices'?2:3
  let j=0
  return ports.sort((a,b)=>rank(a)-rank(b)).map((port,i)=>{
    const {key,prop}=port
    const [shape,count,size]=plan.segmented || plan.matmul?[port.shape,port.count,port.size]:axes[prop]
    const output=outputs.includes(key)
    const height=compact?523/ports.length-7:output?207:306/inputs-7
    const y=compact?273+523/ports.length*i:output?273:488+306/inputs*j++
    const read=ops.find(op=>op.kind==='load' && op.key===key)
    const t={...port,shape,count,size,y,height,read,compact}
    const top=compact?y+30:output?y+82:y+31
    const room=compact?height-38:output?91:height-57
    t.grid=gridFor(plan,t,top,room,compact?1:output?4:inputs===2?3:2)
    if (!plan.matmul && t.grid.axis.unit==='块') t.role=gridRole(plan,port)
    for (const cell of t.grid.cells) cell.ref=gridRef(plan,t,cell.first,cell.end)
    if (compact) {
      if (plan.matmul) {
        const ws=prop==='workspace'
        t.role={symbol:output?'P':ws?'槽':'T',why:plan.loop.why}
        for (const cell of t.grid.cells) {
          const i=cell.first
          if (cell.n>1) cell.caption=(i+1)+'–'+cell.end
          else if (ws) cell.caption=Math.floor(i/plan.r.buffers)+'·'+bufferName(i,plan.r.buffers)
          else if (!output) cell.caption=port.axes.map((d,j)=>{
            const width=port.axes.length===1?1:port.axes[1]==='k'?plan.r.depth:plan.r.cols
            return d.toUpperCase()+((j?i%width:Math.floor(i/width))+1)
          }).join('·')
        }
      } else if (plan.segmented) {
        t.role=output?{symbol:'P',action:'段末写回',why:plan.loop.why}:
          prop==='indices'?{symbol:'指针',action:'CSR 边界',why:plan.map.description}:
          {symbol:'T',action:'段内边块',why:plan.loop.origin}
        for (const cell of t.grid.cells) {
          if (cell.n>1) cell.caption=cell.first+1+'–'+cell.end
          else if (prop==='indices') cell.caption=String(p.ptr[cell.first])
          else if (!output) cell.caption='S'+cell.ref.task.segment+'·'+cell.ref.tag
        }
      }
      t.role??={symbol:'T',action:'按块读写',why:plan.loop.why}
    }
    t.port=top+room/2
    return t
  })
}

function gridCell(t,s) {
  const {i,x,y,w,h,cx,cy}=s
  if (!s.range) return rect(x,y,w,h,'gm-empty',4)
  const {grid,key}=t
  const text=s.caption??(s.n===1?s.ref?.tag??(grid.axis.unit==='块'?'':'行'+s.first):'')
  const room=t.compact?w-(grid.output && s.n===1?22:6):grid.output?w-10:w-6
  const radius=Math.min(6,h*.2)
  const name=`${t.name} · ${grid.per===1?'第 '+(i+1)+grid.axis.unit:'第 '+(s.first+1)+'–'+s.end+grid.axis.unit}`
  const attrs=`data-bank-key="${key}" data-slot="${i}" role="button" tabindex="${i===0?'0':'-1'}" aria-label="${escape(name)}"`
  return `<g class="gm-cell pending" ${attrs}><title>${escape(name)}</title>`+
    rect(x,y,w,h,'gm-face',radius)+
    rect(x,y,0,h,'gm-portion',radius)+
    (s.n>1 && grid.output?['held','compute','writing'].map(k=>rect(x,y,0,h,`gm-slice ${k}`,1.5)).join(''):'')+
    rect(x+1,y+1,w-2,h-2,'gm-rim',radius)+
    (text && (t.compact || text.length*6.5<=room)?fitted(cx+(grid.output?2:0),cy+5,text,'gm-number',room,9,'middle'):'')+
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
  const legend=states.map(([key,text],i)=>{
    const x=positions[i]
    return `<g class="gm-total ${key}" data-total="${key}"><title></title>`+
      rect(x,312,11,11,'gm-swatch',3)+label(x+17,323,text,'gm-state-name')+'</g>'
  }).join('')
  const bar=['done','writing','compute','held','pending'].map(key=>
    `<g class="${key}" data-share="${key}"><title></title>${rect(44,334,0,9,'gm-share',0)}</g>`).join('')
  return legend+label(153,299,'','gm-mini')+'<g class="gm-summary">'+label(44,322,'','gm-complete')+
    end(542,322,'','gm-inflight')+'</g><g class="gm-progress">'+bar+'</g>'
}

function bank(t) {
  const {key,name,tone,shape,count,size,y,height,grid,role}=t
  const full=BigInt(count)*BigInt(size)
  const {output,per,axis}=grid
  const mark=role?.symbol??axis.unit
  const unit=mark==='P'?'区(P)':mark==='T'?'小块(T)':mark
  const scale=per===1?`每格 1 ${unit}`:`每格 ≤ ${integer(per)} ${unit}`
  const summary=`${role?.action??(integer(axis.n)+' '+axis.unit)} · ${scale}`
  const desc=[`${name} · ${shape} · ${integer(full)} B`,`${integer(axis.n)} ${mark} · ${scale}`,
    role?.why,'格子按地址从左到右、从上到下排列。点格子可跳到对应位置。'].filter(Boolean).join('\n')
  if (t.compact) return `<g class="b-bank gm-bank dense-bank ${t.prop==='workspace'?'matrix-ws ':''}${tone}${output?' gm-result':''}" data-bank="${key}"><title>${escape(desc)}</title>`+
    rect(30,y,526,height,'b-bank-bg',10)+tensorTag(44,y+23,name)+
    fitted(238,y+22,shape,'bytes',104,9)+end(542,y+22,'','gm-scale')+
    `<g class="gm-matrix show-parts" data-grid="${key}">`+grid.slots.map(s=>gridCell(t,s)).join('')+'</g>'+
    '<g class="gm-raw off">'+rect(gm.left,y+30,gm.width,height-38,'gm-raw-body',6)+'</g></g>'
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
    tensorTag(44,titleY,name)+
    fitted(542,titleY,summary,'gm-scale',231,9.3,'end')+
    (output?stateCounts():'')+
    `<g class="gm-matrix${few?' few-tiles':''}${mark==='P' && grid.count<=12?' show-parts':''}" data-grid="${key}" role="group" aria-label="${escape(name)} 数据块">`+
      headings+grid.slots.map(s=>gridCell(t,s)).join('')+'</g>'+
    '<g class="gm-raw off">'+rect(gm.left,rawY,gm.width,rawH,'gm-raw-body',6)+
      centerText(gm.left+gm.width/2,rawY+rawH/2+5,'等待划分访问区间','gm-raw-label')+'</g>'+
    label(44,y+height-11,'','gm-info')+end(542,y+height-11,'','gm-range')+'</g>'
}

export function sharedMemory(plan,banks) {
  const atomic=plan.loop.merge
  const footer=plan.directToUb?directNote:plan.matmul?(plan.cv?'扫完 K → GM 中转 → 分行写回':'扫完 K → 写回 GM'):plan.segmented?'相邻 ptr 定每组边界 · 权重不落 GM · 算完写回':atomic?'各核合并最大值，等所有核完成再写回':
    plan.byRow?'只搬命中行  ·  整组写回':
    plan.program.gate==='dcache'?'逐点读取  ·  仅命中时取源值':
    plan.loop.whole?'每个分区扫完全部输入再写回':'按地址连续读写  ·  每块独立写回'
  return unit('gm',memoryShell(222)+
    end(550,258,'数据详情 ›','small-label')+
    banks.map(bank).join('')+
    rect(30,797,526,32,atomic?'gm-policy atomic':'gm-policy',7)+
    (plan.directToUb?fitted(44,819,footer,'gm-policy-label',392,10):label(44,819,footer,'gm-policy-label'))+end(542,819,'点格子定位','small-label'),'b-gm')
}
