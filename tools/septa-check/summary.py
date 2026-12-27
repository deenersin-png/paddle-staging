#!/usr/bin/env python3
"""The weekly check's result (run.sh): checks/septa-check.json and .md.

status: "ok" (nothing new), "new" (runs that newly differ from SEPTA's
paddle), "failed" (the check could not run properly - never read as ok).
Known differences are in checks/septa-known.json.
  python3 -I summary.py <work dir> <repo dir>
"""
import datetime, json, os, sys
WORK, REPO = sys.argv[1], sys.argv[2]
known = json.load(open(os.path.join(REPO, 'checks', 'septa-known.json')))
out = {'date': datetime.date.today().isoformat(), 'status': 'ok', 'problems': [], 'new': [], 'fixed': []}
try:
    season = json.load(open(os.path.join(WORK, 'season.json')))
    jobs = json.load(open(os.path.join(WORK, 'jobs.json')))
    out['pick'] = season['label']; out['runs'] = len(jobs)
    pr = json.load(open(os.path.join(WORK, 'page-all-report.json')))
    mb = json.load(open(os.path.join(WORK, 'myrun-all.jsonl.bad.json')))
    mres = json.load(open(os.path.join(WORK, 'myrun-all.jsonl.counts.json')))
    out['paddle'] = pr['counts']; out['myrun'] = mres
    if len(pr.get('nocmp', [])) > 20: out['problems'].append('%d runs could not be compared on the printed paddle' % len(pr['nocmp']))
    if len(jobs) < 500: out['problems'].append('only %d runs found for the pick' % len(jobs))
    if mres.get('err', 0) > 20: out['problems'].append('%d runs did not load in My Run' % mres['err'])
    pd = {k: ds for k, ds in pr['diffs']}
    md = {'%s %s run %s' % (a, b, c): msg for a, b, c, msg in mb if msg}
    for k in sorted(pd):
        if k not in known['paddle']: out['new'].append({'where': 'printed paddle', 'run': k, 'what': '; '.join(pd[k])[:400]})
    for k in sorted(md):
        if k not in known['myrun']: out['new'].append({'where': 'My Run', 'run': k, 'what': md[k][:400]})
    checked = {'%s %s run %s' % (j['depot'], j['day'], j['run']) for j in jobs}
    out['fixed'] = [k for k in known['paddle'] if k in checked and k not in pd] + [k for k in known['myrun'] if k in checked and k not in md]
except Exception as e:
    out['problems'].append('check did not finish: %s' % e)
if out['problems']: out['status'] = 'failed'
elif out['new']: out['status'] = 'new'
if not out['problems']:
    # Keep My Run's "doesn't match SEPTA's paddle" note (data/my-run-differs.json) in step.
    try:
        suf = '-' + season['manifest'][len('manifest-'):-len('.json')]
        dp = os.path.join(REPO, 'data', 'my-run-differs.json')
        d = json.load(open(dp)) if os.path.exists(dp) else {'note': "Runs whose My Run trips differ from SEPTA's paddle PDF. Key: <depot folder in data/>|<weekday, saturday or sunday>|<run>. home.html shows these runs a stronger note."}
        d['checked'] = out['date']
        d['runs'] = sorted('%s%s|%s|%s' % (a, suf, b, c) for a, b, c, msg in mb if msg)
        json.dump(d, open(dp, 'w'), indent=2); open(dp, 'a').write('\n')
    except Exception as e:
        print('my-run-differs not updated:', e)
os.makedirs(os.path.join(REPO, 'checks'), exist_ok=True)
json.dump(out, open(os.path.join(REPO, 'checks', 'septa-check.json'), 'w'), indent=1)
L = ['# Weekly check against SEPTA\'s paddles: %s' % out['date'], '', 'Status: **%s**' % out['status']]
if out.get('pick'): L.append('Pick: %s, %s runs' % (out['pick'], out.get('runs')))
L += ['- ' + p for p in out['problems']]
if out['new']: L += ['', '## Newly different', ''] + ['- %s, %s: %s' % (n['where'], n['run'], n['what']) for n in out['new']]
if out['fixed']: L += ['', '## Known differences that now match', ''] + ['- ' + f for f in out['fixed']]
open(os.path.join(REPO, 'checks', 'septa-check.md'), 'w').write('\n'.join(L) + '\n')
print(out['status'], len(out['new']), out['problems'])
