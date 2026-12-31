"""Generate two SIMT replay windows and the full-size Host model (arch35)."""
import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "web/data"
SIGN, INF, MASK = 0x80000000, 0x7f800000, 0xffffffff


def bits(x):
    return struct.unpack("<I", struct.pack("<f", x))[0]


def fp(u):
    return struct.unpack("<f", struct.pack("<I", u))[0]


def sortable(u):
    return u ^ (MASK if u & SIGN else SIGN)


def ordered_max(a, b):
    left, right = a & ~SIGN, b & ~SIGN
    if left > INF or left == right == 0:
        return a
    if right > INF:
        return b
    return b if sortable(b) > sortable(a) else a


def encode(u):
    mag = u & ~SIGN
    return MASK if mag > INF else SIGN if mag == 0 else sortable(u)


def decode(key, first):
    assert key
    if key in (SIGN, MASK):
        return first[key][1]
    return key ^ (SIGN if key & SIGN else MASK)


def reduce_keys(sources):
    key, first = 0, {}
    for e, u in sources:
        k = encode(u)
        key = max(key, k)
        if k in (SIGN, MASK):
            first[k] = min(first.get(k, (MASK, 0)), (e, u))
    return decode(key, first)


# Check the exceptional paths with reversed arrival order, retaining payloads.
special = [0, SIGN, 1, SIGN+1, INF, SIGN+INF, MASK, 0x7fc00003, bits(-3), bits(4)]
for a in special:
    assert reduce_keys([(0, a)]) == a
    for b in special:
        assert reduce_keys([(1, b), (0, a)]) == ordered_max(a, b)
assert ordered_max(SIGN, 0) == SIGN and ordered_max(0x7fc00003, MASK) == 0x7fc00003

N, C, E, THREADS = 4, 2, 4, 4
base = [-2, 6, 4, -1, -3, 2, 5, -4]
indices = [0, 2, 0, 1, 2, 3, 1, 0]
src = [1, -2, 3.5, 2, -1, -0.5, 3, 7]
targets = [r*C+i % C for i, r in enumerate(indices)]
assert len(set(targets)) == N*C-1
kernels = ["ScatterFirstAxisMax", "ScatterFirstAxisMaxTile"]
names = ["按列独占直写", "共享 UB 原子"]
routes = ["direct", "tile"]
host_source = "op_host/arch35/scatter_elements_v2_asc_tiling.cpp"
# Keep the first two rows of each 64-row partition. Only these four
# edges touch the visible rows. The other edges target row 2.
output_rows = [0, 1, 64, 65]
edge_rows = [0, 1, 128, 129]
source = "op_kernel/arch35/scatter_elements_v2_amax_simt.h"
load = ["gm", "l2", "lsu", "reg"]
store = load[::-1]


def event(step, core, op, to, value, reads=(), via=("reg",), time=(0, 100), controls=()):
    row = dict(read=list(reads), controls=list(controls))
    if to:
        row.update(to=to, value=value)
    step["events"].append(dict(core=core, op=op, via=list(via), time=list(time), rows=[row]))


def stage(run, name, code, note, phase, lanes=None, barrier=0):
    step = dict(name=name, code=code, note=note, phase=phase, lanes=lanes or [],
                ms=1500 if barrier else 2400, events=[])
    if barrier:
        step["barrier"] = f"asc_syncthreads() · {barrier}"
    run["steps"].append(step)
    return step


def sync(run, number, note):
    stage(run, f"栅栏 {number}", "asc_syncthreads()", note, "sync", barrier=number)


def lane(text, masked=False, **extra):
    return dict(text=text, masked=masked, **extra)


def direct(run, out, include):
    # One lane per column, including a reverse seed pass when self is excluded.
    for seed in ([False] if include else [True, False]):
        for e in reversed(range(E)) if seed else range(E):
            lanes = [lane(f"独占 c{c}") if c < C else lane("无列 · 休眠", True) for c in range(THREADS)]
            step = stage(run, ("播种" if seed else "扫边")+str(e),
                         "data[dst] = src[e,c]" if seed else "data[dst] = OrderedMax(data[dst], src[e,c])",
                         "倒序覆盖，最后留下每格最早的来源。空格不写。" if seed else
                         f"读第 {e} 条边。T0、T1 各守一列，取出该行现值，比完直接写回。", "seed" if seed else "direct", [lanes])
            for c in range(C):
                i = e*C+c
                dst = targets[i]
                event(step, 0, "index", f"row:{c}", output_rows[indices[i]], [f"index:{i}"], load, (0, 20))
                event(step, 0, "load", f"srcReg:{c}", src[i], [f"src:{i}"], load, (20, 40), [f"row:{c}"])
                old = f"out:{dst}" if not seed else None
                reads = ([old] if old else []) + [f"srcReg:{c}"]
                out[dst] = bits(src[i]) if seed else ordered_max(out[dst], bits(src[i]))
                event(step, 0, "seed" if seed else "OrderedMax", f"acc:{c}", fp(out[dst]), reads,
                      ["reg"] if seed else load, (40, 72))
                event(step, 0, "store", f"out:{dst}", fp(out[dst]), [f"acc:{c}"], store, (72, 100))


# The window projects two representative lanes from each of two warps.
WARPS = (range(2), range(2, THREADS))


def warp_stage(run, warp, name, code, note, phase, wait=True):
    def state(t):
        if wait and warp == 1 and t in WARPS[0]:
            return lane("等 W1", waiting=True)
        return lane("·", idle=True)

    lanes = [[state(t) for t in range(THREADS)] for _ in run["cores"]]
    step = stage(run, f"{name} W{warp}", code, note, phase, lanes)
    step["ms"] = 2000 if phase == "scan" else 1600
    return step


def tile(run, out, include):
    slots = [0]*len(out)
    for warp, threads in enumerate(WARPS):
        init = warp_stage(run, warp, "清槽", "best[i] = 0",
                          "best 清零，firstZero 和 firstNan 置为 UINT32_MAX。", "init")
        for block, lanes in enumerate(init["lanes"]):
            for t in threads:
                lanes[t] = lane(f"清槽 {t}", slot=t)
                event(init, block, "init", f"best:{t}", 0, via=["ub"])
    sync(run, 1, "全块清完槽，开始扫边。")
    for start in range(0, E*C, THREADS):
        wave = start//THREADS+1
        last = start+THREADS >= E*C
        for warp, threads in enumerate(WARPS):
            scan = warp_stage(run, warp, f"扫边{wave}", "key = encode(src[e,c])",
                              "行号不归本块的线程跳过。", "scan", last)
            commit = warp_stage(run, warp, f"取大{wave}", "asc_atomic_max(best + slot, key)",
                                "同槽逐次取大。悬停 best 查看整数键。", "atomic", last)
            for block, lanes in enumerate(scan["lanes"]):
                hits = {}
                for t in threads:
                    i = start+t
                    row = indices[i]
                    event(scan, block, "index", f"row:{t}", output_rows[row], [f"index:{i}"], load, (0, 30))
                    if targets[i]//THREADS != block:
                        lanes[t] = lane("块外 · 跳过", True, column=i % C)
                        commit["lanes"][block][t] = lanes[t]
                        continue
                    slot = targets[i] % THREADS
                    hits.setdefault(slot, []).append(t)
                    lanes[t] = lane(f"e{edge_rows[i//C]} → 槽{slot}", slot=slot, column=i % C)
                    event(scan, block, "load", f"srcReg:{t}", src[i], [f"src:{i}"], load, (30, 60), [f"row:{t}"])
                    event(scan, block, "encode", f"key:{t}", encode(bits(src[i])), [f"srcReg:{t}"], time=(60, 100))
                # Independent slots proceed together. Each contender reads the
                # preceding revision of its own slot, even when it loses.
                for slot, queue in hits.items():
                    dst = block*THREADS+slot
                    ref = f"best:{slot}"
                    for j, t in enumerate(queue):
                        key = encode(bits(src[start+t]))
                        winner = key > slots[dst]
                        slots[dst] = max(slots[dst], key)
                        commit["lanes"][block][t] = dict(lanes[t], winner=winner)
                        interval = (100*j//len(queue), 100*(j+1)//len(queue))
                        event(commit, block, "asc_atomic_max", ref, slots[dst],
                              [ref, f"key:{t}"], ["reg", "ub"], interval)
                        commit["events"][-1]["rows"][0]["decoded"] = fp(decode(slots[dst], {}))
    sync(run, 2, "全部候选到齐，开始解码。")
    for warp, threads in enumerate(WARPS):
        read = warp_stage(run, warp, "解码", "if (key != 0) value = decode(key)",
                          "空槽保留原值。", "decode")
        write = warp_stage(run, warp, "写回", "data[dst] = OrderedMax(data[dst], value)" if include else "data[dst] = value",
                           "与 self 比较后原地写回。" if include else "只写胜者，不与 self 比较。", "write")
        for block, lanes in enumerate(read["lanes"]):
            for t in threads:
                dst = block*THREADS+t
                key = slots[dst]
                lanes[t] = lane("命中" if key else "空槽 · 跳过", not key, slot=t, column=t % C)
                write["lanes"][block][t] = lanes[t]
                event(read, block, "readKey", f"key:{t}", key, [f"best:{t}"], ["ub", "reg"], (0, 35))
                if key:
                    x = decode(key, {})
                    event(read, block, "decode", f"acc:{t}", fp(x), [f"key:{t}"], time=(35, 100))
                    out[dst] = ordered_max(out[dst], x) if include else x
                    ref = f"out:{dst}"
                    event(write, block, "OrderedMax" if include else "store", ref, fp(out[dst]),
                          ([ref] if include else [])+[f"acc:{t}"], store)
    sync(run, 3, "全部读写结束，可以复用共享槽。")


def dispatch(strategy, include):
    n, e, cores = 128, (256 if strategy else E), 8
    tiled = n <= 512 and e >= 256
    assert tiled == bool(strategy)
    rows, cols = (64, 8) if tiled else (n, 256)
    tasks = ((n+rows-1)//rows)*((C+cols-1)//cols)
    ub = "48 KiB" if tiled else "0 B"
    reason = f"rows {n} ≤ 512，edges {e} {'≥' if tiled else '<'} 256 → {names[strategy]}"
    return dict(policy="amax", selected=routes[strategy],
                facts=dict(n=n, e=e, c=C, rank=2, type="FP32", self=include, cores=cores),
                inputs=[["data", f"[{n}, {C}] FP32"], ["src", f"[{e}, {C}] FP32"],
                        ["index 2D INT64", f"includeSelf={str(include).lower()}"]],
                resources=[["Ascend 950", f"AIV · {cores} 核"], ["每核", "256 线程 (4 Warp)"], ["共享 UB", ub]],
                resourceNote=f"Ascend 950 · {cores} AIV · 每核 256 线程 (4 Warp) · 共享 UB {ub} · blockDim = min({cores}, {tasks})",
                emit=dict(blocks=min(cores, tasks), key=4000000+strategy,
                          fields=[["线程块", "dim3(256)"], ["分块 · 共享 UB", f"{rows}×{cols} · {ub}"]]),
                source=host_source, note=reason+" · "+host_source)


def tensors(tiled):
    result = []
    for key, values, color in [("index", [output_rows[r] for r in indices], "violet"),
                               ("src", src, "cyan"), ("self", base, "slate"), ("out", base, "gold")]:
        rows = output_rows if key in ("self", "out") else edge_rows if tiled else range(E)
        offsets = [r*C+c for r in rows for c in range(C)]
        result.append(dict(id=key, shape=[len(rows), C], values=values, color=color, output=key == "out",
                           offsets=offsets, indices=[f"{i//C},{i%C}" for i in offsets],
                           dtype="INT64" if key == "index" else "FP32"))
    return result


def replay(strategy, include):
    tiled = strategy == 1
    spec = dispatch(strategy, include)
    run = dict(label=names[strategy], meta="4×2 · FP32 · A5 SIMT",
               hint="点击 out 的任意一格，再切换路径，对照同一格的来源。",
               expression=kernels[strategy]+" · dim3(256)", sources=[host_source, source],
               dispatch=spec,
               simt=dict(threads=256, warp=64, lanes=THREADS, key=spec["emit"]["key"],
                         kernel=kernels[strategy], strategy=routes[strategy], includeSelf=include,
                         summary="每块 64 行 · 各显示前 2 行" if tiled else "按列独占 · 无共享 UB"),
               steps=[], cores=[])
    if tiled:
        run["tensors"] = tensors(True)
    for block in range(spec["emit"]["blocks"]):
        banks = [dict(id=k, name=name, size=4, space="reg") for k, name in
                 [("row", "row"), ("srcReg", "src"), ("key", "key"), ("acc", "acc")] if k != "key" or tiled]
        if tiled:
            banks.append(dict(id="best", name="best", shape=[2, 2], size=4, space="ub"))
        run["cores"].append(dict(kind="aiv-simt", number=block, banks=banks,
                                 note=f"管行 [{block*64}, {block*64+64})" if tiled else "每条线程独占一列"))
    stage(run, "分核与切分", "asc_vf_call · dim3(256)", spec["note"], "host")["ms"] = 4800
    out = list(map(bits, base))
    (tile if tiled else direct)(run, out, include)
    # Reconstruct every contribution to this window from the full edge
    # domain. Unshown edges all target a row outside the window.
    visible = {e: i for i, e in enumerate(edge_rows if tiled else range(E))}
    assert len(visible) == E and max(visible) < spec["facts"]["e"]
    assert max(output_rows) < spec["facts"]["n"]
    full = {(r, c): [] for r in output_rows for c in range(C)}
    for e in range(spec["facts"]["e"]):
        for c in range(C):
            i = visible[e]*C+c if e in visible else None
            r = output_rows[indices[i]] if i is not None else 2
            if (r, c) in full:
                full[r, c].append(src[i])
    for dst, values in enumerate(full.values()):
        expected = max(([base[dst]] if include else [])+values, default=base[dst])
        assert out[dst] == bits(expected)
    # Each read of best maps a thread back to the corresponding GM destination,
    # including empty slots that never appear in the write stream.
    if tiled:
        for core in run["cores"]:
            core["banks"][-1]["offsets"] = [output_rows[2*core["number"]]*C+t for t in range(4)]
    return run, out


def records():
    runs = []
    for include in (True, False):
        first, a = replay(0, include)
        second, b = replay(1, include)
        assert a == b
        if include:
            runs = [first, second]
        else:
            for run, alt in zip(runs, [first, second]):
                run["windows"] = [dict(dispatch=run["dispatch"]), {k: alt[k] for k in ("steps", "simt", "dispatch")}]
    policy = [dict(id=routes[i], name=names[i], method=kernels[i], source=host_source,
                   summary="rows≤512且edges≥256" if i else "默认兜底", checks=[
                       dict(label="rows", left="$n", op="<=", right=512),
                       dict(label="edges", left="$e", op=">=", right=256)] if i else []) for i in (1, 0)]
    return dict(schema="ascendc-flow/1", name="ScatterElementsV2", arch="A5", mathTemplate="scatter-simt",
                default=1, focus=0, tensors=tensors(False), hostPolicies=dict(amax=policy), runs=runs,
                sampleLabel="self", samples=[dict(label="参与"), dict(label="排除")])


def blocks():
    syncs = [[f"栅栏 {i}", "sync", "asc_syncthreads()", note] for i, note in enumerate(
        ["全块清完槽才开始扫描。", "所有候选到齐才解码。", "全部读写结束才复用 UB。"], 1)]
    return dict(schema="ascendc-blocks/1", axis="simt", definition="首轴取大 · amax",
                ports=[["index", "index", "indices", "violet"], ["src", "src", "input", "cyan"],
                       ["out", "out", "output", "gold"]],
                types=dict(FP32=4, FP16=2, BF16=2), versions=[dict(id="amax", name="amax", allowSelf=True)],
                defaults=dict(n=256, e=1024, c=128, rank=2, self=True, cores=8, type="FP32", version="amax"),
                simt=dict(threads=256, warp=64, tileRows=512, narrowRows=64, tileCols=8,
                          buffers=["best", "firstZero", "firstNan"], slotBytes=4, indexBytes=8),
                strategies=dict(
                    direct=dict(key=4000000, split="columns", example=0, source=source, stages=[
                        ["反向播种", "seed", "data[dst] = src", "从最后一条边向前覆盖，每个命中格留下最早一条来源。"],
                        ["独占列", "load", "c = blockIdx.x × 256 + threadIdx.x", "同列始终归同一线程，按边序读 index 与 src。"],
                        ["逐边比较", "compute", "OrderedMax(data, src)", "用私有寄存器比较当前 GM 值与新值。"],
                        ["原地直写", "write", "data[dst] = max", "每条有效边都直接写 GM。读、比、写按边循环，无原子操作。"]]),
                    tile=dict(key=4000001, split="tile", example=1, source=source, stages=[
                        ["清槽", "init", "best = 0", "线程分摊槽位，firstZero 和 firstNan 置为 UINT32_MAX。"], syncs[0],
                        ["并发扫边", "load", "i += blockDim.x", "每个行块都读 index，行号在本块内才读 src。"],
                        ["原子取大", "atomic", "asc_atomic_max", "同槽按整数键取大，零和 NaN 另记最早边号。"], syncs[1],
                        ["解码写回", "write", "if (key != 0)", "非空槽解码，按 includeSelf 决定是否与原值比较。"], syncs[2]])),
                presets=[dict(name="中等图 · 共享 UB", route="tile"),
                         dict(name="宽列少边 · 独占列", route="direct", n=128, e=96, c=2048),
                         dict(name="窄列 · 64 行块", route="tile", n=225, e=512, c=8, rank=1),
                         dict(name="超过 512 行 · 直写", route="direct", n=1024, e=1024, c=768)])


if __name__ == "__main__":
    for suffix, data in [("", records()), (".blocks", blocks())]:
        path = ROOT / ("scatter-elements-v2-a5"+suffix+".json")
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2)+"\n")
        assert json.loads(path.read_text()) == data
        print(path.name, path.stat().st_size)
