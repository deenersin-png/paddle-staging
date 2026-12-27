import json,sys,re,collections,os
from pathlib import Path
R=Path(os.environ.get('SITE', '.'))/'data'
files={}; links={}
def link(slug,day,run):
    if slug not in links:
        import csv
        links[slug]={ (r['day'].lower(),r['runno']):(r['moblink'] or r['pclink']) for r in csv.DictReader(open(R/slug/'pdfs.csv')) }
    return links[slug].get((day,run))
res=collections.Counter(); bad=[]
for l in open(sys.argv[1]):
    j=json.loads(l)
    if j.get('err'): res['err']+=1; bad.append((j['depot'],j['day'],j['run'],j['err'])); continue
    lk=link(j['slug'],j['day'],j['run']) or ''
    m=re.match(r'https://www4\.septa\.org/picking/pdf/([\w/-]+?)(?:\.pdf)?#page=(\d+)',lk)
    if not m: res['no pdf']+=1; continue
    f=R/'paddle-pdfs'/(m.group(1)+'-trips.json')
    if f not in files: files[f]=json.load(open(f)) if f.exists() else {}
    vers=files[f].get(m.group(2))
    if not vers: res['no pdf']+=1; continue
    want=[(p['a']%720) for p in j['pieces']]
    ver=next((v for v in vers if len(v['pieces'])==len(want) and all(x[2]==w for x,w in zip(v['pieces'],want))),vers[0])
    rows=[]; opt=[]; last={}
    for sec in ver['secs']:
        fs=[p['a'] for p in j['pieces'] if p['block']==str(sec['b'])]
        if not fs: continue
        prev=max(min(fs)-90, last.get(str(sec['b']), -10**9)-30); first=None   # never before the block's previous grid
        for row in sec['rows']:
            seq=list(reversed(row['t'])) if row['d'] else row['t']; tm=[]
            for c,v,mk in seq:
                u=v
                while u<prev: u+=720
                prev=u; tm.append(u)
            if first is None and tm: first=tm[0]
            if tm and not row.get('o'): rows.append((str(sec['b']),tm[0]))
            elif tm: opt.append((str(sec['b']),tm[0]))   # the trip a street relief boards mid-way
        if first is not None: last[str(sec['b'])]=first
    probs=[]
    for p in j['pieces']:
        exp=[s for b,s in rows if b==p['block'] and p['a']-5<=s<p['b']]
        got=[t[0] for t in p['trips']]
        miss=[s for s in exp if not any(abs(g-s)<=3 for g in got)]
        extra=[g for g in got if not any(abs(g-s)<=3 for s in exp) and not any(b==p['block'] and abs(g-s)<=3 and p['a']-5<=s<p['a'] for b,s in opt)]
        if miss: probs.append('missing %s'%miss)
        if extra: probs.append('extra %s'%extra)
    if probs: res['differ']+=1; bad.append((j['depot'],j['day'],j['run'],'; '.join(probs)))
    else: res['match']+=1
    res['septa-added trips']+=sum(t[1] for p in j['pieces'] for t in p['trips'])
print(dict(res))
json.dump(bad,open(sys.argv[1]+'.bad.json','w'))
json.dump(dict(res),open(sys.argv[1]+'.counts.json','w'))
for b in bad[:25]: print(b)
