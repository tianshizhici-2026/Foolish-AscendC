"""Regenerate approved excerpts for a registered adapter from local, pinned source."""
import hashlib
import json
import re
import sys
from pathlib import Path

repo = Path(__file__).resolve().parent.parent
if len(sys.argv) != 2 or not re.fullmatch(r"[a-z][a-z0-9-]*", sys.argv[1]):
    raise SystemExit("Usage: python3 ops/evidence.py <operator-id>")
operator = sys.argv[1]
manifest = json.loads((repo / "ops/manifests" / (operator + ".json")).read_text())
if manifest["operator"] != operator:
    raise SystemExit("Unexpected manifest ID")
dest = repo / "web/operators" / operator / "lines.js"
sources = (repo / "data" / manifest["source"]).resolve()
if repo / "data" not in sources.parents or not dest.parent.is_dir():
    raise SystemExit("Unknown source root or operator directory")
evidence = {}
for entry in manifest["files"]:
    filename = entry["path"]
    file = (sources / filename).resolve()
    if sources not in file.parents or file.stat().st_size > 1024 * 1024:
        raise SystemExit(f"Unexpected source file {filename}")
    data = file.read_bytes()
    if hashlib.sha256(data).hexdigest() != entry["sha256"]:
        raise SystemExit(f"Review line ranges for the changed file: {filename}")
    lines = data.decode("utf-8").splitlines()
    for key, (start, end) in entry["spans"].items():
        if key in evidence or not 1 <= start <= end <= len(lines) or end-start >= 60:
            raise SystemExit(f"Invalid source range: {filename} {key}")
        evidence[key] = dict(file=filename, start=start, lines=lines[start-1:end])
dest.write_text("// Source excerpts selected in ops/evidence.py\nexport const excerpts = " +
                json.dumps(evidence, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
print(f"{len(evidence)} excerpts, {dest.stat().st_size} bytes")
