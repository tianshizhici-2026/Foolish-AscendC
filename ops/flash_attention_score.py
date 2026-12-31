"""Regenerate the dense arch22 teaching window. Arithmetic stays in binary64."""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
Q = [[1, -1], [0, 2]]
K = [[0, 0], [0, 0], [1, 1], [1, 1]]
V = [[0, 4], [2, 2], [4, 0], [2, 2]]
SCALE = 0.5
D = range(2)
raw = [[sum(x*y for x, y in zip(q, k)) for k in K] for q in Q]
scores = [[v*SCALE for v in row] for row in raw]
assert scores == [[0]*4, [0, 0, 1, 1]]


def bank(key, rows, cols, color, space="gm", **kwargs):
    return dict(id=key, size=rows*cols, shape=[rows, cols], color=color, space=space, **kwargs)


def ref(name, idx=0):
    return f"{name}:{idx}"


def run(width):
    online = width == 2
    template = "S1S2" if online else "S1"
    steps = []

    def step(name, code, note, ms, sync=None):
        item = dict(name=name, code=code, note=note, ms=ms, events=[])
        if sync:
            item["barrier"] = f"CrossCoreSync ({sync})"
        steps.append(item)

    def emit(core, via, tag, op, rows, time, **extra):
        steps[-1]["events"].append(dict(core=core, via=via.split(), tag=tag, op=op,
                                         rows=rows, time=time, **extra))

    def copy(core, via, tag, src, dst, pairs, time):
        emit(core, via, tag, "copy", [dict(read=[ref(src, i)], to=ref(dst, j)) for i, j in pairs], time)

    def vec(tag, op, dst, inputs, values, time, **extra):
        emit(i+1, "ub vector ub", tag, op,
             [dict(read=args, to=ref(dst, j), value=v) for j, (args, v) in enumerate(zip(inputs, values))],
             time, **extra)

    step("Host 选路", "arch22 · "+template,
         "缩小回放。两个 AIV 各发起本行的 Matmul，合并展示在同一 AIC 上。同步条表示数据就绪，省略预取交叠。", 3200)
    m, den, acc = [0, 0], [0, 0], [[0, 0], [0, 0]]
    for start in range(0, 4, width):
        keys = range(start, start+width)
        J = range(width)
        prefix = f"块{start//width} " if online else ""
        P = []

        def cube(first):
            left, right, dest = ("Q", "K", "S_ws") if first else ("P_ws", "V", "O_ws")
            tag = "qk" if first else "pv"
            step(prefix+("① Cube1" if first else "③ Cube2"),
                 "IterateBmm1 · Q Kᵀ" if first else "IterateBmm2 · P V",
                 f"Keys {start}–{keys.stop-1}。"+("每个 Q 与每个 K 做点积，原始分数经 FixPipe 交给两个 AIV。" if first else
                 "复用同一个 Cube。用还没除分母的 P 加权求和，按行交回两个 AIV。"), 5600, "C→V")
            a = [(2*i+j if first else 4*i+start+j, width*i+j) for i in D for j in (D if first else J)]
            b = [(2*k+d, 2*j+d) for j, k in enumerate(keys) for d in D]
            for n, (src, slot, pairs) in enumerate([(left, "A", a), (right, "B", b)]):
                copy(0, "gm l2 mte2 l1", tag+"In", src, slot+"1", pairs, [14*n, 14*n+14])
                copy(0, "l1 mte1 l0"+slot.lower(), tag+"Load", slot+"1", slot+"2",
                     [(idx, idx) for _, idx in pairs], [28+10*n, 38+10*n])
            rows, stores = [], []
            for i in D:
                for j in J if first else D:
                    idx = width*i+j
                    args = [r for d in (D if first else J) for r in
                            (ref("A2", width*i+d), ref("B2", 2*j+d if first else 2*d+j))]
                    v = raw[i][start+j] if first else sum(P[i][t]*V[k][j] for t, k in enumerate(keys))
                    rows.append(dict(read=args, to=ref("C1", idx), value=v))
                    stores.append((idx, 4*i+start+j if first else 2*i+j))
            emit(0, "l0a l0b cube l0c", tag, "mmad", rows, [48, 74])
            copy(0, "l0c fix l2 gm", tag+"Ws", "C1", dest, stores, [74, 94])

        cube(True)
        step(prefix+"② Vector1", "ProcessVec1 · scale → FlashSoftmax",
             "每行取新旧最高分的大者。旧分母乘修正系数，再加新分子之和。注意两行的修正系数不同。" if start else
             "分数乘 0.5，减去本行最大值后取指数。P 先不除分母，写入 P_ws 供 Cube2 使用。", 7000, "V→C")
        corr = [1, 1]
        for i in D:
            x = scores[i][start:start+width]
            pos = [(4*i+start+j, j) for j in J]
            copy(i+1, "gm l2 mte2 ub", "readS", "S_ws", "S", pos, [0, 11])
            vec("scale", "scale", "S", [[ref("S", j)] for j in J], x, [11, 22], scalar=SCALE)
            vec("peak", "max", "peak", [[ref("S", j) for j in J]], [max(x)], [22, 32])
            old = m[i]
            m[i] = max(old, max(x)) if start else max(x)
            vec("max", "max", "m", [[ref("m"), ref("peak")] if start else [ref("peak")]], [m[i]], [32, 40])
            if start:
                corr[i] = math.exp(old-m[i])
                vec("corr", "expDiff", "exp_corr", [[ref("old"), ref("m")]], [corr[i]], [40, 51])
                den[i] *= corr[i]
                vec("rescale", "×", "l", [[ref("l"), ref("exp_corr")]], [den[i]], [51, 60])
            elif online:
                copy(i+1, "ub vector ub", "keep", "m", "old", [(0, 0)], [40, 50])
            P.append([math.exp(s-m[i]) for s in x])
            vec("p", "expDiff", "P", [[ref("S", j), ref("m")] for j in J], P[i], [60 if start else 50, 72])
            den[i] += sum(P[i])
            vec("sum", "+", "l", [([ref("l")] if start else [])+[ref("P", j) for j in J]], [den[i]], [72, 83])
            copy(i+1, "ub mte3 l2 gm", "writeP", "P", "P_ws", [(j, k) for k, j in pos], [83, 95])
        cube(False)
        final = start+width == 4
        step(prefix+"④ Vector2", "ProcessVec2 · "+("Mul → Add → Div" if start else "Div" if final else "ub_out"),
             ("旧分子也要乘同一个修正系数，再加本块结果。" if start else "")+
             ("所有 Key 已处理，按行除以 l。每行的 max 和 sum 各展示一个值，集中展示三个输出。" if final else
              "首块先保存在 UB 中。分母还会变，暂时不做除法。"), 6000 if start else 3800)
        for i in D:
            part = [sum(P[i][j]*V[k][d] for j, k in enumerate(keys)) for d in D]
            copy(i+1, "gm l2 mte2 ub", "part", "O_ws", "part" if start else "ub_out",
                 [(2*i+d, d) for d in D], [0, 16 if final else 100])
            if start:
                acc[i] = [v*corr[i] for v in acc[i]]
                vec("shrink", "×", "ub_out", [[ref("ub_out", d), ref("exp_corr")] for d in D], acc[i], [16, 32])
                acc[i] = [v+w for v, w in zip(acc[i], part)]
                vec("refresh", "+", "ub_out", [[ref("ub_out", d), ref("part", d)] for d in D], acc[i], [32, 48])
            else:
                acc[i] = part
            if final:
                acc[i] = [v/den[i] for v in acc[i]]
                vec("div", "÷", "ub_out", [[ref("ub_out", d), ref("l")] for d in D], acc[i], [48 if start else 16, 65])
                copy(i+1, "ub mte3 l2 gm", "out", "ub_out", "attention_out", [(d, 2*i+d) for d in D], [65, 80])
                for n, (slot, key) in enumerate([("m", "softmax_max"), ("l", "softmax_sum")]):
                    copy(i+1, "ub mte3 l2 gm", key, slot, key, [(0, i)], [80+10*n, 90+10*n])

    cube_banks = [bank(slot+str(n), rows, cols, color, "l1" if n == 1 else "l0"+slot.lower(), caption=caption)
                  for n in [1, 2] for slot, rows, cols, color, caption in
                  [("A", 2, width, "cyan", "Q → P"), ("B", width, 2, "violet", "K → V")]]
    cube_banks.append(bank("C1", 2, width, "mint", "l0c", caption="QKᵀ → PV"))
    ub = [bank("S", 1, width, "cyan"), bank("P", 1, width, "violet"),
          bank("peak", 1, 1, "slate"), bank("m", 1, 1, "mint"),
          bank("l", 1, 1, "mint"), bank("ub_out", 1, 2, "gold")]
    if online:
        ub.extend([bank("old", 1, 1, "slate"), bank("exp_corr", 1, 1, "rose"), bank("part", 1, 2, "gold")])
    for slot in ub:
        slot["space"] = "ub"
    result = dict(label=template+" 模板 · "+("分块 Online Softmax" if online else "整行 Softmax（不切 S2）"),
                  mix="1:2", dynamic=True, decimals=3, primary="ub_out", math=dict(width=width, scale=SCALE),
                  meta="S1=2 · S2=4 · D=2 · scale=0.5", expression="attention_out = Softmax(0.5 × Q Kᵀ) V",
                  hint="点选第 1 行，看最高分从 0 变到 1 时，分子和分母怎样一起缩小。" if online else "点选第 0 行，四个 V 各占四分之一。切到分块路径，比较两行。",
                  dispatch=dict(policy="dense", selected=template, facts=dict(length=2048 if online else 1024, fits=False),
                                inputs=[["示例原长", 2048 if online else 1024], ["缩到", "2 × 4"], ["头维", 2]],
                                resources=[["架构", "arch22"], ["AIC", 1], ["AIV", 2]],
                                resourceNote="A2 / A3 · 1 AIC 配 2 AIV，按 Query 行分工。",
                                emit=dict(blocks=1, fields=[["模板", template], ["演示块宽", width]]),
                                note="1 AIC : 2 AIV · 缩小到 2 × 4 · "+template+" · 数值用双精度演算，不模拟低精度舍入"),
                  cores=[dict(kind="aic", number=0, note="Cube 核 · QKᵀ 与 PV 复用 L0", banks=cube_banks)]+[
                      dict(kind="aiv", number=i, parallel=True, note=f"负责 Q 第 {i} 行 · q{i}", banks=ub) for i in D],
                  steps=steps, sources=["FA_design.md §1、§3、§5.1、§6.1", "arch22/flash_attention_score_"+template.lower()+"_bn2gs1.h",
                                        "arch22/flash_attention_score_tiling_general.cpp"])
    return result, (acc, m, den)


whole, a = run(4)
split, b = run(2)
z = math.exp(-1)
assert a == b == ([[2, 2], [(2*z+6)/(2*z+2), (6*z+2)/(2*z+2)]], [0, 1], [4, 2*z+2])
print("S1 == S1S2 == reference", a)
routes = [dict(id="S1S2", name="S1S2 模板", method="沿 S2 逐块刷新",
               checks=[dict(label="S2", left="$length", op=">", right=1024)]),
          dict(id="S1", name="S1 模板", method="整行计算，末尾除分母",
               checks=[dict(label="不能切 B", left="$fits", op="==", right=False)]),
          dict(id="B", name="B 模板", method="按批分核，同批多头合并")]
doc = dict(schema="ascendc-flow/1", name="FlashAttentionScore", mathTemplate="flash-attention",
           definition="每个 Query 给所有 Key 打分，按分数给 Value 分配权重。分块时只保留行统计量和累加结果。",
           meanings=dict(Q="查询", K="键", V="值", attention_out="加权结果", softmax_max="行最高分", softmax_sum="指数分母和",
                         S_ws="原始点积", P_ws="未归一化分子", O_ws="本块加权和"),
           tensors=[bank(k, len(x), 2, c, values=sum(x, [])) for k, x, c in
                    [("Q", Q, "cyan"), ("K", K, "violet"), ("V", V, "rose")]]+
                   [bank(k, 2, w, "mint", role="workspace") for k, w in [("S_ws", 4), ("P_ws", 4), ("O_ws", 2)]]+
                   [bank("attention_out", 2, 2, "gold", output=True)]+[
                       bank(k, 1, 2, "gold", indices=[0, 1], output=True) for k in ["softmax_max", "softmax_sum"]],
           hostPolicies=dict(dense=routes), runs=[whole, split])
(ROOT / "web/data/flash-attention-score.json").write_text(json.dumps(doc, ensure_ascii=False, indent=2)+"\n")
