# after a city's box grew: carry the measured pieces over to the new street list, forget squares that hold new streets. widen.py CITY EPSG OLD-s.parquet
import sys,json,os,glob,pickle,collections,shapely,numpy as np,pyarrow.parquet as pq
from pyproj import Transformer
c,e,old=sys.argv[1],int(sys.argv[2]),sys.argv[3]; d=f'/tmp/city/{c}-kerbs'
A=pq.read_table(old).to_pydict(); B=pq.read_table(f'/tmp/city/{c}-s.parquet').to_pydict(); M=collections.defaultdict(list)
for i,g in enumerate(B['geometry']): M[(g,B['class'][i])].append(i)
R={}; [R.__setitem__(i,M[(g,A['class'][i])].pop(0)) for i,g in enumerate(A['geometry']) if M.get((g,A['class'][i]))]
seen=set(R.values()); new=[i for i in range(len(B['geometry'])) if i not in seen and B['class'][i] not in('unknown','service')]
T=Transformer.from_crs(4326,e,always_xy=True); G=[shapely.transform(shapely.from_wkb(B['geometry'][i]),lambda q:np.c_[T.transform(q[:,0],q[:,1])]) for i in new]; tr=shapely.STRtree(G)
print(len(A['geometry']),'old',len(R),'found again',len(new),'new streets'); Q={os.path.basename(k)[:-9]:q for k,q in json.load(open(f'{d}/squares.json'))}; gone=kept=0
for f in glob.glob(d+'/*.pkl'):
    if len(tr.query(shapely.box(*Q[os.path.basename(f)[:-4]]),predicate='intersects')): os.remove(f); gone+=1; continue
    o=pickle.load(open(f,'rb')); pickle.dump([(R[i],*r) for i,*r in o if i in R],open(f,'wb')); kept+=1
print(gone,'squares to measure again',kept,'kept')
