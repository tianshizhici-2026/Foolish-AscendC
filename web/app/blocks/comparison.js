import {byId,setText} from '../controls.js'
import {schedule} from './schedule.js'
import {inspect} from './window.js'
import {bytes,integer,percent} from './format.js'

function node(tag,cls,label) {
  const el=document.createElement(tag)
  el.className=cls
  if (label) el.textContent=label
  return el
}

// All rows in this strip share the same logical data and GM budget. A
// program is compared with its own tiling, per-core ordering and barriers.
export function bindComparison(timeline,context,change) {
  const root=byId('work-compare')
  root.replaceChildren()
  if (context.strategies.length<2) return ()=>{}
  const caption=node('button','budget-label','同量读写')
  caption.type='button'
  caption.setAttribute('aria-label','查看同量读写下的写回进度和逻辑读写量')
  const number=node('b','budget-amount')
  const legend=node('span','budget-legend','已写回 ›')
  const hint='以当前路径所有核已完成的 GM 读写字节数为共同额度。同时到达的写回整批计入。竖线表示额度占总读写的比例，实色条表示已写回的最终输出项占比。'
  caption.append(number,legend)
  root.append(caption)
  const tracks=context.strategies.map(({config,plan})=>{
    const current=plan===context.plan
    const work=current?timeline.work:schedule(plan,inspect(plan)).work
    const {p,traffic}=plan
    const title=plan.choice.name+(p.rank?' · '+p.rank+'D':'')
    const button=node('button','compare-choice')
    button.type='button'
    button.setAttribute('aria-pressed',String(current))
    button.onclick=()=>{ if (!current) change(config) }
    const name=node('span','compare-name',title)
    const bar=node('span','compare-track')
    const delivered=node('i','compare-done')
    const mark=node('i','compare-mark')
    const fraction=node('b','compare-fraction')
    const total=node('span','compare-total','共 '+bytes(traffic.total))
    bar.append(delivered,mark)
    button.append(name,bar,fraction,total)
    root.append(button)
    const description=`${p.versionInfo.name} · ${title}\n全程读 ${integer(traffic.reads)} B，写 ${integer(traffic.writes)} B`
    const action=current?'正在图中展示':'点击用相同数据从 Host 重新演示此策略'
    return (time,amount)=>{
      const n=current?work.committed(time):work.atBudget(amount)
      const ratio=percent(n,p.output)
      const spent=Math.min(1,Number(amount)/Number(traffic.total))
      delivered.style.transform=`scaleX(${n/p.output})`
      mark.style.left=spent*100+'%'
      mark.hidden=!amount || spent>=1
      setText(fraction,ratio)
      button.title=`${description}\n已写回 ${integer(n)} / ${integer(p.output)} 项 · ${ratio}\n${action}`
      button.setAttribute('aria-label',`${title}，写回 ${ratio}，${total.textContent}，${action}`)
      return {title,n,ratio,total:traffic.total}
    }
  })
  let progress
  return frame=>{
    const amount=timeline.work.spent(frame.time)
    if (progress?.amount!==amount) {
      setText(number,bytes(amount))
      caption.title=`累计 ${integer(amount)} B\n${hint}\n仅反映逻辑搬运量，不推算硬件耗时。`
      progress={amount,tracks:tracks.map(update=>update(frame.time,amount))}
    }
    frame.comparison=progress
  }
}
