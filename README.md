# Ascend 910B / 950 算子数据流

[打开桌面页面](https://butiandetang.cloud/foolish-ascendc/) · [元素示例](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=0&sample=2) · [查看 Add](https://butiandetang.cloud/foolish-ascendc/?op=add)

一张白底硬件图串起 Host、Tiling、调度、GM、L2、各核的局部存储和计算单元。默认打开数据块模式。ScatterReduce 展示优化版的 Owner、Row Owner、AtomicMax 三条路径，Add 展示均分和有余数两条路径。[SegmentSoftmaxAggregate](https://butiandetang.cloud/foolish-ascendc/?op=segment-softmax-aggregate) 展示多头合批的短段驻留、长段分块和逐头通用三种工况。输入形状、版本约束、分派条件、缓冲声明和可复算样例位于 [web/data](web/data)。两种观察粒度共用 Host 图、播放控件和硬件布局。当前输出投影沿用数据块的调度结果，内置样例使用独立记录。

## ScatterElementsV2 · A5

在[共享 UB 示例](https://butiandetang.cloud/foolish-ascendc/?op=scatter-elements-v2-a5&run=1)点选 `out[0,0]`，点击公式中的原子取大。T0 和 T2 分别带来 1 和 3.5，后者胜出。切换到「按列独占直写」，观察同一格由 T0 依次更新。再选 `out[65,0]`，两种路径都会保留初值 5。切换「排除」可观察直写路径的反向播种。

两条路径的输出形状都是 128×2。直写样例有 4 条边，共享 UB 样例有 256 条边。展开「分核与切分」查看 Host 判据，点「换样例」切换路径。元素图显示第 0、1、64、65 行。共享 UB 路径每块负责 64 行，图中显示第 0、1、128、129 条边，其他边都指向窗口外的第 2 行。用 `python3 ops/scatter_elements_v2_a5.py` 重新生成记录。

## FlashAttentionScore · A2 / A3

打开[分块演示](https://butiandetang.cloud/foolish-ascendc/?op=flash-attention-score&run=1)，点 `attention_out[1,0]`，再点公式里的修正系数。两个 AIV 各算一行，AIC 先算 QKᵀ，再算 PV。绿色虚线框表示经过 GM 的交接，跨核条表示依赖已满足。按设计文档 §6.1，普通模板由两个 AIV 各自发起 Matmul。图中将矩阵乘法合并画到同一个 AIC，按数据依赖逐步播放，省略预取交叠。

- 第 0 行四个分数都是 0。每个 V 占四分之一，输出为 [2, 2]。
- 第 1 行遇到更高的分数 1，原分子和分母都乘 `exp(−1)`。第一列为 `(2 × exp(−1) + 6) / (2 × exp(−1) + 2) ≈ 2.462`。
- 切到[整行演示](https://butiandetang.cloud/foolish-ascendc/?op=flash-attention-score&run=0)核对同一个格子。两条路径共用缩小的 2 × 4 样例，保留各自原始选路。执行 `python3 ops/flash_attention_score.py` 可重新生成记录并严格比较双精度结果。画面保留三位小数，未模拟 FP16 / BF16 逐指令舍入。两个统计量各行只显示一个值。

[长序列](https://butiandetang.cloud/foolish-ascendc/?op=flash-attention-score&case=1)、[整行](https://butiandetang.cloud/foolish-ascendc/?op=flash-attention-score&case=2)、[GQA 四块](https://butiandetang.cloud/foolish-ascendc/?op=flash-attention-score&case=3)、[按批分核](https://butiandetang.cloud/foolish-ascendc/?op=flash-attention-score&case=4)可在「自定义参数」里切换。展开「分核与切分」核对条件，选择 KV 条带，再点「看具体数值」。投影使用合成数值，四块压缩成首块与一次刷新，B 模板展开一个头的整行计算。

## FusedMatmul · A5 片上直通

打开 [3×3 元素样例](https://butiandetang.cloud/foolish-ascendc/?op=fused-matmul-a5&run=0)，点公式里的「L0C → UB」。看 AIC 0 把上两行送到 AIV 0，末行送到 AIV 1。切换 GELU 路径时继续看 `Y[0,1]`。同样的 `z = −1`，ERF 和 TANH 舍入为 FP16 后分别是 −0.15869140625 和 −0.1588134765625。

[数据块](https://butiandetang.cloud/foolish-ascendc/?op=fused-matmul-a5)按每 AIV 248 KiB UB 计算。默认每核接收 64×256 项 FP32，两条路径都能一次算完。ERF 多用一份 64 KiB 暂存。切到[大 K 实验](https://butiandetang.cloud/foolish-ascendc/?op=fused-matmul-a5&case=3)，UB 调到 144 KiB 后，ERF 每批 40 行，TANH 每批 64 行。两条路径的核间 GM 搬运量都是 0 B。下方 A2 示例经 GM 中转，输入类型和后处理也不同，不能用两者的总字节数推算芯片加速比。

运行 `python3 ops/fused_matmul_a5.py` 从本机 arch35 头文件读取常量并生成两份记录。样例投影指定的 CMCT 路径，省略对齐填充与流水重叠。入口在 N < 16 时设置 `useGmWorkspace`，本地 `KernelMatmulMixWithoutQue` 没有读取该字段，`RunMmad` 仍传入 UB 张量。示例不预测任意小矩阵的实际 Host 选路。Erf 和 Exp 用主机数学函数模拟，逐步舍入到 FP32。

## 看一对核计算 FusedQuantMatmul

打开 [矩阵数据块](https://butiandetang.cloud/foolish-ascendc/?op=fused-quant-matmul) 查看 3 对核轮转领取 8 个输出块。点左侧 x1、x2 或 out 的格子定位，展开「分核与切分」查看 K 块和 UB 行块。默认每块扫完 4 个 K 块后，FixPipe 才写一次 GM 中转槽。选择 [非对齐尾块](https://butiandetang.cloud/foolish-ascendc/?op=fused-quant-matmul&case=4) 可以观察实际行列数。点「看具体数值」追踪当前块中一个合成小窗口。

两条路径默认均估算每批 36 行。TANH 激活用 36 KiB 临时空间，ERF 复用行广播块后共用 72 KiB。两者整核 UB 分配和 GM 读写量相同，点搬运进度查看逐端口统计。估算条件见[矩阵块描述](BLOCKS.md#矩阵乘与-cv-融合)。

打开 [GELU_TANH](https://butiandetang.cloud/foolish-ascendc/?op=fused-quant-matmul&run=0) 或 [GELU_ERF](https://butiandetang.cloud/foolish-ascendc/?op=fused-quant-matmul&run=1)，点击输出格，再点右侧公式中的一项。切换这两条路径会继续追踪同一个输出位置。切换算子时沿用元素或数据块模式，没有数据块模型时自动进入元素模式。

以 `out[1,2]` 为例，AIC 取左矩阵第 1 行和右矩阵第 2 列，得到 `(−1)×1 + 2×(−1) + 1×1 = −2`。FixPipe 将整数写到 GM 的 `mmOut`，再发 C→V 通知。AIV 读入结果，依次乘列系数 0.5、行系数 1，得到 `z = −1`。两种激活的 FP16 结果分别是 −0.1588134765625 和 −0.15869140625。格内均简写为 −0.159，草稿纸最后一行可查看区别。

本例选择 Atlas A2 / A3 的 220 分支，单个逻辑块匹配一对 AIC / AIV，无转置、无偏置。用 `python3 ops/fused_quant_matmul.py` 从本机头文件读取系数并重新生成记录。内置元素样例将点积展开为 Matmul 库的教学路径，省略硬件对齐和 ping/pong 轮换，系数集中搬入，用同一张临时矩阵展示列缩放与激活的中间值。计算按 FP32 分步舍入，Exp 用主机数学库模拟，最终按 FP16 舍入。V→C 通知遵循 `BasicMMCVFusionCompute`，放在整个后处理返回之后。

## 从两次换行到解方程

在 [LU 分解](https://butiandetang.cloud/foolish-ascendc/?op=linalg-lu-factor&run=0) 中，点右侧的「步 0」和「步 1」，看第 0、1 行互换后，第 1、2 行又互换。格内标的是行、列，连续内存沿一列向下。主元记录从 1 数，结果是 `[2, 3, 3]`，最后一步无需换行。切到[分列协作](https://butiandetang.cloud/foolish-ascendc/?op=linalg-lu-factor&run=1) 可观察主元条在两核间传递。

[常规求解](https://butiandetang.cloud/foolish-ascendc/?op=linalg-lu-solve&run=0) 先把右端换成 `[8, 10, 5]`，前代得 `[8, 6, −2]`，回代得 `[1, 2, 1]`。[转置求解](https://butiandetang.cloud/foolish-ascendc/?op=linalg-lu-solve&run=1) 保持 LU 的画面方向，改为沿行取数。最后逆序撤销两次交换，得到 `[1, 2, 3]`。

## 看一次融合的分段 Softmax

「短段驻留」和「长段分块」采用相同的形状和 48 条边。将 40 条边集中到一段会超过每块 32 条边的容量。该段第二、三遍各重读 40 × 8 个 FP32 分数，合计增加 2,560 B。其他短段继续复用 UB。「逐头通用」改用 4 头、32 通道，每头分别读取两个指针，逐边搬入消息。标签中的读写量计入两个输出和全部指针访问。

在自定义参数中填一个度数可让所有段等长，也可输入逗号分隔的度数。例如将 N 设为 3，度数填 `2,2,0`，即可看到空段。点击“看具体数值”展开当前输出的一个头和通道。元素演示使用可复算的合成输入，原始记录保存 FP32 值，界面显示到小数点后两位。底层 Kernel 还写出 logsumexp，空段保留最小有限值 kLowest。

## 从硬件总览进入 Host 切分

[三核示例](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=9) 默认显示 GM、L2 和 AIV，点播放从核内的第一步开始。点「分核与切分」展开 Host 选路和切分图，再播放可从 aclnn 调用示意开始。点「重放切分」从核算 UB 预算演示到下发参数，在小刻度上可选中一次试算、切分或分配。

1. 输出有 180,224 项。均摊给三核，再向上对齐到 8 项，候选分区有 60,080 项，需 530,304 B。每核 192 KiB UB 扣除 8 KiB 预留，只剩 188,416 B。固定缓冲占 49,664 B，剩余空间可装 17,344 项。
2. 上面的切分带按实际长度显示 10 个整区和 1 个 6,784 项的尾区。色标对应右侧的核和下方的 AIV。点第 11 区或「尾区」可定位到 AIV 1 第 4 轮，访问 `[173440, 180224)`。
3. 下面的带子单独显示这一轮的输入。即使输出区间变短，Owner 仍要读完 9,728 项输入，分为 4 × 2,048 + 1,536。点这条带子可检查当前核、当前轮的任意一个 Tile。GM 在规划阶段只显示地址划分，搬入和写回从核执行阶段开始计数。
4. 悬停或聚焦 `TilingData` 核对实际字段、`blockDim`、`tilingKey` 和工作区。改动「输入与分核」里的参数，两条带子、下发参数和 Kernel 都会按新的计划重算。

从头播放还会展示调用层和 Host 选路。源码包未提供 aclnn 实现。图中按[昇腾两段式接口说明](https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/920beta1/API/aolapi/atlasascendc_api_07_1042.html)展示工作区查询、执行器与流提交。调用层和内部规划的相对顺序用于讲解，API 实际工作区大小由运行时返回。

## 先重放一个核的一轮

每个 AIV 标题右侧显示本核的轮次和块进度。打开底栏「进阶定位 / 调试」，点「重放本轮」观察选中核的首尾动作。其他核共用同一时间轴。底栏的「搬入」「计算」「写回」可以直接跳到对应阶段。

- [整行分组](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=12) 先用一维索引筛出本核负责的行，再搬入命中行，向量更新对应的输出行。
- [连续搬运](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=8) 的 AIV 0 先从 `self` 搬入 P01 的 17,344 项初值。上方输入槽先后换入 T01 的 2,048 项和 T02 的 1,024 项。结果槽保留同一个 P01。这个示例的 T02 没有命中 P01，整区仍要等到 T02 扫完才写回。第二轮 AIV 0 再领取 P04。
- [尾区 P11](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=9&core=1&round=3&block=2&out=175232) 只保留 6,784 项，仍需扫描全部 5 个输入块。点 T03 和 T05 可以对照同一个输出位置的两次贡献。

图上的 P 标记核的分工，T 标记内层循环。Host 在 ScatterReduce 的 `TilingData` 中写入 `chunkLength` 和 `tileLength`，Kernel 根据核号和轮次算出实际区间。点「查看切分依据」看核数、对齐和 UB 对 P 的限制。点切分带的标题，在「分区与块」里看 T 的源码常量或实验设定。

UB 中的色块标出缓冲用途和分配的字节数，锁形表示数据跨 T 留存。点 UB 查看本核当前的驻留范围、有效项数和各缓冲分配。悬停「辅助缓冲」或打开 UB 详情可查看命中标记、合并标记的用途和源码变量名。跨核合并先显示局部累加结果，全核同步后再显示收尾 T。

## 从第一块看到最后一块

三核示例使用 76 × 128 个输入和 1,408 × 128 个输出。第一个 AIV 依据下发参数确定自己的输出区间，在 UB 留存初值，再从 GM 连续读入输入。第 0 行和第 38 行落到同一目标行，分属第 1 和第 3 块。每一块都会触发 Compute。处理完五块后，该核写回当前分区，继续下一轮。

- 11 个输出分区由三个核轮流领取。各核分别执行 4、4、3 轮，最终写回计数依次达到 3、6、9、11。每个核标题右侧的 Tile 条贯穿本核全部轮次。点击进度带可定位，按 End 直达最后一次写回，按 Home 回到总览。
- 顶部标签显示各路径的全程逻辑读写量，悬停可查看执行原理和输入规模。点击同一行右侧的「已读写」打开「读写与进度」，对照相同读写额度下各路径的写回比例。二维同行同值和一维行号可表示相同的目标映射。若切换路径需要载入代表样例，悬停提示会说明，该样例不参与当前输入的节省比例计算。
- 以第二轮结束为例，累计 1,532,928 B 时，Owner、Row Owner 分别完成约 57.7%、100% 的输出。全程逻辑读写分别为 2.60、1.42 MiB。以 Owner 为基准，按原始字节数计算，Row Owner 节省 45.6%。这些量只反映程序请求的有效载荷，不能推断真实加速比。
- 播放速度最高 8×。打开「循环」会在所有输出提交后短暂停留，随后从 Host 再次开始。不开启时也会逐块执行整次任务。

切到 [Add](https://butiandetang.cloud/foolish-ascendc/?op=add&mode=blocks&case=4) 可观察每块读取 X、Y 后直接写回 Z。切到 [跨核合并](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=10) 可观察局部累加、原子提交、同步和收尾。切到 [单行热点](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=11) 可观察各核命中行数不同带来的空闲。

## 用同一个输出比较调度

1. 打开 [Owner 的一个输出](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=2&out=134738)。输入形状为 8192 × 512，输出为 1024 × 512，每行的 512 个索引相同。目标 `out[263,82]` 位于 AIV 8。该核通过第 66 个输入块看到第一次贡献。
2. 点击上方的「Row Owner」标签。同一批行号改成每行存一次，Host 重新选择 [Row Owner](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=3&out=134738)。AIV 8 在第一块行号中就能筛到这个位置。两种表示的目标映射相同，逻辑读写量分别为 1,540 MiB 和 22 MiB。此处只统计有效载荷，不能从比例推断耗时。
3. 点击「进阶定位 / 调试」中的「追踪元素」查看 [该位置的数值投影](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=detail&case=3&out=134738)。这里命中 8 次，合成输入的最大值为 13。点击「返回块图」恢复原播放位置。
4. 在「自定义参数」调整形状、精度、索引、可用核数或 UB。Tile 默认由规则确定，改动 Tile 或 UB 会标为实验条件。切换同一映射的路径标签保留相同输入与输出地址。旧数据块链接中的 `case=6` 或 `version=original` 会回到默认 Owner 示例。

## 跟着箭头看一次搬运

在[三核示例](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=9)中，点「搬入」看青色箭头从 GM 经过 L2 和 MTE2 进入 UB。点「计算」看蓝色箭头在核内往返，点「写回」看橙色箭头通过 MTE3 和 L2 返回 GM。每次只显示当前观察核的一个动作。暂停时仍能看到方向，系统启用减少动态效果时保留静态箭头。

点「图例与详情」打开侧栏。画布自动缩窄，侧栏独立滚动。

- 方形 `P` 标示分区，圆角 `T` 标示循环中的 Tile。左侧色条对应 AIV。回环符号表示核内轮次。格子的填充和动态边框表示执行状态。
- 悬停主图的分区、Tile 或对应的 GM 格，图例会预览它的编号和地址。悬停图例可在主图中查看关联位置。点击图例锁定高亮，继续播放也可追踪该对象。按 Esc 或点「解锁」取消。悬停和锁定都不会移动进度条。
- 在三核示例中，点主图的 `P11` 会定位到 AIV 1 第 4 轮。再点 `T05` 可查看 `[8192, 9728)` 这段输入如何更新 `[173440, 180224)` 这段输出。当前图例中点「计算中」可以同时查看所有正在计算的输出格。
- 悬停或锁定 P、T 时，同色边框标出关联的分区、GM 格和核内缓冲。不同核、不同轮次的同名块按实际地址和归属区分。
- 在「详情」中选择本步、Host、GM、L2、UB 或读写进度等主题。固定后内容随进度更新，按 Esc 或点「图例」返回。底栏「进阶定位 / 调试」提供输出偏移定位、逐条、跟随和循环等选项。

## 读懂 GM 网格

输出格按 GM 地址排列。首页 11 个有效格各代表一个输出分区。第 1 轮计算时，P01、P02、P03 亮蓝，另外 8 格为灰色。写回时这 3 格先变橙，完成后再变绿，随后 P04、P05、P06 开始工作。输入重复搬入时，已完成的输出会保留。格内细线记录当前核已经处理的输入块或命中行。

- GM 输出上方显示写回块数和状态占比，收起图例时保留格子颜色的含义。悬停图例状态查看对应块数，打开「GM 数据」查看五项计数和按元素项数计算的完成率。短尾块对元素完成率的贡献更小。虚线空格不参与计数，角标指向当前追踪的输出。
- 输入格单独标记已读、正在搬入和参与计算。需要重扫的数据标出当前核和轮次。三核 Add 的三个核分别从自己分区的 T01 起步，在全局地址顺序中对应第 1、12、23 块。图例会按分区区分这些同号 Tile。
- 悬停格子查看范围和状态。点击输入格定位搬入动作，点击输出格定位任务，按 Shift 点击输出格直达最终写回。大张量按相邻块分组，一格内各状态的宽度表示块数占比，点击位置决定组内的目标块。

核号与输出偏移从 0 开始，块号、轮次和 Tile 在控件中从 1 开始。可在核标题右侧的进度带跳块，点「/ 总数」跳到最后一块或最后一轮，点核标题换核。轮次、块和输出偏移都可以直接输入。按上下键换核，Ctrl 加左右键跳阶段，Shift 加左右键逐条，长按左右键以 0.5× 前后移动。

可继续观察 [跨核合并](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=1)、[多轮和尾块](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=4)、[单行热点](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=5) 和 [十亿项的最后一个 Tile](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&mode=blocks&case=7&core=31&block=524287)。详细的模型范围、算法、接入方式见 [数据块工作流](BLOCKS.md)。

## 元素模式的固定硬件图

- 两种模式共用 1672 × 634 的硬件画布，GM、L2、AIV 和核内组件横向对齐。GM 从上到下依次为 out、self、index、src，Add 为 Z、X、Y。元素模式只给有执行事件的核分配高度。
- UB 按每核的缓冲声明顺序放置投影值。悬停可查看变量、下标和槽位，点击可追踪来源。空格未填入数据，0 和 −∞ 都是有效数值。仅在记录使用 DCache 或独立寄存器时显示相应区域。
- UB 右上角显示当前已填格数和展示总格数。单核和三核视图优先按缓冲分行，单核视图还会标出各行名称。双核视图按记录的最大需求预留网格。每个视图中的格子位置在回放时保持不变。这里的格数与真实 UB 的字节容量无关。
- 数据框从高到低依次表示计算中（蓝底白字和流动亮边）、刚到达（绿色四角）、读写中（虚线框）、追踪目标（双框）、关联数据（细框）。重叠时只显示优先级最高的框。亮边跟随回放时间，暂停时静止，倒退时反向移动，开启系统的减少动态效果设置后使用静态亮边。
- 计算框标出计算单元实际读入的操作数，底部公式同步标蓝。用于寻址的索引、掩码和存储区副本保留各自的读写标记。GM 合并在传入值进入图中 GM 区域时标亮，依据示意路径定位。

## 在同一张图里看 Host 选路

点击「① 分核与切分」或播放到 Host 阶段，顶部展开选路图，依次展示 Host 输入、硬件资源、有序判断、TilingData 和下发。绿色表示命中，橙色表示检查未通过，灰色表示没有继续检查。悬停分支看实际判断值和源码位置，悬停资源或下发区看参数推导。点「换样例」会同时切换输入和对应的 Kernel 记录。按 Shift 加左右键可以停在单次比较上。

在 [AtomicMax](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=1) 中，每核可分配 UB 为 192 KiB 减 8 KiB，即 188416 B。输出为 8192 B，满足 32 B 对齐，输入范围与 49152 B 缓冲需求也通过检查。切到 [Owner](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=3) 或 [Row Owner](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=4) 时，每行扩为 4096 列。65536 B 的输出满足对齐要求，但原子合并所需缓冲共 221184 B，超过每核可用的 188416 B。二维索引走 Owner，一维行号走 Row Owner。两核分别写回输出行 0–1 和 2–3，分界在元素偏移 8192。

页面根据 [Host 选路记录](skills/ascendc-replay/references/host.md) 比较预先推导的参数，核对首个命中项和所选 Kernel 记录。它不执行上传的 Host 源码。没有选路字段的旧数据会显示原来的输入、分块、启动摘要。

## 先看一个输出

切到「元素」时优先打开同路径的内置样例。点「当前投影」或数据块中的「看具体数值」可追踪当前输出位置。原版逐点扫描和含 self 的记录仍可通过下表链接打开。[第 2 列的示例](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=1&sample=2) 使用 `dim=0`、FP32、INT64 索引、非原地输出。`out[1,2]` 的元素偏移是 `1 × 512 + 2 = 514`。第 0、2、5、7 行有相同目标行 1，对应值 4、7、9、6。点选 `out[3,2]` 还能看到未命中时保留的 `self[3,2] = 4`。

| 路径 | 示例前提 | 读图重点 |
| --- | --- | --- |
| [原版 · 逐点扫描](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=0&sample=2) | 8 × 512 输入，4 × 512 输出，Key 0 | 两核按输出分工。每个位置逐项检查索引，匹配后才读数值。首次命中覆盖 self，结果依次为 11 → 4 → 7 → 9 → 9。 |
| [优化 · AtomicMax](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=1&sample=2) | 相同形状和输入，Key 1 | 每核处理 2048 个输入。核内得到 7 和 9，按同一 GM 地址原子合并得到 9。两次 SyncAll 分别位于全局初始化和原子合并后。 |
| [优化 · 含 self](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=2&sample=2) | 仅改变 include_self | 合并后再与 11 比较，得到 11。这个属性改变了语义。 |
| [优化 · Owner](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=3&sample=2) | 8 × 4096 输入，4 × 4096 输出，二维索引，Key 0 | 每核都搬入全部 index 和 src，按绿色掩码筛选，再检查目标偏移。每核写回 8192 项。选中第 2 列时，out[2,2] 的偏移是 8194，归 AIV 1。 |
| [优化 · Row Owner](https://butiandetang.cloud/foolish-ascendc/?op=scatter-reduce&run=4&sample=2) | 8 × 4096 输入，4 × 4096 输出，一维索引，Key 12 | 两核先读 8 个行号。AIV 0 只搬 6 行 src，AIV 1 只搬第 3、4 行。选中第 2 列时，AIV 1 用 Vector 从 3 和 12 中取 12，未命中的 out[3,2] 保留底值 4。 |

原版和默认优化路径可在同一输入上核对结果。后两条路径通过改动列宽或索引布局触发，展示 Host 分派的差异。四列窗口保留对应列的全部贡献。示例假设有 2 个可用 AIV、每核 192 KiB UB，实际参与核数取决于分派结果。数值示例仅涉及有限输入。Atomic 主要展示数值通路，状态、零值编码与特殊值处理在源代码中另有缓冲和合并。

[Add 内置样例](https://butiandetang.cloud/foolish-ascendc/?op=add&run=0) 保留 1、2、3 核的切分示例。切换核数时保留追踪下标。对 `N=8` 和 `B=3`，各核长度是 3、3、2，下标 2 经 Vector 得到 `7 + 5 = 12`。

## 播放与定位

- 同一条指令内，各个数按记录中的行顺序错开出发。数值经过 L2 时点亮对应缓存格，到达 UB、寄存器或 GM 时更新目标格和占用数。向量输入、运算结果、回传也逐项显示。底栏「已到」统计当前核这组数中已经到达目标的个数。多核仍可同时到达。
- 回放先按原始指令边界解析读取和写入依赖，再在每组指令内部安排动画。后一个数在前一个数走完四分之一行程时出发，最后一个数在原定结束时刻落格。这个间距只用于讲解，不能据此推断硬件逐元素执行次序、吞吐或延迟。
- 核标题上的短算式、图中的运算符和底部公式读取同一条读写记录。蓝色标记对应底栏正在解释的操作。并行时优先展示与所选输出有关的一条，其他核保留各自的短算式。右上角「全程」显示最终输出的完整表达式。
- 例如默认样例的核 0 会先按 `index[2] = 1` 找到 `partial[1]`，再用旧值 4 和 `src[2]` 的 7 算出 `max(4, 7) = 7`。核 1 的 `max(9, 6) = 9` 标明「保留 9」。GM 合并结束后，底栏展示该地址最后一次合并 `max(7, 9) = 9`。寻址和条件读取单独列在算式前。
- 点击核标题里的算式、图上的符号、汇聚线或底栏运算符，会暂停在对应操作完成时。悬停底栏数值可在图中查看地址，反向悬停格子也会标出公式中的对应项。旧值按读取时的记录展示，格子里的数随写入更新。点击「重放此条」会慢放这一段并自动暂停，同时发生的其他核活动仍可见。
- 元素总览会保留各核主计算的结果，GM 显示最终输出，因此能同时看到写回前后的不同数值。回放期间局部缓冲按时间更新，重新使用同一位置会覆盖旧值。悬停数值可查看对应地址和计算，悬停底部指令可查看记录中的源码位置。
- 点击倍速两侧的 `‹`、`›` 逐档减速、加速，到达边界时对应按钮禁用。点击中间的倍速数字循环切换。用 Tab 聚焦倍速控件时也可以按 `←` 或 `→` 调速。默认 1×，可选 0.25×、0.5×、1×、1.5×、2×，数据块模式另有 4×、8×。数据块和元素模式分别记住本次打开页面时选用的倍速。
- 焦点在画布或进度条时，按住 `←` 或 `→` 以 0.5× 倒退或前进，松开暂停。这个临时速度独立于播放倍速。按 `Ctrl + ← / →` 跳到上一个或下一个阶段分界点。每次按下只跳一次，连续轻按普通方向键仍按半速移动。
- `Shift + ← / →` 可逐条检查判断、单个数的写入和跳过分支。暂停时，尚未到达的数停在途中。也可打开「逐条」后用页面上的前后按钮。空格播放或暂停，上下键切换追踪目标，Home 返回总览，End 定位到结束。下拉选择器获得焦点时使用其原生按键。
- 拖动时间轴回看，点击阶段直接定位。点「分核与切分」可查看 Host 和 Tiling，进入核内执行时自动收起。点「跟随」可开启持续跟随，播放中手动滚动可关闭跟随。动画时间与跨核交错次序只用于讲解。多次复用的缓冲可能按访问次序投影为一组逻辑位置，L2 显示访问值，不推断命中和真实驻留。

## 接入新算子

1. 依据 [ascendc-replay 技能](skills/ascendc-replay/SKILL.md) 阅读给定版本的 Host、Kernel 及相关头文件。选定可复算的输入和输出，遵循 [ascendc-flow/1 协议](skills/ascendc-replay/references/contract.md) 生成纯 JSON。可从 [双路径乘法记录](skills/ascendc-replay/references/example.json) 开始。
2. 点顶栏算子名，按仓库浏览或输入名称、仓库和关键词搜索。用 ↑ / ↓ 移动，Enter 选择，Esc 关闭。选「导入本地 JSON…」后，记录出现在「本地导入」组。文件在浏览器内解析，限 1 MiB，不上传。选「保存元素记录…」可导出当前输出投影，或保存内置样例的整份记录。
3. 要把记录内置到站点，将文件置入 `web/data/`，在 [catalog.json](web/data/catalog.json) 的 `records` 增加名称 `name`、文件名 `file`、仓库 `repo`、架构 `arch`（A2 对应 910B，A5 对应 950）和可选数据块文件名 `blocks`。`repos` 按顺序列出仓库名 `name` 和可选短名 `badge`。本地记录缺省按 A2 分组。顶层 `default` 指定默认算子文件名（去掉扩展名），省略时使用首条。记录按需加载，分享链接使用 `?op=文件名去掉扩展名&run=路径序号&sample=样例序号`，序号从 0 开始。

### `ascendc-flow/1` 可选字段

- `definition` 是顶栏题意。文档和路径均可提供 `meanings`，按张量标识覆盖默认词典。路径声明优先。每个 bank 可用 `slotLabels` 数组按位置命名，也可用对象按 `indices` 命名。
- 核的 `kind` 默认是 `aiv`。声明 `aic` 后，每个 bank 按其 `space` 排列，支持 `l1 / l0a / l0b / bt / l0c`。一幅图通常最多 3 核，`mix: "1:1"` 可按同号 AIC、AIV 相邻成对声明至多两组。`mix: "1:2"` 用一个 AIC 和两个 AIV 表示一组。事件的 `core` 始终是数组下标。每个 bank 最多 16 格。
- 二维 bank 用 `shape: [行数, 列数]`，两者相乘等于格数。`major: "row"`（默认）沿行存放，`major: "col"` 沿列存放。视觉上均以行、列为坐标。地址和指令引用始终遵循存储顺序。
- 搬运沿 `via` 描述的组件流动。用 `mte1` 从 L1 装载，用 `fix` 从 L0C 写入 `role: "workspace"` 的 GM 张量，再由 AIV 读取同一地址。需要同步时填 `step.barrier`，最后一批写入结束到阶段结束之间是同步条高亮时段。
- `mmad` 的 `read` 按乘积成对交错排列，`row.value` 提供精确结果。自定义运算也可直接填值。`core.parallel` 为真时一条指令的每个结果使用独立的计算列，宽矩阵按当前行切换，适合广播和复用操作数。事件可填 `tag` 标识公式步骤、`scalar` 标明指令常数。
- 文档或路径用 `mathTemplate` 指定 `elementwise`、`scatter-reduce`、`segment-softmax-aggregate`、`quant-matmul-fused`、`lu-factor`、`lu-solve` 或 `trace`。省略时按注册的算子族选择，未匹配时展示通用追踪。新模板用 `registerMathTemplate` 注册，复用 `math-primitives.js` 中的排版和读写绑定。量化融合例见 [生成脚本](ops/fused_quant_matmul.py) 和 [公式模板](web/app/math-quant.js)。

## 数据与实现

| 模块 | 职责 |
| --- | --- |
| `web/app/library.js`、`controls.js` | 目录、按需加载、文件导入、选择器和时间轨道 |
| `web/app/explorer.js`、`blocks/session.js`、`blocks/settings.js` | 两种粒度、参数预览、链接与播放位置 |
| `web/app/blocks/plan.js`、`regions.js`、`traffic.js` | 分核、容量、命中区间和逻辑读写 |
| `web/app/blocks/segmented.js`、`segment-clock.js`、`softmax.js` | CSR 分段、段内多遍调度、按真实搬运计费与数值投影 |
| `web/app/blocks/tiling.js`、`host-clock.js` | 按调度方案生成分区、Tile、下发字段和可倒放的 Host 过程 |
| `web/app/blocks/tiling-art.js`、`tiling-view.js` | 绘制容量、按真实长度切分、分核与局部刻度，关联 GM 和 Kernel 跳转 |
| `web/app/blocks/loop.js`、`playback.js` | 由最终写回所在的循环层推导读写关系，提供阶段定位和写回进度 |
| `web/app/blocks/storage.js`、`ub-art.js`、`ub-view.js` | 还原瞬时有效缓冲，绘制容量和在途、驻留、写回状态 |
| `web/app/blocks/identities.js`、`legend-links.js`、`legend.js`、`legend-layout.js` | 从地址和循环范围推导图中身份，关联显示、锁定和排列右侧图例 |
| `web/app/blocks/reading.js`、`inspection.js`、`inspector-view.js` | 主图当前动作、按需读取的工程明细及侧栏操作 |
| `web/app/blocks/diagram.js`、`animation.js` | 布置硬件与正交通道，按当前操作显示搬入、核内计算或写回 |
| `web/app/blocks/window.js`、`probe.js` | 按地址定位，生成当前块的元素投影 |
| `web/app/blocks/program.js`、`schedule.js`、`playback.js` | 解释循环体，按各核播放位置计算当前动作，控制阶段与全程进度 |
| `web/app/blocks/work-clock.js`、`comparison.js` | 按已完成的搬运累计字节，反查同等读写额度下各策略的输出进度 |
| `web/app/blocks/gm-grid.js`、`gm-state.js`、`gm-view.js` | 将地址映射为块和格子，计算全核状态，显示读写与归约进度 |
| `web/app/blocks/memory.js`、`diagram.js`、`animation.js`、`view.js` | 固定的组件和核位、GM 面板、移动块与操作说明 |
| `web/app/dispatch.js`、`host.js` | 对照事实检查有序分支，绘制固定 Host 图，控制候选样例和逐项回放 |
| `web/app/execution.js` | 验证记录，按指令确定读写依赖，为每个数分配独立的显示时刻 |
| `web/app/provenance.js` | 反查输入、索引、掩码和核间写入，生成当前算式 |
| `web/app/operations.js`、`operation-ui.js` | 选取同一次读写，生成带地址的操作数、计算符和写入效果，联动图形与底栏 |
| `web/app/architecture.js`、`inactive.js` | 组件清单、使用状态和未参与组件图形 |
| `web/app/chip.js` | 共用硬件坐标、外框、搬运引擎、缓冲和计算单元标题 |
| `web/app/grid.js`、`layout.js` | 计算容量余量、固定槽位和硬件端口，给搬运与点击追踪提供同一套位置 |
| `web/app/diagram.js`、`svg.js` | 分别绘制空白网格与数值层，展示计算依赖和活动路径 |
| `web/app/motion.js`、`view.js`、`main.js` | 动态数值、访问历史、回放、跟随与全屏 |

源码位置相对 `data/scatter_reduce_a2/`。原版重点见 `original/op_kernel/scatter_reduce.cpp` 第 37–86 行。优化版分派见 `optimized/op_host/scatter_reduce_policy.h` 第 81–140 行，元素分块和跨核合并见 `optimized/op_kernel/scatter_reduce.cpp` 第 77–185、246–501 行，整行路径见 `optimized/op_kernel/scatter_reduce_row_owner.h` 第 48–168 行。标量读取的示意依据昇腾的 [GetValue 接口说明](https://www.hiascend.com/doc_center/source/zh/CANNCommunityEdition/82RC1alpha001/API/ascendcopapi/atlasascendc_api_07_00026.html)和[数据缓存说明](https://www.hiascend.com/document/detail/zh/CANNCommunityEdition/83RC1/opdevg/Ascendcopdevg/atlas_ascendc_10_00031.html)。

## 发布

现有 Nginx 直接提供 `web/`。`ops/release.py` 检查静态文件、目录和记录头，复制到新的版本目录，再原子切换 `/var/www/foolish-ascendc` 软链接。保留原版本，不用构建或重启服务。`archive/desktop-v1` 和 `archive/add-component-v2` 保存旧实现，不会随站点发布。
