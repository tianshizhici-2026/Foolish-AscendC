// Configurations contain the same scalar fields as their model's defaults.
export const sameConfig=(a,b)=>Object.keys(a).every(key=>a[key]===b[key])

// One preference for all element routes in this tab, independent of the
// per-strategy block inspector. Storage may be disabled for local records.
const mathKey='foolish-ascendc.graph-open'
let mathOpen=true
try { mathOpen=sessionStorage.getItem(mathKey)!=='false' } catch {}
export const mathPreference={
  get open(){ return mathOpen },
  set open(value){
    mathOpen=value
    try { sessionStorage.setItem(mathKey,String(value)) } catch {}
  }
}

// A catalog entry owns one memory. Keep only values here, never a view,
// a compiled trace, event callbacks or a DOM subtree. Times may be BigInt.
export function viewMemory() {
  const blocks=new Map(), examples=new Map()
  const sampleKey=s=>s.run+'/'+s.sample
  let last

  function save(s,frame) {
    const {mode,config,run,sample,context}=s
    const point=context?.selection.point
    last={mode,config,run,sample,point}
    if (mode==='examples') {
      examples.set(sampleKey(s),frame)
      return
    }
    const id=context.plan.choice.id
    let route=blocks.get(id)
    if (!route) {
      route={config,details:new Map()}
      blocks.set(id,route)
    }
    if (mode==='blocks') {
      route.point=point
      route.frame=frame
    } else route.details.set(point.out,frame)
  }

  function restore(s) {
    if (s.mode==='examples') return examples.get(sampleKey(s))
    const route=blocks.get(s.context.plan.choice.id)
    return s.mode==='blocks'?route?.frame:route?.details.get(s.context.selection.point.out)
  }

  // Only an explicit parameter submission can replace a route's input.
  // Its playhead and output projections belong to the previous schedule.
  function configure(id,config) {
    const route=blocks.get(id)
    if (!route || sameConfig(config,route.config)) return
    blocks.delete(id)
    // Preserve independent controls, but discard references into the old plan.
    if (route.frame) {
      const {planExpanded,debugOpen,targetOpen,scrollTop,legend}=route.frame
      return {planExpanded,debugOpen,targetOpen,scrollTop,legend:{open:legend.open,scrollTop:0}}
    }
  }

  return {save,restore,configure,route:id=>blocks.get(id),
    get last(){return last},get visitedExamples(){return examples.size>0}}
}
