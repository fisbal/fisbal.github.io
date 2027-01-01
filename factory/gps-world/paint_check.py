# how far is the drawn middle line from the painted one, wherever the paint is clear? paint.py CITY EPSG clean...
import sys,pickle,json,numpy as np
import os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import kerbs_lines as K
from concurrent.futures import ProcessPoolExecutor
from pyproj import Transformer
def job(a):
    i,P,L,R,far=a; o=[]
    for x in range(0,max(1,len(P)-6),8):
        y=min(len(P),x+17)
        if far[x:y].any(): continue
        s=K.strength(P[x:y],L[x:y],R[x:y])
        if not s: continue
        S,LW=K.fits(*s); q=S[1].argmax()
        if LW[1][q]>0 and K.three(*s,K.C0[q],LW[1][q]): m=(L-R)/2; o.append((i,(x+y-1)//2,float(K.C0[q]+m[x:y].mean())))
    return o
if __name__=='__main__':
    n,e=sys.argv[1],int(sys.argv[2]); h=pickle.load(open(f'/tmp/city/{n}-kerbs.half','rb')); C=[pickle.load(open(f,'rb')) for f in sys.argv[3:]]; T=Transformer.from_crs(4326,e,always_xy=True)
    import pyarrow.parquet as pq; cl=pq.read_table(f'/tmp/city/{n}-s.parquet',columns=['class'])['class'].to_pylist(); import kerbs_pack as KP
    G=pq.read_table(f'/tmp/city/{n}-s.parquet').to_pydict(); one=KP.oneway('/tmp/city',n,G)
    J=[(i,*h[i][:3],h[i][4]) for i in h if cl[i] in KP.CLS and cl[i]!='motorway' and not one[i]]; J.sort(key=lambda j:(j[1][0,0]//1000,j[1][0,1]//1000))
    with ProcessPoolExecutor(3,initializer=K.start,initargs=(f'/tmp/city/{n}-kerbs',)) as ex: O=[o for q in ex.map(job,J,chunksize=20) for o in q]
    print(len(O),'places with clear paint')
    for f,c in zip(sys.argv[3:],C):
        D=np.array([c[i][5][k]-t for i,k,t in O]); A=abs(D); print(f.split('/')[-1],'middle error',np.round(np.percentile(A,[50,75,90,95,99]),2),'over 0.8 m',round((A>.8).mean()*100,1),'%, over 1.5 m',round((A>1.5).mean()*100,1),'%')
    w=np.argsort(-A)[:24]; json.dump([list(T.transform(*h[O[k][0]][0][O[k][1]],direction='INVERSE'))+[float(D[k]),O[k][0].__int__()] for k in w],open('/tmp/paint.json','w'))
