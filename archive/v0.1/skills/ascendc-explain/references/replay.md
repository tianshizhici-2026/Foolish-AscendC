# 回放数据协议 v0.1

只输出纯 JSON 对象。以下为字段完整的最小例子。文件及行号只作示范。

```json
{
  "schema":"0.1",
  "op":"Add",
  "goal":"把两组数中相同位置的数加起来。",
  "sample":"两组数的第一个位置分别是 2 和 3。",
  "versions":[{
    "name":"V1",
    "target":"A2",
    "path":"Vector",
    "scope":"仅展示第一个位置的计算，输入已在 UB 中。",
    "change":"基准版。其余分支和耗时未知。",
    "events":[{
      "id":"a0","frame":1,"tile":"块 1","anchor":"add[0]",
      "kind":"compute","unit":"Vector","from":"UB","to":"UB",
      "before":[[2],[3]],"after":[5],"deps":[],
      "title":"把两个数相加","say":"2 加 3 得到 5。","detail":"Add 在两个输入向量间逐元素相加。",
      "basis":"source","ref":"add.cpp:17-17"
    }]
  }]
}
```

所有字段必填。文本为纯文本，每项 1 至 500 字符。不要生成 HTML、脚本、可执行表达式、坐标或颜色。

- 一个文件描述一个数学任务和一组教学输入。versions 包含 1 至 6 版。name 使用输入中的版本名，版本间唯一。target 为 A2、A5 或 unknown。path 记录实际范式，可组合。scope 写出形状、类型、核与分块、路径条件、教学缩放及未知项，按需简写。change 相对前版说明收益机制与代价。
- 每版 events 最多 96 项。没有可解释的事件就用 []，scope 说明缺失信息。id 在版本内唯一。frame 为从 1 开始连续的正整数，数组按 frame 升序。同一 frame 表示可以一起讲解的独立动作。deps 只引用更早 frame 的本版 id，最多 16 项。保留依赖，即使跨块或跨核。不要推算周期。
- tile 是可读的数据块标签。anchor 在本版唯一，用数学动作和输出坐标表示，例如 relu[0:4]。不同形状分块时选择共同的代表元素作为坐标。只有语义一致才跨版复用 anchor。跨版缺失时不要硬配。
- kind 取 plan、read、compute、write、sync、unknown。unit 指执行者，可含核号。from、to 指源与目的位置，信息不足写 unknown。before 最多三行，每行最多八个有限数字；after 为一行最多八个有限数字。展示逻辑值，可用 [] 表示未知或不适用。掩码、布局变换、精度和多输出取样在 detail 中解释。所有数字均为教学举例。
- basis 描述动作依据。source 表示能直接定位提交源码，ref 为精确的 文件名:起始行-结束行，行号从 1 开始，含两端。inferred 表示推断并在 detail 说明依据。demo 表示纯示意。unknown 表示未解析。后三者 ref 可用简短的说明。示例数字和教学帧始终不代表实测。
- title 是动作短句，say 是给小朋友看的解释，detail 给开发者看。遇到源码不足时说清缺少的条件，禁止虚构文件、行号、硬件内部执行和性能数据。
