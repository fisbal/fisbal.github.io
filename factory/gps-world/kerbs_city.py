"""Where a city publishes the real edges of its streets, they replace the edges read in the laser survey (the survey still
gives the painted lines, the middle strips and everything outside that city). Run after kerbs.py, before kerbs_pack.py:
  python3 factory/gps-world/kerbs_city.py /tmp/city toronto 2958 edge-of-roadway-2952.gpkg
Toronto: "Topographic Mapping - Edge of Road", open.toronto.ca, Open Government Licence - Toronto, drawn from aerial photographs.
The edges of the survey stay beside each file as .laser, so this can run again."""
import glob, os, pickle, re, shutil, sqlite3, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np, shapely
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy import ndimage as ni
RES = .2; S = np.arange(0, 32.01, RES)
def polygons(f, epsg):
    c = sqlite3.connect(f); t, srs = c.execute('select table_name, srs_id from gpkg_contents').fetchone(); T = Transformer.from_crs(srs, epsg, always_xy=True)
    g = np.array([shapely.from_wkb(b[8 + [0, 32, 48, 48, 64][b[3] >> 1 & 7]:]) for b, in c.execute(f'select geom from "{t}"') if b]); return shapely.make_valid(shapely.transform(shapely.force_2d(g), lambda c: np.c_[T.transform(c[:, 0], c[:, 1])]))
G = P = TR = None
def one(f):
    o = f[:-4] + '.laser'
    if not os.path.exists(o): shutil.copy(f, o)
    q = pickle.load(open(o, 'rb'))
    if not q: return 0, 0, []
    from kerbs_pack import head
    A = [shapely.get_coordinates(shapely.line_interpolate_point(G[i], d.astype(float))) for i, d, _ in q]; a = np.concatenate(A); x0, y0 = a.min(0) - 30; x1, y1 = a.max(0) + 30; w, h = int((x1 - x0) / RES) + 1, int((y1 - y0) / RES) + 1
    k = TR.query(shapely.box(x0, y0, x1, y1), predicate='intersects')
    if not len(k): return 0, sum(map(len, A)), []
    M = ni.binary_closing(rasterize([(g, 1) for g in P[k]], (h, w), transform=from_origin(x0, y1, RES, RES), dtype='u1') > 0, iterations=1); r = []; n = m = 0; D = []
    for (i, d, e), p in zip(q, A):
        u = head(G[i], d.astype(float)); left = np.c_[-u[:, 1], u[:, 0]]; E = np.full((len(p), 2), np.nan)
        on = lambda v: M[np.clip(((y1 - v[..., 1]) / RES).astype(int), 0, h - 1), np.clip(((v[..., 0] - x0) / RES).astype(int), 0, w - 1)]
        ok = on(p)
        for s, z in ((0, 1), (1, -1)):
            b = ~on(p[:, None] + z * left[:, None] * S[None, :, None]); E[:, s] = np.where(b.any(1), S[b.argmax(1)] - RES / 2, np.nan)
        new = e.copy(); new[ok] = E[ok]; r.append((i, d, new.astype('f4'))); n += ok.sum(); m += len(p); D.append((E - e)[ok])
    pickle.dump(r, open(f + '~', 'wb')); os.rename(f + '~', f); return n, m, np.concatenate(D)
if __name__ == '__main__':
    from kerbs_pack import load
    out, name, epsg, src = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]; G = load(out, name, epsg)[0]; P = polygons(src, epsg); TR = shapely.STRtree(P)
    with ProcessPoolExecutor(3) as x: R = list(x.map(one, glob.glob(f'{out}/{name}-kerbs/*.pkl')))
    d = np.concatenate([r[2] for r in R if len(r[2])]); g = np.isfinite(d); print(sum(r[0] for r in R), 'of', sum(r[1] for r in R), 'places from the city; laser and city apart, median', [round(float(np.median(d[g[:, k], k])), 2) for k in (0, 1)], 'within 60 cm', round(float((abs(d[g]) < .6).mean()), 3), 'over 2 m', round(float((abs(d[g]) > 2).mean()), 3))
