"""Turning circles from a city's own road polygons (see kerbs_city.py): the biggest circle that fits on the asphalt at the end of a
dead-end street, where it is clearly wider than the street. They replace the ones turns.py read in the survey inside that city.
  python3 factory/gps-world/turns_city.py /tmp/city toronto 2958 edge-of-roadway-2952.gpkg       (after turns.py)"""
import json, math, os, sys, numpy as np, shapely
from concurrent.futures import ProcessPoolExecutor
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy import ndimage as ni
import turns
H, PX = 60, .25
def start(p): global P, U; P = p; U = shapely.STRtree(p)
def one(l):
    e = l[0]; b = shapely.box(e[0] - H, e[1] - H, e[0] + H, e[1] + H); k = U.query(b, predicate='intersects')
    if not len(k) or not len(U.query(shapely.Point(e), predicate='dwithin', distance=12)): return None # not in this city
    A = shapely.union_all(P[k]).buffer(.15).buffer(-.15); holes = [shapely.Polygon(r) for q in shapely.get_parts(A) if q.geom_type == 'Polygon' for r in q.interiors]; n = int(2 * H / PX); t = from_origin(e[0] - H, e[1] + H, PX, PX)
    f = [q for q in holes if q.area < 400 and q.distance(shapely.Point(e)) < 25]; g = shapely.union_all([A, *f]); M = rasterize([(g, 1)], (n, n), transform=t, dtype='u1'); D = ni.distance_transform_edt(M) * PX; at = lambda p: D[np.clip(((e[1] + H - p[1]) / PX).astype(int), 0, n - 1), np.clip(((p[0] - e[0] + H) / PX).astype(int), 0, n - 1)]
    ls = shapely.LineString(l); s = np.array([ls.interpolate(d).coords[0] for d in np.arange(22, min(55, ls.length), 1)]); w = float(np.median(at(s.T))) if len(s) > 4 else 4.2
    y, x = np.mgrid[0:n, 0:n]; x = e[0] - H + (x + .5) * PX; y = e[1] + H - (y + .5) * PX; d = np.hypot(x - e[0], y - e[1]); z = np.where(d < 17, D, 0); r = float(z.max())
    if r < 6.8 or r < w * 1.4 or r > 21: return 0
    j = np.argwhere(z > r - .3).mean(0).astype(int); c = (x[j[0], j[1]], y[j[0], j[1]]); isl = [math.sqrt(q.area / math.pi) for q in f if q.centroid.distance(shapely.Point(c)) < 4.5]; i = round(max(isl), 1) if isl and max(isl) > 1.2 else 0
    lng, lat = turns.TI.transform(*c); return [round(lng, 6), round(lat, 6), round(r, 1), i]
if __name__ == '__main__':
    from kerbs_city import polygons; from kerbs_old import older
    E = turns.ends(turns.TT); p = older(polygons(sys.argv[4], turns.EPSG), sys.argv[1], turns.NAME)
    with ProcessPoolExecutor(3, initializer=start, initargs=(p,)) as x: R = list(x.map(one, E, chunksize=16))
    near = lambda a, L, m: any(math.hypot((a[0] - z[0]) * 80500, (a[1] - z[1]) * 111000) < m for z in L); r = []
    for q in R:
        if q and not near(q, r, 8): r.append(q)
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{turns.NAME}.turns.json'); L = json.load(open(f)); u = shapely.STRtree(p)
    keep = [q for q in L if not near(q, r, 20) and not len(u.query(shapely.Point(turns.TT.transform(q[0], q[1])), predicate='dwithin', distance=12))]
    json.dump(r + keep, open(f, 'w'), separators=(',', ':')); print(sum(q is not None for q in R), 'dead ends in the city,', len(r), 'circles,', sum(q[3] > 0 for q in r), 'with an island, radius', np.percentile([q[2] for q in r], (5, 25, 50, 75, 95)), '; outside', len(keep), 'of', len(L))
