"""Generate the arch35 CMCT teaching trace and the matching block model."""
import json
import math
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data/fused_mat_mul"
HEADER = (SRC / "cmct/epilogue/fusion/fusion_gelu.h").read_text()
CONST = {k: float(v) for k, v in re.findall(r"constexpr float (\w+) = ([-.\de]+);", HEADER)}
STAGES = tuple(map(int, re.search(r"stageNum = .*?\? (\d+) : (\d+);", HEADER).groups()))
ACT = ["GELU_ERF", "GELU_TANH"]
A = [2, 1, 0, -1, 2, 1, 1, 0, -2]
B = [1, -1, 1, 0, 1, -1, 1, 0, 1]
BIAS = [1, 0, -1]
Z = [sum(A[i*3+k]*B[k*3+j] for k in range(3))+BIAS[j] for i in range(3) for j in range(3)]


def f(x, fmt="f"):
    return struct.unpack(fmt, struct.pack(fmt, x))[0]


def reference(i, erf):
    # Independent scalar reference, rounded at every AscendC instruction.
    z = f(BIAS[i % 3])
    for k in range(3):
        z = f(z + f(A[i//3*3+k], "e") * f(B[k*3+i % 3], "e"))
    assert z == Z[i]
    if erf:
        t = f(z*f(1/math.sqrt(2)))
        e = f(math.erf(t))
        s = f(1+e)
        h = f(s/2)
        g = f(z*h)
        values = [t, e, s, h, g]
        exact = z*(1+math.erf(z/math.sqrt(2)))/2
    else:
        a = f(z*z)
        b = f(a*z)
        c = f(b*f(.044715))
        d = f(z+c)
        u = f(d*f(-1.5957691))
        e = f(math.exp(u))
        s = f(e+1)
        g = f(z/s)
        values = [a, b, c, d, u, e, s, g]
        exact = z*(1+math.tanh(math.sqrt(2/math.pi)*(z+.044715*z**3)))/2
    assert abs(g-exact) < 3e-7 and f(g, "e") == f(exact, "e")
    return values + [f(g, "e")]


def bank(key, space, color, dtype="FP32", rows=3, start=0, **kw):
    return dict(id=key, space=space, dtype=dtype, color=color, size=rows*3, shape=[rows, 3],
                indices=[f"{i},{j}" for i in range(start, start+rows) for j in range(3)], **kw)


def step(name, code, note, ms, substage, **kw):
    return dict(name=name, code=code, note=note, ms=ms, substage=substage, events=[], **kw)


def copy(stage, core, via, src, dst, time, count=9, first=0, offset=0, **kw):
    rows = [dict(read=[f"{src}:{first+i}"], to=f"{dst}:{offset+i}", **kw) for i in range(count)]
    stage["events"].append(dict(core=core, via=via.split(), op="copy", time=time, rows=rows))


def run(path):
    erf = path == 0
    act = ACT[path]
    steps = [
        step("Host 选路", "GeluFusionOpSelector · OP_TYPE_"+act,
             "选定 FP32 激活模板。3×3 只展示这条 CMCT 路径的有效格，省略硬件对齐填充。", 3100, "host", host=True),
        step("搬入 L1", "GM → L2 → MTE2 → L1", "仅 AIC 搬入 A、B 和按列共享的 bias。", 2700, "load"),
        step("装载 L0", "MTE1 · LoadData · L0A / L0B / BT",
             "把左右矩阵送到 L0A 和 L0B，把列偏置送到 BT。", 2200, "mte1"),
        step("矩阵乘加", "Mmad · FP16 × FP16 + bias → FP32", "一行乘一列，加上这一列的偏置，结果 Z 留在 L0C。", 3200, "mmad"),
        step("片上直通", "Fixpipe · DUAL_DST_SPLIT_M → GetTensor()",
             "一次按行分发。AIV 0 收上半行，AIV 1 收下半行。GM Workspace = 0 B，两核等信号后直接读 UB。", 3400, "fix",
             barrier="CrossCoreSetFlag(PIPE_FIX) → CrossCoreWaitFlag(PIPE_V)"),
        step("融合 GELU", "FusionGelu · "+act,
             f"各自在 UB 做 FP32 运算，复用 {STAGES[path]} 份暂存。点右侧公式可回看任一步。", 8000 if erf else 11200, "gelu"),
        step("转精度", "Cast · CAST_RINT", "将 FP32 就近舍入到 FP16，复用已消费的输入区。", 1600, "cast"),
        step("写回 Y", "DataCopyPad · MTE3 → GM", "每个输出只写一次。两路 MTE3 完成后，AIC 等齐返回信号再复用 UB。",
             3000, "write", barrier="CrossCoreSetFlag(PIPE_MTE3) → CrossCoreWaitFlag(PIPE_FIX)"),
    ]
    cube = []
    for j, (key, local, space, color) in enumerate([
            ("A", "A2", "l0a", "cyan"), ("B", "B2", "l0b", "violet"), ("bias", "BT", "bt", "rose")]):
        rows, dtype = (1, "FP32") if j == 2 else (3, "FP16")
        time = [0, 40, 80, 100][j:j+2]
        cube.extend([bank(key+"1", "l1", color, dtype, rows), bank(local, space, color, dtype, rows)])
        copy(steps[1], 0, "gm l2 mte2 l1", key, key+"1", time, rows*3)
        copy(steps[2], 0, "l1 mte1 "+space, key+"1", local, time, rows*3)
    cube.append(bank("Z", "l0c", "mint"))
    cores = [dict(kind="aic", number=0, note="Mmad · FP32 累加 + 列偏置", banks=cube)]
    dots = []
    for i, z in enumerate(Z):
        pairs = [x for k in range(3) for x in (f"A2:{i//3*3+k}", f"B2:{3*k+i%3}")]
        dots.append(dict(read=pairs+[f"BT:{i%3}"], to=f"Z:{i}", value=z))
    steps[3]["events"].append(dict(core=0, via="l0a l0b bt cube l0c".split(), op="mmad", tag="z", rows=dots))
    output = []
    for v, (start, rows) in enumerate([(0, 2), (2, 1)]):
        count = rows*3
        src, tmp, aux, out = (k+str(v) for k in ("z", "tmp", "scaled", "out"))
        banks = [bank(src, "ub", "mint", rows=rows, start=start, caption="直通 Z"),
                 bank(tmp, "ub", "violet", rows=rows, start=start, caption="激活暂存")]
        if erf:
            banks.append(bank(aux, "ub", "cyan", rows=rows, start=start, caption="Erf 输入"))
        banks.append(bank(out, "ub", "gold", "FP16", rows, start, caption="复用 Z 区"))
        cores.append(dict(kind="aiv", number=v, parallel=True, banks=banks,
                          note=("第 0–1 行" if not v else "第 2 行")+f" · {act} · {STAGES[path]} 份暂存"))
        copy(steps[4], 0, "l0c fix ub", "Z", src, [0, 74], count, start*3, targetCore=v+1)
        values = {src: Z[start*3:start*3+count]}
        expected = [reference(start*3+i, erf) for i in range(count)]
        seq = []

        def calc(tag, op, code, note, dest, args, fn, constant=None):
            scalar = CONST[constant] if constant else None
            result, updates = [], []
            for i in range(count):
                operands = [values[b][i] for b in args]
                if constant:
                    operands.append(f(scalar))
                value = f(fn(*operands))
                assert value == expected[i][len(seq)], (act, tag, i, value)
                result.append(value)
                updates.append(dict(read=[f"{b}:{i}" for b in args], to=f"{dest}:{i}", value=value))
            values[dest] = result
            seq.append(dict(core=v+1, tag=tag, op=op, code=code, note=note, scalar=scalar,
                            via=["ub", "vector", "ub"], rows=updates))

        if erf:
            calc("scale", "scale", "Muls", "乘 1/√2，保留原始 z。", aux, [src], lambda a, b: a*b, "REQ_SQRT2")
            calc("erf", "erf", "Erf", "求误差函数。", tmp, [aux], math.erf)
            calc("plus", "inc", "Adds", "加一。", tmp, [tmp], lambda a, b: a+b, "SCALAR_ONE")
            calc("half", "scale", "Muls", "乘一半。", tmp, [tmp], lambda a, b: a*b, "SCALAR_HALF")
            calc("gelu", "×", "Mul", "乘回原始 z。", tmp, [tmp, src], lambda a, b: a*b)
        else:
            calc("square", "×", "Mul", "先算平方。", tmp, [src, src], lambda a, b: a*b)
            calc("cube", "×", "Mul", "再乘 z 得立方。", tmp, [src, tmp], lambda a, b: a*b)
            calc("beta", "scale", "Muls", "立方乘 β。", tmp, [tmp], lambda a, b: a*b, "BETA")
            calc("sum", "+", "Add", "加回 z。", tmp, [src, tmp], lambda a, b: a+b)
            calc("u", "scale", "Muls", "乘 α 得到指数 u。", tmp, [tmp], lambda a, b: a*b, "ALPHA")
            calc("exp", "exp", "Exp", "求自然指数。", tmp, [tmp], math.exp)
            calc("den", "inc", "Adds", "加一得到分母。", tmp, [tmp], lambda a, b: a+b, "SCALAR_ONE")
            calc("gelu", "÷", "Div", "用原始 z 除以分母。", tmp, [src, tmp], lambda a, b: a/b)
        for i, event in enumerate(seq):
            event["time"] = [100*i//len(seq), 100*(i+1)//len(seq)]
            steps[5]["events"].append(event)
        calc("cast", "cast", "Cast(CAST_RINT)", "就近舍入到 FP16。", out, [tmp], lambda a: f(a, "e"))
        steps[6]["events"].append(seq[-1])
        copy(steps[7], v+1, "ub mte3 l2 gm", out, "Y", [0, 75], count, offset=start*3)
        output.extend(values[out])
    print(act, "Y =", output)
    return dict(label=act, mix="1:2", dynamic=True, decimals=5, steps=steps, cores=cores,
                meta="3×3 · FP16 → FP32 → FP16", expression=f"Y[i,j] = FP16({act}((A @ B)[i,j] + bias[j]))",
                math=dict(activation=act, stageNum=STAGES[path], alpha=CONST["ALPHA"], beta=CONST["BETA"]),
                hint="点 Y[0,1]，切换两种 GELU 观察舍入差异。两路均由 FixPipe 直达 UB。",
                dispatch=dict(policy="arch35", selected=act, facts=dict(fused=act),
                              inputs=[["矩阵", "3×3 · FP16"], ["bias", "1×3 · FP32"], ["激活", act]],
                              resources=[["架构", "3510"], ["AIC", 1], ["AIV", 2]],
                              resourceNote="1 个 AIC 配 2 个 AIV，各有 248 KiB UB。",
                              emit=dict(blocks=1, fields=[["stageNum", STAGES[path]], ["Workspace", "0 B"]]),
                              note="Ascend 950 · CMCT · L0C → FixPipe → UB 片上直通"),
                sources=["arch35/fused_mat_mul_gelu_basic_cmct.h · GeluFusionOpSelector",
                         "kernel_matmul_mix_without_que.h · RunMmad / ProcessAivEpilogue",
                         "block_mmad_pingpong_without_que.h · DoubleCopyOutDualSplitM",
                         "block_epilogue_elementwise.h · DoFusionAndCast / GetWorkspaceSize",
                         "fusion_gelu.h · FusionGelu"])


def record():
    return dict(schema="ascendc-flow/1", name="FusedMatmul", arch="A5", mathTemplate="fused-matmul", focus=1,
                definition="矩阵相乘加偏置，FixPipe 分行直达两个向量核，在 UB 算 GELU 后写回。",
                meanings=dict(A="左矩阵", B="右矩阵", bias="列偏置", Y="激活结果"),
                tensors=[bank("A", "gm", "cyan", "FP16", values=A), bank("B", "gm", "violet", "FP16", values=B),
                         bank("bias", "gm", "rose", rows=1, values=BIAS), bank("Y", "gm", "gold", "FP16", output=True)],
                hostPolicies=dict(arch35=[dict(id=a, name=a, method="按激活类型选择 FusionGelu",
                                               checks=[dict(label="激活", left="$fused", op="==", right=a)]) for a in ACT]),
                runs=[run(i) for i in range(2)])


def blocks(doc):
    def op(stage, engine, label, first, second, **fields):
        return dict(stage=stage, engine=engine, label=label, lines=[first, second], **fields)

    program = dict(
        stages=["搬入 L1", "装载 L0", "矩阵乘加", "片上直通", "融合 GELU", "转精度", "写回 Y", "同步复用"],
        enter=[op(0, "MTE2", "搬入列偏置", "bias → L1", "同一输出块只取一次", load="bias", slot="ab")],
        kLoop=[
            op(0, "MTE2", "搬入左矩阵", "A → L1", "取当前行和 K 段", load="A", slot="ab"),
            op(0, "MTE2", "搬入右矩阵", "B → L1", "取同一 K 段和当前列", load="B", slot="ab"),
            op(1, "MTE1", "装载操作数", "A、B → L0A、L0B", "首轮装载 bias → BT", compute="ab"),
            op(2, "CUBE", "矩阵乘加", "Z 累加 A × B", "首轮加 bias · FP32", compute="acc", use=["ab", "acc"])],
        handoff=[
            op(3, "FixPipe", "片上直通", "L0C → FixPipe → UB", "按行分发 · GM 中转 0 B",
               direct="aux", use=["acc"], substage="fix"),
            op(3, "CrossCoreSync", "通知两路 AIV", "CrossCoreSetFlag(PIPE_FIX)", "CrossCoreWaitFlag(PIPE_V)", sync="C→V", substage="handoff")],
        ubLoop=[
            op(4, "Vector", "{activation}", "UB 内 FP32 融合激活", "{scratch}", compute="aux", use=["aux"], substage="gelu"),
            op(5, "Vector", "Cast 转精度", "FP32 → {type}", "CAST_RINT · 复用输入区", compute="res", use=["aux"]),
            op(6, "MTE3", "写回 Y", "DataCopyPad · UB → GM", "每个有效元素只写一次", write="Y", slot="res", commit=True)],
        leave=[op(7, "CrossCoreSync", "等齐两路回执", "CrossCoreSetFlag(PIPE_MTE3)", "AIC 等齐后复用 UB", sync="V→C")])
    slots = [dict(key=k, unit=u, tone=t, name=n, short=s) for k, u, t, n, s in [
        ("ab", "AIC", "cyan", "L1 / L0A·B / BT", "A · B · bias"), ("acc", "AIC", "mint", "L0C · FP32", "L0C"),
        ("aux", "AIV", "violet", "UB · 直通 Z + GELU", "直通 UB"), ("res", "AIV", "gold", "UB · Y {type}", "UB 输出")]]
    banks = {b["id"]: "Y" for r in doc["runs"] for c in r["cores"] for b in c["banks"]}
    banks.update(A1="A", A2="A", B1="B", B2="B", bias1="bias", BT="bias")
    strategies = {}
    for i, a in enumerate(ACT):
        note = f"stageNum = {STAGES[i]} · {STAGES[i]} 份暂存"
        strategies[a] = dict(card=dict(order=i+1, label=a, text=note), stageNum=STAGES[i], scratchNote=note,
                             source="fusion_gelu.h · FusionGelu::Init",
                             summary=f"每个 AIV 保留半块输入，另用 {STAGES[i]} 份 FP32 暂存。Cast 复用已读的输入区。")
    return dict(schema="ascendc-blocks/1", axis="matmul", exampleHint="3×3 手算",
                definition=doc["definition"], ports=[
                    ["Y", "Y", "output", "gold", ["m", "n"], "value"],
                    ["A", "A", "input", "cyan", ["m", "k"], 2], ["B", "B", "input", "violet", ["k", "n"], 2],
                    ["bias", "bias", "input", "rose", ["n"], 4]],
                types=dict(FP16=2, BF16=2),
                defaults=dict(m=512, n=512, k=512, cores=3, type="FP16", version="gelu_erf",
                              baseM=128, baseN=256, baseK=128, ub=248),
                presets=[dict(name="默认方阵 · 1:2 片上直通", route=ACT[0]),
                         dict(name="GELU_TANH · 单份暂存", route=ACT[1], version="gelu_tanh"),
                         dict(name="大 K 多轮累加 · 实验 UB 144 KiB", k=2048, ub=144, route=ACT[0]),
                         dict(name="非对齐尾块 · 奇数行分工", m=301, n=399, k=321, route=ACT[0])],
                versions=[dict(id=a.lower(), name=a, policy="arch35", facts=dict(fused=a)) for a in ACT],
                matmul=dict(mix="1:2", directToUb=True, workspaceBuffers=0, l1=512, l0a=64, l0b=64, l0c=128,
                            baseM=128, baseN=256, baseK=128, ub=248, accBytes=4, slots=slots,
                            projection=dict(banks=banks), program=program,
                            source="block_epilogue_elementwise.h · Init / Run / GetWorkspaceSize"),
                strategies=strategies)


if __name__ == "__main__":
    assert STAGES == (2, 1)
    doc = record()
    model = blocks(doc)
    assert reference(doc["focus"], True)[-1] != reference(doc["focus"], False)[-1]
    for suffix, data in [("", doc), (".blocks", model)]:
        path = ROOT / f"web/data/fused-matmul-a5{suffix}.json"
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2)+"\n")
        assert json.loads(path.read_text()) == data
