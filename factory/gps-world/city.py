"""Builds gps-os/world/city/<id>.pack: one city closer to real life, for city.js. Two free sources together:
 - Overture Maps (OpenStreetMap and Microsoft outlines, ODbL): where each building and each mapped tree is;
 - the Government of Canada's laser survey from the air, HRDEM Mosaic, 1 m (Open Government Licence - Canada): how high
   each roof really is, and every tree standing within 45 m of a street, with its real height and width.
Needs: pip install pyarrow shapely numpy scipy rasterio pyproj. About 3 minutes for a city.
  python3 factory/gps-world/city.py 2026-12-16.0 /tmp/city quebec -71.55 46.73 -71.13 46.95
File: 'GCT1', count n, then n zoom-14 squares (x*16384+y, bytes of buildings, bytes of trees), then for each square its
buildings (a gzipped 'building' layer in the map's own tile format) and its trees: the same numbers as in trees.pack, each
followed by one byte: height (2 m + half metres, 6 bits) + 64 * crown (0 not known, 1 wide, 2 round).
world/city/index.json says which city lies where."""
import collections, gzip, json, math, struct, time, shapely.ops
from concurrent.futures import ProcessPoolExecutor
import pyarrow.parquet as pq, rasterio
from pyproj import Transformer
from rasterio.features import rasterize, shapes
from rasterio.windows import from_bounds
from scipy import ndimage as ni
from scipy.spatial import cKDTree
from signs import *
from trees import kind as treekind, merc, spread
NAME, W, S_, E, N = sys.argv[3], *map(float, sys.argv[4:8])
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MAX_RETRY='4', GDAL_HTTP_RETRY_DELAY='1', CURL_CA_BUNDLE=os.environ.get('SSL_CERT_FILE', ''))
if os.environ.get('HTTPS_PROXY'): os.environ['GDAL_HTTP_PROXY'] = os.environ['HTTPS_PROXY']
T = Transformer.from_crs(4326, 3979, always_xy=True)
LASER = '/vsicurl/https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-mosaic-1m/'
# half the width of the asphalt: no tree stands there
HALF = {'motorway': 9, 'trunk': 8, 'primary': 6, 'secondary': 5.5, 'tertiary': 4.5, 'residential': 3.8, 'unclassified': 3.5, 'living_street': 3, 'service': 2, 'unknown': 2}

def fetch(): # what Overture knows, kept in the work folder
    B = box(W, S_, E, N)
    for name, k, f, cols in (('b', 'theme=buildings/type=building/', None, ['id', 'height', 'min_height', 'num_floors', 'has_parts', 'is_underground', 'sources', 'geometry']),
                             ('p', 'theme=buildings/type=building_part/', None, ['building_id', 'height', 'min_height', 'num_floors', 'is_underground', 'geometry']),
                             ('s', 'theme=transportation/type=segment/', F('class').isin(list(HALF)), ['class', 'road_flags', 'geometry']),
                             ('o', 'theme=transportation/type=segment/', F('class').isin(list(HALF)), ['access_restrictions', 'geometry']),
                             ('v', 'theme=transportation/type=segment/', F('class').isin(list(HALF)), ['speed_limits', 'geometry']),
                             ('r', 'theme=transportation/type=segment/', F('class').isin(['tram', 'light_rail']), ['class', 'rail_flags', 'geometry']),
                             ('a', 'theme=addresses/type=address/', None, ['number', 'geometry']),
                             ('w', 'theme=base/type=water/', F('subtype').isin(['river', 'lake', 'stream', 'canal', 'reservoir', 'ocean', 'pond', 'water', 'human_made']), ['subtype', 'geometry']),
                             ('l', 'theme=base/type=infrastructure/', F('class') == 'parking', ['class', 'geometry']),
                             ('t', 'theme=base/type=land/', F('class').isin(['tree', 'tree_row']), ['class', 'source_tags', 'geometry'])):
        p = f'{OUT}/{NAME}-{name}.parquet'
        if not os.path.exists(p): pq.write_table(read(k).to_table(filter=B if f is None else B & f, columns=cols), p)
def geo(t): return shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
def mapped(): # the trees OpenStreetMap has (many are the city's own list), a row = one every 9 m
    t = pq.read_table(f'{OUT}/{NAME}-t.parquet').to_pydict(); MP, MK = [], []; k = [111320 * math.cos(math.radians(S_)), 110540]
    for w, cl, tg in zip(t['geometry'], t['class'], t['source_tags']):
        q = shapely.from_wkb(w)
        if q.geom_type == 'Point': MP.append((q.x, q.y)); MK.append(treekind(tg, False))
        elif q.geom_type == 'LineString':
            m = shapely.transform(q, lambda c: c * k)
            for d in np.arange(0, m.length + .1, 9): r = m.interpolate(d); MP.append((r.x / k[0], r.y / k[1])); MK.append(treekind(tg, True))
    return np.array(MP).reshape(-1, 2), np.array(MK, int)
def proj(g): return shapely.transform(g, lambda c: np.c_[T.transform(c[:, 0], c[:, 1])])
def bridges(g, flags): # the pieces of the streets that are bridges: the edge of a raised deck looks like a row of trees to the laser
    o = []
    for i, f in enumerate(flags):
        for e in f or []:
            if 'is_bridge' not in (e['values'] or []): continue
            a, b = e['between'] or (0, 1); q = shapely.ops.substring(g[i], a, b, normalized=True)
            if q.length: o.append((i, q))
    return o
def read2(k, bx): # height above the ground in a box of the laser survey
    o = []
    for n in ('dsm', 'dtm'):
        with rasterio.open(f'{LASER}{k[0]}_{k[1]}-mosaic-1m-{n}.tif') as d:
            w = from_bounds(*bx, d.transform).round_offsets().round_lengths(); a = d.read(1, window=w, boundless=True, fill_value=d.nodata).astype('f4'); a[(a == d.nodata) | (a < -100)] = np.nan; o.append(a); tr = d.window_transform(w)
    return o[0] - o[1], tr
def beside(a): # outlines traced from a satellite picture lie a metre or two beside the real house: by how much in this square
    x0, y0, k = a; bx = (x0, y0, x0 + 1000, y0 + 1000)
    if k is None: return None
    global AL
    if AL is None: b = pq.read_table(f'{OUT}/{NAME}-b.parquet', columns=['sources', 'geometry']); g = proj(geo(b)); osm = np.array([q[0]['dataset'] == 'OpenStreetMap' for q in b['sources'].to_pylist()]); AL = g, osm, shapely.STRtree(g)
    g, osm, tree = AL; i = tree.query(shapely.box(*bx)); i = i[(shapely.area(g[i]) < 900) & (shapely.area(g[i]) > 50)]
    if len(i) < 40: return None
    for n in range(5):
        try: h, tr = read2(k, bx); break
        except Exception: time.sleep(2 * n + 1)
    h = np.nan_to_num(h); up = np.clip((h - 1.5) / 2, 0, 1) - .7 * np.clip((ni.maximum_filter(abs(h - ni.uniform_filter(h, 3)), 3) - 1.2) / 2, 0, 1); o = [] # flat and high: roofs, not trees
    for m in (osm[i], ~osm[i]):
        if m.sum() < 40: o.append(None); continue
        q = rasterize(((v, 1) for v in g[i[m]]), out_shape=h.shape, transform=tr, dtype='u1').astype('f4'); z = np.array([[(q[6:-6, 6:-6] * up[6 + dy:up.shape[0] - 6 + dy, 6 + dx:up.shape[1] - 6 + dx]).sum() for dx in range(-6, 7)] for dy in range(-6, 7)])
        a, b = np.unravel_index(z.argmax(), z.shape)
        if a in (0, 12) or b in (0, 12): o.append(None); continue
        f = lambda l, c, r: (l - r) / (2 * (l - 2 * c + r) or 1); o.append((b - 6 + f(z[a, b - 1], z[a, b], z[a, b + 1]), -(a - 6 + f(z[a - 1, b], z[a, b], z[a + 1, b])), int(m.sum())))
    return o
AL = None
def moves(ex, J): # the shift for every outline: the usual one of the squares around it
    R = [(x + 500, y + 500, v) for (x, y, k), v in zip(J, ex.map(beside, J, chunksize=4)) if v]; b = pq.read_table(f'{OUT}/{NAME}-b.parquet', columns=['sources', 'geometry']); g = proj(geo(b)); c = shapely.get_coordinates(shapely.centroid(g)); out = np.zeros((len(g), 2))
    osm = np.array([q[0]['dataset'] == 'OpenStreetMap' for q in b['sources'].to_pylist()])
    for n, m in enumerate((osm, ~osm)):
        P = np.array([(x, y, *v[n]) for x, y, v in R if v[n]])
        if len(P) < 5: continue
        i = np.flatnonzero(m); d, near = cKDTree(P[:, :2]).query(c[i], min(9, len(P))); out[i] = np.stack([np.median(P[near, 2], 1), np.median(P[near, 3], 1)], 1)
        out[i[d[:, 0] > 4000]] = 0; print('OpenStreetMap' if n == 0 else 'Microsoft', len(i), 'outlines moved by', np.median(np.hypot(*out[i].T)).round(2), 'm, at most', np.hypot(*out[i].T).max().round(2), 'squares agree within', np.median(np.hypot(P[:, 2] - np.median(P[:, 2]), P[:, 3] - np.median(P[:, 3]))).round(2), flush=True)
    np.save(f'{OUT}/{NAME}-moves.npy', out)
def moved(g): m = np.load(f'{OUT}/{NAME}-moves.npy'); return np.array([shapely.transform(q, lambda c, v=v: c + v) for q, v in zip(g, m)])
def load():
    b, p, s = (pq.read_table(f'{OUT}/{NAME}-{k}.parquet') for k in 'bps')
    B = np.concatenate([moved(proj(geo(b))), proj(geo(p))]) if p.num_rows else moved(proj(geo(b))); S = proj(geo(s))
    s = s.to_pydict(); BR = bridges(S, s['road_flags']); D = np.array([q.buffer(HALF[s['class'][i]] + 6) for i, q in BR]) if BR else np.array([], object)
    lots = proj(geo(pq.read_table(f'{OUT}/{NAME}-l.parquet'))); lots = lots[shapely.area(lots) > 0]; m = mapped()[0]; return B, shapely.STRtree(B), S, s['class'], shapely.STRtree(S), lots, shapely.STRtree(lots), np.c_[T.transform(m[:, 0], m[:, 1])] if len(m) else m, D, shapely.STRtree(D)
ISLE = None
def load_isles(): # kerbs_isles.py finds them later: run city.py again after it
    global ISLE; f = os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{NAME}.isles.json'); g = []
    for q in json.load(open(f)) if os.path.exists(f) else []: c = np.cumsum(np.array(q[1:]).reshape(-1, 2), 0) / 1e6; g.append(shapely.buffer(shapely.make_valid(shapely.Polygon(np.c_[T.transform(c[:, 0], c[:, 1])])), -.3))
    ISLE = np.array(g, object), shapely.STRtree(g)
def disk(r): y, x = np.mgrid[-r:r + 1, -r:r + 1]; return x * x + y * y <= r * r + 1
def ring(r): y, x = np.mgrid[-r:r + 1, -r:r + 1]; a = np.nonzero(abs(np.hypot(x, y) - r) <= .5); return a[0] - r, a[1] - r
RINGS = [ring(r) for r in range(1, 8)]
def steps(h, leaves, m, deep=0): # a roof with a clear step (a tower on its base): [(where, height)], the lowest part last
    v = h[m]; lo, hi = np.percentile(v, (10, 96)); mid = [(m, float(np.median(v)))]
    if len(v) < 120 or hi - lo < 4 or deep > 2: return mid
    e = np.linspace(lo, hi, 33); n = np.histogram(v, e)[0]; c = (e[1:] + e[:-1]) / 2; w = np.cumsum(n); t = np.cumsum(n * c)
    with np.errstate(all='ignore'): k = np.nanargmax((t[-1] * w / w[-1] - t) ** 2 / (w * (w[-1] - w)))
    up, n = ni.label(ni.binary_opening(m & (h > e[k + 1]), np.ones((3, 3)))); out, rest = [], m.copy()
    for i in range(1, n + 1):
        q = up == i
        if q.sum() < 40 or np.median(leaves[ni.binary_erosion(q) if q.sum() > 90 else q]) > .3: continue # a tree over the roof
        rest &= ~q; out.append(q)
    if not out or rest.sum() < 30 : return mid
    base = float(np.median(h[rest])); res = []
    for q in out:
        a = steps(h, leaves, q, deep + 1)
        res += [z for z in a if z[1] > base + 2.5]
    return res + [(rest, base)]
def survey(x0, y0, size, k, B, BT, S, C, ST, LT, LTT, M, D, DT, pad=20): # one square of the laser survey: roof heights and trees
    bx = (x0 - pad, y0 - pad, x0 + size + pad, y0 + size + pad); o = []
    for n in ('dsm', 'dtm'):
        with rasterio.open(f'{LASER}{k[0]}_{k[1]}-mosaic-1m-{n}.tif') as d:
            w = from_bounds(*bx, d.transform).round_offsets().round_lengths(); a = d.read(1, window=w, boundless=True, fill_value=d.nodata).astype('f4'); a[(a == d.nodata) | (a < -100)] = np.nan; o.append(a); tr = d.window_transform(w)
    h = o[0] - o[1]; no = ~np.isfinite(h); h[no] = 0; sh = h.shape; q = shapely.box(*bx); H = {}
    bi = BT.query(q); ids = np.zeros(sh, 'i4'); road = np.zeros(sh, 'u1'); near = road
    if len(bi):
        ids = rasterize(((B[i], n + 1) for n, i in sorted(enumerate(bi), key=lambda e: -B[e[1]].area)), out_shape=sh, transform=tr, dtype='i4')
        core = np.where(ni.minimum_filter(ids, 3) == ids, ids, 0) # one step in from the walls
        for lab in (core, ids):
            ok = (lab > 0) & ~no; v = h[ok]; l = lab[ok]; od = np.lexsort((v, l)); l = l[od]; v = v[od]; u, st = np.unique(l, return_index=True); en = np.r_[st[1:], len(l)]
            for a, s, e in zip(u, st, en):
                if a not in H and e - s >= 6: H[a] = tuple(float(v[s + int((e - s) * f)]) for f in (.15, .5, .85)) + (int(e - s),)
        H = {int(bi[a - 1]): v for a, v in H.items()}; up = {}
        lv = ni.uniform_filter(abs(h - ni.uniform_filter(h, 3)), 3)
        for n, v in enumerate(ni.median(lv, core, np.arange(1, len(bi) + 1)) if core.any() else []): # tree tops where a house should be: built after the survey
            if v > .8 and H.get(int(bi[n]), (0,) * 4)[3] > 40: del H[int(bi[n])]
        for n, sl in enumerate(ni.find_objects(ids)):
            i = int(bi[n])
            if sl is None or i not in H or H[i][3] < 120 or H[i][2] < 6: continue
            a = steps(h[sl], lv[sl], (ids[sl] == n + 1) & ~no[sl])
            if len(a) < 2: continue
            t = tr * rasterio.Affine.translation(sl[1].start, sl[0].start); ps = []
            for m, z in a[:-1]:
                for g, _ in shapes(m.astype('u1'), mask=m, transform=t):
                    g = shapely.intersection(shapely.simplify(shapely.geometry.shape(g), 1.2), shapely.box(x0, y0, x0 + size, y0 + size)); ps += [(q, z) for q in shapely.get_parts(g) if q.geom_type == 'Polygon' and q.area > 30]
            H[i] = (a[-1][1],) * 3 + (H[i][3], ps)
    si = ST.query(q)
    if len(si):
        road = rasterize(((S[i].buffer(HALF[C[i]], cap_style='flat'), 1) for i in si), out_shape=sh, transform=tr, dtype='u1')
        di = DT.query(q); road = np.maximum(road, rasterize(((D[i], 1) for i in di), out_shape=sh, transform=tr, dtype='u1')) if len(di) else road
        near = rasterize(((S[i].buffer(45), 1) for i in si), out_shape=sh, transform=tr, dtype='u1')
    if ISLE is None: load_isles()
    for i in ISLE[1].query(q): road[rasterize([(ISLE[0][i], 1)], out_shape=sh, transform=tr, dtype='u1') > 0] = 0 # trees do stand on the middle strip of a divided street
    bm = ni.binary_dilation(ids > 0); hh = np.clip(h, 0, 45); c = np.where(bm, 0, hh); s = ni.gaussian_filter(c, 0.9)
    top = s >= np.where(s > 13, ni.maximum_filter(s, footprint=disk(3)), ni.maximum_filter(s, footprint=disk(2)))
    m = np.flatnonzero((M[:, 0] >= x0) & (M[:, 0] < x0 + size) & (M[:, 1] >= y0) & (M[:, 1] < y0 + size)) if len(M) else np.zeros(0, int)
    tall = np.c_[m, ni.maximum_filter(s, 5)[(tr.f - M[m, 1]).astype(int), (M[m, 0] - tr.c).astype(int)]] if len(m) else np.zeros((0, 2))
    r, cc = np.nonzero(top & (s > 2.3) & (near > 0) & (road == 0) & ~bm)
    ok = (r >= pad) & (r < sh[0] - pad) & (cc >= pad) & (cc < sh[1] - pad); r = r[ok]; cc = cc[ok]
    if not len(r): return H, np.zeros((0, 4)), tall
    top = ni.maximum_filter(c, 3)[r, cc]; at = lambda a: c[r[:, None] + a[0], cc[:, None] + a[1]]
    p = np.stack([np.median(at(a), 1) for a in RINGS], 1); l1, l2 = (np.percentile(at(a), 25, axis=1) for a in RINGS[:2])
    leaves = ni.uniform_filter(abs(hh - ni.uniform_filter(hh, 3)), 5)[r, cc] # a roof or a truck is smooth, a wire or a pole is all jumps
    li = LTT.query(q); lot = rasterize(((LT[i], 1) for i in li), out_shape=sh, transform=tr, dtype='u1')[r, cc] > 0 if len(li) else np.zeros(len(r), bool)
    ok = (top >= 3.5) & (l1 > .6 * top) & (p[:, 1] > .45 * top) & (l2 > .2 * top) & (leaves > .12) & ~((leaves > .75) & (l2 < .5 * top))
    ok &= ~lot | ((top > 4.5) & (l2 > .5 * top) & (p[:, 2] > .35 * top)) # a lamp post in a parking lot looks like a small pointed tree
    out = p < .5 * top[:, None]; wide = np.where(out.any(1), out.argmax(1) + 1, 8) / top # crown radius against the height
    # which of the tree pictures has that shape: 1 pointed like a spruce, 2 slim, 3 oval, 4 wide, 5 round
    shape = np.select([(p[:, 1] < .66 * top) & (top > 6), wide < .24, wide < .34, wide > .48], [1, 2, 3, 4], 5)
    return H, np.c_[tr.c + cc + .5, tr.f - r - .5, top, shape][ok], tall
WORK = None
def job(a):
    global WORK
    if WORK is None: WORK = load()
    x, y, k = a
    if k is None or not len(WORK[4].query(shapely.box(x, y, x + 1000, y + 1000), predicate='intersects')): return {}, None, None
    for n in range(5):
        try: return survey(x, y, 1000, k, *WORK)
        except Exception as e: err = e; time.sleep(2 * n + 1)
    raise err

def vi(o, v):
    while v > 127: o.append(v & 127 | 128); v >>= 7
    o.append(v)
def field(o, n, b): vi(o, n * 8 + 2); vi(o, len(b)); o += b
def layer(items): # [(polygon in tile units, height, base)] -> a gzipped 'building' layer
    vals, L = {}, bytearray(); field(L, 1, b'building'); val = lambda v: vals.setdefault(v, len(vals))
    for n, (g, h, m) in enumerate(items):
        f, geom, X, Y = bytearray(), bytearray(), 0, 0
        for q in shapely.get_parts(g):
            for i, r in enumerate(shapely.get_rings(q)):
                c = np.round(shapely.get_coordinates(r)[:-1]).astype(int); c = c[np.r_[True, np.any(np.diff(c, axis=0), axis=1)]]
                if len(c) > 1 and (c[0] == c[-1]).all(): c = c[:-1]
                a = int(np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1]))
                if len(c) < 3 or not a:
                    if i: continue
                    break
                if (a > 0) != (i == 0): c = c[::-1] # outer rings one way, holes the other
                for j, (x, y) in enumerate(c.tolist()):
                    if j == 0: vi(geom, 9)
                    if j == 1: vi(geom, (len(c) - 1) * 8 + 2)
                    for d in (x - X, y - Y): vi(geom, d * 2 if d >= 0 else -d * 2 - 1)
                    X, Y = x, y
                vi(geom, 15)
        if not geom: continue
        tg = bytearray(); vi(tg, 0); vi(tg, val(h)); vi(tg, 1); vi(tg, val(m))
        vi(f, 8); vi(f, n + 1); field(f, 2, tg); vi(f, 24); vi(f, 3); field(f, 4, geom); field(L, 2, f)
    field(L, 3, b'render_height'); field(L, 3, b'render_min_height')
    for v in vals: field(L, 4, b'\x19' + struct.pack('<d', v))
    vi(L, 40); vi(L, 4096); vi(L, 120); vi(L, 2); o = bytearray(); field(o, 3, L); return gzip.compress(bytes(o), 9, mtime=0)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True); fetch(); t0 = time.time()
    tiles = {}
    for a in range(1, 14):
        for b in range(1, 8):
            try: tiles[a, b] = rasterio.open(f'{LASER}{a}_{b}-mosaic-1m-dsm.tif').bounds
            except Exception: pass
    at = lambda x, y: next((k for k, b in tiles.items() if b.left <= x < b.right and b.bottom <= y < b.top), None)
    X, Y = zip(*[T.transform(a, b) for a in np.linspace(W, E, 20) for b in np.linspace(S_, N, 20)])
    J = [(x, y, at(x + 500, y + 500)) for x in range(int(min(X) // 1000) * 1000, int(max(X)), 1000) for y in range(int(min(Y) // 1000) * 1000, int(max(Y)), 1000)]
    H, TR, TA, UP = {}, [], [], {}
    with ProcessPoolExecutor(int(os.environ.get('JOBS', 8))) as ex: moves(ex, J)
    with ProcessPoolExecutor(int(os.environ.get('JOBS', 8))) as ex:
        for h, t, m in ex.map(job, J):
            for u, v in h.items():
                if len(v) > 4: UP.setdefault(u, []).extend(v[4])
                if u not in H or v[3] > H[u][3]: H[u] = v
            if t is not None: TR.append(t); TA.append(m)
    TR = np.concatenate(TR); TA = np.concatenate(TA); print(len(J), 'squares', len(H), 'roofs', len(TR), 'trees', round(time.time() - t0), 's', flush=True)

    # ---------- buildings ----------
    b, p, s = (pq.read_table(f'{OUT}/{NAME}-{k}.parquet').to_pydict() for k in 'bps'); nb = len(b['id'])
    G = np.array([shapely.from_wkb(w) for w in b['geometry'] + p['geometry']]); G[:nb] = shapely.transform(moved(proj(G[:nb])), lambda c: np.c_[T.transform(c[:, 0], c[:, 1], direction='INVERSE')]); how = collections.Counter()
    how = collections.Counter()
    ar = shapely.area(G) * 111320 * math.cos(math.radians((S_ + N) / 2)) * 110540
    get = lambda k, i: b[k][i] if i < nb else p[k][i - nb]
    def height(i):
        said = get('height', i) or (get('num_floors', i) or 0) * 3.2 or None
        if i not in H or H[i][2] < 2.2: how['said' if said else 'not known'] += 1; return said or 5 # built after the survey: as before
        lo, mid, hi, n = H[i][:4]
        if said and said > max([hi, *(z for _, z in UP.get(i, []))]) + 8: how['said, taller than the survey'] += 1; return said # a new tower where a small one stood
        if ar[i] < 300 and hi - lo > 5: mid = hi = lo if mid - lo > 4 else mid # a house under a big tree
        how['measured'] += 1; return max(2.5, (mid + hi) / 2 if hi - mid < 3 else mid)
    kids = collections.defaultdict(list)
    for j, k in enumerate(p['building_id']): kids[k].append(nb + j)
    shape = [] # (outline, height, base)
    for i in range(nb):
        if b['is_underground'][i] or ar[i] < 9: continue
        k = [j for j in kids.get(b['id'][i], []) if not get('is_underground', j)]
        if k and sum(ar[j] for j in k if (get('min_height', j) or 0) < 4) > .6 * ar[i]: # landmarks drawn in several pieces
            for j in k: m = get('min_height', j) or 0; shape.append((G[j], max(get('height', j) or height(j), m + 1), m))
            how['in pieces'] += 1; continue
        m = b['min_height'][i] or 0; h = max(height(i), m + 1); shape.append((G[i], h, m))
        if h > m + 1 and i in UP:
            for q, z in UP[i]: # the higher parts of the roof
                if z > h + 2: shape.append((shapely.transform(q, lambda c: np.c_[T.transform(c[:, 0], c[:, 1], direction='INVERSE')]), z, m)); how['higher parts'] += 1
    print(len(shape), 'buildings', dict(how), flush=True)
    new = np.array([i for i in range(nb) if ar[i] > 45 and (i not in H or H[i][2] < 2.2)], int)
    if len(new): # the wood that stood where a new house is has gone, and so have the trees right beside it
        q = proj(G[new]); tt = shapely.STRtree(shapely.points(TR[:, :2])); a = proj(geo(pq.read_table(f'{OUT}/{NAME}-a.parquet', columns=['geometry']))); a = np.delete(a, np.unique(shapely.STRtree(a).query(proj(G[:nb]), predicate='dwithin', distance=28)[1])); print(len(a), 'house numbers with no house drawn') # a street of new houses that no map has drawn yet: their trees went too
        bad = np.unique(np.r_[tt.query(q, predicate='dwithin', distance=9)[1], tt.query(a, predicate='dwithin', distance=14)[1]]); TR = np.delete(TR, bad, 0); print(len(new), 'houses newer than the survey,', len(bad), 'trees beside them gone', flush=True)
    w = proj(geo(pq.read_table(f'{OUT}/{NAME}-w.parquet', columns=['geometry']))); w = w[shapely.area(w) > 60]; w = shapely.buffer(shapely.make_valid(w), -2.5); w = w[~shapely.is_empty(w)] # a tree in the water is the side of a bridge, a boat or a crane
    bad = np.unique(shapely.STRtree(shapely.points(TR[:, :2])).query(w, predicate='intersects')[1]); TR = np.delete(TR, bad, 0); print(len(bad), 'trees in the water gone', flush=True)
    # ---------- trees: the survey's, with the kind OpenStreetMap knows; and the mapped trees the survey did not see (young ones) ----------
    lng, lat = T.transform(TR[:, 0], TR[:, 1], direction='INVERSE'); c = np.c_[lng, lat]; hs = TR[:, 2]; sh = TR[:, 3].astype(int)
    K = np.array([0, 1, 2, 3, 0, 0])[sh]; crown = np.array([0, 0, 0, 0, 1, 2])[sh]
    MP, MK = mapped(); MH = np.zeros(len(MP)); MH[TA[:, 0].astype(int)] = TA[:, 1]; young = np.zeros(len(MP), bool)
    if len(MP):
        m = np.c_[T.transform(MP[:, 0], MP[:, 1])]; kd = cKDTree(TR[:, :2]); d, i = kd.query(m); young = d > 5; ok = (d < 4) & (MK > 0); K[i[ok]] = MK[ok]; crown[i[ok]] = 0
        young &= ~np.isin(np.arange(len(MP)), shapely.STRtree(shapely.points(MP)).query(G, predicate='intersects')[1])
        c = np.concatenate([c, MP[young]]); hs = np.r_[hs, np.clip(MH[young], 3.5, 30)]; K = np.r_[K, MK[young]]; crown = np.r_[crown, np.zeros(young.sum(), int)]
    print(len(MP), 'mapped trees,', int(young.sum()), 'more than the survey counted,', int((MH[young] < 3).sum()), 'of them young; kinds', np.bincount(K), flush=True)

    # ---------- the squares wholly inside the area ----------
    Z = 16384; (x0, x1), (y1, y0) = merc(np.array([[W, S_], [E, N]])); x0, y0, x1, y1 = math.ceil(x0 * Z), math.ceil(y0 * Z), math.floor(x1 * Z), math.floor(y1 * Z)
    GT = shapely.transform(np.array([q[0] for q in shape]), lambda c: np.c_[merc(c)] * Z * 4096); tree = shapely.STRtree(GT)
    x, y = merc(c); x = x * Z; y = y * Z; cell = x.astype(int) * Z + y.astype(int)
    code = spread(((x % 1) * 2048).astype(int)) | spread(((y % 1) * 2048).astype(int)) << 1; more = np.clip(np.round((hs - 2) * 2), 0, 63).astype(int) + 64 * crown
    od = np.lexsort((code, cell)); order = collections.defaultdict(list)
    for i in od: order[int(cell[i])].append(i)
    head, body, sb, st_ = [], [], 0, 0
    for X in range(x0, x1):
        for Y in range(y0, y1):
            q = shapely.box(X * 4096 - 64, Y * 4096 - 64, X * 4096 + 4160, Y * 4096 + 4160); items = []
            for i in tree.query(q, predicate='intersects'):
                g = GT[i] if shapely.covers(q, GT[i]) else shapely.intersection(shapely.make_valid(GT[i]), q)
                g = shapely.simplify(shapely.transform(g, lambda c: c - [X * 4096, Y * 4096]), 0.45)
                g = shapely.MultiPolygon([z for z in shapely.get_parts(g) if z.geom_type == 'Polygon' and z.area > 1])
                if len(shapely.get_parts(g)): items.append((g, round(shape[i][1] * 2) / 2, round(shape[i][2] * 2) / 2))
            bl = layer(items); tr, z = bytearray(), 0
            for i in order.get(X * Z + Y, []):
                v = int(code[i])
                if v == z and tr: continue
                vi(tr, (v - z) * 4 + int(K[i])); tr.append(int(more[i])); z = v
            head.append(struct.pack('<III', X * Z + Y, len(bl), len(tr))); body += [bl, bytes(tr)]; sb += len(bl); st_ += len(tr)
    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/city'); os.makedirs(d, exist_ok=True)
    f = f'{d}/{NAME}.pack'; open(f, 'wb').write(b'GCT1' + struct.pack('<I', len(head)) + b''.join(head) + b''.join(body))
    idx = json.load(open(f'{d}/index.json')) if os.path.exists(f'{d}/index.json') else {}
    idx[NAME] = [x0, y0, x1, y1, time.strftime('%Y%m%d'), *idx.get(NAME, [])[5:]]; json.dump(idx, open(f'{d}/index.json', 'w'), indent=1)
    print(len(head), 'squares; buildings', round(sb / 1e6, 2), 'MB, trees', round(st_ / 1e6, 2), 'MB', round(time.time() - t0), 's')
