#!/usr/bin/env bash
set -euo pipefail
cd "$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-../OrderKing-Cleaning-Plan-Manager-Source.zip}"
OUT="$out" python3 - <<'PY'
from pathlib import Path
import os, zipfile, tempfile
root=Path.cwd()
out=Path(os.environ["OUT"]).resolve()
out.parent.mkdir(parents=True,exist_ok=True)
required=['README.md','backend/package.json','mobile/package.json','dashboard/package.json','backend/README.md','mobile/README.md','dashboard/README.md']
for item in required:
    if not (root/item).is_file(): raise SystemExit(f"Missing {item}")
blacklist={'.git','.pi','node_modules','dist','web-build','coverage','.expo','playwright-report','test-results','.DS_Store','__pycache__','recordings'}
files=[]
for p in root.rglob('*'):
    rel=p.relative_to(root)
    if p==out or p.is_symlink() or not p.is_file(): continue
    if any(x in blacklist or x.startswith(('dist-', 'dist.', 'dist_', '.expo-')) for x in rel.parts): continue
    if any((x=='.env' or x.startswith('.env.')) and x!='.env.example' for x in rel.parts): continue
    if p.name.endswith('.rendered.sql') or 'seed-private' in p.name or p.suffix in {'.pem','.key','.log','.pdf','.webm','.mp4'}: continue
    files.append((p,rel))
with tempfile.NamedTemporaryFile(dir=out.parent,prefix='.cleaning-plan-',suffix='.zip',delete=False) as f:
    tmp=Path(f.name)
try:
    with zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED) as z:
        for p,rel in sorted(files): z.write(p, 'cleaning-plan-manager/'+rel.as_posix())
    with zipfile.ZipFile(tmp) as z:
        if z.testzip(): raise SystemExit('Archive verification failed')
    tmp.replace(out)
    print(f'{out} ({len(files)} files)')
finally:
    tmp.unlink(missing_ok=True)
PY
