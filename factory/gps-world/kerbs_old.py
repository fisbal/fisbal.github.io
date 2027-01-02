"""Streets rebuilt since the city drew its map (Toronto: Finch Avenue West and its tram line). There the strip between the edge
the survey found and the edge the city gives is as bright as grass or concrete, and the survey is right again. Run after kerbs_city.py:
  python3 factory/gps-world/kerbs_old.py /tmp/city toronto 2958
Writes the places to <work folder>/<id>-old.npy; isles_city.py and turns_city.py leave the city's map aside around them."""
import glob, json, os, pickle, sys, numpy as np, shapely
from concurrent.futures import ProcessPoolExecutor
from scipy import ndimage as ni
import warnings; warnings.filterwarnings('ignore')
RAILS = dict(toronto=(-79.612, 43.725, -79.487, 43.766)) # the new tram line on Finch Avenue West: the whole street was rebuilt
NEAR = 35; AT = np.linspace(.15, .85, 8)[None]; BIG = ('primary', 'secondary', 'tertiary')
def older(P, out, name): # the city's polygons without what is out of date
    f = f'{out}/{name}-old.npy'; q = np.load(f) if os.path.exists(f) else []
    if not len(q): return P
    Z = shapely.union_all(shapely.buffer(shapely.points(q), NEAR)); P = P.copy(); k = shapely.STRtree(P).query(Z, predicate='intersects'); P[k] = shapely.difference(P[k], Z); return P[~shapely.is_empty(P)]
def files(f): return zip(pickle.load(open(f, 'rb')), pickle.load(open(f[:-4] + '.laser', 'rb')))
def place(i, d): p = shapely.get_coordinates(shapely.line_interpolate_point(G[i], d.astype(float))); return p, K.head(G[i], d.astype(float))
def place_on(a, d): return shapely.get_coordinates(shapely.line_interpolate_point(a, d)), K.head(a, d)
def find(f):
    o = []
    for (i, d, e), (_, _, z) in files(f):
        if len(d) < 8 or C[i] in ('motorway', 'trunk'): continue
        p = None
        for s, g in ((0, 1), (1, -1)):
            D = e[:, s] - z[:, s]
            if (ni.uniform_filter1d((D > 1.3).astype(float), 9) > .6).sum() < 6: continue
            if p is None: p, u = place(i, d); le = np.c_[-u[:, 1], u[:, 0]]
            E, Z = np.nan_to_num(e[:, s:s + 1]), np.nan_to_num(z[:, s:s + 1]); X = lambda v: L.sample(*np.moveaxis(p[:, None] + g * le[:, None] * v[..., None], -1, 0))
            m = np.nanmedian(X(Z + (E - Z) * AT), 1); r = m / np.nanmedian(X(np.maximum(np.minimum(E, Z) - np.array([[1, 1.5, 2, 2.5, 3]]), .3)), 1)
            l, _ = ni.label(ni.uniform_filter1d(((D > 1.3) & (m >= 215) & (r > 1.9)).astype(float), 9) > .6)
            for a in ni.find_objects(l):
                if a[0].stop - a[0].start >= 8: o.append((i, d[a[0]]))
    return o
def apart(f): # places of main streets where survey and city do not agree for a while, and the strip between them is brighter than asphalt
    o = []
    for (i, d, e), (_, _, z) in files(f):
        if C[i] not in BIG or len(d) < 5: continue
        D = e - z; k = np.zeros(len(d), bool); p, u = place(i, d); le = np.c_[-u[:, 1], u[:, 0]]
        for s, g in ((0, 1), (1, -1)):
            if (D[:, s] > 1.3).sum() < 3: continue
            E, Z = np.nan_to_num(e[:, s:s + 1]), np.nan_to_num(z[:, s:s + 1]); X = lambda v: L.sample(*np.moveaxis(p[:, None] + g * le[:, None] * v[..., None], -1, 0))
            m = np.nanmedian(X(Z + (E - Z) * AT), 1); r = m / np.nanmedian(X(np.maximum(np.minimum(E, Z) - np.array([[1, 1.5, 2, 2.5, 3]]), .3)), 1); k |= ni.uniform_filter1d(((D[:, s] > 1.3) & (m >= 200) & (r > 1.7)).astype(float), 5) > .5
        o.append(np.c_[p, u, k])
    return np.concatenate(o) if o else np.zeros((0, 5))
def back(f):
    q = pickle.load(open(f, 'rb')); z = pickle.load(open(f[:-4] + '.laser', 'rb')); n = 0; r = []
    for (i, d, e), (_, _, l) in zip(q, z):
        if len(d) and C[i] not in ('motorway', 'trunk'): p, u = place(i, d); t, j = TR.query(p, distance_upper_bound=12); ok = np.isfinite(t); j = np.minimum(j, len(OLD) - 1); ok &= abs((u * DIR[j]).sum(1)) > .9; e = e.copy(); e[ok] = l[ok]; n += int(ok.sum())
        r.append((i, d, e))
    if n: pickle.dump(r, open(f + '~', 'wb')); os.rename(f + '~', f)
    return n
if __name__ == '__main__':
    import kerbs_pack as K, kerbs_lines as L; from scipy.spatial import cKDTree
    out, name, epsg = sys.argv[1], sys.argv[2], int(sys.argv[3]); G, s, T = K.load(out, name, epsg); C = s['class']; F = glob.glob(f'{out}/{name}-kerbs/*.pkl')
    with ProcessPoolExecutor(3, initializer=L.start, initargs=(f'{out}/{name}-kerbs',)) as x: S = [r for q in x.map(find, F) for r in q]; A = np.concatenate(list(x.map(apart, F)))
    B = A
    q = [np.c_[place(i, d)] for i, d in S]; main = np.concatenate([a for a, (i, _) in zip(q, S) if C[i] in BIG]); rest = [a for a, (i, _) in zip(q, S) if C[i] not in BIG]
    A = A[A[:, 4] > 0]; free = np.ones(len(A), bool); new = main # along a main street the rebuilt part goes on as long as the two do not agree
    while len(new):
        t, j = cKDTree(new[:, :2]).query(A[:, :2], distance_upper_bound=60); ok = np.isfinite(t) & free; ok[ok] &= abs((A[ok, 2:4] * new[j[ok], 2:]).sum(1)) > .9; free[ok] = False; new = A[ok, :4]; main = np.r_[main, new]
    if name in RAILS:
        import pyarrow.parquet as pq; t = pq.read_table(f'{out}/{name}-r.parquet').to_pydict(); r = shapely.transform(shapely.from_wkb(np.array(t['geometry'], object)), lambda c: np.c_[T.transform(c[:, 0], c[:, 1])])[np.array(t['class'], object) == 'light_rail']
        v = np.concatenate([np.c_[place_on(a, np.arange(0, a.length, 4))] for a in r]); t, j = cKDTree(v[:, :2]).query(B[:, :2], distance_upper_bound=22); x, y = T.transform(*B[:, :2].T, direction='INVERSE'); w = RAILS[name]; ok = np.isfinite(t) & (x > w[0]) & (x < w[2]) & (y > w[1]) & (y < w[3]); ok[ok] &= abs((B[ok, 2:4] * v[j[ok], 2:]).sum(1)) > .9; print(ok.sum(), 'places along the new tram line'); main = np.r_[main, B[ok, :4]]
    Q = np.concatenate([main, *rest]); OLD = Q[:, :2]; DIR = Q[:, 2:]; TR = cKDTree(OLD); np.save(f'{out}/{name}-old.npy', OLD)
    with ProcessPoolExecutor(3) as x: n = sum(x.map(back, F))
    lng, lat = T.transform(*OLD.T, direction='INVERSE'); json.dump(np.c_[lng, lat].round(6).tolist(), open(f'{out}/{name}-old.json', 'w')); print(len(S), 'stretches rebuilt since the city drew its map,', n, 'places back to the survey')
