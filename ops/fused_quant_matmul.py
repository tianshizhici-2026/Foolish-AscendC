"""Regenerate the no-bias, non-transposed A2/A3 teaching window."""
import json
import math
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parents[1]
KERNEL = ROOT / "data/fused_quant_mat_mul/op_kernel"
EPILOGUE = "quant_batch_matmul_v3_basic_epilogue.h"


def rounded(x, fmt="f"):
    return struct.unpack(fmt, struct.pack(fmt, x))[0]


constants = {name: float(value) for name, value in re.findall(
    r"constexpr float (\w+) = ([-.\de]+)f;", (KERNEL / EPILOGUE).read_text())}
coeffs = [constants[f"ERF_PARAM{i}"] for i in range(1, 8)]
alpha, beta = constants["ALPHA"], constants["BETA"]
lower, upper = constants["ERF_MAX"], constants["ERF_MIN"]
n = 3
lanes = range(n*n)
coords = [f"{i//n},{i%n}" for i in lanes]
x1 = [2, 1, 0, -1, 2, 1, 1, 0, -2]
x2 = [1, -1, 1, 0, 1, -1, 1, 0, 1]
s1, s2 = [0.5, 1, 1], [1, 1, 0.5]
q = [sum(x1[i//n*n+k]*x2[n*k+i%n] for k in range(n)) for i in lanes]
ops = ["GELU_TANH", "GELU_ERF"]


def matrix(key, dtype, color, space="gm", **extra):
    return dict(id=key, dtype=dtype, size=n*n, shape=[n, n], color=color, indices=coords,
                detail=f"3×3 · {dtype}", space=space, **extra)


def stage(name, code, note, ms, **extra):
    return dict(name=name, code=code, note=note, ms=ms, events=[], **extra)


def copy(step, core, via, src, dst, time, count=n*n):
    rows = [dict(read=[f"{src}:{i}"], to=f"{dst}:{i}") for i in range(count)]
    step["events"].append(dict(core=core, via=via.split(), op="copy", rows=rows, time=time))


def run(activation):
    erf = activation == ops[1]
    epilogue = "EpilogueDequantGelu" + ("Erf" if erf else "Tanh")
    steps = [
        stage("Host 选路", "Tiling · ASCENDC_TPL_MIX_AIC_1_1",
              f"Atlas A2 / A3 · __CCE_AICORE__ == 220。选用 BmmDequantPertokenBasic 和 {epilogue}。", 3100),
        stage("搬入 L1", "GM → L2 → MTE2 → L1",
              "左矩阵放 A1，右矩阵放 B1。图中展开 Matmul 库的逻辑层级，省略对齐和填充。", 2400),
        stage("装载 L0", "L1 → MTE1 (LoadData) → L0A / L0B",
              "把 A1 和 B1 的整数块搬到矩阵乘法器旁边。", 2200),
        stage("矩阵乘加", "mm_.Iterate() · CUBE (MMAD)",
              "左边取一行，右边取一列。对应的 INT8 相乘，再把三项累加成 INT32。", 3000),
        stage("中转到 GM", "mm_.GetTensorC(mmOutGm_) → NotifyEvent<PIPE_FIX>",
              "FixPipe 把整数结果从 L0C 写到 GM 的 mmOut，再通知 Vector 核可以读了。", 2400,
              barrier="CrossCoreSync (C→V)"),
        stage("读入 UB", "WaitEvent(C→V) · CopyMmOutToLocal · MTE2",
              "AIV 收到信号，读取中转结果和两组系数。图中把分次读取的系数集中展示。", 2700),
        stage("反量化", "AscendDequant → BroadCast + Mul",
              "先乘列系数，再把每行的系数广播到该行所有列。得到浮点数 z。", 3400),
        stage("算 GELU", epilogue + " · " + activation,
              "正数大体保留，负数平滑靠近零。临时矩阵复用列缩放缓冲，逐格保留每次运算的历史。", 11200),
        stage("转精度写回", "Cast(CAST_RINT) → CopyUbToGm (DataCopyPad) → NotifyEvent<PIPE_MTE2>",
              "转为 FP16 后通过 MTE3 写回 out。后处理结束再通知 AIC 可以复用中转槽。", 3600,
              barrier="CrossCoreSync (V→C)"),
    ]
    copy(steps[1], 0, "gm l2 mte2 l1", "x1", "A1", [0, 50])
    copy(steps[1], 0, "gm l2 mte2 l1", "x2", "B1", [50, 100])
    copy(steps[2], 0, "l1 mte1 l0a", "A1", "A2", [0, 50])
    copy(steps[2], 0, "l1 mte1 l0b", "B1", "B2", [50, 100])
    dots = []
    for i in lanes:
        a, b = i//n*n, i % n
        pairs = [ref for k in range(n) for ref in (f"A2:{a+k}", f"B2:{b+n*k}")]
        dots.append(dict(read=pairs, to=f"C1:{i}", value=q[i]))
    steps[3]["events"].append(dict(core=0, op="mmad", via=["l0a", "l0b", "cube", "l0c"], rows=dots))
    copy(steps[4], 0, "l0c fix l2 gm", "C1", "mmOut", [0, 75])
    load = "gm l2 mte2 ub"
    copy(steps[5], 1, load, "mmOut", "mmIn", [0, 48])
    copy(steps[5], 1, load, "x2Scale", "s2", [48, 74], n)
    copy(steps[5], 1, load, "x1Scale", "s1", [74, 100], n)

    # outFp32Tmp, vecQueTmp and broadcastFp32Tmp are reused in-place.
    buffers = dict(deq="tmp", u="tmp", exp="tmp", den="tmp", g="z", sq="broadcast")
    values = dict(mmIn=q, s2=[s2[i % n] for i in lanes], s1=[s1[i//n] for i in lanes])

    def ref(key, i):
        idx = {"s2": i % n, "s1": i//n}.get(key, i)
        return f"{buffers.get(key, key)}:{idx}"

    def calc(step, tag, op, inputs, dest, fn, code, note):
        rows, result = [], []
        for i in lanes:
            v = rounded(fn(*(values[k][i] for k in inputs)))
            result.append(v)
            rows.append(dict(read=[ref(k, i) for k in inputs], to=ref(dest, i), value=v))
        values[dest] = result
        scalar = {"beta": beta, "u": None if erf else alpha, "lower": lower,
                  "clip": upper, "again": upper, "den": 1}.get(tag)
        steps[step]["events"].append(dict(core=1, op=op, tag=tag, via=["ub", "vector", "ub"],
                                          code=code, note=note, rows=rows, **({} if scalar is None else {"scalar": scalar})))

    mul = lambda x, y: x*y
    calc(6, "deq", "dequant", ["mmIn", "s2"], "deq", mul, "AscendDequant", "整数点积乘这一列的 x2Scale，转到 FP32。")
    calc(6, "broadcast", "copy", ["s1"], "broadcast", lambda x: x, "BroadCast", "把行系数复制到本行各列。")
    calc(6, "z", "×", ["deq", "broadcast"], "z", mul, "BroadCast + Mul", "乘上这一行的 x1Scale，得到 z。")
    if erf:
        def poly(t):
            # The kernel uses separate Mul(s) and Adds, never fused multiply-add.
            p = rounded(coeffs[0])
            for a in coeffs[1:]:
                p = rounded(rounded(p*t) + rounded(a))
            return p

        calc(7, "lower", "clamp", ["z"], "g", lambda z: max(z, rounded(lower)), "Maxs(z, −13.15)", "先限制下界，保留这个值作为分子。")
        calc(7, "clip", "clamp", ["g"], "u", lambda x: min(x, rounded(upper)), "Mins(x, 5.751)", "再限制上界，得到指数计算用的 t。")
        calc(7, "square", "×", ["u", "u"], "sq", mul, "Mul(t, t)", "复用 broadcastFp32Tmp，额外保存 t²。")
        calc(7, "poly", "poly", ["sq"], "u", poly, "Muls / Mul + Adds · ERF_PARAM1 … 7", "七个系数从左到右，每轮乘 t² 再加下一个系数。")
        calc(7, "again", "clamp", ["g"], "sq", lambda x: min(x, rounded(upper)), "Mins(x, 5.751)", "平方已用完，复用它的槽位再取一次 t。")
        calc(7, "u", "×", ["u", "sq"], "u", mul, "Mul(P(t²), t)", "多项式的值再乘 t，得到指数的上标 u。")
    else:
        calc(7, "square", "×", ["z", "z"], "u", mul, "Mul(z, z)", "先算平方。")
        calc(7, "cube", "×", ["z", "u"], "u", mul, "Mul(z, z²)", "再乘一次 z，得到立方。")
        calc(7, "beta", "scale", ["u"], "u", lambda x: x*rounded(beta), f"Muls(z³, {beta})", "立方乘一个小系数，得到修正量。")
        calc(7, "sum", "+", ["z", "u"], "u", lambda x, y: x+y, "Add(z, βz³)", "把修正量加回 z。")
        calc(7, "u", "scale", ["u"], "u", lambda x: x*rounded(alpha), f"Muls(z + βz³, {alpha})", "乘负系数得到指数的上标 u。")
    calc(7, "exp", "exp", ["u"], "exp", math.exp, "Exp(u)", "求自然指数，结果一定为正。")
    calc(7, "den", "inc", ["exp"], "den", lambda x: x+1, "Adds(exp, 1)", "加一得到分母。")
    calc(7, "gelu", "÷", ["g" if erf else "z", "den"], "g", lambda x, y: x/y, "Div(x, den)", "用分子除以分母，得到 GELU 的 FP32 结果。")
    calc(8, "cast", "cast", ["g"], "outLocal", lambda x: rounded(x, "e"), "Cast · FP32 → FP16 · CAST_RINT", "舍入为最接近的 FP16 数。")
    for step in steps[6:]:
        events = step["events"]
        span = 38 if step is steps[-1] else 100
        for i, event in enumerate(events):
            event["time"] = [span*i//len(events), span*(i+1)//len(events)]
    copy(steps[8], 1, "ub mte3 l2 gm", "outLocal", "out", [38, 80])
    assert q == [2, -1, 1, 0, 3, -2, -1, -1, -1]
    assert values["z"] == [1, -0.5, 0.25, 0, 3, -1, -1, -1, -0.5]
    assert values["outLocal"][5] == (-0.15869140625 if erf else -0.1588134765625)
    print(activation, values["g"], "→ FP16", values["outLocal"])

    cube = [matrix("A1", "INT8", "cyan", "l1"), matrix("B1", "INT8", "violet", "l1"),
            matrix("A2", "INT8", "cyan", "l0a"), matrix("B2", "INT8", "violet", "l0b"),
            matrix("C1", "INT32", "mint", "l0c")]
    vector = [matrix("mmIn", "INT32", "mint", "ub", caption="整数点积"),
              matrix("tmp", "FP32", "slate", "ub", caption="列缩放 / 临时量"),
              dict(id="s2", caption="列系数", size=n, shape=[1, n], indices=list(range(n)), color="violet"),
              dict(id="s1", caption="行系数", size=n, shape=[1, n], indices=list(range(n)), color="cyan"),
              matrix("broadcast", "FP32", "cyan", "ub", caption="行广播 / 平方" if erf else "行广播"),
              matrix("z", "FP32", "mint", "ub", caption="反量化 / 激活"),
              matrix("outLocal", "FP16", "gold", "ub", caption="输出暂存")]
    return dict(label="反量化 + " + activation, mix="1:1", dynamic=True, primary="outLocal", decimals=3,
                math=dict(activation=activation, **(dict(coeffs=coeffs, lower=lower, upper=upper)
                          if erf else dict(alpha=alpha, beta=beta))),
                meta="3×3 · INT8 → FP16", expression=f"out[i,j] = {activation}((x1 @ x2)[i,j] × x2Scale[j] × x1Scale[i])",
                hint="点击任一输出格，看整数点积怎样经过两次缩放和激活变成小数。",
                dispatch=dict(policy="a2a3", selected=activation, facts=dict(fused=activation),
                              inputs=[["矩阵", "3×3 · INT8"], ["缩放", "行 × 列"], ["激活", activation]],
                              resources=[["架构", "220"], ["AIC", 1], ["AIV", 1]],
                              resourceNote="ASCENDC_TPL_MIX_AIC_1_1 · 1 个逻辑块对应一对核。",
                              emit=dict(blocks=1, fields=[["模板", "BASIC"], ["缩放", "per-token"]]),
                              note=f"Atlas A2 / A3 · {activation} · 1 组 AIC + AIV 经 GM Workspace 接力"),
                cores=[dict(kind="aic", number=0, note="行 × 列 · INT8 累加为 INT32", banks=cube),
                       dict(kind="aiv", number=0, note="Vector 核 · 反量化与 " + activation, parallel=True, banks=vector)],
                steps=steps, sources=["fused_quant_mat_mul.cpp · __CCE_AICORE__ == 220",
                                       "fused_quant_mat_mul_kernel_tilingkey.h · ASCENDC_TPL_MIX_AIC_1_1",
                                       "quant_batch_matmul_v3_pertoken_basic.h · BasicMMCVFusionCompute",
                                       EPILOGUE + " · " + epilogue])


doc = dict(schema="ascendc-flow/1", name="FusedQuantMatmul", mathTemplate="quant-matmul-fused",
           definition="两个整数矩阵相乘，按列和行还原小数，再用 GELU 平滑压低负值。",
           meanings=dict(x1="左矩阵", x2="右矩阵", x2Scale="每列系数", x1Scale="每行系数", out="激活结果"),
           tensors=[matrix("x1", "INT8", "cyan", values=x1), matrix("x2", "INT8", "violet", values=x2),
                    dict(id="x2Scale", detail="3 · FP32", dtype="FP32", shape=[1, n], indices=list(range(n)), color="violet", values=s2),
                    dict(id="x1Scale", detail="3 · FP32", dtype="FP32", shape=[1, n], indices=list(range(n)), color="cyan", values=s1),
                    matrix("mmOut", "INT32", "mint", role="workspace"),
                    matrix("out", "FP16", "gold", output=True)],
           hostPolicies=dict(a2a3=[dict(id=op, name=op, method="按激活类型选后处理",
                                         checks=[dict(label="激活", left="$fused", op="==", right=op)])
                                   for op in ops]), runs=[run(op) for op in ops])
(ROOT / "web/data/fused-quant-matmul.json").write_text(json.dumps(doc, ensure_ascii=False, indent=2)+"\n")
