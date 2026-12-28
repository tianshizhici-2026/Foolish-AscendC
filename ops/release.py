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
    "index.html", "mark.svg", "styles/base.css", "styles/diagram.css",
    "data/catalog.json", "app/main.js", "app/architecture.js", "app/chip.js", "app/diagram.js",
    "app/controls.js", "app/copy.js", "app/library.js", "app/motion.js", "app/provenance.js", "app/svg.js",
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
    "app/blocks/loop.js", "app/blocks/ub-art.js",
    "app/blocks/ub-view.js", "app/blocks/operands.js", "styles/loop.css",
    "app/blocks/reading.js", "app/blocks/inspection.js", "app/blocks/inspector-view.js",
    "styles/reading.css", "styles/workbench.css",
    "app/blocks/segmented.js", "app/blocks/segment-clock.js", "app/blocks/softmax.js",
    "data/segment-softmax-aggregate.json", "data/segment-softmax-aggregate.blocks.json",
)
if not all(Path(f) in items for f in required):
    raise SystemExit("Required assets are missing")
def validate_ports(blocks, path):
    ports = blocks["ports"]
    if not isinstance(ports, list) or not 1 <= len(ports) <= 8:
        raise SystemExit(f"Expected 1–8 GM ports in {path}")
    roles = {}
    for port in ports:
        if not isinstance(port, list) or len(port) not in (4, 5):
            raise SystemExit(f"Invalid port in {path}")
        key, name, role, tone = port[:4]
        if (not re.fullmatch("[a-zA-Z][a-zA-Z0-9_]{0,23}", key) or key in roles
                or not isinstance(name, str) or not 1 <= len(name) <= 18
                or role not in ("input", "indices", "output")
                or tone not in ("cyan", "violet", "slate", "mint", "gold", "rose")):
            raise SystemExit(f"Invalid or duplicate GM port {key} in {path}")
        roles[key] = role
        if blocks["axis"] == "segmented":
            axes = {"indices": [["ptr"]], "input": [["e", "h"], ["e", "h", "c"]],
                    "output": [["n", "h"], ["n", "h", "c"]]}
            if len(port) != 5 or port[4] not in axes[role]:
                raise SystemExit(f"Invalid CSR dimensions on {key} in {path}")
    if "output" not in roles.values():
        raise SystemExit(f"Missing output in {path}")
    return roles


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


entries = json.loads((source / "data/catalog.json").read_text()).get("records")
if not isinstance(entries, list) or not entries or len(entries) != len({e["file"] for e in entries}):
    raise SystemExit("Expected a non-empty catalog of distinct files")
for entry in entries:
    filename = entry["file"]
    path = Path("data", filename)
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*\.json", filename) or path not in items:
        raise SystemExit("Invalid record path in catalog")
    record = json.loads((source / path).read_text())
    if (record.get("schema") != "ascendc-flow/1" or not record.get("runs")
            or record.get("name") != entry["name"]):
        raise SystemExit(f"Invalid record {path}")
    if "blocks" in entry:
        filename = entry["blocks"]
        path = Path("data", filename)
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*\.blocks\.json", filename) or path not in items:
            raise SystemExit("Invalid block descriptor path in catalog")
        blocks = json.loads((source / path).read_text())
        policies = record.get("hostPolicies", {})
        if (blocks.get("schema") != "ascendc-blocks/1" or not blocks.get("versions")
                or not blocks.get("ports") or not blocks.get("presets")
                or blocks.get("axis") not in ("indexed", "linear", "segmented")
                or blocks.get("defaultPreset", 0) not in range(len(blocks["presets"]))):
            raise SystemExit(f"Invalid block descriptor {path}")
        roles = validate_ports(blocks, path)
        if blocks["axis"] == "segmented":
            validate_segments(blocks, roles, record, path)
        cases = [entry.get("case", i) for i, entry in enumerate(blocks["presets"], 1)]
        if any(type(case) is not int or case < 1 for case in cases) or len(set(cases)) != len(cases):
            raise SystemExit(f"Invalid or duplicate preset case number in {path}")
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
