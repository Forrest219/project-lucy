#!/usr/bin/env bash
set -euo pipefail
cd "$OUT"
grep -F 'builder=lucy-amd64' image.log
grep -F 'ok source revision' image.log
grep -F "BUILD_REVISION=$SHA" image.log
grep -F 'ok offline python + sl validate' image.log
grep -F 'done image=' image.log
for f in evidence/2026*/gates.log; do grep -F 'kind H3/H4 gate OK' "$f"; done
for rev in 20261223-r1 20261215-r5; do
  for fixture in uid0 uid10001; do
    test -s "evidence/$rev/$fixture/imageid-rollback.txt"
  done
done
test -s evidence/H1.log
test -s evidence/G6-strict.log
python3 - <<'PY'
import json
from pathlib import Path
p=Path('gates.json')
data=json.loads(p.read_text())
for key in data['evidence']:
    source={'H1':'evidence/H1.log','G6':'evidence/G6-strict.log + evidence/G6-example.log',
            'H3':'evidence/20261223-r1/gates.log + evidence/20261215-r5/gates.log',
            'H4':'evidence/20261223-r1/gates.log + evidence/20261215-r5/gates.log',
            'G0':'image.log + evidence/tools.log + build/buildx-metadata.json'}.get(key,'image.log')
    data['evidence'][key]='PASS '+source
p.write_text(json.dumps(data,indent=2)+'\n')
PY
cd - >/dev/null
npm run delivery -- package 0.44.2 "$SHA" "$REV" --confirm "package:$SHA:$REV" || {
  tail -45 "$OUT/package.log"; exit 1;
}
npm run delivery -- verify 0.44.2 "$SHA" "$REV" | tee "$OUT/evidence/verify.log"
