# keeps of each picture from above only what lies within 60 m of a street (the rest becomes 0 = no points): prune.py CITY EPSG
import sys,glob,struct,zlib,os,numpy as np,shapely,pyarrow.parquet as pq
from pyproj import Transformer; from rasterio.features import rasterize; from rasterio.transform import from_origin
from concurrent.futures import ProcessPoolExecutor
n,e=sys.argv[1],int(sys.argv[2]); T=Transformer.from_crs(4326,e,always_xy=True)
g=shapely.from_wkb(pq.read_table(f'/tmp/city/{n}-s.parquet',columns=['geometry']).column(0).to_numpy(zero_copy_only=False))
g=shapely.transform(g,lambda c:np.c_[T.transform(c[:,0],c[:,1])]); tr=shapely.STRtree(g); M=f'/tmp/city/{n}-kerbs/pruned'
def one(f):
    b=open(f,'rb').read(); x0,y1,h,w=struct.unpack('<4d',b[:32]); h,w=int(h),int(w); r=zlib.decompress(b[32:])
    if len(r)!=h*w: return 'size '+f
    v=np.frombuffer(r,'u1').reshape(h,w); bx=shapely.box(x0-60,y1-h*.25-60,x0+w*.25+60,y1+60); k=tr.query(bx,predicate='intersects')
    m=rasterize([(shapely.buffer(shapely.union_all(shapely.intersection(g[k],bx)),60),1)],(h,w),transform=from_origin(x0,y1,.25,.25),dtype='u1') if len(k) else np.zeros((h,w),'u1')
    o=b[:32]+zlib.compress((v*m).tobytes(),6)
    if len(o)<len(b): open(f+'~','wb').write(o); os.replace(f+'~',f)
    return len(b)-min(len(o),len(b))
if __name__=='__main__':
    F=glob.glob(f'/tmp/city/{n}-kerbs/*.img')
    with ProcessPoolExecutor(3) as x: R=list(x.map(one,F,chunksize=8))
    print(n,len(F),'saved GB',sum(a for a in R if isinstance(a,int))/1e9,[a for a in R if isinstance(a,str)][:3]); open(M,'w').write('60 m')
