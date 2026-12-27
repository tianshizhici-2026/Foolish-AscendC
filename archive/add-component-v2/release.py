"""Publish only static files through the existing Nginx route. No build, reload, or deletion."""
import datetime
import os
from pathlib import Path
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
    "app/main.js", "app/add.js", "app/tiling.js", "app/architecture.js", "app/diagram.js",
    "app/execution.js", "app/inactive.js", "app/layout.js", "app/view.js",
)
if not all(Path(f) in items for f in required):
    raise SystemExit("Required assets are missing")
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
