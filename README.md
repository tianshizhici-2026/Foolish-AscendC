# Foolish AscendC

这是一个面向入门者的昇腾 Ascend 910B / 950 算子交互式可视化学习工具，用动画带你看懂芯片怎么搬运数据、一步步算出结果。

**[▶ 在线体验 Foolish AscendC](https://butiandetang.cloud/foolish-ascendc/)**

## 你能用它看懂什么

1. **全局到细节无缝缩放**

   在「数据块模式」看多个核怎么分工、搬运数据。双击数据块或点放大镜，就能进入「元素模式」，看每个数怎么算出来。两边进度自动同步。

2. **公式和画面实时联动**

   每一步都有数学公式和手算草稿纸。想看哪一步，点公式就能跳到对应画面。

3. **一键对照真实源码**

   按 `C` 键或点底部「源码」，边看动画边读真实的 AscendC 代码。点击代码行，也能跳回对应的动画片段。

4. **直观对比两代昇腾硬件**

   对照 Ascend 910B（A2/A3）和 Ascend 950（A5），看传统 SIMD 怎么一次算一组数，Cube+Vector 融合时两个计算单元怎么分工。
   再看 950 怎么让数据在片上直通，以及 SIMT 怎么让多个线程并行计算。

## 当前已收录算子

| 仓库 | A2 | A5 |
| --- | --- | --- |
| 教学基础示例 | Add、ScatterReduce | — |
| Ascend/pyg-ascend | SegmentSoftmaxAggregate、LinalgLuFactor、LinalgLuSolve | — |
| cann/ops-nn | FusedQuantMatmul | FusedMatmul、ScatterElementsV2 |
| cann/ops-transformer | FlashAttentionScore | — |

## 快速上手

打开网页 → 在左上角选算子 → 点播放或拖动进度条 → 按 `C` 看源码。
