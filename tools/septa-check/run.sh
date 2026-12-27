#!/usr/bin/env bash
# The weekly check (.github/workflows/septa-check.yml): the LIVE app's printed
# paddle and My Run trips against SEPTA's own paddle PDFs, every run of the
# current pick. Plain scripts, no Claude. Result: checks/septa-check.json/.md.
#   tools/septa-check/run.sh <live site checkout> <this repo>
set -u
SITE=$(cd "$1" && pwd); REPO=$(cd "$2" && pwd); HERE=$(cd "$(dirname "$0")" && pwd)
export WORK=${WORK:-/tmp/septa-check} PORT=${PORT:-8765} SITE
mkdir -p "$WORK"; rm -f "$WORK"/page-all* "$WORK"/myrun-all*
python3 -I "$HERE/jobs.py" "$SITE" "$WORK"
(cd "$SITE" && python3 -m http.server "$PORT" >/dev/null 2>&1 &) ; sleep 2
cd "$HERE"
# The browser can drop pages on a long run: render what is missing again (twice at most).
for i in 1 2 3; do
  timeout 3000 node render-paddle.js "" all || true
  python3 - "$WORK/page-all.jsonl" <<'PY'
import sys
p = sys.argv[1]
try: L = [l for l in open(p) if l.strip()]
except FileNotFoundError: L = []
ok = [l for l in L if 'Target page, context or browser' not in l and '"err": "harness' not in l and '"err":"harness' not in l]
open(p, 'w').writelines(ok); print('rendered', len(ok), 'dropped', len(L) - len(ok))
PY
done
python3 -I compare-paddle.py "$WORK/page-all.jsonl" | tail -1
timeout 1200 node render-myrun.js "" all || true
python3 -I compare-myrun.py "$WORK/myrun-all.jsonl" | head -1
python3 -I summary.py "$WORK" "$REPO"
