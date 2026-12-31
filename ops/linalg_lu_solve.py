"""Replay the two arch22 substitutions on the 3×3 LinalgLuFactor example."""
import json
from pathlib import Path

root = "data/pyg-ascend/"
kernel = root + "kernels/linalg/linalg_lu_solve/"
sources = [root + "pyg_ascend/csrc/linalg/linalg_lu_solve.cpp",
           kernel + "op_host/arch22/linalg_lu_solve_tiling.cpp",
           kernel + "op_kernel/arch22/lu_solve_tiling.h",
           kernel + "op_kernel/arch22/pyg_ascend_lu_solve.cpp"]
policies = [
    dict(id="transpose", name="转置求解 Aᵀx = b", method="先解 Uᵀ，再解 Lᵀ，最后逆序换行",
         checks=[dict(label="transpose", left="$transpose", op="==", right=True)]),
    dict(id="normal", name="常规求解 Ax = b", method="先正序换行，再依次解 L 和 U")]
load = ["gm", "l2", "mte2", "ub"]
store = ["ub", "mte3", "l2", "gm"]
scalar = ["ub", "scalar", "ub"]
vector = ["ub", "vector", "ub"]
a = [[2, 2, -1], [4, 2, 0], [2, 3, 2]]
lu = [[4, 2, 0], [0.5, 2, 2], [0.5, 0.5, -2]]
pivots = [2, 3, 3]
indices = range(3)


def run(transpose):
    rhs = [16, 15, 5] if transpose else [5, 8, 10]
    policy = policies[0 if transpose else 1]
    # contiguous() after Host's transpose ? lu : lu.mT()
    slices = lu if transpose else list(zip(*lu))
    layout = "lu → LUᵀ 的列" if transpose else "lu.mT() → LU 的列"
    hint = ("沿用 LinalgLuFactor 的 LU 与两次换行记录。" +
            ("这次先解两个三角方程，最后才换行。" if transpose else "先按 pivots 换行，把 b 与已换行的 A 对齐。"))
    tensors = [
        dict(id="lu", values=[v for col in slices for v in col], color="cyan", detail=layout,
             shape=[3, 3], major="row" if transpose else "col"),
        dict(id="pivots", values=pivots, color="violet", detail="INT32 · 行号从 1 数"),
        dict(id="rhs", values=rhs, color="mint", detail="FP32 · b 的一列"),
        dict(id="result", size=3, output=True, color="gold", detail="FP32 · 解向量 x")]
    banks = [dict(id=key, size=3, color=tone, dtype="INT32" if key == "p" else "FP32",
                  shape=[1, 3], indices=list(indices), caption=caption)
             for key, tone, caption in [("y", "gold", "残差 / 回代解"), ("tmp", "mint", "前代解 / 残差"),
                                        ("col", "cyan", "当前切片"), ("p", "violet", "主元行号")]]
    steps = []

    def step(name, code, note, ms):
        steps.append(dict(name=name, code=code, note=note, ms=ms, events=[]))

    def emit(time, via, op, tag, rows, note=""):
        steps[-1]["events"].append(dict(core=0, time=time, via=via, op=op, tag=tag, rows=rows, note=note))

    def copy(time, via, tag, dest, src, start=0):
        emit(time, via, "copy", tag, [dict(to=f"{dest}:{j}", read=[f"{src}:{start+j}"]) for j in indices])

    step("准备切片", "matrix = transpose ? lu : lu.mT()", layout + "。每片连续存三个数。一个右端列交给一个 AIV，Workspace 为 0 B。", 2400)
    step("读入", "DataCopyPad(y, b[source], …) → DataCopyPad(p, swaps[base], …)",
         "把 b 放进 y，把行号放进 p。每个槽位按 8 个数对齐，只展示有效的三个数。" +
         ("转置路径暂不换行。" if transpose else "接下来按正序换行。"), 3200)
    copy([0, 49], load, "rhs", "y", "rhs")
    copy([50, 100], load, "pivots", "p", "pivots")
    y, tmp = rhs.copy(), [None]*3

    def permute(reverse):
        step("逆序换行" if reverse else "正序换行", f"Permute(y, p, n, {str(reverse).lower()})",
             ("从 i = 2 倒序撤销换行，得到 x。" if reverse else "从 i = 0 正序换行，得到 Pb。") +
             "行下标是 p[i] − 1，所以 i = 0、1 都换行，i = 2 不动。", 4800)
        for seq, i in enumerate(reversed(indices) if reverse else indices):
            time = [seq*100//3, (seq+1)*100//3]
            j = pivots[i]-1
            if i == j:
                emit(time, scalar, "Permute", "skip",
                     [dict(read=[f"p:{i}"])], "行号减一等于当前下标，不写入。")
            else:
                emit(time, scalar, "Swap", "swap",
                     [dict(to=f"y:{k}", read=[f"y:{h}"], controls=[f"p:{i}"], value=y[h])
                      for k, h in [(i, j), (j, i)]])
                y[i], y[j] = y[j], y[i]

    def substitute(forward, unit):
        residual, solution, src, dst = (y, tmp, "y", "tmp") if forward else (tmp, y, "tmp", "y")
        triangle = ("Uᵀ" if forward else "Lᵀ") if transpose else ("L" if forward else "U")
        for i in indices if forward else reversed(indices):
            key = ("f" if forward else "r") + str(i)
            col = slices[i]
            last = i == (2 if forward else 0)
            mode = "单位对角，直接取残差" if unit else "用残差除以对角元"
            tail = "本轮已解完，残差不再使用。" if last else f"下一步取 {src}[{i+1 if forward else i-1}]。"
            step(("前代" if forward else "回代") + f" {triangle} · {i}",
                 f"DataCopyPad(col, matrix[{i} * n], …) → SetValue → Axpy",
                 f"读切片 {i}。{mode}，存入 {dst}[{i}]。Axpy 更新 {src} 整列。" + tail, 4800)
            copy([0, 34], load, key+"col", "col", "lu", 3*i)
            args = [f"{src}:{i}"]
            value = residual[i]
            if not unit:
                args.append(f"col:{i}")
                value /= col[i]
            solution[i] = value
            solved = dict(to=f"{dst}:{i}", read=args)
            if unit:
                solved["value"] = value
            emit([35, 59], scalar, "SetValue" if unit else "÷", key,
                 [solved], f"unit = {str(unit).lower()}，{mode}。")
            # All numbers here are exactly representable in FP32. The kernel
            # updates all n entries, including the ones that are no longer live.
            rows = []
            for j in indices:
                residual[j] -= value*col[j]
                rows.append(dict(to=f"{src}:{j}", read=[f"{src}:{j}", f"col:{j}", f"{dst}:{i}"],
                                 value=residual[j]))
            emit([60, 100], vector, "Axpy", key+"axpy", rows,
                 f"{src} ← {src} − {dst}[{i}] × col。" + tail)

    if not transpose:
        permute(False)
    substitute(True, not transpose)
    assert tmp == ([4, 3.5, 1] if transpose else [8, 6, -2])
    substitute(False, transpose)
    if transpose:
        assert y == [2, 3, 1]
        permute(True)
    assert y == ([1, 2, 3] if transpose else [1, 2, 1])
    assert [sum(v*x for v, x in zip(row, y)) for row in (zip(*a) if transpose else a)] == rhs
    step("写回", "DataCopyPad(x[offset], y, vector)", f"从 y 写回 result。代回方程，三行恰好得到 {rhs}。", 2300)
    copy([0, 100], store, "write", "result", "y")
    dispatch = dict(policy="arch22", selected=policy["id"],
                    facts=dict(order=3, rhs=1, tasks=1, transpose=transpose, sharedLu=True, sharedRhs=True),
                    inputs=[["矩阵", "3 × 3 FP32"], ["布局", layout], ["transpose", transpose]],
                    resources=[["AIV", 1], ["pitch", 8], ["UB", "128 B"]], note=hint,
                    emit=dict(blocks=1, fields=[["tasks", 1], ["rhs", 1]]))
    return dict(label=policy["name"], meta="3×3 · k = 1 · " + layout, math=dict(transpose=transpose),
                expression="Aᵀx = b  →  UᵀLᵀPx = b" if transpose else "Ax = b  →  LUx = Pb",
                sources=sources, hint=hint, dispatch=dispatch, tensors=tensors,
                cores=[dict(note="一个右端列 · 两次逐列代入", banks=banks, parallel=True)], steps=steps)


doc = dict(schema="ascendc-flow/1", name="LinalgLuSolve", mathTemplate="lu-solve", focus=0,
           hostPolicies=dict(arch22=policies), runs=[run(False), run(True)],
           meanings=dict(lu="合存 L 与 U · 行,列", pivots="换行记录 · 从 1 数", rhs="右端向量 b", result="最终解 x",
                         y="先存残差，再存回代解", tmp="前代解，回代时作残差", col="当前切片", p="换行记录"))
output = Path(__file__).resolve().parents[1] / "web/data/linalg-lu-solve.json"
output.write_text(json.dumps(doc, ensure_ascii=False, indent=2)+"\n")
