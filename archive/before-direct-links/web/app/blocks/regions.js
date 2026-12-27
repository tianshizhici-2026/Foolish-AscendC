// A span is half-open. No operation here expands a tensor or a list of tiles.
export const div=(n,d)=>Math.ceil(n/d)
export const align=(n,d)=>div(n,d)*d
export const span=(start,end)=>({start,end,size:Math.max(0,end-start)})
export const part=(n,i,chunk)=>span(Math.min(i*chunk,n),Math.min((i+1)*chunk,n))
export const whole=n=>span(0,n)
export function gcd(a,b) {
  while (b) [a,b]=[b,a%b]
  return a
}
export function balanced(n,k,i) {
  const q=Math.floor(n/k),r=n%k
  const start=q*i+Math.min(i,r)
  return span(start,start+q+Number(i<r))
}
export const indexRange=(p,s)=>!s.size ? whole(0) : p.rank===1 ?
  span(Math.floor(s.start/p.c),div(s.end,p.c)) : s

// Number of compact index entries loaded across consecutive input tiles.
// Each tile boundary within a row reloads that row's index. Count aligned
// boundaries by the periodicity of the two strides, including a core offset.
export function indexEntries(p,s,width) {
  if (p.rank!==1 || !s.size) return s.size
  const cuts=div(s.size,width)-1, base=indexRange(p,s).size
  if (!cuts) return base
  const d=gcd(width,p.c)
  if (s.start%d) return base+cuts
  const period=p.c/d
  if (period===1) return base
  let a=width/d,b=period,x=1,y=0
  while (b) {
    const q=Math.floor(a/b)
    ;[a,b]=[b,a%b]
    ;[x,y]=[y,x-q*y]
  }
  const first=(((-s.start/d)%period*x)%period+period)%period || period
  const aligned=first>cuts ? 0 : 1+Math.floor((cuts-first)/period)
  return base+cuts-aligned
}

// Split a linear slice into at most three rectangles. Pairwise intersection
// of these rectangles makes hit counting constant-size even for 2^31 items.
function rectangles(s,c) {
  if (!s.size) return []
  const first=Math.floor(s.start/c),last=Math.floor((s.end-1)/c)
  if (first===last) return [[first,first+1,s.start%c,s.end-first*c]]
  const rects=[[first,first+1,s.start%c,c],[last,last+1,0,s.end-last*c]]
  if (last>first+1) rects.push([first+1,last,0,c])
  return rects
}
function periodic(end,period,low,high) {
  return Math.floor(end/period)*(high-low)+Math.max(0,Math.min(end%period,high)-low)
}

export const patterns={
  uniform:'均匀轮转',spread:'跨行分散',paired:'跨块重复行',cluster:'集中前 1/8 行',single:'单行热点',
}

// Synthetic indices are deterministic, always in bounds and shared with
// element drill-down. The second column band shifts the 2-D index by one.
export function mapping(p) {
  if (!p.rank) return {
    hits:(input,output)=>Math.max(0,Math.min(input.end,output.end)-Math.max(input.start,output.start)),
    target:x=>x, contributors:(a,input)=>({first:a,stride:1,count:Number(a>=input.start && a<input.end)}),
    period:p.e,spacing:1,description:'同址映射',
  }
  const period=p.pattern==='single' ? 1 : p.pattern==='cluster' ? div(p.n,8) :
    p.pattern==='paired'?Math.min(p.n,div(p.e,2)):p.pattern==='spread'?Math.min(p.e,p.n):p.n
  const spacing=['paired','spread'].includes(p.pattern)?Math.floor(p.n/period):1
  const split=p.rank===1 || p.broadcast ? p.c : div(p.c,2)
  const bands=split===p.c ? [[0,p.c,0]] : [[0,split,0],[split,p.c,1]]
  function hits(input,output) {
    let count=0
    const outs=rectangles(output,p.c)
    for (const [a,b,x,y] of rectangles(input,p.c)) {
      for (const [l,h,u,v] of outs) {
        const lower=div(l,spacing),upper=Math.min(div(h,spacing),period)
        if (upper<=lower) continue
        for (const [left,right,offset] of bands) {
          const width=Math.min(y,v,right)-Math.max(x,u,left)
          if (width>0) count+=width*(periodic(b+offset,period,lower,upper)-periodic(a+offset,period,lower,upper))
        }
      }
    }
    return count
  }
  function target(i) {
    const col=i%p.c
    return ((Math.floor(i/p.c)+Number(col>=split))%period)*spacing*p.c+col
  }
  function contributors(address,input) {
    const col=address%p.c, targetRow=Math.floor(address/p.c)
    const stride=period*p.c
    if (targetRow%spacing) return {first:0,stride,count:0}
    const row=targetRow/spacing
    let first=((row-Number(col>=split)+period)%period)*p.c+col
    if (first<input.start) first+=div(input.start-first,stride)*stride
    const count=row>=period || first>=input.end ? 0 : div(input.end-first,stride)
    return {first,stride,count}
  }
  const expression=`${split===p.c?'i':'(i + 右半列偏移 1)'} % ${period}`
  const description=patterns[p.pattern]+' · 目标行 = '+(spacing>1?`(${expression}) × ${spacing}`:expression)
  return {period,spacing,split,hits,target,contributors,description}
}

export function firstHit(map,input,output) {
  if (!map.hits(input,output)) return null
  let lo=input.start,hi=input.end-1
  while (lo<hi) {
    const mid=lo+Math.floor((hi-lo)/2)
    if (map.hits(span(lo,mid+1),output)) hi=mid
    else lo=mid+1
  }
  return lo
}
