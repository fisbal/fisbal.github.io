"""Builds gps-os/world/lanes.pack: the real lanes, turn arrows and painted crosswalks of Canada, for lanes.js.
OpenStreetMap data (ODbL). Overture Maps gives the shape of every road and which OpenStreetMap way it comes from, but not
its lane tags; those are read straight from the OpenStreetMap planet file on Amazon's free open data store (only the
part that holds the ways, about 31 GB streamed, nothing of it kept on disk). About 8 minutes, 2 GB of work files.
Needs: g++, zlib, pip install pyarrow shapely numpy. After signs.mjs (the same map squares are used).
  python3 factory/gps-world/lanes.py 2026-12-16.0 261221 /tmp/lanes
File (gzip): 'GLN1', number of squares, then per square (zoom 12, x*4096+y): id, bytes of roads, bytes of crosswalks.
Two-way roads with one lane each way and no arrows are left out: that is what lanes.js assumes for a road it does not find."""
import collections, glob, gzip, math, multiprocessing as mp, os, pickle, struct, subprocess, sys, urllib.request, zlib
import numpy as np, pyarrow.dataset as ds, shapely
from shapely.ops import substring
import signs as g
F = g.F; REL, PLANET, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
HERE = os.path.dirname(os.path.abspath(__file__)); WORLD = HERE + '/../../gps-os/world/'
URL = f'https://osm-planet-us-west-2.s3.amazonaws.com/planet/pbf/20{PLANET[:2]}/planet-{PLANET}.osm.pbf'

# ---- 1. where the ways begin and end in the planet file ----
def get(a, n): return urllib.request.urlopen(urllib.request.Request(URL, headers={'Range': f'bytes={a}-{a+n-1}'})).read()
def fields(b):
    def vi(p):
        r = s = 0
        while 1:
            c = b[p]; p += 1; r |= (c & 127) << s; s += 7
            if c < 128: return r, p
    p = 0
    while p < len(b):
        k, p = vi(p)
        if k & 7 == 0: v, p = vi(p)
        else: n, p = vi(p); v = b[p:p+n]; p += n
        yield k >> 3, v
def kind(a): # 1-2 points, 3 ways, 4 relations
    b = get(a, 40_000_000); p = b.find(b'\x0a\x07OSMData') - 4; h = struct.unpack('>I', b[p:p+4])[0]
    q = p + 4 + h; raw = zlib.decompress(dict(fields(b[q:q+dict(fields(b[p+4:q]))[3]]))[3])
    return next(next(fields(v))[0] for k, v in fields(raw) if k == 2)
def edge(size, ty):
    lo, hi = size // 3, size - 45_000_000
    while hi - lo > 20_000_000:
        m = (lo + hi) // 2
        if kind(m) < ty: lo = m
        else: hi = m
    return lo if ty == 3 else hi
STEP = 500_000_000
def ways(a):
    for _ in range(4):
        with open(f'{OUT}/w/{a}.tsv', 'wb') as o:
            c = subprocess.Popen(['curl', '-sS', '--fail', '-r', f'{a}-{a+STEP+40_000_000}', URL], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            if subprocess.run([f'{OUT}/wf', str(STEP)], stdin=c.stdout, stdout=o).returncode == 0: c.kill(); c.wait(); return
        c.kill(); c.wait()
    raise SystemExit(f'planet part {a} failed')

# ---- 2. the shape of the roads, and the crosswalks ----
def roads(path):
    out=[]
    for b in ds.dataset(path,filesystem=g.s3(),format='parquet').to_batches(filter=g.ROADS,columns=['class','subclass','sources','geometry'],batch_size=65536):
        if not b.num_rows: continue
        for c,sc,s,w in zip(b['class'].to_pylist(),b['subclass'].to_pylist(),b['sources'].to_pylist(),b['geometry'].to_pylist()):
            if c in('service',None,'unknown') : continue
            src=[(int(x['record_id'][1:].split('@')[0]),x['between']) for x in s if x['property']=='' and (x['record_id'] or '').startswith('w')]
            if src: out.append((c,sc,src,w))
    pickle.dump(out,open(f'{OUT}/s/{os.path.basename(path)}.pkl','wb')); return len(out)
def crossings():
    t=g.read('theme=base/type=infrastructure/').to_table(filter=g.BOX&(F('class')=='crossing'),columns=['source_tags','geometry']); out=[]
    for tg,w in zip(t['source_tags'].to_pylist(),t['geometry'].to_pylist()):
        q=shapely.from_wkb(w)
        if q.geom_type=='Point': d=dict(tg or []); out.append((q.x,q.y,d.get('crossing'),d.get('crossing:markings'),d.get('highway')))
    return out

# ---- 3. both together ----
z10=lambda x,y:int((x+180)/360*1024)*1024+int((1-math.asinh(math.tan(math.radians(y)))/math.pi)/2*1024)
KEEP={'motorway','trunk','primary','secondary','tertiary','residential','unclassified','living_street'}
def segs(f):
    o=[]
    for cl,sc,src,w in pickle.load(open(f,'rb')):
        if cl not in KEEP: continue
        q=shapely.from_wkb(w); x,y=q.coords[0]; x2,y2=q.coords[-1]
        if z10(x,y) not in cells_ca() and z10(x2,y2) not in cells_ca(): continue
        o.append((cl,sc,src,w))
    return o
def cells_ca():
    global CELLS
    if CELLS is None: b=gzip.decompress(open(WORLD+'signs.pack','rb').read()); n,c=struct.unpack('<II',b[4:12]); CELLS=set(struct.unpack(f'<{c}I',b[12:12+4*c]))
    return CELLS
CELLS=None
Z=4096
cell=lambda x,y:int((x+180)/360*Z)*Z+int((1-math.asinh(math.tan(math.radians(y)))/math.pi)/2*Z)
BIT={'left':1,'slight_left':2,'sharp_left':4,'through':8,'right':16,'slight_right':32,'sharp_right':64,'reverse':128}
def turns(s):
    if not s: return None
    o=[]
    for l in s.split('|'):
        v=0
        for t in l.split(';'): v|=BIT.get(t.strip(),0)
        o.append(v)
    return o
num=lambda s:int(s) if s.isdigit() and 0<int(s)<13 else None
CL={'motorway':0,'trunk':1,'primary':2,'secondary':3,'tertiary':4,'unclassified':5,'residential':5,'living_street':5}
def spec(cl,sc,t): # -> flags, back lanes, middle lanes, forward lanes, total, arrows forward, arrows back
    hw,n,f,b,tl,tf,tb,ow,m,wd=t; n,f,b,m=num(n),num(f),num(b),num(m) or 0
    one=ow in('yes','1','true','-1') or (cl=='motorway' and ow!='no'); tl,tf,tb=turns(tl),turns(tf),turns(tb)
    if one:
        a=tl or tf or (tb if ow=='-1' else None)
        if a and n and abs(len(a)-n)>1: a=None
        k=len(a) if a else n or f
        if not k: return None
        if a and not any(a): a=None
        return (1|(2 if ow=='-1' else 0),0,0,k,k,a,None)
    if tl and not (tf or tb): tl=None
    if tf and f and abs(len(tf)-f)>1: tf=None
    if tb and b and abs(len(tb)-b)>1: tb=None
    f=len(tf) if tf else f; b=len(tb) if tb else b
    if not n and f and b: n=f+b+m
    if not n: return None
    if f and not b: b=n-f-m
    elif b and not f: f=n-b-m
    elif not f and not b:
        r=n-m
        if r%2==0: f=b=r//2
        elif r==1: return (4,0,0,1,1,None,None)
        else: return (8,0,0,0,n,None,None) # odd count, split unknown
    if f<0 or b<0 or f+b==0: return None
    if tf and not any(tf): tf=None
    if tb and not any(tb): tb=None
    return (0,b,m,f,f+b+m,tf,tb)
def vi(o,v):
    v=(v<<1)^(v>>63)
    while v>127: o.append(v&127|128); v>>=7
    o.append(v)

if __name__=='__main__':
    os.makedirs(OUT+'/w',exist_ok=True); os.makedirs(OUT+'/s',exist_ok=True)
    subprocess.run(['g++','-O3','-o',OUT+'/wf',HERE+'/lanes.cpp','-lz'],check=True)
    size=int(urllib.request.urlopen(urllib.request.Request(URL,method='HEAD')).headers['Content-Length']); a,b=edge(size,3),edge(size,4); print('ways from',a,'to',b,flush=True)
    with mp.Pool(10) as p: p.map(ways,range(a,b,STEP),chunksize=1)
    with mp.Pool(3) as p: print(sum(p.imap_unordered(roads,[x.path for x in g.read('theme=transportation/type=segment/').get_fragments(filter=g.ROADS)])),'roads',flush=True)
    with mp.Pool(3) as p: S=[x for l in p.imap_unordered(segs,glob.glob(OUT+'/s/*.pkl')) for x in l]
    ids={i for s in S for i,_ in s[2]}; T={}
    for f in glob.glob(OUT+'/w/*.tsv'):
        for l in open(f,errors='replace'):
            i=int(l[:l.index('\t')])
            if i in ids: T[i]=l.rstrip('\n').split('\t')[1:]
    print(len(S),'pieces of road,',len(T),'with lane tags',flush=True)
    cells=collections.defaultdict(lambda:[bytearray(),bytearray()]); st=collections.Counter()
    merged={}
    for cl,sc,src,w in S:
        ln=None
        for i,bt in src:
            t=T.get(i)
            if not t: continue
            sp=spec(cl,sc,t)
            if not sp: st['none']+=1; continue
            c=CL[cl]
            if sp[0]==0 and sp[1]==1 and sp[3]==1 and not sp[2] and not sp[5] and not sp[6]: st['default']+=1; continue
            if c==5 and sp[0]&1 and sp[4]==1: st['default']+=1; continue
            if ln is None: ln=shapely.from_wkb(w)
            p=ln if not bt or (bt[0]<=0 and bt[1]>=1) else substring(ln,bt[0],bt[1],normalized=True)
            if p.geom_type!='LineString' or p.length==0: continue
            a=shapely.get_coordinates(p); k=math.cos(math.radians(a[0][1]))
            a=a*[k,1]; a=shapely.get_coordinates(shapely.simplify(shapely.linestrings(a),1.2/110540))/[k,1]
            q=np.round(a*1e5).astype(int).tolist()
            o=cells[cell(*p.interpolate(.5,normalized=True).coords[0])][0]
            fl,bk,m,f,n,tf,tb=sp
            o.append(fl|c<<4 | (128 if sc=='link' else 0)); o.append((1 if tf else 0)|(2 if tb else 0)|min(n,15)<<2); o.append(min(f,15)|min(bk,15)<<4); o.append(m)
            if tf: o+=bytes(tf)
            if tb: o+=bytes(tb)
            vi(o,len(q)); px=py=None
            for x,y in q:
                if px is None: o+=struct.pack('<ii',x,y)
                else: vi(o,x-px); vi(o,y-py)
                px,py=x,y
            st['kept']+=1; st['arrows']+=bool(tf or tb)
    # crosswalks: 1 zebra, 2 two lines, 3 marked (kind unknown), +4 with traffic lights
    have={k for k in cells}; z10={ (k//Z//4)*1024+(k%Z)//4 for k in have}
    for x,y,cr,mk,hw in crossings():
        if hw!='crossing' : st['x-other']+=1; continue
        if cr in('unmarked','no','informal') or mk=='no': st['x-unmarked']+=1; continue
        c=cell(x,y)
        if (c//Z//4)*1024+(c%Z)//4 not in z10: continue
        ms=mk or ''
        if any(s in ms for s in('zebra','ladder','skewed','bar')): v=1
        elif any(s in ms for s in('lines','dashes','dots','dashed')): v=2
        elif ms or cr in('marked','uncontrolled','zebra','traffic_signals'): v=3
        else: st['x-unknown']+=1; continue
        if cr=='traffic_signals': v|=4
        cells[c][1].extend(struct.pack('<iiB',round(x*1e6),round(y*1e6),v)); st[f'x{v}']+=1
    ks=sorted(cells); head=bytearray(b'GLN1')+struct.pack('<I',len(ks)); body=bytearray()
    for k in ks: a,b=cells[k]; head+=struct.pack('<III',k,len(a),len(b)); body+=a+b
    z=gzip.compress(bytes(head+body),9); open(WORLD+'lanes.pack','wb').write(z); print(st,len(ks),'cells',len(body)/1e6,'MB raw',len(z)/1e6,'MB')
