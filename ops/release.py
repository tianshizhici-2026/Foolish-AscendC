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
    "app/controls.js", "app/library.js", "app/motion.js", "app/provenance.js", "app/svg.js",
    "app/execution.js", "app/inactive.js", "app/layout.js", "app/view.js", "app/grid.js",
    "app/dispatch.js", "app/host.js", "styles/host.css",
    "app/operations.js", "app/operation-ui.js", "styles/operations.css",
    "styles/blocks.css", "app/explorer.js", "app/blocks/session.js",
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
)
if not all(Path(f) in items for f in required):
    raise SystemExit("Required assets are missing")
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
                or blocks.get("axis") not in ("indexed", "linear")
                or blocks.get("defaultPreset", 0) not in range(len(blocks["presets"]))):
            raise SystemExit(f"Invalid block descriptor {path}")
        cases = [entry.get("case", i) for i, entry in enumerate(blocks["presets"], 1)]
        if any(type(case) is not int or case < 1 for case in cases) or len(set(cases)) != len(cases):
            raise SystemExit(f"Invalid or duplicate preset case number in {path}")
        for version in blocks["versions"]:
            rules = policies.get(version["id"])
            if not rules or any(rule["id"] not in blocks["strategies"] for rule in rules):
                raise SystemExit(f"Incomplete matching Host policies for {path}")
            for rule in rules:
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
