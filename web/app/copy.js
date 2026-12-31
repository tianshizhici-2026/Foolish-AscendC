// Keep source identifiers intact for dispatch, trace addresses and tooltips.
const routes=new Map([
  ['Owner','按输出分核'],['Row Owner','按整行分核'],['AtomicMax','按输入分核·原子合并'],
  ['短段驻留','短组一次读完'],['长段分块','长组分批重读'],['逐头通用','单头逐边算']
])
export function routeLabel(name) {
  const key=name.split(' · ').at(-1)
  return routes.get(key)??key
}

export const meanings=new Map([
  ['out','最终结果'],['self','原始底值'],['index','目标行号'],['src','输入数据'],
  ['output','聚合结果'],['logsumexp','反向备用值'],['ptr','每组边起止'],
  ['logits','边打分'],['messages','边内容'],['Z','相加结果'],['X','输入 A'],['Y','输入 B']
])

export const emptyGroup='空组没有边，写回 0 和极小值占位（源码 kLowest）'
export const lowest=-Math.fround(3.402823466e38)

// Defaults for records created before bank.slotLabels. A record can override
// a whole bank, including an empty list to suppress the legacy captions.
export const legacyLabels = new Map([
  ['SegmentSoftmaxAggregate', {tmp:{乘积:'加权',α:'权重',sum:'分母',max:'最高分',ln:'对数',lse:'对数和'}}],
])
