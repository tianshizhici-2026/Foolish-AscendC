// The renderer shows at most three logical AIV blocks. A block owns a
// contiguous interval in GM, and each local tensor starts on a 32-byte boundary.
export const maxVisibleBlocks = 3
export function partition(count, blockDim, elementBytes) {
  if (![count, blockDim, elementBytes].every(n => Number.isInteger(n) && n > 0) ||
      blockDim > Math.min(count, maxVisibleBlocks)) {
    throw new RangeError('Invalid logical block configuration')
  }
  const base = Math.floor(count / blockDim)
  const rest = count % blockDim
  const blocks = Array.from({ length: blockDim }, (_, id) => {
    const offset = id * base + Math.min(id, rest)
    const length = base + Number(id < rest)
    const bytes = length * elementBytes
    const localBytes = Math.ceil(bytes / 32) * 32
    return {
      id, offset, length, end: offset + length, bytes, localBytes,
      indices: Array.from({ length }, (_, i) => offset + i),
    }
  })
  const owners = blocks.flatMap(block => block.indices.map(() => block))
  return { blockDim, base, rest, blocks, owners }
}
