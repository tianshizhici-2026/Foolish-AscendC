# Foolish AscendC

[打开桌面工作台](https://butiandetang.cloud/foolish-ascendc/) · [双版本对比](https://butiandetang.cloud/foolish-ascendc/#view=compare) · [Host 选路](https://butiandetang.cloud/foolish-ascendc/#view=routes) · [通用回放示例](https://butiandetang.cloud/foolish-ascendc/#op=reduce-sum)

工作台用于解释 Ascend C 算子的执行路径。公共部分消费带有层级、依赖、读写快照和源码引用的逻辑事件。具体算子的 Host 规则、数值推演和交互图位于独立目录。桌面设计最小宽度 1100 px。

## 从这里开始

1. 打开默认的 ScatterReduce，点击“从头播放”。从 Host 检查 shape、计算分块和选择 Key 开始，再观察 Kernel 的初始化、局部更新、原子写、同步与写回。
2. 点击任意输出位置反查来源，或点击源数据找到目标。切换“读写快照”查看当前事件，再切换“依赖图”查看两核如何分别执行。
3. 在“版本对比”中对齐同一输出坐标，在“Host 选路”中单独改变形状、数据类型、索引维度、AIV 数和 UB。
4. 打开“算子库”查看只靠 JSON 描述的 ReduceSum，或导入自己的本地回放。导出 ScatterReduce 时会保存当前坐标的两版快照，导出文件含所引用的代码片段。重新导入提供通用视图。要恢复可编辑矩阵，请用原页面的“复制链接”。

当前站点是静态应用，仅浏览器端推演。没有运行 CANN 编译、NPU 实测、模型推理后台或源码上传接口。用户导入的 JSON 在当前标签页解析。自定义输入会出现在手动复制的 URL 片段中。

## 接入新算子

| 目的 | 入口 |
|---|---|
| 让模型分析 Host、Tiling、Kernel | [通用 Skill](skills/ascendc-replay/SKILL.md) |
| 生成可导入文件 | [数据协议](skills/ascendc-replay/references/contract.md)、[JSON Schema](web/samples/replay.schema.json) 和 [完整示例](web/samples/reduce-sum.json) |
| 增加选路、编辑或专用数据图 | [工程结构与扩展接口](docs/architecture.md) |
| 核对真实源码与示例假设 | [ScatterReduce A2](docs/scatter-reduce.md) |
| 查看发布流程和验证边界 | [部署说明](docs/deployment.md) |

## 目录

- `web/` 是唯一发布目录，入口为 `index.html`。使用原生 ES Modules 和 SVG，不需要打包、安装依赖或启用预览服务。
- `web/core/` 负责协议校验、步骤分组和语义定位。`web/ui/` 负责通用绘图与播放。`web/app/` 管理工作台状态和算子注册。
- `web/operators/document/` 渲染标准 JSON。`web/operators/scatter-reduce/` 实现针对本次 A2 源码的适配。
- `skills/ascendc-replay/` 是当前分析规范。`ops/` 提供源码片段提取与静态发布工具。
- `data/` 存放本地原始输入，未发布。`archive/v0.1/` 保留早期 Add + ReLU 原型，旧版协议及其服务不参与当前站点。
