"""Looks at every middle strip again after kerbs_isles.py and takes out what is only paint on old asphalt beside new asphalt:
turn lanes, hatched zones, crosswalks; and what is only a piece of a wider green place (a round island, a broad median). Such a place has bright paint inside and is hardly lighter than the asphalt of the area.
  python3 factory/gps-world/isles_check.py /tmp/city montreal 2959          (about 7 minutes; the numbers stay in <city>-isles.look)"""
import json, os, pickle, sys, numpy as np, shapely, kerbs_lines
from concurrent.futures import ProcessPoolExecutor
from pyproj import Transformer
from scipy.spatial import cKDTree
out, name, epsg = sys.argv[1], sys.argv[2], int(sys.argv[3]); F = os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{name}.isles.json'); Q = json.load(open(F)); T = Transformer.from_crs(4326, epsg, always_xy=True)
def one(i): # light inside, light of the ring around it, width, part with paint, part without any answer, place
    c = np.cumsum(np.array(Q[i][1:]).reshape(-1, 2), 0) / 1e6; p = shapely.Polygon(np.c_[T.transform(c[:, 0], c[:, 1])]).buffer(0)
    if p.is_empty: return (i,) + (0,) * 8
    b = p.buffer(3).bounds; x, y = np.meshgrid(np.arange(b[0], b[2], .25), np.arange(b[1], b[3], .25))
    if x.size > 4e6: x = x[::3, ::3]; y = y[::3, ::3]
    v = np.nan_to_num(kerbs_lines.sample(x, y)); q = p.buffer(-.25); a = shapely.contains_xy(q if q.area > 2 else p, x, y); o = shapely.contains_xy(p.buffer(3), x, y) & ~shapely.contains_xy(p.buffer(.6), x, y); r = shapely.contains_xy(p.buffer(1.8), x, y) & ~shapely.contains_xy(p.buffer(.6), x, y); A = v[a & (v > 0)]; O = v[o & (v > 0)]
    if len(A) < 8 or len(O) < 8: return (i,) + (0,) * 8
    return i, float(np.median(A)), float(np.median(O)), 2 * p.area / p.length, float((A > 1.8 * np.median(A)).mean()), float((v[a] == 0).mean()), *p.centroid.coords[0], float(np.quantile(v[r & (v > 0)], .45)) if (r & (v > 0)).sum() > 7 else 0
def part(k): kerbs_lines.start(f'{out}/{name}-kerbs'); return [one(i) for i in range(k * len(Q) // 48, (k + 1) * len(Q) // 48)]
if __name__ == '__main__':
    if not Q: print('no strips'); sys.exit()
    with ProcessPoolExecutor(4) as ex: R = np.array([r for p in ex.map(part, range(48)) for r in p], float)
    pickle.dump(R, open(f'{out}/{name}-isles.look', 'wb')); K = R[R[:, 1] > 0]; street = np.median(K[:, 2][cKDTree(K[:, 6:8]).query(K[:, 6:8], min(40, len(K)))[1]], 1); x = K[:, 1] / street; w = K[:, 3]
    from kerbs_isles import SURVEY
    bad = SURVEY.get(name, (False,))[0] & (K[:, 4] >= .1) & ((K[:, 1] < 2.4 * K[:, 2]) | (w > 8)) & (w > 1.5) & ((x < 1.75) & (K[:, 5] < .35) | (w > 8)); piece = ~bad & (w > .9) & (K[:, 8] > street + .55 * (K[:, 1] - street)) & (x > 1.3); drop = {int(i) for i in K[bad | piece, 0]}
    json.dump([q for i, q in enumerate(Q) if i not in drop], open(F, 'w'), separators=(',', ':')); print(len(Q), 'strips,', len(drop), 'gone:', int(bad.sum()), 'only paint,', int(piece.sum()), 'a piece of a wider green place')
