# ascendc.replay/1

文件是单个 UTF-8 JSON 对象，不大于 1 MiB。最小示例使用一个虚构算子的单条路径，仅演示字段。

```json
{
  "schema":"ascendc.replay/1",
  "name":"PairMax",
  "target":"Ascend C",
  "tag":"max",
  "summary":"FP32 · 只展示第 0 对数的最大值 · 示意数据",
  "sources":{},
  "versions":[{
    "id":"v1",
    "name":"V1",
    "description":"只展开一个输出的前置输入与计算。",
    "events":[{
      "id":"plan",
      "layer":"Host",
      "phase":"分组",
      "unit":"Tiling",
      "title":"固定一组输入",
      "body":"示例只选两个元素，输出一个值。",
      "facts":[["分组长度",2]],
      "deps":[],
      "refs":[],
      "reads":[{"label":"输入形状","space":"Host","values":[[2]]}],
      "writes":[{"label":"输出形状","space":"Host","values":[[1]]}]
    },{
      "id":"reduce",
      "anchor":"value[0]",
      "layer":"Kernel",
      "phase":"归约",
      "unit":"Scalar",
      "core":0,
      "title":"取两项中的较大值",
      "body":"在示例输入中，5 大于 2，保留 5。",
      "facts":[["输出坐标","[0]"]],
      "deps":["plan"],
      "refs":[],
      "reads":[{"label":"x[0:2]","space":"UB","values":[[2,5]]}],
      "writes":[{"label":"y[0]","space":"Scalar","values":[[5]]}]
    }]
  }]
}
```

## 约束

除 anchor 与 core 外，示例字段必填。快照还可增加 valueId。普通文本使用非空字符串。标识符限 1–96 个 ASCII 字母、数字、点、冒号、下划线和短横线。数量和字符串长度上限如下。

| 范围 | 规则 |
|---|---|
| 文档 | schema 固定，name ≤60，target ≤48，tag ≤36，summary ≤300，versions 1–8 版 |
| 版本 | id 唯一，name ≤72，description ≤500，events 1–192 条 |
| 事件 | id 在版本内唯一。layer、unit、phase 各 ≤48，title ≤100，body ≤800。core 可省略或 null，否则为 0–65535 整数 |
| 对齐 | anchor 为非空文本，最长 120，版本内唯一。不强行给所有事件对齐。缺少 anchor 表示本版独有或无法确认 |
| 依赖 | deps 最多 64 个本版更早的事件 id。按拓扑序排列。多核工作可共享前置，不要求相邻节点有边 |
| 参数 | facts 最多 8 个二元数组。第 1 项为不超过 50 字符的字段名，第 2 项为有限数值或不超过 200 字符的文本 |
| 快照 | reads 与 writes 各至多 4 个对象。label 与 space 各 ≤60。values 是 1–8 行、每行 1–12 列的矩形，每项是有限数值或最多 20 个字符的文本。非有限值及带符号零用字符串 "NaN"、"+∞"、"−∞"、"−0"。无数据用空的 reads 或 writes 数组 |
| 引用 | sources 是键到片段的映射，键须是合法标识符，至多 256 个片段。refs 是长度不超过 8 的键数组。没有引用时用 [] |

片段形如 `"src1":{"file":"v1/op_host/op.cpp","start":23,"lines":["    plan.chunk = 32;"]}`。file 是相对路径，最多 180 字符。start 是从 1 开始的实际行号。lines 只取连续原文，保留缩进，1–60 行，每行不超过 800 字符且不含换行。勿将路径相同的不同版本混用。引用存在不等于语义可靠。

## 表达原则

- 需要跳转数值的来源与去向时，在生产步骤的 writes 和消费步骤的 reads 给对应快照填写相同的 valueId。它是版本内唯一生产的逻辑值标识符，写入事件必须能沿消费事件的 deps 反向到达。复用同一物理地址存放新值时分配新标识符。外部输入或缺少来源时省略。
- 层级由 layer 决定，使用源材料中的实际层次。phase 是展示阶段。unit 是执行单元或相关 API，不把 phase 命名成固定时间段。
- 每份回放同时给出算子目的、观察范围、投影策略与输入依据。避免把缩小后的数值投影讲成真实芯片执行。
- 读写快照可以展示值、地址或状态。label 写明是哪一种，space 写位置。专用交互可由工作台按算子扩展，模型输出始终是数据。
