# ScatterReduce · Ascend A2

材料来自第二次提供的 scatter_reduce_a2 源码包。original 含 2 个 Host 文件和 1 个 Kernel 文件，optimized 含 3 个 Host 文件和 2 个 Kernel 文件。两次收到的 Kernel 逐字节相同。所有行号基于第二次提供的路径。

## 数学对象

沿第 0 维，对每个输出位置 (r, c) 收集目标行等于 r 的 src[i,c]。没有输入命中时输出 self[r,c]。命中时原版排除 self，优化版由 include_self 控制是否参加比较。NaN 优先传播，相等时保留较早值。优化版的原子路径另存状态和零值编码，用于恢复无命中、无穷、NaN 与有符号零。

工作台的编辑器限制为小整数和特殊值，便于复算。行列从 0 开始，物理行宽 C 可为 4、7 或 512。显示第 0–3 列，完整输入按 4 列循环展开并截断。因为这些 Kernel 不跨列归约，窗口能保留所选列的完整贡献关系。分块、地址和逻辑字节数使用实际 C。

## 可复核的场景

执行视图假设 2 个可用 AIV、单核 192 KiB UB、FP32、8 输入行、4 输出行、INT64 索引、非原地输出。未从主机读取 NPU 参数。Host 选路实验可独立使用其他配置。

| 版本与场景 | C | index | Key | blockDim | chunkLength | tileLength | 每核缓冲 |
|---|---:|---|---:|---:|---:|---:|---:|
| 原版默认 | 512 | 二维 | 0 | 2 | 1024 输出元素 | 256 | 1024 B |
| 优化版 Atomic | 512 | 二维 | 1 | 2 | 2048 输入元素 | 2048 | 49152 B |
| 优化版 Atomic 小输入 | 4 | 二维 | 1 | 1 | 32 输入元素 | 2048 | 24768 B |
| 优化版 Owner | 7 | 二维 | 0 | 2 | 16 输出元素 | 2048 | 49792 B |
| 优化版 Row Owner | 7 | 一维 | 12 | 1 | 4 输出行 | 1024 索引行 | 22144 B |

默认观察 out[1,2]。输入行 0、2、5、7 分别贡献 4、7、9、6。目标偏移为 514。原版逐行扫描，首次命中以 4 替换 11，最终得到 9。Atomic 的两个局部最大值为 7 和 9。初始 self 为 11，打开 include_self 后优化版返回 11。切到未命中的第 3 行则直接保留 self。

## 源码索引

所有文件均相对于 `data/scatter_reduce_a2/`。

| 文件 | 关键位置 | 解释 |
|---|---|---|
| original/op_host/scatter_reduce.cpp | 25–47、50–70、86–94 | shape、FP32、32 B 对齐的输出切分、Key 0 |
| original/op_kernel/scatter_reduce.cpp | 37–44、48–66、69–86 | ReduceOne、found、标量写入 UB 和 MTE3 搬出 |
| optimized/op_host/scatter_reduce.cpp | 17–47、50–79 | compactRows 由 index 的秩决定，调用 Select，序列化，分派与工作区 |
| optimized/op_host/scatter_reduce_policy.h | 57–79、81–140 | 对齐、UB 容量、整行路径二分、元素路径回退 |
| optimized/op_kernel/scatter_reduce.cpp | 77–153、159–185 | Owner 行范围筛选、精确目标地址和 seen |
| optimized/op_kernel/scatter_reduce.cpp | 246–259、316–401、403–501 | Atomic 两次 SyncAll，局部结果、状态和最早零编码分开合并 |
| optimized/op_kernel/scatter_reduce_row_owner.h | 48–107、123–168 | Row Owner 的紧凑行筛选、首行复制、向量比较与选择 |
| optimized/op_kernel/scatter_reduce.cpp | 518–578 | 三种算法与三种 dtype 的九个 Key |

### 解释边界

- Host 先预留 8 KiB，再对每个 TBuf 按 32 B 对齐。Atomic 要求输出长度对齐、输入元素数不超过 1073741823、缓冲可容纳。失败后优先尝试符合条件的行组，最后回退到元素块。原版没有同一套策略。
- Atomic 的两个核分别完成各自的局部归约与原子写。第一次 SyncAll 位于全局初始化之后，第二次位于全部原子合并之后。依赖图保留这两个汇合点，普通播放顺序只是一种讲解次序。FP32 状态 0–4 对应未见、仅负无穷、有限、正无穷、NaN。zero 的最小编码保留首个零的符号。
- Owner 的 [0,16) 块覆盖第 0、1 行和第 2 行前两项。向量筛选取所在整行的范围，之后按精确地址排除多选项。
- Row Owner 的 7 个有效通道按 64 个元素的 UB 步长存放，仅写回 7 个。当前显示 4 列的掩码是对有效通道的局部投影。
- 对比页的逻辑读数仅对当前三种小规模参数推导，索引均合法，输入 tile 不跨拆分的行。实际内存事务、编译器调度和端到端用时未测。Host 试算支持 FP16、BF16 选路，数值执行视图只覆盖 FP32。
