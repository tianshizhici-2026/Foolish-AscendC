"""Publish only static files through the existing Nginx route. No build, reload, or deletion."""
import datetime
import json
import os
from pathlib import Path
import re
import shutil

source = Path(__file__).resolve().parent.parent / "web"
parent = Path("/var/www")
public = parent / "foolish-ascendc"
releases = parent / ".foolish-ascendc-releases"
if public.is_symlink():
    if public.resolve().parent != releases:
        raise SystemExit("Refusing to replace a symlink from a different application")
    print("Previous:", os.readlink(public))
elif public.exists():
    raise SystemExit("Refusing to replace a real file or directory")
if releases.is_symlink() or source.is_symlink():
    raise SystemExit("Unexpected release/source directory")
items = []
for f in source.rglob("*"):
    rel = f.relative_to(source)
    if f.is_symlink() or any(part.startswith(".") for part in rel.parts):
        raise SystemExit(f"Unexpected path {rel}")
    if f.is_dir():
        continue
    if not f.is_file() or f.suffix not in {".html", ".js", ".css", ".svg", ".json"}:
        raise SystemExit(f"Unexpected asset {rel}")
    if f.stat().st_size > 1024 * 1024:
        raise SystemExit(f"Oversized asset {rel}")
    items.append(rel)
required = (
    "app/source-panel.js", "styles/source-panel.css", "data/source-snippets.json",
    "index.html", "mark.svg", "styles/base.css", "styles/diagram.css",
    "data/catalog.json", "app/main.js", "app/architecture.js", "app/chip.js", "app/diagram.js",
    "app/controls.js", "app/copy.js", "app/library.js", "app/motion.js", "app/provenance.js", "app/svg.js",
    "app/simt-element.js", "app/simt-scene.js", "app/math-scatter-simt.js", "styles/simt.css",
    "app/blocks/simt.js", "app/blocks/simt-clock.js", "app/blocks/simt-view.js",
    "data/scatter-elements-v2-a5.json", "data/scatter-elements-v2-a5.blocks.json",
    "app/operator-menu.js", "styles/operator-menu.css",
    "app/timeline-sync.js", "app/zoom-bridge.js", "styles/zoom-bridge.css",
    "app/execution.js", "app/inactive.js", "app/layout.js", "app/view.js", "app/grid.js",
    "app/dispatch.js", "app/host.js", "styles/host.css",
    "app/operations.js", "app/operation-ui.js", "styles/operations.css",
    "styles/blocks.css", "app/explorer.js", "app/view-memory.js", "app/blocks/session.js",
    "app/blocks/settings.js", "app/blocks/format.js", "app/blocks/regions.js",
    "app/blocks/plan.js", "app/blocks/window.js", "app/blocks/traffic.js",
    "app/blocks/schedule.js", "app/blocks/memory.js", "app/blocks/diagram.js",
    "app/blocks/view.js", "app/blocks/probe.js",
    "app/blocks/animation.js", "app/blocks/program.js", "app/blocks/playback.js",
    "app/blocks/storage.js", "app/blocks/work-clock.js", "app/blocks/comparison.js",
    "app/blocks/gm-grid.js", "app/blocks/gm-state.js", "app/blocks/gm-view.js",
    "app/blocks/host-clock.js", "app/blocks/tiling.js", "app/blocks/tiling-art.js",
    "app/blocks/tiling-view.js", "styles/tiling.css",
    "app/blocks/identities.js", "app/blocks/legend-layout.js", "app/blocks/legend-links.js",
    "app/blocks/legend.js", "styles/legend.css",
    "app/math-panel.js", "app/math-tether.js", "styles/math-panel.css",
    "app/math-primitives.js", "app/math-templates.js", "app/math-segment.js",
    "app/math-fused-matmul.js", "data/fused-matmul-a5.json", "data/fused-matmul-a5.blocks.json",
    "app/math-scatter.js", "app/math-quant.js", "data/fused-quant-matmul.json",
    "app/blocks/loop.js", "app/blocks/ub-art.js",
    "app/blocks/ub-view.js", "app/blocks/operands.js", "styles/loop.css",
    "app/blocks/reading.js", "app/blocks/inspection.js", "app/blocks/inspector-view.js",
    "styles/reading.css", "styles/workbench.css",
    "app/blocks/matmul.js", "app/blocks/matmul-clock.js", "app/blocks/matmul-probe.js",
    "app/blocks/matmul-view.js", "styles/matmul.css", "data/fused-quant-matmul.blocks.json",
    "app/blocks/attention.js", "app/blocks/attention-clock.js", "app/blocks/attention-view.js",
    "app/math-flash-attention.js", "styles/attention.css",
    "data/flash-attention-score.json", "data/flash-attention-score.blocks.json",
    "app/blocks/linalg.js", "app/blocks/linalg-clock.js", "app/blocks/linalg-view.js",
    "app/math-lu-factor.js", "styles/linalg.css", "data/linalg-lu-factor.json", "data/linalg-lu-factor.blocks.json",
    "app/math-lu-solve.js", "data/linalg-lu-solve.json", "data/linalg-lu-solve.blocks.json",
    "app/blocks/segmented.js", "app/blocks/segment-clock.js", "app/blocks/softmax.js",
    "data/segment-softmax-aggregate.json", "data/segment-softmax-aggregate.blocks.json",
)
if not all(Path(f) in items for f in required):
    raise SystemExit("Required assets are missing")
def validate_ports(blocks, path):
    ports = blocks["ports"]
    limit = 12 if blocks["axis"] == "attention" else 8
    if not isinstance(ports, list) or not 1 <= len(ports) <= limit:
        raise SystemExit(f"Expected 1–{limit} GM ports in {path}")
    matrix = blocks["axis"] == "matmul"
    matrix_ports = blocks["axis"] in ("linalg", "attention")
    roles = {}
    for port in ports:
        if not isinstance(port, list) or len(port) not in ((6,) if matrix else (5,) if matrix_ports else (4, 5)):
            raise SystemExit(f"Invalid port in {path}")
        key, name, role, tone = port[:4]
        if (not re.fullmatch("[a-zA-Z][a-zA-Z0-9_]{0,23}", key) or key in roles
                or not isinstance(name, str) or not 1 <= len(name) <= 18
                or role not in (("input", "workspace", "output") if matrix or matrix_ports else ("input", "indices", "output"))
                or tone not in ("cyan", "violet", "slate", "mint", "gold", "rose")):
            raise SystemExit(f"Invalid or duplicate GM port {key} in {path}")
        roles[key] = role
        if matrix:
            axes = {"input": [["m","k"], ["k","n"], ["m","n"], ["m"], ["n"], ["k"]],
                    "output": [["m","n"]], "workspace": [["ws"]]}
            if port[4] not in axes[role] or not (port[5] == "value" or
                    type(port[5]) is int and port[5] in (1, 2, 4, 8)):
                raise SystemExit(f"Invalid matmul port {key} in {path}")
        if blocks["axis"] == "segmented":
            axes = {"indices": [["ptr"]], "input": [["e", "h"], ["e", "h", "c"]],
                    "output": [["n", "h"], ["n", "h", "c"]]}
            if len(port) != 5 or port[4] not in axes[role]:
                raise SystemExit(f"Invalid CSR dimensions on {key} in {path}")
    if "output" not in roles.values():
        raise SystemExit(f"Missing output in {path}")
    return roles


def validate_shapes(record, path):
    def check(bank):
        if "shape" not in bank:
            return
        shape = bank["shape"]
        size = len(bank["values"]) if "values" in bank else bank.get("size")
        if (not isinstance(shape, list) or len(shape) != 2
                or not all(type(v) is int and v > 0 for v in shape)
                or shape[0]*shape[1] != size or size > 16
                or bank.get("major", "row") not in ("row", "col")):
            raise SystemExit(f"Invalid shape or storage order for {bank.get('id')} in {path}")

    for part in [record, *record["runs"], *record.get("projections", {}).values(), *record.get("samples", [])]:
        for window in [part, *part.get("windows", [])]:
            for bank in window.get("tensors", []):
                check(bank)
            for core in window.get("cores", []):
                for bank in core.get("banks", []):
                    check(bank)


def validate_matmul(blocks, roles, record, path):
    def require(ok, what):
        if not ok:
            raise SystemExit(f"Invalid matmul {what} in {path}")

    def positive(x):
        return type(x) is int and x > 0

    def name(x):
        return isinstance(x, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,23}", x)

    spec = blocks.get("matmul", {})
    require(spec.get("mix") in ("1:1", "1:0", "1:2"), "mix")
    cv = spec["mix"] != "1:0"
    direct = spec.get("directToUb", False)
    require(type(direct) is bool and (not direct or cv), "direct transfer")
    relay = cv and not direct
    for key in ("l1", "l0a", "l0b", "l0c", "ub", "baseM", "baseN", "baseK", "accBytes"):
        require(positive(spec.get(key)), key)
    count = spec.get("workspaceBuffers")
    require(type(count) is int and (1 <= count <= 8 if relay else count == 0), "workspace buffers")
    axes = {p[0]: p[4] for p in blocks["ports"]}
    inputs = {k for k in roles if roles[k] == "input"}
    ws = {k for k in roles if roles[k] == "workspace"}
    outputs = {k for k in roles if roles[k] == "output"}
    require(len(outputs) == 1 and len(ws) == int(relay), "output/workspace count")
    factors = []
    for dims in (["m", "k"], ["k", "n"]):
        matches = [k for k in inputs if axes[k] == dims]
        require(len(matches) == 1, "matrix operands")
        factors.extend(matches)
    widths = {p[0]: p[5] for p in blocks["ports"]}
    require(all(widths[k] == spec["accBytes"] for k in ws), "accumulator width")
    types = blocks.get("types", {})
    require(types and all(name(k) and positive(v) and v in (1, 2, 4, 8) for k, v in types.items()), "types")
    projection = spec.get("projection", {})
    require(isinstance(projection.get("banks"), dict) and
            all(name(k) and v in roles for k, v in projection["banks"].items()), "projection banks")
    slots = spec.get("slots", [])
    units = {s["key"]: s["unit"] for s in slots}
    require(1 <= len(slots) <= 4 and len(units) == len(slots), "slot count")
    for slot in slots:
        require(name(slot["key"]) and slot.get("name") and slot.get("short") and
                slot["unit"] in ("AIC", "AIV") and
                slot.get("tone") in ("cyan", "violet", "slate", "mint", "gold", "rose"), "slot")

    strategies = blocks.get("strategies", {})
    versions = blocks["versions"]
    ids = {v["id"] for v in versions}
    require(len(ids) == len(versions) and all(name(i) for i in ids), "versions")
    routes = set()
    for version in versions:
        policy = version.get("policy", version["id"])
        rules = record["hostPolicies"].get(policy)
        require(version.get("name") and rules and isinstance(version.get("facts", {}), dict), "Host policy")
        routes.update(rule["id"] for rule in rules)
    require(routes == set(strategies), "strategy coverage")
    projected = set()
    for route, rule in strategies.items():
        card = rule.get("card", {})
        require(card.get("label") and positive(card.get("order")) and rule.get("summary") and
                rule.get("source"), "strategy card")
        run = next((run for run in record["runs"] if run["dispatch"]["selected"] == route), None)
        require(run and {b["id"] for b in run.get("tensors", record.get("tensors", []))} == set(roles),
                "matching element template")
        banks = {b["id"] for core in run["cores"] for b in core["banks"]}
        projected.update(banks)
        require(banks <= set(projection["banks"]), "projection bank references")
        if direct:
            require(run.get("mix") == spec["mix"] and positive(rule.get("stageNum")), "direct UB stages")
            require(sum(c["kind"] == "aiv" for c in run["cores"]) == int(spec["mix"][-1]), "AIV count")
            destinations = set()
            for step in run["steps"]:
                for event in step["events"]:
                    core = run["cores"][event["core"]]
                    via = event["via"]
                    if "fix" not in via:
                        continue
                    require(core["kind"] == "aic" and not {"gm", "l2", "mte2"}.intersection(via), "direct path")
                    for row in event["rows"]:
                        target = row.get("targetCore")
                        require(type(target) is int and 0 <= target < len(run["cores"]), "receiver")
                        receiver = run["cores"][target]
                        require(receiver["kind"] == "aiv" and any(b["id"] == row["to"].split(":")[0]
                                and b.get("space", "ub") == "ub" for b in receiver["banks"]), "UB destination")
                        require(len(row["read"]) == 1 and any(b["id"] == row["read"][0].split(":")[0]
                                and b.get("space") == "l0c" for b in core["banks"]), "L0C source")
                        destinations.add(target)
            require(len(destinations) == int(spec["mix"][-1]), "receiver coverage")
        require({b["id"] for b in run.get("tensors", record.get("tensors", [])) if b.get("output")} == outputs,
                "element output")
        buffers = rule.get("buffers", spec.get("buffers", []))
        require(isinstance(buffers, list) and (buffers or not cv or direct), "UB layout")
        keys = set()
        for key, axis, size, copies in buffers:
            require(key and key not in keys and axis in ("m", "n", "mn", "fixed") and
                    (size == "value" or positive(size)) and positive(copies), "UB buffer")
            keys.add(key)
        require(set(rule.get("scratch", [])) <= keys, "scratch reuse")
        direct_ops = []
        program = rule.get("program", spec.get("program", {}))
        stages = program.get("stages")
        require(isinstance(stages, list) and stages and all(isinstance(s, str) and s for s in stages), "stages")
        loaded, writes, syncs, engines, seen = set(), [], [], [], set()
        for section in ("enter", "kLoop", "handoff", "ubLoop", "leave"):
            body = program.get(section)
            vector = section in ("ubLoop", "leave")
            require(isinstance(body, list) and (cv or not vector or not body), section)
            for i, op in enumerate(body):
                actions = op.keys() & {"load", "compute", "write", "sync", "direct"}
                require(len(actions) == 1 and op.get("label") and op.get("engine"), "instruction")
                stage = op.get("stage")
                require(type(stage) is int and 0 <= stage < len(stages) and positive(op.get("ms", 1)), "stage")
                seen.add(stage)
                require(isinstance(op.get("lines"), list) and len(op["lines"]) == 2 and
                        all(isinstance(line, str) and line for line in op["lines"]), "formula")
                for line in [op["label"], *op["lines"]]:
                    require(set(re.findall(r"\{(.*?)\}", line)) <= {"buffer", "type", "activation", "scratch"},
                            "formula token")
                if section == "kLoop":
                    engines.append(op["engine"])
                if "direct" in op:
                    require(direct and section == "handoff" and op["engine"] == "FixPipe"
                            and units.get(op["direct"]) == "AIV" and len(op.get("use", [])) == 1
                            and units.get(op["use"][0]) == "AIC", "direct handoff")
                    direct_ops.append(op)
                elif "sync" in op:
                    require(op["engine"] == "CrossCoreSync", "sync engine")
                    syncs.append((section, op["sync"]))
                else:
                    unit = "AIV" if vector else "AIC"
                    require(all(units.get(k) == unit for k in [op.get("compute", op.get("slot")), *op.get("use", [])]),
                            "slot reference")
                if "compute" in op:
                    require(op["engine"] in (("Vector",) if vector else ("CUBE", "MTE1")), "compute engine")
                    if op["engine"] == "MTE1":
                        require(set(factors) <= loaded, "operand order")
                    if vector:
                        require(ws <= loaded, "workspace order")
                if "load" in op:
                    key = op["load"]
                    require(key in inputs | ws and op["engine"] == "MTE2", "load")
                    if key in factors or key in ws:
                        require(section == ("kLoop" if key in factors else "ubLoop"), "load section")
                    loaded.add(key)
                if "write" in op:
                    writes.append((section, op["write"], op["engine"]))
                commit = "write" in op and op["write"] in outputs
                require(op.get("commit", False) is commit and (not commit or i == len(body)-1), "commit")
        require(seen == set(range(len(stages))) and loaded == inputs | ws, "incomplete program")
        require("MTE1" in engines and "CUBE" in engines and engines.index("MTE1") < engines.index("CUBE"),
                "Cube pipeline")
        require(len(direct_ops) == int(direct), "direct instruction count")
        if direct:
            require(direct_ops[0]["use"][0] in {op["compute"] for op in program["kLoop"] if op["engine"] == "CUBE"}
                    and any(direct_ops[0]["direct"] in op.get("use", []) for op in program["ubLoop"]),
                    "direct operand order")
        expected = [("ubLoop", next(iter(outputs)), "MTE3")] if cv else [("handoff", next(iter(outputs)), "FixPipe")]
        if relay:
            expected.insert(0, ("handoff", next(iter(ws)), "FixPipe"))
        require(writes == expected and syncs == ([("handoff", "C→V"), ("leave", "V→C")] if cv else []),
                "write/sync order")
        if cv:
            require(any(op.get("engine") == "Vector" for op in program["ubLoop"]), "vector pipeline")
            require(program["handoff"][-1].get("sync") == "C→V" and program["leave"][-1].get("sync") == "V→C",
                    "slot release")

    require(projected == set(projection["banks"]), "unused projection bank")
    defaults = blocks["defaults"]
    require(isinstance(blocks["presets"], list), "presets")
    for index, preset in enumerate([{}, *blocks["presets"]]):
        require(set(preset) <= set(defaults) | {"case", "name", "route", "featured"}, "unknown preset field")
        p = {**defaults, **preset}
        require(all(positive(p.get(k)) and p[k] <= 1048576 for k in ("m", "n", "k", "baseM", "baseN", "baseK")),
                "dimensions")
        require(positive(p.get("cores")) and p["cores"] <= 128 and positive(p.get("ub")) and p["ub"] <= 1024,
                "resources")
        require(p.get("version") in ids and p.get("type") in types, "preset selection")
        require(not index or (preset.get("name") and preset.get("route") in routes), "preset route")
        version = next(v for v in versions if v["id"] == p["version"])
        facts = {**version.get("facts", {}), **p}
        def matches(check):
            def value(v):
                return facts[v[1:]] if isinstance(v, str) and v.startswith("$") else v
            a, b = value(check["left"]), value(check["right"])
            return {"==": lambda: a == b, "!=": lambda: a != b, "<": lambda: a < b,
                    ">": lambda: a > b, "<=": lambda: a <= b, ">=": lambda: a >= b,
                    "divisible": lambda: a % b == 0}[check["op"]]()
        choices = record["hostPolicies"][version.get("policy", p["version"])]
        selected = next((c["id"] for c in choices if all(map(matches, c.get("checks", [])))), None)
        require(selected and selected == preset.get("route", selected), "preset Host selection")
        m, n, k = (p[key] for key in ("baseM", "baseN", "baseK"))
        tasks = ((p["m"] + m - 1)//m) * ((p["n"] + n - 1)//n)
        require(max(p["m"]*p["n"], p["m"]*p["k"], p["k"]*p["n"],
                    min(tasks, p["cores"])*count*m*n) <= 2147483647, "tensor size")
        def width(v):
            return types[p["type"]] if v == "value" else v
        a, b = m*k*width(widths[factors[0]]), k*n*width(widths[factors[1]])
        bias = next((n*width(widths[k]) for k in inputs if axes[k] == ["n"]), 0) if direct else 0
        require(a <= spec["l0a"]*1024 and b <= spec["l0b"]*1024 and a+b+(bias+31)//32*32 <= spec["l1"]*1024
                and m*n*spec["accBytes"] <= spec["l0c"]*1024, "Cube capacity")
        stride = (n+15)//16*16
        if direct:
            ratio = int(spec["mix"][-1])
            remaining = p["ub"]*1024 - ((m+ratio-1)//ratio)*stride*spec["accBytes"]
            require(remaining > stride*spec["accBytes"] and
                    remaining >= strategies[selected]["stageNum"]*stride*spec["accBytes"], "direct UB capacity")
        dims = {"mn": stride, "n": stride, "m": 8, "fixed": 1}
        buffers = strategies[selected].get("buffers", spec.get("buffers", []))
        require(sum((dims[d]*width(size)+31)//32*32*copies for _, d, size, copies in buffers)
                <= p["ub"]*1024, "minimum UB capacity")


def validate_attention(blocks, roles, record, path):
    def require(ok, what):
        if not ok:
            raise SystemExit(f"Invalid attention {what} in {path}")

    spec = blocks.get("attention", {})
    require(spec.get("mix") == "1:2" and spec.get("source"), "CV configuration")
    for key in ("short", "kvTile", "vecBytes", "l1", "scoreLimit"):
        require(type(spec.get(key)) is int and spec[key] > 0, key)
    require(spec["short"] < spec["kvTile"] <= spec["vecBytes"] // 4, "tile sizes")
    expected = {"input": {"query", "key", "value"}, "workspace": {"score", "weight", "partial"},
                "output": {"out", "stats"}}
    for role, axes in expected.items():
        found = [item[4] for item in blocks["ports"] if item[2] == role]
        require(set(found) <= axes and axes - set(found) <= {"stats"}, role + " dimensions")
        require(all(found.count(axis) == 1 for axis in axes - {"stats"}), role + " multiplicity")
    require(blocks.get("types") == {"FP16": 2, "BF16": 2}, "types")
    strategies = blocks.get("strategies", {})
    versions = {v["id"]: v.get("policy", v["id"]) for v in blocks["versions"]}
    for policy in versions.values():
        rules = record.get("hostPolicies", {}).get(policy, [])
        require([strategies.get(c["id"], {}).get("split") for c in rules] == ["sweep", "rows", "heads"],
                "ordered Host policy")
        require(rules[0]["checks"][0]["right"] == spec["kvTile"], "KV threshold")
    for route, rule in strategies.items():
        idx = rule.get("example")
        require(type(idx) is int and 0 <= idx < len(record["runs"]) and rule.get("card", {}).get("label"),
                "projection " + route)
        run = record["runs"][idx]
        require(run.get("mix") == spec["mix"] and [c["kind"] for c in run["cores"]] == ["aic", "aiv", "aiv"],
                "core group")
        projected = run["dispatch"]["selected"]
        require(strategies[projected]["split"] == ("sweep" if rule["split"] == "sweep" else "rows"),
                "projection split")
        tensors = run.get("tensors", record.get("tensors", []))
        require({b["id"]: "output" if b.get("output") else b.get("role", "input") for b in tensors} == roles,
                "flow ports")
    limits = {"B": 65536, "N2": 1024, "G": 1024, "S1": 1048576, "S2": 1048576, "D": 512, "cores": 128}
    for item in [{}, *blocks["presets"]]:
        p = {**blocks["defaults"], **item}
        require(p["version"] in versions and p["type"] in blocks["types"], "version or type")
        require(all(type(p.get(k)) is int and 1 <= p[k] <= top for k, top in limits.items()), "shape")
        a, b, d = ((p[key] + 15) // 16 * 16 for key in ("S1", "S2", "D"))
        n = p["N2"] * p["G"]
        require(p["B"] * max(n*p["S1"], p["N2"]*p["S2"]) * p["D"] <= 2147483647, "tensor size")
        fits = (b <= spec["short"] and n*a*b <= spec["scoreLimit"] and
                n*2*max((a+b)*d+b, (a+d)*b) < spec["l1"])
        split = "sweep" if p["S2"] > spec["kvTile"] else "heads" if fits else "rows"
        if item:
            require(strategies.get(p.get("route"), {}).get("split") == split, "preset route")


def validate_linalg(blocks, roles, record, path):
    def require(ok, what):
        if not ok:
            raise SystemExit(f"Invalid linalg {what} in {path}")

    def positive(x, maximum=2147483647):
        return type(x) is int and 1 <= x <= maximum

    spec = blocks.get("linalg", {})
    defaults = blocks.get("defaults", {})
    tasks = "rhs" in defaults
    axes = {port[0]: port[4] for port in blocks["ports"]}
    expected = {"input": ["matrix", "vector", "rhs"], "output": ["result"]} if tasks else {
        "input": ["matrix"], "workspace": ["strip"], "output": ["matrix", "vector", "status"]}
    for role in ("input", "workspace", "output"):
        require(sorted(axes[k] for k in roles if roles[k] == role) == sorted(expected.get(role, [])), role)
    require(blocks.get("types") == {"FP32": 4} and defaults.get("type") == "FP32", "type")
    require(spec.get("source") and spec.get("slots"), "kernel declarations")
    slots = {}
    for slot in spec["slots"]:
        require(isinstance(slot, list) and len(slot) in (3, 4), "UB slot")
        name, size, tone = slot[:3]
        require(name and name not in slots and tone in ("cyan", "violet", "gold", "mint", "slate", "rose"), "UB label")
        condition = slot[3] if len(slot) == 4 else None
        require(condition in (None, "accumulate"), "UB condition")
        slots[name] = (size, condition)
    layout = [("vector", None)]*4 if tasks else [
        ("panel", None), ("panel", "accumulate"), ("strip", None), ("strip", None), ("scratch", None)]
    require(list(slots.values()) == layout, "UB layout")
    require(spec.get("enter") and spec.get("forward") and spec.get("leave"), "loop")
    require(bool(spec.get("reverse")) == tasks, "reverse sweep")
    writes, barriers = [], []
    for section in ("enter", "forward", "reverse", "leave"):
        for i, op in enumerate(spec.get(section, [])):
            kind = op.get("kind")
            require(kind in ("load", "compute", "sync", "write") and
                    all(op.get(k) for k in ("name", "code", "note")), "instruction")
            require(op.get("when") in (None, "transpose", "normal") if tasks else
                    op.get("when") in (None, "split", "accumulate"), "condition")
            require(op.get("who") in ((None,) if tasks else (None, "owner", "peers")), "participant")
            require(set(op.get("slots", [])) <= slots.keys(), "unknown UB slot")
            keys = op.get("ports", [])
            require(bool(keys) == (kind in ("load", "write")), "transfer ports")
            for key in keys:
                require(key in roles, "unknown port")
                if roles[key] == "workspace":
                    require(op.get("when") == "split" and section == "forward", "workspace access")
                    barriers.append(kind)
                else:
                    require(roles[key] == ("input" if kind == "load" else "output"), "transfer direction")
                    if kind == "write":
                        require(section == "leave" and i == len(spec[section])-1, "final write")
                        writes.append(key)
            if kind == "sync":
                require(section == "forward" and op.get("when") == "split", "barrier")
                barriers.append(kind)
    require(barriers == ([] if tasks else ["write", "sync", "load", "sync"]), "broadcast order")
    require(sorted(writes) == sorted(k for k in roles if roles[k] == "output"), "output coverage")
    versions = {v["id"]: v.get("policy", v["id"]) for v in blocks["versions"]}
    rules = record.get("hostPolicies", {})
    routes = blocks.get("strategies", {})
    for policy in versions.values():
        require(rules.get(policy), "policy")
        for rule in rules[policy]:
            route = routes.get(rule["id"], {})
            require(route.get("card", {}).get("text"), "route description")
            if "projection" in route:
                run = record.get("projections", {}).get(route["projection"])
            else:
                index = route.get("run")
                require(type(index) is int and 0 <= index < len(record["runs"]), "example")
                run = record["runs"][index]
            require(run and run["dispatch"]["selected"] == rule["id"], "projection")
    for case in [{}, *blocks["presets"]]:
        params = {**defaults, **case}
        n, batch, cores = (params.get(k) for k in ("order", "batch", "cores"))
        require(positive(n, 512) and positive(batch) and positive(cores, 128), "shape")
        require(params.get("version") in versions, "version")
        for key in ("forDet", "transpose", "sharedLu", "sharedRhs"):
            require(type(params.get(key, False)) is bool, "flag")
        if tasks:
            require(positive(params["rhs"]) and positive(batch * params["rhs"]), "task count")
            require(batch == 1 or not (params.get("sharedLu") and params.get("sharedRhs")), "broadcast")
        columns = n
        if not tasks and (n > 192 or n > 32 and batch < 4):
            groups = min(batch, max(1, cores // ((n+31)//32)))
            workers = min(cores // groups, (n+7)//8)
            columns = (n+workers-1)//workers
        pitch = (n+7)//8*8
        accumulate = not tasks and n > 192 and params.get("forDet", False)
        size = 4*pitch if tasks else ((1+accumulate)*columns+2)*pitch+144
        require(size*4 <= 192*1024, "UB budget")
        facts = dict(batch=batch, order=n, rhs=params.get("rhs", 1), split=columns < n,
                     accumulate=accumulate, transpose=params.get("transpose", False))
        def matches(check):
            def resolve(x):
                return facts[x[1:]] if isinstance(x, str) and x.startswith("$") else x
            a, b = resolve(check["left"]), resolve(check["right"])
            return {"==": a == b, "!=": a != b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b}[check["op"]]
        selected = next((rule["id"] for rule in rules[versions[params["version"]]]
                         if all(matches(check) for check in rule.get("checks", []))), None)
        require(selected and (not case or selected == case.get("route")), "preset dispatch")


def validate_segments(blocks, roles, record, path):
    def require(ok, what):
        if not ok:
            raise SystemExit(f"Invalid segmented {what} in {path}")

    spec = blocks.get("segment", {})
    for key in ("ub", "tileCap", "tileValues", "headTile", "alignChannels", "maxChannels"):
        require(type(spec.get(key)) is int and spec[key] > 0, key)
    outputs = {k for k, role in roles.items() if role == "output"}
    pointers = {k for k, role in roles.items() if role == "indices"}
    require(len(pointers) == 1 and "input" in roles.values(), "CSR ports")
    slots = spec.get("slots", [])
    keys = {s["key"] for s in slots}
    require(1 <= len(slots) <= 4 and len(keys) == len(slots)
            and slots[-1].get("result") and slots[-1]["key"] in outputs
            and sum(bool(s.get("result")) for s in slots) == 1, "slots")
    allocated = 0
    for slot in slots:
        require(slot.get("parts") and re.fullmatch("[a-zA-Z][a-zA-Z0-9_]{0,23}", slot["key"]), "slot key")
        for name, size in slot["parts"]:
            require(name and type(size) is int and size > 0, "buffer")
            allocated += size
    require(allocated <= spec["ub"] * 1024, "UB capacity")
    program = spec.get("program", {})
    passes = program.get("passes")
    stages = program.get("stages")
    require(isinstance(passes, list) and passes and stages, "passes or stages")
    enter, leave = program.get("enter"), program.get("leave")
    require(enter and leave and len(leave) == 1, "loop boundaries")
    for split in {s.get("split") for s in blocks["strategies"].values()}:
        require(split in ("segments", "heads"), "split")
        for resident in ([False, True] if split == "segments" else [False]):
            loaded = set()
            for i, body in enumerate([enter, *passes, leave]):
                require(isinstance(body, list) and body, "empty pass")
                edge = False
                for raw in body:
                    op = {**raw, **(raw.get("perHead", {}) if split == "heads" else {})}
                    actions = op.keys() & {"load", "compute", "write", "sync"}
                    require(len(actions) == 1 and "sync" not in actions, "instruction")
                    require(type(op.get("stage")) is int and 0 <= op["stage"] < len(stages), "stage")
                    require(op.get("when") in (None, "resident", "stream"), "condition")
                    require(not edge or op.get("eachEdge"), "edge loop order")
                    edge = bool(op.get("eachEdge"))
                    require(not edge or 0 < i <= len(passes), "edge scope")
                    require(set(op.get("use", [])) | set(op.get("fills", [])) <= keys, "slot reference")
                    for lines in [op.get("lines"), op.get("empty", {}).get("lines", op.get("lines"))]:
                        require(isinstance(lines, list) and len(lines) == 2, "formula lines")
                        for line in lines:
                            for token in re.findall(r"\{([^{}]+)\}", line):
                                require(token in roles or token in keys or
                                        token.partition(":")[2] in ("cyan", "violet", "slate", "mint", "gold", "rose"), "formula")
                    if i == len(passes) + 1:
                        targets = op.get("write", [])
                        require(isinstance(targets, list) and len(targets) == len(outputs)
                                and set(targets) == outputs and op.get("commit") is True
                                and not op.get("when"), "final output set")
                    else:
                        require("write" not in actions and not op.get("commit"), "early write")
                        if "load" in actions:
                            require(roles.get(op["load"]) == ("indices" if i == 0 else "input"), "load port")
                            if op.get("when") != ("stream" if resident else "resident"):
                                loaded.add(op["load"])
                        else:
                            require(op["compute"] in keys and op.get("unit") in ("scalar", "vector"), "compute slot")
            require(loaded == set(roles) - outputs, "incomplete inputs")
    for run in record["runs"]:
        require({b["id"] for b in run["tensors"] if b.get("output")} == outputs, "flow outputs")
        require(run["dispatch"]["selected"] in blocks["strategies"], "flow route")


def validate_simt(blocks, roles, record, path):
    def require(ok, reason):
        if not ok:
            raise SystemExit(f"Invalid SIMT {reason} in {path}")

    def positive(n):
        return type(n) is int and n > 0

    def text(value):
        return isinstance(value, str) and bool(value.strip())

    cfg = blocks.get("simt", {})
    require(record.get("arch") == "A5" and isinstance(cfg, dict), "platform")
    require(set(roles.values()) == {"indices", "input", "output"} and len(roles) == 3, "ports")
    require(all(len(port) == 4 for port in blocks["ports"]), "port width")
    require(blocks.get("types") == {"FP32": 4, "FP16": 2, "BF16": 2}, "types")
    for key in ("threads", "warp", "tileRows", "narrowRows", "tileCols", "slotBytes", "indexBytes"):
        require(positive(cfg.get(key)), key)
    require(cfg["threads"] % cfg["warp"] == 0 and cfg["tileRows"] >= cfg["narrowRows"], "geometry")
    buffers = cfg.get("buffers")
    require(isinstance(buffers, list) and buffers and all(text(v) for v in buffers)
            and len(set(buffers)) == len(buffers), "shared buffers")
    versions = {v["id"]: v for v in blocks["versions"]}
    require(len(versions) == len(blocks["versions"]) and all(text(k) and text(v.get("name"))
            and v.get("allowSelf") is True for k, v in versions.items()), "versions")
    strategies = blocks.get("strategies", {})
    require(len(strategies) == 2 and {s.get("split") for s in strategies.values()} == {"columns", "tile"}
            and len({s.get("key") for s in strategies.values()}) == len(strategies), "routes")
    policies = record.get("hostPolicies", {})
    for version in versions.values():
        rules = policies.get(version.get("policy", version["id"]), [])
        require(len(rules) == 2 and {r["id"] for r in rules} == set(strategies), "policy coverage")
        require(strategies[rules[0]["id"]]["split"] == "tile" and not rules[1].get("checks"), "fallback")
        for rule in rules:
            require(text(rule.get("method")) and text(rule.get("name")), "method")
        checks = rules[0].get("checks", [])
        require(len(checks) == 2 and all(text(c.get("label")) and positive(c.get("right")) for c in checks)
                and [(c["left"], c["op"]) for c in checks] == [("$n", "<="), ("$e", ">=")], "predicates")
    defaults = blocks.get("defaults", {})
    require(set(defaults) == {"n", "e", "c", "cores", "self", "rank", "type", "version"}, "defaults")
    covered = set()
    for case in [None, *blocks["presets"]]:
        if case is not None:
            require(text(case.get("name")) and case.keys() <= defaults.keys() | {"name", "route", "case"}, "preset")
        p = {**defaults, **(case or {})}
        require(all(positive(p[k]) for k in ("n", "e", "c", "cores", "rank")) and p["cores"] <= 128
                and max(p["n"], p["e"])*p["c"] <= 0xffffffff and p["version"] in versions
                and p["type"] in blocks["types"] and p["rank"] in (1, 2) and type(p["self"]) is bool, "parameters")
        rules = policies[versions[p["version"]].get("policy", p["version"])]
        a, b = rules[0]["checks"]
        route = rules[0 if p["n"] <= a["right"] and p["e"] >= b["right"] else 1]["id"]
        if case is not None:
            require(route == case["route"], "preset dispatch")
            covered.add(route)
    require(covered == set(strategies), "missing route preset")
    require(len(record.get("samples", [])) == 2 and len(record["runs"]) == len(strategies), "examples")
    tensors = {t["id"]: t for t in record["tensors"]}
    require(set(roles) <= tensors.keys() and [t["id"] for t in tensors.values() if t.get("output")] ==
            [k for k, role in roles.items() if role == "output"], "tensor mapping")
    for key, rule in strategies.items():
        i = rule.get("example")
        require(type(i) is int and 0 <= i < len(record["runs"]) and positive(rule.get("key"))
                and text(rule.get("source")), "strategy metadata")
        stages = rule.get("stages", [])
        require(stages and all(isinstance(s, list) and len(s) == 4 and all(text(x) for x in s)
                and s[1] in ("seed", "init", "load", "compute", "sync", "atomic", "write") for s in stages),
                "stages")
        run = record["runs"][i]
        require(len(run["windows"]) == 2, "sample count")
        for sample, window in enumerate(run["windows"]):
            trace = {**run, **window}
            meta, cores = trace["simt"], trace["cores"]
            require(meta["strategy"] == key and meta["key"] == rule["key"] and meta["includeSelf"] is (sample == 0)
                    and meta["threads"] == cfg["threads"] and meta["warp"] == cfg["warp"]
                    and text(meta["kernel"]) and text(meta["summary"]) and positive(meta["lanes"])
                    and meta["lanes"] <= 8 and 1 <= len(cores) <= 3, "example launch")
            for core in cores:
                require(core["kind"] == "aiv-simt" and core["banks"] and
                        all(b["space"] == "ub" or b["space"] == "reg" and b["size"] == meta["lanes"]
                            for b in core["banks"]), "register banks")
                require(any(b["space"] == "ub" for b in core["banks"]) == (rule["split"] == "tile"), "UB")
            require(1 <= len(trace["steps"]) <= 24 and sum(bool(s.get("barrier")) for s in trace["steps"])
                    == sum(s[1] == "sync" for s in stages), "synchronization")
            for step in trace["steps"]:
                require(text(step["phase"]) and positive(step["ms"]) and step["ms"] <= 60000, "step")
                lanes = step["lanes"]
                require(not lanes or len(lanes) == len(cores) and all(len(row) == meta["lanes"] and
                        all(text(l["text"]) and type(l["masked"]) is bool for l in row) for row in lanes), "mask")
                for core, row in zip(cores, lanes):
                    size = sum(b["size"] for b in core["banks"] if b["space"] == "ub")
                    for lane in row:
                        if "slot" in lane:
                            require(type(lane["slot"]) is int and 0 <= lane["slot"] < size, "shared slot")
                for event in step["events"]:
                    require(type(event["core"]) is int and 0 <= event["core"] < len(cores)
                            and event["via"] and set(event["via"]) <= {"gm", "l2", "lsu", "reg", "ub"}
                            and event["rows"] and 0 <= event["time"][0] < event["time"][1] <= 100, "event")
                    banks = {**tensors, **{b["id"]: b for b in cores[event["core"]]["banks"]}}
                    for row in event["rows"]:
                        for ref in [row["to"], *row["read"], *row["controls"]]:
                            bank, _, index = ref.partition(":")
                            require(bank in banks and index.isdecimal() and int(index) <
                                    banks[bank].get("size", len(banks[bank].get("values", []))), "address")
    if record.get("mathTemplate") == "scatter-simt":
        require(set(tensors) == {"src", "self", "index", "out"} and tensors["self"]["values"] == tensors["out"]["values"]
                and tensors["src"]["shape"] == tensors["index"]["shape"]
                and tensors["self"]["shape"] == tensors["out"]["shape"]
                and tensors["src"]["shape"][1] == tensors["out"]["shape"][1], "amax tensor shapes")
        require(all(run["simt"]["kernel"] == rule["method"] and run["simt"]["strategy"] == rule["id"]
                    for rule in policies["amax"] for run in [record["runs"][strategies[rule["id"]]["example"]]]),
                "kernel dispatch")
        require(cfg == dict(threads=256, warp=64, tileRows=512, narrowRows=64, tileCols=8,
                            buffers=["best", "firstZero", "firstNan"], slotBytes=4, indexBytes=8)
                and [s["right"] for s in policies["amax"][0]["checks"]] == [512, 256]
                and strategies["direct"]["key"] == 4000000 and strategies["tile"]["key"] == 4000001
                and [s[1] for s in strategies["tile"]["stages"]] ==
                ["init", "sync", "load", "atomic", "sync", "write", "sync"]
                and [s[1] for s in strategies["direct"]["stages"]] == ["seed", "load", "compute", "write"],
                "arch35 amax contract")


def validate_snippets(operator, bundle, routes):
    def require(ok, reason):
        if not ok:
            raise SystemExit(f"Invalid source snippets for {operator}: {reason}")

    stages = {
        "host": {"host"}, "init": {"init", "seed"},
        "load": {"load", "index", "mte1", "encode"},
        "cube": {"mmad", "qk", "pv"},
        "compute": {"compute", "vector", "scalar", "direct", "atomic", "encode", "softmax",
                    "dequant", "gelu", "pivot", "eliminate", "solve", "check", "multiplier",
                    "permute", "reverse", "accumulate", "max", "sum", "exp", "cast", "refresh"},
        "sync": {"barrier", "handoff", "fix"}, "write": {"write", "decode"},
    }
    require(isinstance(bundle, dict) and bundle.keys() == {"snippets"} and
            isinstance(bundle["snippets"], list) and bundle["snippets"], "expected snippets")
    ids = set()
    coverage = {route: set() for route in routes}
    for snippet in bundle["snippets"]:
        keys = {"id", "file", "title", "startLine", "lines", "marks"}
        require(isinstance(snippet, dict) and keys <= snippet.keys() <= keys | {"routes"}, "fields")
        key, file, title = (snippet[k] for k in ("id", "file", "title"))
        require(isinstance(key, str) and re.fullmatch(r"[a-zA-Z][\w-]{0,47}", key) and key not in ids, "id")
        ids.add(key)
        require(isinstance(file, str) and re.fullmatch(r"(?:[\w-]+/)+[\w.-]+\.(?:cpp|h|hpp|cc)", file), key)
        require(isinstance(title, str) and 1 <= len(title.strip()) <= 24, key)
        start, lines, marks = (snippet[k] for k in ("startLine", "lines", "marks"))
        require(type(start) is int and start >= 1 and isinstance(lines, list) and 1 <= len(lines) <= 48
                and all(isinstance(line, str) and not re.search(r"[\r\n\0]", line) for line in lines)
                and any(line.strip() for line in lines), f"{key} lines")
        applicable = snippet.get("routes", list(routes))
        require(isinstance(applicable, list) and applicable and
                all(isinstance(r, str) and r in routes for r in applicable) and
                len(set(applicable)) == len(applicable), f"{key} routes")
        require(isinstance(marks, list) and marks, f"{key} marks")
        for mark in marks:
            fields = {"lines", "stage", "substage"}
            require(isinstance(mark, dict) and fields <= mark.keys() <= fields | {"match"}, f"{key} mark")
            offsets, stage, sub = (mark[k] for k in ("lines", "stage", "substage"))
            require(isinstance(stage, str) and isinstance(sub, str) and sub in stages.get(stage, ()), f"{key} stage")
            require(isinstance(offsets, list) and offsets and
                    all(type(i) is int and 0 <= i < len(lines) and lines[i].strip() for i in offsets)
                    and len(set(offsets)) == len(offsets), f"{key} offsets")
            match = mark.get("match")
            if "match" in mark:
                require(isinstance(match, str) and 0 < len(match) <= 160 and
                        all(part.strip() for part in match.split("|")), f"{key} match")
            for route in applicable:
                coverage[route].add(stage)
    for route, selected in coverage.items():
        require({"host", "compute", "write"} <= selected, f"incomplete route {route}")


catalog = json.loads((source / "data/catalog.json").read_text())
repos = catalog.get("repos", [])
if not isinstance(repos, list):
    raise SystemExit("Expected a list of repositories")
for repo in repos:
    if (not isinstance(repo, dict) or not isinstance(repo.get("name"), str) or not repo["name"].strip()
            or not repo.keys() <= {"name", "badge"}
            or "badge" in repo and (not isinstance(repo["badge"], str) or not repo["badge"].strip())):
        raise SystemExit("Invalid repository in catalog")
if len(repos) != len({repo["name"] for repo in repos}):
    raise SystemExit("Duplicate repository in catalog")
entries = catalog.get("records")
if not isinstance(entries, list) or not entries or len(entries) != len({e["file"] for e in entries}):
    raise SystemExit("Expected a non-empty catalog of distinct files")
if "default" in catalog and catalog["default"] not in {Path(e["file"]).stem for e in entries}:
    raise SystemExit("Unknown default operator in catalog")
snippets = json.loads((source / "data/source-snippets.json").read_text())
if not isinstance(snippets, dict) or set(snippets) != {Path(e["file"]).stem for e in entries}:
    raise SystemExit("Source coverage must match the operator catalog")
for entry in entries:
    filename = entry["file"]
    if (not entry.keys() <= {"name", "file", "blocks", "repo", "arch"}
            or entry.get("repo") not in {repo["name"] for repo in repos}
            or entry.get("arch") not in ("A2", "A5") or not isinstance(entry.get("name"), str)
            or not entry["name"].strip()):
        raise SystemExit(f"Missing menu information for {filename}")
    path = Path("data", filename)
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*\.json", filename) or path not in items:
        raise SystemExit("Invalid record path in catalog")
    record = json.loads((source / path).read_text())
    if (record.get("schema") != "ascendc-flow/1" or not record.get("runs")
            or record.get("name") != entry["name"] or record.get("arch", entry["arch"]) != entry["arch"]):
        raise SystemExit(f"Invalid record {path}")
    routes = {rule["id"] for rules in record.get("hostPolicies", {}).values() for rule in rules}
    validate_snippets(path.stem, snippets[path.stem], routes)
    validate_shapes(record, path)
    print("Validated:", record["name"], "runs:", len(record["runs"]))
    if "blocks" in entry:
        filename = entry["blocks"]
        path = Path("data", filename)
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*\.blocks\.json", filename) or path not in items:
            raise SystemExit("Invalid block descriptor path in catalog")
        blocks = json.loads((source / path).read_text())
        policies = record.get("hostPolicies", {})
        if (blocks.get("schema") != "ascendc-blocks/1" or not blocks.get("versions")
                or not blocks.get("ports") or not blocks.get("presets")
                or blocks.get("axis") not in ("indexed", "linear", "segmented", "matmul", "linalg", "attention", "simt")
                or blocks.get("defaultPreset", 0) not in range(len(blocks["presets"]))):
            raise SystemExit(f"Invalid block descriptor {path}")
        roles = validate_ports(blocks, path)
        if blocks["axis"] == "segmented":
            validate_segments(blocks, roles, record, path)
        if blocks["axis"] == "matmul":
            validate_matmul(blocks, roles, record, path)
        cases = [entry.get("case", i) for i, entry in enumerate(blocks["presets"], 1)]
        if any(type(case) is not int or case < 1 for case in cases) or len(set(cases)) != len(cases):
            raise SystemExit(f"Invalid or duplicate preset case number in {path}")
        if blocks["axis"] == "simt":
            validate_simt(blocks, roles, record, path)
            continue
        if blocks["axis"] == "attention":
            validate_attention(blocks, roles, record, path)
            continue
        if blocks["axis"] == "linalg":
            validate_linalg(blocks, roles, record, path)
            continue
        if blocks["axis"] == "matmul":
            continue
        for version in blocks["versions"]:
            rules = policies.get(version["id"])
            if not rules or any(rule["id"] not in blocks["strategies"] for rule in rules):
                raise SystemExit(f"Incomplete matching Host policies for {path}")
            for rule in rules:
                if blocks["axis"] == "segmented":
                    continue
                spec = blocks["strategies"][rule["id"]]
                base = blocks["strategies"].get(spec.get("reuse"), {})
                program = spec.get("program", base.get("program", {}))
                commits = []
                for section in ("before", "enter", "tile", "matches", "leave", "after", "finish"):
                    body = program.get(section, [])
                    for i, op in enumerate(body):
                        if len(op.keys() & {"load", "compute", "write", "sync"}) != 1:
                            raise SystemExit(f"Invalid {section} instruction in {path}")
                        if op.get("commit"):
                            if "write" not in op or i != len(body) - 1:
                                raise SystemExit(f"Invalid commit in {path}")
                            targets = op["write"] if isinstance(op["write"], list) else [op["write"]]
                            if (not targets or len(set(targets)) != len(targets)
                                    or any(roles.get(k) != "output" for k in targets)):
                                raise SystemExit(f"Invalid output commit in {path}")
                            commits.append(section)
                if not program.get("tile") or commits not in (["tile"], ["leave"], ["finish"]):
                    raise SystemExit(f"Missing loop or ambiguous writeback in {path}")
os.umask(0o022)
stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
release = releases / stamp
release.mkdir(parents=True)
for rel in items:
    dest = release / rel
    dest.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(source / rel, dest)
    dest.chmod(0o644)
candidate = parent / (".foolish-ascendc-" + stamp)
candidate.symlink_to(release, target_is_directory=True)
os.replace(candidate, public)
print("Active:",release,"files:",len(items))
