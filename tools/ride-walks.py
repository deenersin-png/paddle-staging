# Makes data/ride-walks.json for the passenger page (ride.html): pairs of stops
# whose walk by the street map takes 1.5+ minutes longer than the straight-line
# estimate in assets/pa-ride-data.js. 99 = too far. Run by hand when SEPTA
# changes many stops:
#   pip install pyarrow numpy scipy
#   python3 tools/ride-walks.py <septa-gtfs folder> data/ride-walks.json
# Streets: Overture Maps transportation (OpenStreetMap contributors, ODbL).
import os,sys,tempfile
GTFS,OUT=sys.argv[1:3];TMP=os.path.join(tempfile.gettempdir(),'ride-streets.parquet')
import json,urllib.request,re,io,sys
from concurrent.futures import ThreadPoolExecutor as T
import pyarrow.parquet as pq,pyarrow as pa
B='https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
pre='release/2026-12-16.0/theme=transportation/type=segment/'
keys=[];tok=''
x=urllib.request.urlopen(B+'?list-type=2&prefix='+pre.replace('=','%3D').replace('/','%2F')).read().decode()
keys=re.findall(r'<Key>(.*?)</Key><.*?<Size>(\d+)</Size>',x);print(len(keys),sum(int(s) for _,s in keys)/1e9)
bb=(-75.95,39.6,-74.55,40.45)
class R(io.RawIOBase):
    def __init__(s,k,n):s.u=B+k.replace('=','%3D');s.n=n;s.p=0
    def seekable(s):return True
    def readable(s):return True
    def seek(s,o,w=0):s.p=o if w==0 else s.p+o if w==1 else s.n+o;return s.p
    def tell(s):return s.p
    def readinto(s,b):
        e=min(s.n,s.p+len(b));
        if e<=s.p:return 0
        for a in range(4):
            try:d=urllib.request.urlopen(urllib.request.Request(s.u,headers={'Range':f'bytes={s.p}-{e-1}'}),timeout=60).read();break
            except Exception as x:
                if a==3:raise
        b[:len(d)]=d;s.p+=len(d);return len(d)
def scan(kn):
    k,n=kn;f=pq.ParquetFile(io.BufferedReader(R(k,int(n)),1<<16));m=f.metadata;out=[]
    ix={m.schema.column(i).path:i for i in range(len(m.schema))}
    for g in range(m.num_row_groups):
        rg=m.row_group(g);st=lambda c:rg.column(ix[c]).statistics
        if st('bbox.xmin').min<=bb[2] and st('bbox.xmax').max>=bb[0] and st('bbox.ymin').min<=bb[3] and st('bbox.ymax').max>=bb[1]:out.append((k,n,g))
    return out
with T(24) as t: gs=[g for r in t.map(scan,keys) for g in r]
print('groups',len(gs),flush=True)
import pyarrow.compute as pc
def rd(a):
    k,n,g=a;f=pq.ParquetFile(io.BufferedReader(R(k,int(n)),1<<20))
    t=f.read_row_group(g,columns=['geometry','bbox','subtype','class','connectors'])
    b=t['bbox'].combine_chunks();F=lambda c:pc.struct_field(b,c)
    return t.filter(pc.and_(pc.and_(pc.less(F('xmin'),bb[2]),pc.greater(F('xmax'),bb[0])),pc.and_(pc.less(F('ymin'),bb[3]),pc.greater(F('ymax'),bb[1])))).drop(['bbox'])
with T(6) as t: ts=list(t.map(rd,gs))
t=pa.concat_tables(ts);print(t.num_rows);pq.write_table(t,TMP)
import json,math,struct,collections
import pyarrow.parquet as pq,numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
t=pq.read_table(TMP,columns=['geometry','subtype','class'])
ids={};E=[]
for g,s,c in zip(t['geometry'].to_pylist(),t['subtype'].to_pylist(),t['class'].to_pylist()):
    if s!='road' or c=='motorway':continue
    n=struct.unpack('<I',g[5:9])[0];p=struct.unpack('<%dd'%(2*n),g[9:9+16*n]);q=None
    for i in range(n):
        k=(round(p[2*i],6),round(p[2*i+1],6));a=ids.setdefault(k,len(ids))
        if q is not None:E.append((q,a))
        q=a
X=np.array(list(ids));kx=111320*math.cos(math.radians(40));P=X*[kx,111320];E=np.array(E)
w=np.hypot(*(P[E[:,0]]-P[E[:,1]]).T)+.01;N=len(P);G=csr_matrix((w,(E[:,0],E[:,1])),shape=(N,N))
from scipy.sparse.csgraph import connected_components
nc,l=connected_components(G,False);big=np.flatnonzero(l==np.bincount(l).argmax());T=cKDTree(P[big]);print('nodes',N,'main',len(big))
# street walks that are much longer than the straight-line estimate
import json,glob,math,sys,collections
from multiprocessing import Pool
S={};R=collections.defaultdict(set);X2={}
for f in glob.glob(GTFS+'/data/stops/*.json'):
    d=json.load(open(f));r=f.split('/')[-1][:-5]
    S.update({k:v for k,v in d['s'].items() if v[1]})
    for p in d['p']:
        for e in p:R[e[1]].add(r)
    X2[r]={o[0] for l in d['x'].values() for o in l}
I=[k for k in S if k in R];Q=np.array([[S[k][2]*kx,S[k][1]*111320] for k in I])
dd,near=T.query(Q);ok=dd<200;I=[k for k,o in zip(I,ok) if o];Q=Q[ok];near=near[ok];dd=dd[ok];near=big[near];TT=cKDTree(P);TQ=cKDTree(Q);print('stops',len(I),flush=True)
need={i:set().union(*(X2[r] for r in R[k])) for i,k in enumerate(I)}
def tile(c):
    c=list(c);lo=Q[c].min(0)-1500;hi=Q[c].max(0)+1500
    n=np.flatnonzero(((P>lo)&(P<hi)).all(1));g=G[n][:,n];ix={a:b for b,a in enumerate(n)}
    D=dijkstra(g,False,[ix[near[i]] for i in c],limit=1400);o=[]
    for row,i in enumerate(c):
        for j in TQ.query_ball_point(Q[i],10*70/1.3):
            if j<=i or not((R[I[j]]&need[i])or(R[I[i]]&need[j])):continue
            m=np.hypot(*(Q[i]-Q[j]));est=max(1,m*1.3/70);real=(dd[i]+dd[j]+D[row][ix[near[j]]])/70
            o.append((I[i],I[j],est,real))
    return o
tl=collections.defaultdict(list)
for i,q in enumerate(Q):tl[tuple((q//2500).astype(int))].append(i)
jobs=[v[a:a+40] for v in tl.values() for a in range(0,len(v),40)]
with Pool(3) as p:res=[x for r in p.imap_unordered(tile,jobs) for x in r]
bad=[x for x in res if x[3]>x[2]+1.5];print('pairs',len(res),'bad',len(bad))
out=collections.defaultdict(dict)
for a,b,e,r in bad:out[a][b]=min(99,math.ceil(r)) if r<=15 else 99
s=json.dumps({a:dict(sorted(v.items())) for a,v in sorted(out.items())},separators=(',',':'));open(OUT,'w').write(s);print(len(s))
import gzip;print('gz',len(gzip.compress(s.encode())))
