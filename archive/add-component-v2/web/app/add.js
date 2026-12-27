import { partition } from './tiling.js'

const x = [12, -3, 7, 5, 0, 8, -2, 4]
const y = [3, 9, 5, -2, 6, -3, 2, 7]

export function makeAdd(blockDim = 3) {
  const bytes = 4
  const tiling = partition(x.length, blockDim, bytes)
  const { blocks, rest, base } = tiling
  // Each independent block writes its own global indices. No reduction or
  // extra concatenation step is needed to obtain the final tensor.
  const z = Array(x.length)
  for (const block of blocks) {
    for (const i of block.indices) z[i] = Math.fround(x[i] + y[i])
  }
  const padded = blocks.some(block => block.bytes !== block.localBytes)
  const copy = padded ? 'DataCopyPad' : 'DataCopy'
  const sizes = blocks.map(block => block.bytes).join(' / ')
  const counts = blocks.map(block => block.length).join(' / ')
  const copyInput = tensor => {
    const id = tensor.toLowerCase()
    return {
      phase: 'in' + tensor,
      name: `搬入 ${tensor}`,
      code: `${copy}(${id}Local, ${id}Gm, ${padded ? 'params, pad' : 'len'})`,
      description: `各核搬入 ${tensor} 的有效数据 ${sizes} B，UB 每路按 32 B 对齐`,
      duration: 3000,
      routes: [{ tensor, nodes: ['gm', 'l2', 'mte2', 'ub'] }],
    }
  }
  return {
    name: 'Add', type: 'FP32', count: x.length, bytes, operation: '+',
    focus: 2, tiling, copy,
    expression: 'Z[i] = X[i] + Y[i]',
    tensors: [
      { id: 'X', values: x, input: true, local: 'xLocal', global: 'xGm', color: 'cyan' },
      { id: 'Y', values: y, input: true, local: 'yLocal', global: 'yGm', color: 'violet' },
      { id: 'Z', values: z, input: false, local: 'zLocal', global: 'zGm', color: 'gold' },
    ],
    initial: [{ unit: 'gm', tensor: 'X' }, { unit: 'gm', tensor: 'Y' }],
    steps: [
      {
        phase: 'split', name: 'Host 切分',
        code: 'q = N / B,  r = N % B',
        description: rest
          ? `每核先分 ${base} 个，前 ${rest} 核各多分 1 个，得到 ${counts}`
          : `共 ${blockDim} 个逻辑块，每块 ${base} 个元素，无余数`,
        duration: 2900,
        routes: [{ nodes: ['host', 'tiling', 'launch'] }],
      },
      {
        phase: 'dispatch', name: '任务下发',
        code: `SetBlockDim(${blockDim})  ·  GetBlockIdx()`,
        description: '各核由块号 k 定位输入与输出，起点为 k × q + min(k, r)',
        duration: 3100,
        routes: [
          { nodes: ['launch', 'pcie', 'ts'], end: 0.32 },
          { nodes: ['ts', 'aiv', 'icache', 'scalar', 'queue'], start: 0.32, perBlock: true },
        ],
      },
      copyInput('X'),
      copyInput('Y'),
      {
        phase: 'compute', name: '向量相加',
        code: 'Add(zLocal, xLocal, yLocal, len)',
        description: `各核分别计算 ${counts} 个有效元素，结果留在各自的 UB`,
        duration: 3900,
        routes: [
          { tensor: 'X', nodes: ['ub', 'vector'], end: 0.27 },
          { tensor: 'Y', nodes: ['ub', 'vector'], end: 0.27 },
          { tensor: 'Z', nodes: ['vector', 'ub'], start: 0.7 },
        ],
      },
      {
        phase: 'out', name: '写回 Z',
        code: `${copy}(zGm, zLocal, ${padded ? 'params' : 'len'})`,
        description: `MTE3 在各自的偏移处写回 ${sizes} B，只写有效元素`,
        duration: 3400,
        routes: [{ tensor: 'Z', nodes: ['ub', 'mte3', 'l2', 'gm'] }],
      },
    ],
  }
}
