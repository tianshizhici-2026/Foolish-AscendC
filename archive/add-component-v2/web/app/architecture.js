// Component types on the operator path. AIV instances are allocated by tiling.
const inventory = [
  ['host',   'Host',    'launch'],
  ['pcie',   'PCIe',    'launch'],
  ['ts',     'STARS',   'launch'],
  ['aiv',    'AIV',     'core'],
  ['icache', 'ICache',  'dispatch'],
  ['scalar', 'Scalar',  'dispatch'],
  ['queue',  '指令队列', 'dispatch'],
  ['gm',     'GM',      'memory'],
  ['l2',     'L2',      'cache'],
  ['mte2',   'MTE2',    'transfer'],
  ['mte3',   'MTE3',    'transfer'],
  ['ub',     'UB',      'memory'],
  ['vector', 'Vector',  'compute'],
  ['aic',    'AIC',     'core'],
  ['cube',   'CUBE',    'compute'],
  ['l1',     'L1',      'memory'],
  ['l0a',    'L0A',     'memory'],
  ['l0b',    'L0B',     'memory'],
  ['l0c',    'L0C',     'memory'],
  ['bt',     'BT',      'memory'],
  ['fp',     'FP',      'memory'],
  ['mte1',   'MTE1',    'transfer'],
  ['fix',    'FIXPIPE', 'transfer'],
  ['dcache', 'DCACHE',  'cache'],
  ['aicpu',  'AI CPU',  'processor'],
  ['ctrl',   'CTRL CPU','processor'],
  ['sdma',   'SDMA',    'transfer'],
  ['dvpp',   'DVPP',    'media'],
  ['hccs',   'HCCS',    'link'],
  ['roce',   'RoCE',    'link'],
].map(([id, label, role]) => ({ id, label, role }))

export const hardware = new Map(inventory.map(unit => [unit.id, unit]))
export const componentOf = node => ['tiling', 'launch'].includes(node) ? 'host' : node

// Participation is the union of all routes in the execution, never the current
// timestamp. Moving the playhead must not move the hardware under the cursor.
export function participation(program) {
  const used = new Set(program.steps.flatMap(step =>
    step.routes.flatMap(route => route.nodes.map(componentOf))))
  for (const key of used) {
    if (!hardware.has(key)) throw new Error(`Unknown component: ${key}`)
  }
  return {
    active: inventory.filter(unit => used.has(unit.id)),
    inactive: inventory.filter(unit => !used.has(unit.id)),
    has: key => used.has(key),
  }
}
