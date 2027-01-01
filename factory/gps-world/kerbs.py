"""Measures the real streets of a city, kerb to kerb, from the Government of Canada's laser survey seen from the air
(CanElevation point clouds, Open Government Licence - Canada, about 20 points a square metre). Asphalt sends back little
light, grass and concrete much more, and a kerb is a small step up: so for every street, every 5 m, where the asphalt really
starts and ends on both sides of the line OpenStreetMap drew.
Needs: pip install pyarrow shapely numpy scipy pyproj laspy[lazrs] requests. city.py must have run first (its street file).
  python3 factory/gps-world/kerbs.py measure /tmp/city quebec 2960 QC/Quebec_Levis_2017      (about 40 minutes for a city)
One small file per square kilometre stays in the work folder, so it can be stopped and started again. kerbs_pack.py goes on from there."""
import io, json, os, pickle, re, struct, sys, time, warnings
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
import numpy as np, requests, laspy, shapely, pyarrow.parquet as pq
from pyproj import Transformer
from scipy import ndimage as ni
warnings.filterwarnings('ignore')
B = 'https://canelevation-lidar-point-clouds.s3.ca-central-1.amazonaws.com/'; RES = .25; OFF = np.arange(-20, 20.01, .25); STEP = 5
def listing(p):
    o, t = [], ''
    while True:
        r = requests.get(B, params={'list-type': 2, 'prefix': f'pointclouds_nuagespoints/{p}/', **({'continuation-token': t} if t else {})}, timeout=60).text
        o += [k for k in re.findall('<Key>([^<]*)', r) if k.endswith('.laz')]; m = re.search('<NextContinuationToken>([^<]*)', r)
        if not m: return o
        t = m[1]
def head(k): # where a square lies: the first bytes of its file say it
    for n in range(5):
        try: b = requests.get(B + k, headers={'Range': 'bytes=0-374'}, timeout=30).content; d = struct.unpack('<6d', b[179:227]); return k, (d[1], d[3], d[0], d[2])
        except Exception: time.sleep(n)
def raster(k, q): # the ground from above: light sent back, height, number of points. Newer surveys keep the light in 16 bits, squeezed: stretched back here
    for n in range(5):
        try: b = requests.get(B + k, timeout=300).content; break
        except Exception: time.sleep(5 * n)
    x0, y1 = np.floor(q[0]), np.ceil(q[3]); w, h = int((q[2] - x0) / RES) + 2, int((y1 - q[1]) / RES) + 2; I = np.zeros(w * h, 'f4'); Z = I.copy(); N = I.copy()
    with laspy.open(io.BytesIO(b)) as f:
        oz = f.header.z_min; m = 0
        for p in f.chunk_iterator(4_000_000):
            c = np.asarray(p.classification); g = (c == 2) | (c == 11); i = ((y1 - np.asarray(p.y)[g]) / RES).astype(int) * w + ((np.asarray(p.x)[g] - x0) / RES).astype(int)
            v = np.asarray(p.intensity)[g].astype('f4'); m = m or (np.median(v) if v.size else 0) # one scale for the whole square
            I += np.bincount(i, 20 * np.exp((v - 25000) / 12000) if m > 12000 else v / 60 if m > 1000 else v, len(I)).astype('f4'); Z += np.bincount(i, np.asarray(p.z)[g] - oz, len(I)).astype('f4'); N += np.bincount(i, minlength=len(I)).astype('f4')
    return I.reshape(h, w), Z.reshape(h, w), N.reshape(h, w), x0, y1
def sections(I, Z, N, x0, y1, line): # across the street: usual light and height at every quarter metre, over 16 m along it
    n = max(2, int(line.length) + 1); d = np.linspace(0, line.length, n); at = lambda v: shapely.get_coordinates(shapely.line_interpolate_point(line, np.clip(v, 0, line.length)))
    p = at(d); u = at(d + 3) - at(d - 3); u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]; left = np.c_[-u[:, 1], u[:, 0]]
    i = ((y1 - p[:, None, 1] - left[:, None, 1] * OFF) / RES).astype(int); j = ((p[:, None, 0] + left[:, None, 0] * OFF - x0) / RES).astype(int); ok = (i >= 0) & (j >= 0) & (i < I.shape[0]) & (j < I.shape[1]); i[~ok] = 0; j[~ok] = 0
    c = np.where(ok, N[i, j], 0); v = np.where(c > 0, I[i, j] / np.maximum(c, 1), np.nan); z = np.where(c > 0, Z[i, j] / np.maximum(c, 1), np.nan)
    base = np.nanmedian(z[:, abs(OFF) < 2.5], 1); good = np.isfinite(base)
    if good.sum() < 3: return None
    z = z - ni.uniform_filter1d(np.interp(np.arange(n), np.flatnonzero(good), base[good]), 9, mode='nearest')[:, None]; k = np.arange(0, n, STEP)
    a = [(slice(max(0, c - 8), c + 9)) for c in k]
    return p[k], left[k], np.stack([np.nanmedian(v[s], 0) for s in a]), np.stack([np.nanmedian(z[s], 0) for s in a])
def edges(V, H, lim=17): # metres from the line to the edge of the asphalt, left and right; nan = not to be seen
    o = np.full((len(V), 2), np.nan); c = len(OFF) // 2; x = np.arange(len(OFF))
    for s in range(len(V)):
        ok = np.isfinite(V[s])
        if ok[c - 10:c + 11].sum() < 8: continue
        v = ni.median_filter(np.interp(x, x[ok], V[s][ok]), 3); h = np.interp(x, x[ok], H[s][ok]); road = np.percentile(v[c - 10:c + 11], 40)
        for e, side in enumerate((1, -1)):
            hh, vv, kk = h[c::side], v[c::side], ok[c::side]
            for t in range(4, lim * 4):
                up = np.median(hh[t + 2:t + 5]) - np.median(hh[t - 3:t]) > .07 # the kerb: a step up that stays up
                light = np.median(vv[t:t + 4]) > road * 1.45 + 6 and np.median(vv[t:t + 8]) > road * 1.3 + 4 # or the ground turns lighter and stays so
                if up or light:
                    # (the step is seen a quarter to half a metre before the kerb itself)
                    w = t # a row of parked cars hides the ground: the kerb is on their far side, where the ground is seen again
                    if not kk[t - 2:t + 2].all():
                        while w < t + 10 and not kk[w:w + 2].all(): w += 1
                    if kk[w:w + 2].all() and w < t + 10: o[s, e] = OFF[c + w] + (.25 if light or w > t else .5)
                    elif kk[t:t + 4].any(): o[s, e] = OFF[c + t] + (.25 if light else .5)
                    break
    return o
W = None
def job(a):
    k, q, out, epsg = a; global W
    if os.path.exists(out): return 0
    if W is None:
        T = Transformer.from_crs(4326, epsg, always_xy=True); s = pq.read_table(f'{sys.argv[2]}/{sys.argv[3]}-s.parquet').to_pydict()
        g = np.array([shapely.transform(shapely.from_wkb(w), lambda c: np.c_[T.transform(c[:, 0], c[:, 1])]) for w in s['geometry']]); W = g, s['class'], shapely.STRtree(g)
    G, C, TR = W; bx = shapely.box(*q); ids = [i for i in TR.query(bx, predicate='intersects') if C[i] not in ('unknown', 'service')]
    if not ids: pickle.dump([], open(out, 'wb')); return 0
    I, Z, N, x0, y1 = raster(k, q); o = []
    for i in ids:
        L = G[i]; r = None
        for l in shapely.get_parts(shapely.intersection(L, bx)):
            if l.geom_type != 'LineString' or l.length < 3: continue
            r = sections(I, Z, N, x0, y1, l)
            if r: o.append((i, shapely.line_locate_point(L, shapely.points(r[0])).astype('f4'), edges(r[2], r[3]).astype('f4')))
    v = np.where(N > 0, np.clip(I / np.maximum(N, 1), 1, 255), 0).astype('u1'); pickle.dump(o, open(out + '~', 'wb')); os.rename(out + '~', out)
    from rasterio.features import rasterize; from rasterio.transform import from_origin; b2 = shapely.box(q[0] - 60, q[1] - 60, q[2] + 60, q[3] + 60)
    v = v * rasterize([(shapely.buffer(shapely.union_all(shapely.intersection(G[TR.query(b2, predicate='intersects')], b2)), 60), 1)], v.shape, transform=from_origin(x0, y1, RES, RES), dtype='u1') # only what lies near a street: a third of the room on disk
    import zlib; open(out[:-4] + '.img', 'wb').write(struct.pack('<4d', x0, y1, *v.shape) + zlib.compress(v.tobytes(), 1)) # the picture from above, to look at
    return len(o)
if __name__ == '__main__':
    out, name, epsg, src = sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5:]; d = f'{out}/{name}-kerbs'; os.makedirs(d, exist_ok=True); t = time.time()
    f = f'{d}/squares.json'
    if not os.path.exists(f):
        with ThreadPoolExecutor(16) as e: json.dump([h for s in src for h in e.map(head, listing(s)) if h], open(f, 'w'))
    s = pq.read_table(f'{out}/{name}-s.parquet', columns=['geometry']).column(0).to_pylist(); b = shapely.bounds(shapely.from_wkb(s)); T = Transformer.from_crs(4326, epsg, always_xy=True)
    x, y = T.transform([b[:, 0].min(), b[:, 0].max()] * 2, [b[:, 1].min()] * 2 + [b[:, 1].max()] * 2); x = np.array(x); y = np.array(y)
    J = [(k, q, f'{d}/{os.path.basename(k)[:-9]}.pkl', epsg) for k, q in json.load(open(f)) if q[0] < x.max() and q[2] > x.min() and q[1] < y.max() and q[3] > y.min()]; print(len(J), 'squares', flush=True); n = 0
    with ProcessPoolExecutor(int(os.environ.get('JOBS', 4))) as e:
        for i, r in enumerate(e.map(job, J)):
            n += r
            if i % 20 == 19: print(i + 1, 'done', n, 'pieces of street', round(time.time() - t), 's', flush=True)
    print('all done', n, round(time.time() - t), 's')
