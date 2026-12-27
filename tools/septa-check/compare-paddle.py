import json, re, subprocess, os, sys, collections
ROOT=os.environ.get('SITE', '.').rstrip('/')+'/'
pages_cache={}
def pdf_pages(path):
    if path not in pages_cache:
        t=subprocess.run(['pdftotext','-layout',path,'-'],capture_output=True,text=True).stdout
        pages_cache[path]=t.split('\f')
    return pages_cache[path]
idx_cache={}
def run_index(path):
    if path not in idx_cache: idx_cache[path]=json.load(open(path))
    return idx_cache[path]

ROW=re.compile(r'^\s*(\d{3,5})\s+(>>\s+)?((?:(?:#?\d{1,4}[A-Z]?|\(\s*\d{1,4}\))\s+)*(?:#?\d{1,4}[A-Z]?|\(\s*\d{1,4}\)))\s*(<<)?\s*$')
PIECE=re.compile(r'([0-9A-Z][\w-]*)\s+([A-Z]{1,3})\s*/\s*([A-Z]{1,3})\s+(\d{1,4})\s+([A-Z]{1,3})\s*/\s*([A-Z]{1,3})\s+(\d{1,4})\s+\d+:\d\d')
def m12(hhmm):
    v=int(re.sub(r'\D','',hhmm)); h,m=divmod(v,100); return (h%12)*60+m
def septa(job):
    m=re.match(r'https://www4\.septa\.org/picking/pdf/([\w/-]+?)(?:\.pdf)?#page=(\d+)',job['pdf'])
    if not m: return None,'no PDF link'
    base=ROOT+'data/paddle-pdfs/'+m.group(1)
    if not os.path.exists(base+'.pdf'): return None,'no copy of SEPTA PDF'
    first=int(m.group(2)); ix=run_index(base+'.json')
    ent=ix.get(str(first))
    if not ent: return None,'PDF page not a run start'
    if ent[0]!=job['run']: return None,'PDF page is run %s, not %s'%(ent[0],job['run'])
    pg=pdf_pages(base+'.pdf')[first-1:first-1+ent[1]]
    # A run can be printed more than once (versions for different weekdays):
    # a page with its own piece table starts a version.
    vers=[]
    for p in pg:
        if PIECE.search(p) or not vers: vers.append([p])
        else: vers[-1].append(p)
    return [parse_version(v) for v in vers],None
def parse_version(pg):
    rows=[];pieces=[];facts={}
    for p in pg:
        sec=[]; lv=None
        cols=collections.defaultdict(list)
        for line in p.split('\n'):
            if line.count('|')>=3:
                for ci,seg in enumerate(line.split('|')[1:3]):
                    for pm in PIECE.finditer(seg):
                        rt,pot,poloc,po,piloc,pit,pi=pm.groups()
                        pieces.append((rt,pot,m12(po),pit,m12(pi)))   # row by row: piece 1, 2, then 3, 4
        for line in p.split('\n'):
            if re.match(r'^\s*(-{10}|={10})',line): sec=[]; lv=None
            rl=re.search(r'(?:(ARRIVE|LEAVE):\s*\d+\s+)?RELIEF:\s*(\d{1,4})',line)
            if rl:
                y=m12(rl.group(2)); kind=rl.group(1) or ('LEAVE' if not sec else 'ARRIVE')
                if not sec: lv=y
                else:
                    # rows run in time order: unwrap the 12-hour clock along them
                    us=[]; prev=None
                    for row in sec:
                        u=row['dep']
                        while prev is not None and u<prev: u+=720
                        us.append(u); prev=u
                    ref=us[-1] if kind=='ARRIVE' else us[0]
                    yu=min((y+720*k for k in range(-2,4)),key=lambda v:abs(v-ref))
                    for row,u in zip(sec,us):
                        if (kind=='ARRIVE' and u>=yu) or (kind=='LEAVE' and u<yu): row['other']=True
            r=ROW.match(line)
            if r and not re.search(r'[a-z]',line):
                ts=re.sub(r'\(\s*(\d+)\)',r'\1',r.group(3)).split()
                dep=m12(ts[-1] if r.group(4) else ts[0])
                row=dict(blk=r.group(1),t=tuple(sorted(m12(t) for t in ts)),dep=dep,other=False)
                if lv is not None:
                    # relief before the rows: those leaving before it (only the first few can) are the other operator's
                    if not sec and (lv-dep)%720<360 and (lv-dep)%720>0: row['other']=True
                    elif sec and sec[-1]['other'] and (lv-dep)%720<360 and (lv-dep)%720>0: row['other']=True
                rows.append(row); sec.append(row)
                continue
            for k,rx in (('start',r'START\s*:\s*(\d{3,4})'),('finish',r'FINISH\s*:\s*(\d{3,4})'),('pay',r'PAY HRS\s*:\s*([\d.]+)')):
                f=re.search(rx,line)
                if f and k not in facts: facts[k]=f.group(1) if k=='pay' else m12(f.group(1))
    return dict(rows=rows,pieces=pieces,facts=facts)

TYPEW={'Pull out':'O','Pull in':'I','CG':'CG','Route change':'CG','Street relief East':'RE','Street relief West':'RW','Street relief South':'RS','Street relief North':'RN'}
def tmin(t):
    m=re.match(r'(\d{1,2}):(\d\d)\s*([ap]|AM|PM)?',t.strip()); h,mi=int(m.group(1)),int(m.group(2)); return (h%12)*60+mi
def ours(o):
    rows=[];pieces=[];facts={}
    for p in o.get('pieces',[]):
        for r in p['rows']:
            rows.append(tuple(sorted(tmin(t) for t in r['times'])))
        h=re.sub(r'^Pieces? [\d–-]+ · ','',p['h'])
        h=re.sub(r'^Block \S+ · ','',h)
        mm=re.match(r'(.*) → (.+?) (\d{1,2}:\d\d[ap])$',h)
        if not mm: pieces.append(('?','unparsed: '+p['h'],0,'',0)); continue
        parts=mm.group(1).split(' · ')
        lastend=(mm.group(2),tmin(mm.group(3)))
        for i,pt in enumerate(parts):
            e=re.match(r'(.+?) (Pull out|Pull in|CG|Route change|Street relief \w+|[A-Z]{1,3}) (\d{1,2}:\d\d[ap])(?: → (.+?) (\d{1,2}:\d\d[ap]))?$',pt)
            if not e: pieces.append(['?','unparsed: '+pt,0,'',0]); continue
            rt,ty,tt=e.group(1),e.group(2),e.group(3)
            pieces.append([rt,TYPEW.get(ty,ty),tmin(tt),None,None])
            if e.group(4): pieces[-1][3:]=[TYPEW.get(e.group(4),e.group(4)),tmin(e.group(5))]
        # ends implied by the next start
        n=len(parts); base=len(pieces)-n
        for i in range(base,len(pieces)):
            if pieces[i][3] is None:
                if i+1<len(pieces): pieces[i][3:]=[pieces[i+1][1],pieces[i+1][2]]
                else: pieces[i][3:]=[TYPEW.get(lastend[0],lastend[0]),lastend[1]]
    top=o.get('top','')
    for k,rx in (('start',r'Report (\d{1,2}:\d\d [AP]M)'),('finish',r'Finish (\d{1,2}:\d\d [AP]M)'),('pay',r'Pay ([\d.]+)')):
        f=re.search(rx,top)
        if f: facts[k]=f.group(1) if k=='pay' else tmin(f.group(1))
    return dict(rows=rows,pieces=[tuple(x) for x in pieces],facts=facts)
def fm(m): return '%d:%02d'%((m//60) or 12, m%60)

def diff(s,u):
    d=[]
    # Trips: each SEPTA row is paired with the row of ours that shares the
    # most times. Unpaired rows are trips one side has and the other doesn't;
    # paired rows whose times differ show different stops (columns).
    left=list(u['rows'])
    for row in s['rows']:
        t=row['t']
        best=max(range(len(left)),key=lambda i:len(set(t)&set(left[i])),default=None)
        if best is None or len(set(t)&set(left[best]))<max(1,min(len(t),len(left[best]))//2):
            # SEPTA also prints the block's trips past a street relief, which
            # are the other operator's: not missing from this driver's paddle.
            if not row['other']: d.append('TRIP missing on ours: '+' '.join(fm(x) for x in t))
            continue
        if row['other']: d.append('TRIP of the other operator shown: '+' '.join(fm(x) for x in t))
        o=left.pop(best)
        if set(t)!=set(o):
            only_s=sorted(set(t)-set(o)); only_u=sorted(set(o)-set(t))
            d.append('STOPS differ: SEPTA '+' '.join(fm(x) for x in t)+' | ours '+' '.join(fm(x) for x in o))
    for o in left: d.append('TRIP extra on ours: '+' '.join(fm(x) for x in o))
    sp=[(r.split('/')[0] if False else r,po,pot,pi,pit) for r,po,pot,pi,pit in s['pieces']]
    def unsplit(ps):
        # A meal break (L) is printed as a piece split on one side and only as
        # an "L" on a trip time on the other: compare with the split joined.
        out=[]
        for p in ps:
            p=tuple(p)
            if out and out[-1][3]=='L' and p[1]=='L': out[-1]=(out[-1][0],out[-1][1],out[-1][2],p[3],p[4]); continue
            out.append(p)
        return out
    up=unsplit(u['pieces']); sp=unsplit(sp)
    def key(p): return (p[1],p[2],p[3],p[4])
    # SEPTA's piece table fills its two columns in either order: compare as sets.
    if sorted(key(p) for p in sp)!=sorted(key(p) for p in up):
        d.append('pieces SEPTA: '+'; '.join('%s %s %s-%s %s'%(p[0],p[1],fm(p[2]),p[3],fm(p[4])) for p in sp)+' | ours: '+'; '.join('%s %s %s-%s %s'%(p[0],p[1],fm(p[2]),p[3],fm(p[4])) for p in up))
    else:
        same=lambda a,b: a==b or b.endswith(' '+a) or b.startswith(a)
        sp=sorted(sp,key=key); up=sorted(up,key=key)
        bad=[(a,b) for a,b in zip(sp,up) if not same(a[0],b[0])]
        if bad:
            zero=all(a[2]==a[4] for a,b in bad)
            d.append(('ZERO-MIN piece route' if zero else 'piece routes')+' SEPTA: '+','.join(p[0] for p in sp)+' | ours: '+','.join(p[0] for p in up))
    for k in ('start','finish','pay'):
        if k in s['facts'] and s['facts'].get(k)!=u['facts'].get(k):
            sv,uv=s['facts'].get(k),u['facts'].get(k)
            if k!='pay': sv=fm(sv); uv=fm(uv) if uv is not None else None
            d.append('%s SEPTA %s ours %s'%(k,sv,uv))

    return d

src=sys.argv[1]; res=collections.Counter(); diffs=[]; nocmp=[]
for l in open(src):
    o=json.loads(l)
    name='%s %s run %s'%(o['depot'],o['day'],o['run'])
    s,why=septa(o)
    if s is None: nocmp.append((name,why)); res['not compared']+=1; continue
    if not o.get('pieces'): nocmp.append((name,'page: '+(o.get('err') or 'nothing shown')[:80])); res['not compared']+=1; continue
    u=ours(o)
    best=None
    for sv in s:
        d=diff(sv,u)
        if best is None or len(d)<len(best): best=d
    d=best
    if len(s)>1: res['runs with several SEPTA versions']+=1
    if d: diffs.append((name,d)); res['differ']+=1
    else: res['match']+=1
json.dump(dict(counts=res,diffs=diffs,nocmp=nocmp),open(src.replace('.jsonl','-report.json'),'w'),indent=1)
print(dict(res))
for n,d in diffs[:15]: print(n); [print('   ',x) for x in d[:6]]
print('not compared sample:',nocmp[:8])

