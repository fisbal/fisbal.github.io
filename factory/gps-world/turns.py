"""The round turning space at the end of dead-end streets, measured in the same pictures from above as the kerbs (kerbs.py).
  python3 factory/gps-world/turns.py /tmp/city quebec 2960
OpenStreetMap often only has the line; the laser survey shows the asphalt. For every end the circle is found whose inside is
asphalt and whose outside is not. Writes gps-os/world/city/<id>.turns.json, a list of [lng, lat, radius m, radius of the green island or 0]."""
import json, math, os, sys, numpy as np, shapely, pyarrow.parquet as pq
from multiprocessing import Pool
from pyproj import Transformer
from scipy import ndimage as ni, signal
import kerbs_lines as kl
OUT, NAME, EPSG = sys.argv[1], sys.argv[2], int(sys.argv[3]); PX = .5; HALF = 34
def ends(T):
    t = pq.read_table(f'{OUT}/{NAME}-s.parquet').to_pydict(); g = shapely.from_wkb(np.array(t['geometry'], object)); g = shapely.transform(g, lambda c: np.c_[T.transform(c[:, 0], c[:, 1])]); tr = shapely.STRtree(g); o = []
    for i, k in enumerate(t['class']):
        if k not in ('residential', 'unclassified', 'living_street', 'tertiary') or g[i].length < 15: continue
        c = shapely.get_coordinates(g[i])
        if np.hypot(*(c[0] - c[-1])) < 1: continue
        for e, l in ((0, c), (-1, c[::-1])):
            if all(j == i for j in tr.query(shapely.Point(c[e]), predicate='dwithin', distance=.6)): o.append(l)
    return o
def circle(n, r): y, x = np.mgrid[-n:n + 1, -n:n + 1] * PX; return np.hypot(x, y)
RAD = circle(int(21 / PX), 0); RR = np.arange(7, 18.1, .5)
KIN = [((RAD <= r - .4) & (RAD > max(0, r - 3))).astype('f4') for r in RR]; KOUT = [((RAD > r + .4) & (RAD <= r + 2.4)).astype('f4') for r in RR]
INN = [(RAD <= r).astype('f4') for r in np.arange(1.5, 12.1, .5)]
def one(l): return look(l, 18, 60) or look(l, 2, 13, True) # the circle is sometimes paved later than its street, and darker: then compared with the asphalt at the very end
def look(l, d0, d1, strict=False):
    kl.start(f'{OUT}/{NAME}-kerbs') if kl.SQ is None else None
    e = l[0]; ls = shapely.LineString(l); n = int(HALF / PX); y, x = np.mgrid[n:-n - 1:-1, -n:n + 1] * PX; m = 2 * n; Y, X = np.mgrid[m:-m - 1:-1, -m:m + 1] * .25; v = kl.sample(e[0] + X, e[1] + Y); ok = np.isfinite(v)
    c = ni.uniform_filter(ok.astype('f4'), 5)[::2, ::2]; v = ni.uniform_filter(np.where(ok, v, 0), 5)[::2, ::2] / np.maximum(c, 1e-6); ok = c > .03; v[~ok] = np.nan
    if ok.mean() < .3: return None
    f = lambda a, k: signal.fftconvolve(a, k[::-1, ::-1], 'same'); s = np.array([ls.interpolate(d).coords[0] for d in np.arange(d0, min(d1, ls.length), 1)]) if ls.length > 20 else np.zeros((0, 2))
    if len(s) < 4: return None
    q = np.concatenate([s + [a, b] for a in (-1.5, 0, 1.5) for b in (-1.5, 0, 1.5)]); base = np.nanmedian(kl.sample(q[:, 0], q[:, 1])) # the asphalt of this street
    if not np.isfinite(base): return None
    around = np.nanpercentile(v, 80); thr = base + max(12, .4 * (around - base)); 
    if around - base < 22: return None # nothing to tell them apart
    w = ok.astype('f4'); a = np.where(ok, (v < thr) & (v > base * .72), 0).astype('f4'); a = np.where(ok, ni.median_filter(a, 3), 0); best = []
    d = np.hypot(x, y); road = shapely.distance(shapely.points(e[0] + x, e[1] + y), ls)
    for r, ki, ko in zip(RR, KIN, KOUT):
        wi = f(w, ki); wo = f(w, ko); i = f(a, ki) / np.maximum(wi, 1); o = f(a, ko) / np.maximum(wo, 1); g = np.where((wi > .55 * ki.sum()) & (wo > .35 * ko.sum()) & (d < 15) & (i > .8), i - o, -1); j = np.unravel_index(np.argmax(g), g.shape)
        best.append((float(g[j]), r, j))
    top = max(b[0] for b in best)
    if top < .42: return None
    g, r, j = max((b for b in best if b[0] > max(.4, top - .1)), key=lambda b: b[0] + .02 * b[1]) # a ring round an island counts, not the asphalt beside it
    c = e + [x[j], y[j]]; dd = np.hypot(x - x[j], y - y[j]); isl = 0
    for h in np.arange(1.5, r - 2.9, .5):
        m = (dd < h) & ok
        if m.sum() > 6 and a[m].mean() < .35: isl = float(h)
    if 0 < isl <= 2.5 and np.nanmedian(v[(dd < isl) & ok]) < 1.5 * base: isl = 0 # a worn or brighter middle, not an island of grass
    if strict and (r < 9.5 or ok[dd < r - .5].mean() < .9 or isl > .6 * r): return None # 125 looked at from above: smaller ones were gardens and parked cars, half hidden ones houses
    m = (dd < r - .5) & (dd > (isl + .5 if isl else 0)) & ok
    if a[m].mean() < .84 or np.nanstd(v[m]) > .3 * base: return None # even grey: asphalt, not a dark garden
    lng, lat = (float(z) for z in TI.transform(*c)); return [round(lng, 6), round(lat, 6), float(r), isl, round(g, 2)]
TT = Transformer.from_crs(4326, EPSG, always_xy=True); TI = Transformer.from_crs(EPSG, 4326, always_xy=True)
if __name__ == '__main__':
    E = ends(TT)
    with Pool(4) as p: R = p.map(one, E, 8)
    json.dump([[*map(float, TI.transform(*l[0])), r] for l, r in zip(E, R)], open(f'{OUT}/{NAME}-turns.json', 'w'))
    r = [q for q in R if q and (q[2] >= 9.5 or q[3])] # smaller: only the street itself
    r = [q for i, q in enumerate(r) if not any(math.hypot((q[0] - z[0]) * 76000, (q[1] - z[1]) * 111000) < 8 for z in r[:i])] # the ends of two streets in one place
    NO = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'turns_no.json'))) # looked at from above: parking lots, yards, fields
    r = [q for q in r if not any(math.hypot((q[0] - z[0]) * 76000, (q[1] - z[1]) * 111000) < 6 for z in NO)]
    json.dump([q[:4] for q in r], open(os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{NAME}.turns.json'), 'w'), separators=(',', ':'))
    print(len(E), 'dead ends,', len(r), 'with a turning circle,', sum(q[3] > 0 for q in r), 'with an island; radius', np.percentile([q[2] for q in r], (5, 25, 50, 75, 95)) if r else '')
