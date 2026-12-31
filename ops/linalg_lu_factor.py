"""Regenerate the column-major, three-row teaching trace. No NPU required."""
import json
from pathlib import Path

root = "data/pyg-ascend/kernels/linalg/"
sources = [root + "arch22/column_tiling.h", root + "linalg_lu_factor/op_host/arch22/linalg_lu_factor_tiling.cpp",
           root + "linalg_lu_factor/op_kernel/arch22/lu_factor_tiling.h",
           root + "linalg_lu_factor/op_kernel/arch22/pyg_ascend_lu_factor.cpp"]
n = 3
a = [[2, 2, -1], [4, 2, 0], [2, 3, 2]]
indices = range(n)
strip = ["乘子0", "乘子1", "乘子2", "行号", "零标志"]
load = ["gm", "l2", "mte2", "ub"]
store = ["ub", "mte3", "l2", "gm"]
vector = ["ub", "vector", "ub"]
scalar = ["ub", "scalar", "ub"]
policies = [
    dict(id="delayed", name="高精度延迟累加", method="独立累加更新量，轮到该列时再合并",
         checks=[dict(label="双面板", left="$accumulate", op="==", right=True)]),
    dict(id="columns", name="多核按列协作", method="每核持有连续列，广播主元条后同步",
         checks=[dict(label="columns < n", left="$split", op="==", right=True)]),
    dict(id="resident", name="单核整阵驻留", method="一核独立处理一张矩阵，各批次轮转")]


def row(to, *read, value=None, controls=()):
    result = dict(to=to, read=read)
    if value is not None:
        result["value"] = value
    if controls:
        result["controls"] = controls
    return result


def run(split, delayed=False):
    count = 2 if split else 1
    rule = policies[0 if delayed else 1 if split else 2]
    hint = ("缩小演示协作路径，真实 3×3 不会分核。每步两次 SyncAll，所有核都要到齐。" if split else
            "整阵留在一个核的 UB。比较对角线及以下各数的绝对值，最大的换到对角线上。")
    data = [list(col) for col in zip(*a)]
    delta = [[0]*n for _ in indices] if delayed else data
    matrix = dict(shape=[n, n], major="col", detail="FP32 · 列主序", dtype="FP32")
    tensors = [dict(id="a", values=sum(data, []), color="cyan", **matrix),
               dict(id="lu", size=n*n, output=True, color="gold", **matrix),
               dict(id="pivots", size=n, color="violet", output=True, detail="INT32 · 从 1 数"),
               dict(id="info", size=1, color="rose", output=True, detail="INT32 · 0 表示成功")]
    if split:
        tensors.append(dict(id="shared", role="workspace", color="mint", size=n+2,
                            detail="GM Workspace · 主元条", indices=strip, offsets=[0, 1, 2, 8, 9]))
    width = (n+count-1)//count
    cores, steps = [], []
    for i in range(count):
        first = i*width
        cols = min(width, n-first)
        panel = dict(size=n*cols, shape=[n, cols], major="col",
                     offsets=[8*c+r for c in range(cols) for r in indices],
                     indices=[f"{r},{first+c}" for c in range(cols) for r in indices])
        banks = [dict(id="data", caption="驻留列", color="cyan", **panel)]
        if delayed:
            banks.append(dict(id="updates", caption="累计更新", color="gold", **panel))
        banks.extend([dict(id="strip", caption="主元条", color="mint", size=n+2,
                           slotLabels=strip, offsets=[0, 1, 2, 8, 9]),
                      dict(id="swaps", caption="换行记录", color="violet", size=n+1,
                           slotLabels=["主元0", "主元1", "主元2", "info"], offsets=[0, 1, 2, 8]),
                      dict(id="status", color="rose", size=1, space="scalar", slotLabels=["singular"])])
        cores.append(dict(note="持有列 " + "、".join(map(str, range(first, first+cols))), banks=banks, parallel=True))

    def step(name, code, note, ms, barrier=""):
        steps.append(dict(name=name, code=code, note=note, ms=ms, barrier=barrier, events=[]))

    def emit(core, time, via, op, tag, rows, **extra):
        steps[-1]["events"].append(dict(core=core, time=time, via=via, op=op, tag=tag, rows=rows, **extra))

    def addresses(c, key="data"):
        return [f"{key}:{c%width*n+r}" for r in indices]

    step("分核", "TileColumns → Factor", hint, 2300)
    step("搬列", "DataCopyPad(data, src[offset], columns, …)", "每列三个数连续。UB 列间距补齐至 8，图中省略填充。", 2600)
    for c in indices:
        start, end = c*22, (c+1)*22
        emit(c//width, [start, end], load, "copy", f"load{c}",
             [row(dest, f"a:{c*n+r}") for r, dest in enumerate(addresses(c))])
        if delayed:
            emit(c//width, [67, 100], vector, "fill", "zero", [row(dest, value=0) for dest in addresses(c, "updates")])

    perm, pivots = list(indices), []
    for j in indices:
        owner, col, x = j//width, addresses(j), data[j]
        if delayed:
            x[:] = [v+d for v, d in zip(x, delta[j])]
        p = max(range(j, n), key=lambda r: abs(x[r]))
        pivots.append(p+1)
        perm[j], perm[p] = perm[p], perm[j]
        step(f"主元 {j}", ("Add → " if delayed else "")+"Abs → Duplicate → ReduceMax → Swap",
             f"列 {j} 只比较后缀 {x[j:]}。最大绝对值在行 {p}。" +
             (f"交换行 {j} 和行 {p}。" if j != p else "无需换行。"), 4200)

        def swap(c, values, refs, time, tag):
            if p == j:
                return
            emit(c//width, time, scalar, "Swap", f"{tag}{j}_{c}",
                 [row(refs[r], refs[s], value=values[s], controls=["strip:3"]) for r, s in [(j, p), (p, j)]])
            values[j], values[p] = values[p], values[j]

        if delayed:
            emit(owner, [0, 15], vector, "+", f"add{j}",
                 [row(dest, dest, d) for dest, d in zip(col, addresses(j, "updates"))])
        emit(owner, [15 if delayed else 0, 33], vector, "Abs", f"abs{j}",
             [row(f"strip:{r}", col[r], value=abs(x[r])) for r in indices])
        if j:
            emit(owner, [33, 44], vector, "fill", f"mask{j}", [row(f"strip:{r}", value=-1) for r in range(j)])
        emit(owner, [44, 60], vector, "ReduceMax", f"peak{j}",
             [row("strip:3", "strip:0", "strip:1", "strip:2", value=p)], note="取最大绝对值首次出现的行下标。")
        swap(j, x, col, [60, 85], "swap")
        diagonal = x[j]
        assert diagonal != 0
        emit(owner, [85, 100], scalar, "=", f"flag{j}", [row("strip:4", col[j], value=0)], scalar=0,
             note="对角主元等于 0 才置 1。")
        step(f"乘子 {j}", "Muls → Duplicate → Copy", f"整列除以 {diagonal}，对角线及以上的乘子清零。只将下方的乘子拷回原列。", 2800)
        emit(owner, [0, 45], vector, "Muls", f"ratio{j}",
             [row(f"strip:{r}", col[r], col[j], value=x[r]/diagonal) for r in indices], scalar=1/diagonal)
        emit(owner, [45, 68 if j < n-1 else 100], vector, "fill", f"clear{j}",
             [row(f"strip:{r}", value=0) for r in range(j+1)])
        factors = [0 if r <= j else x[r]/diagonal for r in indices]
        if j < n-1:
            emit(owner, [68, 100], vector, "copy", f"keep{j}",
                 [row(col[r], f"strip:{r}") for r in range(j+1, n)])
            x[j+1:] = factors[j+1:]
        if split:
            step(f"广播 {j}", "DataCopy(shared, strip, pitch + 8) → SyncAll()",
                 f"AIV {owner} 发布乘子、行号和零标志。全核到齐后才能读。", 2100, "SyncAll · 发布")
            emit(owner, [0, 72], store, "copy", f"send{j}", [row(f"shared:{k}", f"strip:{k}") for k in range(n+2)])
        step(f"更新 {j}", "swaps[step] = row + 1" + (" → Swap → Axpy" if j < n-1 else ""),
             f"记录 pivots[{j}] = {p+1}。" + ("其他列同步换行，右列再减去上方系数乘主元条。" if j < n-1 else "最后一列无右列，检查零主元。"),
             4900 if j < n-1 else 2300, "SyncAll · 步末" if split else "")
        if split:
            emit(1-owner, [0, 19], load, "copy", f"recv{j}", [row(f"strip:{k}", f"shared:{k}") for k in range(n+2)])
        for i in range(count):
            emit(i, [19 if split else 0, 29], scalar, "inc", f"pivot{j}", [row(f"swaps:{j}", "strip:3", value=p+1)], scalar=1)
            emit(i, [29, 38 if j < n-1 else 84], scalar, "singular", f"status{j}",
                 [row("status:0", *(["status:0"] if j else []), "strip:4", value=0)], note="只记录首个零主元的步骤号。")
        for seq, c in enumerate(c for c in indices if c != j):
            t = 38+seq*29
            refs = addresses(c)
            swap(c, data[c], refs, [t, t+9], "swap")
            if c < j:
                continue
            dst = addresses(c, "updates") if delayed else refs
            if delayed:
                swap(c, delta[c], dst, [t+9, t+15], "delta")
            scale = -data[c][j] - (delta[c][j] if delayed else 0)
            for r in indices:
                delta[c][r] += scale*factors[r]
            emit(c//width, [t+(15 if delayed else 9), t+29], vector, "Axpy", f"axpy{j}_{c}",
                 [row(dst[r], dst[r], f"strip:{r}", refs[j], *([dst[j]] if delayed else []),
                      value=delta[c][r]) for r in indices], scalar=scale,
                 note=f"列 {c} 的三个元素同时加上 {scale} × 主元条。")
    assert pivots == [2, 3, 3] and data == [[4, .5, .5], [2, 2, .5], [0, 2, -2]]
    for r in indices:
        for c in indices:
            assert sum((1 if k == r else data[k][r])*data[c][k] for k in range(min(r, c)+1)) == a[perm[r]][c]

    step("写回", "DataCopyPad(dst, data) · first == 0 → pivots, info", "各核写自己的列。只有首列核写回主元历史和首个零主元位置。", 3500)
    for i in range(count):
        emit(i, [0, 10], scalar, "copy", "saveStatus", [row("swaps:3", "status:0")])
        emit(i, [10, 60], store, "copy", "write",
             [row(f"lu:{c*n+r}", src) for c in indices if c//width == i for r, src in enumerate(addresses(c))])
    emit(0, [60, 84], store, "copy", "indices", [row(f"pivots:{k}", f"swaps:{k}") for k in indices])
    emit(0, [84, 100], store, "copy", "info", [row("info:0", "swaps:3")])
    dispatch = dict(policy="arch22", selected=rule["id"], facts=dict(split=split, accumulate=delayed),
                    inputs=[["投影", "3 × 3 FP32"], ["列主序", "a[b,col,row]"]],
                    resources=[["演示 AIV", count], ["pitch", 8]], note=hint,
                    emit=dict(blocks=count, fields=[["columns", width], ["groups", 1]]))
    return dict(label=rule["name"], meta="3×3 · FP32 · 列主序", expression="P A = L U · 下方存乘子，对角线及上方存 U",
                sources=sources, hint=hint, dispatch=dispatch, tensors=tensors, cores=cores, steps=steps)


doc = dict(schema="ascendc-flow/1", name="LinalgLuFactor", mathTemplate="lu-factor", focus=8,
           hostPolicies=dict(arch22=policies), meanings=dict(a="原矩阵 · 列主序", lu="合存 L 与 U", pivots="每步主元行号", info="首个零主元位置", shared="广播主元条"),
           runs=[run(False), run(True)], projections=dict(delayed=run(True, True)))
(Path(__file__).resolve().parents[1]/"web/data/linalg-lu-factor.json").write_text(json.dumps(doc, ensure_ascii=False, indent=2)+"\n")
