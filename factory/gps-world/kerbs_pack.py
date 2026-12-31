"""Second half of kerbs.py: cleans the measured edges and writes them where the app reads them.
  python3 factory/gps-world/kerbs_pack.py /tmp/city quebec 2960
gps-os/world/city/<id>.kerbs: 'GKB2', count, then (zoom-14 square x*16384+y, bytes) and for each square a gzipped list of
streets: number of points, then for each point x, y (1/8192 of the square, steps from the one before), the edge on the left
and on the right of the line in decimetres (steps too), all zigzag varints. Two directions
on the same asphalt share it by their numbers of lanes. Then the middle of the painted lanes, left of the line in decimetres, and the
width of one lane in centimetres: 0 = the lines could not be read, 1 = no line is painted (kerbs_lines.py)."""
import collections, glob, gzip, json, math, os, pickle, struct, sys, time, numpy as np, shapely, pyarrow.parquet as pq
from pyproj import Transformer
from scipy import ndimage as ni
from trees import merc
import kerbs_lines
CLS = {'motorway': 0, 'trunk': 1, 'primary': 2, 'secondary': 3, 'tertiary': 4}
def lanes(T): # the lane counts, from lanes.pack: one-way streets, or all
    b = gzip.decompress(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/lanes.pack'), 'rb').read()); n, = struct.unpack_from('<I', b, 4); o = 8 + n * 12; G, N = [], []; p = 0
    def vi():
        nonlocal p
        r = s = 0
        while True:
            y = b[p]; p += 1; r |= (y & 127) << s; s += 7
            if y < 128: return (r >> 1) ^ -(r & 1)
    for i in range(n):
        _, w, x = struct.unpack_from('<III', b, 8 + i * 12); p = o; end = o + w
        while p < end:
            h, q, fb, m = b[p:p + 4]; p += 4; p += (fb & 15 if q & 1 else 0) + (fb >> 4 if q & 2 else 0); c = vi(); X, Y = struct.unpack_from('<ii', b, p); p += 8; l = [(X, Y)]
            for _ in range(1, c): X += vi(); Y += vi(); l.append((X, Y))
            if len(set(l)) > 1 and BOX[0] < l[0][0] / 1e5 < BOX[2] and BOX[1] < l[0][1] / 1e5 < BOX[3]: G.append(shapely.LineString(np.c_[T.transform(*(np.array(l[::-1] if h & 2 else l) / 1e5).T)])); N.append((q >> 2, h & 1, h >> 7))
        o += w + x
    return np.array(G), N, shapely.STRtree(G)
def count(LN, p, u, any_=False): # lanes of the one-way street at p toward u; 0 = not known
    G, N, TR = LN; best = (4, 0)
    for j in TR.query(shapely.Point(p), predicate='dwithin', distance=4):
        if not any_ and (not N[j][1] or N[j][2]): continue
        t = G[j].line_locate_point(shapely.Point(p)); v = head(G[j], np.array([t]))[0]; k = G[j].distance(shapely.Point(p))
        if abs(v @ u) > .93 and k < best[0]: best = (k, N[j][0])
    return best[1]
MAX = {'residential': 15, 'living_street': 13, 'unclassified': 16, 'tertiary': 19, 'secondary': 26, 'primary': 30, 'trunk': 32, 'motorway': 34}
def load(out, name, epsg):
    s = pq.read_table(f'{out}/{name}-s.parquet').to_pydict(); T = Transformer.from_crs(4326, epsg, always_xy=True)
    G = np.array([shapely.transform(shapely.from_wkb(w), lambda c: np.c_[T.transform(c[:, 0], c[:, 1])]) for w in s['geometry']]); return G, s, T
def raw(out, name):
    A = collections.defaultdict(list)
    for f in glob.glob(f'{out}/{name}-kerbs/*.pkl'):
        for i, d, e in pickle.load(open(f, 'rb')): A[i].append((d, e))
    for i, v in A.items(): d = np.concatenate([a for a, _ in v]); e = np.concatenate([b for _, b in v]); o = np.argsort(d); yield i, d[o].astype(float), e[o].astype(float)
def head(L, d): a = shapely.get_coordinates(shapely.line_interpolate_point(L, np.maximum(d - 3, 0))); b = shapely.get_coordinates(shapely.line_interpolate_point(L, np.minimum(d + 3, L.length))); u = b - a; return u / np.maximum(np.hypot(*u.T), 1e-9)[:, None]
def clean(G, C, FL, tree, i, d, e, why):
    L = G[i]; n = len(d); u = head(L, d); P = shapely.get_coordinates(shapely.line_interpolate_point(L, d)); left = np.c_[-u[:, 1], u[:, 0]]
    e = e.copy(); shared = np.zeros(n, bool); twin = np.full(n, np.nan); busy = np.zeros(n, bool)
    for f in FL[i] or []: # no ground to see on a bridge
        if 'is_bridge' in (f['values'] or []): a, b = f['between'] or (0, 1); busy |= (d > a * L.length - 12) & (d < b * L.length + 12)
    for j in tree.query(L, predicate='dwithin', distance=26):
        if j == i or C[j] in ('unknown', 'service'): continue
        o = G[j]; x = shapely.intersection(L, o)
        for q in shapely.get_parts(x):
            if q.geom_type != 'Point': continue
            k = L.line_locate_point(q); v = head(o, np.array([o.line_locate_point(q)]))[0]; w = head(L, np.array([k]))[0]
            if abs(v @ w) < .9: busy |= abs(d - k) < (13 if C[j] in ('residential', 'living_street', 'unclassified') else 17) # the kerb opens where another street comes in
        if C[j] != C[i]: continue
        t = shapely.line_locate_point(o, shapely.points(P)); ins = (t > .5) & (t < o.length - .5)
        if not ins.any(): continue
        Q = shapely.get_coordinates(shapely.line_interpolate_point(o, t)); v = head(o, t); side = ((Q - P) * left).sum(1); par = ins & (abs((u * v).sum(1)) > .93)
        same = par & (side > 1) & ((u * v).sum(1) < 0) & np.where(np.isfinite(e[:, 0]), e[:, 0] > side + 1, False); shared |= same; twin[same] = side[same]
        r = par & (side < -1) & np.where(np.isfinite(e[:, 1]), e[:, 1] > -side, False); e[r, 1] = np.nan # something parallel on the right on the same asphalt: a ramp or a service lane
        f = par & (side > 1) & ((u * v).sum(1) > 0) & np.where(np.isfinite(e[:, 0]), e[:, 0] > side, False); e[f, 0] = np.nan
    R = e[:, 1]; Lf = e[:, 0]; Lf[busy] = np.nan; R[busy] = np.nan; big = MAX[C[i]]
    wide = Lf + R; bad = (wide > np.where(shared, 1.6 * big, big)) | (wide < 4.2); Lf[bad] = np.nan; R[bad] = np.nan
    if len(d) > 5: # a stretch far wider than the rest of the same street is an open parking lot beside it
        for own in (~shared, shared):
            w = (Lf + R)[own & np.isfinite(Lf + R)]
            if len(w) > 4: m = np.percentile(w, 35); b = own & (Lf + R > m * 1.45 + 1.5); Lf[b] = np.nan; R[b] = np.nan
    for own in (~shared, shared): # one place that disagrees with the ones around it is a driveway, a car or a shadow
        k = np.flatnonzero(own & np.isfinite(Lf + R))
        if len(k) > 2:
            b = np.zeros(len(k), bool)
            for v in (Lf[k], R[k]): b |= abs(v - ni.median_filter(v, min(9, len(k)), mode='nearest')) > 1.8
            Lf[k[b]] = np.nan; R[k[b]] = np.nan
    ok = np.isfinite(Lf + R); why['stations'] += n; why['seen'] += ok.sum()
    if ok.sum() < max(3, .3 * (~busy).sum()): why['streets not clear enough'] += 1; return None
    x = np.arange(n); near = np.abs(x[:, None] - np.flatnonzero(ok)[None]).min(1); sh = shared[np.flatnonzero(ok)[np.abs(x[:, None] - np.flatnonzero(ok)[None]).argmin(1)]]
    for own in (~sh, sh):
        k = own & ok
        if not k.any(): continue
        for a in (Lf, R): a[own] = np.interp(x[own], x[k], a[k])
        lab, m = ni.label(own)
        for z in ni.find_objects(lab):
            for a in (Lf, R): a[z] = ni.gaussian_filter1d(ni.median_filter(a[z], min(7, len(a[z]) | 1), mode='nearest'), 1.2, mode='nearest')
    far = near > 14; why['kept'] += (~far).sum() # 70 m without anything seen: leave it as it was
    return P, Lf, R, sh, far
def share(res, C, LN): # two directions side by side with no median between them: one asphalt, each has its share by its lanes
    ids = [i for i in res if C[i] in CLS]; S = np.array([shapely.LineString(res[i][0]) for i in ids]); TR = shapely.STRtree(S); new, n = {}, 0
    for a, i in enumerate(ids):
        P, L, R, sh, far = res[i]; u = head(S[a], shapely.line_locate_point(S[a], shapely.points(P))); left = np.c_[-u[:, 1], u[:, 0]]; one = np.zeros(len(P)); LL = L.copy(); gap = np.full(len(P), 9.)
        for b in TR.query(S[a], predicate='dwithin', distance=20):
            j = ids[b]
            if b == a or C[j] != C[i]: continue
            Pj, Lj, Rj, sj, fj = res[j]; t = shapely.line_locate_point(S[b], shapely.points(P)); ins = (t > .5) & (t < S[b].length - .5)
            if not ins.any(): continue
            v = head(S[b], t); Q = shapely.get_coordinates(shapely.line_interpolate_point(S[b], t)); side = ((Q - P) * left).sum(1); dj = shapely.line_locate_point(S[b], shapely.points(Pj))
            for k in np.flatnonzero(ins & (side > 1) & (side < 18) & ((u * v).sum(1) < -.93) & ~far):
                m = abs(dj - t[k]).argmin(); g = side[k] - L[k] - Lj[m]
                if fj[m] or g > 6 and not (sh[k] or sj[m]): continue
                one[k] = 1 if sh[k] or sj[m] or g < -.5 else -1; x = count(LN, P[k], u[k]) or 2; y = count(LN, Q[k], -u[k]) or 2; LL[k] = (R[k] + side[k] + Rj[m]) * x / (x + y) - R[k]
        if not (one > 0).any(): continue
        w = ni.uniform_filter1d(one, min(7, len(one)), mode='nearest') > 0; w &= one != 0; lab, q = ni.label(w); size = np.bincount(lab, minlength=q + 1); short = w & (size[lab] < 5); w &= ~short; V = np.where(w, LL, L); V[((one > 0) & ~w) | short] = np.nan; good = np.isfinite(V)
        if good.sum() < 2: continue
        V = np.interp(np.arange(len(V)), np.flatnonzero(good), V[good]) # a few metres only: as the street beside it
        for a in range(1, len(V)): V[a] = min(V[a], V[a - 1] + .6)
        for a in range(len(V) - 2, -1, -1): V[a] = min(V[a], V[a + 1] + .6)
        new[i] = V; n += w.sum()
    for i, v in new.items(): P, L, R, sh, far = res[i]; res[i] = P, ni.gaussian_filter1d(v, 1.2, mode='nearest'), R, sh, far
    print(n, 'places where two directions share the asphalt')
def neck(res): # a street that gets narrow and wide again within 35 m, or wide and narrow within 20 m, is a car, a driveway or a painted line, not the kerb
    for i, (P, L, R, sh, far) in res.items():
        if len(L) < 9: continue
        f = lambda a: ni.gaussian_filter1d(ni.grey_opening(ni.grey_closing(np.pad(a, 8, mode='edge'), 7), 5)[8:-8], 1, mode='nearest'); res[i] = P, f(L), f(R), sh, far
def meet(res, G, C): # where a street goes on as another piece, or splits into its two directions, the kerb goes on without a step
    N = collections.defaultdict(list); n = 0
    for i in res:
        c = shapely.get_coordinates(G[i]); P = res[i][0]
        if len(P) < 6: continue
        for end in (0, 1): p = c[0] if end == 0 else c[-1]; q = shapely.get_coordinates(shapely.line_interpolate_point(G[i], min(18, G[i].length / 2) if end == 0 else max(G[i].length - 18, G[i].length / 2)))[0]; v = q - p; N[round(p[0], 1), round(p[1], 1)].append((i, end, v / max(np.hypot(*v), 1e-9)))
    def fix(i, end, right, want): # right: seen by someone walking away from the node
        r = list(res[i]); k = 2 if right == (end == 0) else 1; a = r[k].copy(); m = min(7, len(a) - 1); w = np.linspace(1, 0, m + 1)[:-1]; e = a[0] if end == 0 else a[-1]
        if end == 0: a[:m] += (want - e) * w
        else: a[-m:] += (want - e) * w[::-1]
        r[k] = a; res[i] = tuple(r)
    def edge(i, end, right): a = res[i][2 if right == (end == 0) else 1]; return a[0] if end == 0 else a[-1]
    def far(i, end): return res[i][4][0 if end == 0 else -1]
    for q in N.values():
        if len(q) < 2 or len(q) > 3 or len({C[i] for i, _, _ in q}) > 1 or any(far(i, e) for i, e, _ in q): continue
        for a in q:
            o = [b for b in q if b is not a]
            if not all(b[2] @ a[2] < -.9 for b in o) or len(o) == 1 and a[0] > o[0][0]: continue
            if len(o) == 2: x = o[0][2]; y = o[1][2]; o = o if x[0] * y[1] - x[1] * y[0] > 0 else o[::-1] # seen from the node into them: first the one on the right
            for right, b in ((True, o[-1]), (False, o[0])): # my right hand walking away is their left hand
                e, f = edge(a[0], a[1], right), edge(b[0], b[1], not right)
                if .15 < abs(e - f) < 4.5: m = (e + f) / 2; fix(a[0], a[1], right, m); fix(b[0], b[1], not right, m); n += 1
            break
    print(n, 'steps in the kerb gone where a street goes on as another piece')
def houses(res, FL, out, name, T): # no street goes through a house: where a yard or a lot beside it was taken for street, the edge comes back in front of the wall, and eases out again along the street
    g = shapely.from_wkb(pq.read_table(f'{out}/{name}-b.parquet', columns=['geometry'])['geometry'].to_numpy(zero_copy_only=False)); f = f'{out}/{name}-moves.npy'; m = np.load(f) if os.path.exists(f) else np.zeros((len(g), 2)); ix = np.repeat(np.arange(len(g)), shapely.get_num_coordinates(g))
    c = shapely.get_coordinates(g); g = shapely.make_valid(shapely.set_coordinates(g, np.c_[T.transform(c[:, 0], c[:, 1])] + m[ix])); tr = shapely.STRtree(g); n = 0
    ids = [i for i in res if not any('is_tunnel' in (q['values'] or []) for q in FL[i] or [])]; O = []; Q = []; at = []
    for i in ids:
        P, L, R = res[i][:3]; u = np.gradient(P, axis=0); u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]; le = np.c_[-u[:, 1], u[:, 0]]
        for side, e in ((1, L), (2, -R)): O.append(P); Q.append(P + le * (e + np.sign(e) * .5)[:, None]); at.append(np.c_[np.full(len(P), i), np.full(len(P), side), np.arange(len(P))])
    O, Q, at = np.concatenate(O), np.concatenate(Q), np.concatenate(at); ray = shapely.linestrings(np.stack([O, Q], 1)); a, b = tr.query(ray, predicate='intersects'); d = shapely.distance(shapely.points(O[a]), shapely.intersection(ray[a], g[b])); lim = collections.defaultdict(dict)
    for (i, side, k), v in zip(at[a], d):
        if v > .7: q = lim[i, side]; q[k] = min(q.get(k, 99), v - .5) # nearer: a house drawn on the street itself, nothing to learn from it
    for (i, side), q in lim.items():
        r = list(res[i]); e = r[side].copy(); x = np.arange(len(e))
        for k, v in q.items(): e = np.minimum(e, max(v, .3) + np.maximum(abs(x - k) - 1, 0) * .3); n += 1
        o = r[3 - side]; r[side] = np.where(e + o < 3.4, np.minimum(r[side], np.maximum(e, 3.4 - o)), e); res[i] = tuple(r)
    print(n, 'places where the street came through a house')
if __name__ == '__main__':
    out, name, epsg = sys.argv[1], sys.argv[2], int(sys.argv[3]); G, s, T = load(out, name, epsg); C, FL = s['class'], s['road_flags']; tree = shapely.STRtree(G); b = shapely.bounds(shapely.from_wkb(s['geometry'])); BOX = (b[:, 0].min(), b[:, 1].min(), b[:, 2].max(), b[:, 3].max()); LN = lanes(T); print(len(LN[1]), 'one-way pieces with lanes'); why = collections.Counter(); res = {}
    for i, d, e in raw(out, name):
        r = clean(G, C, FL, tree, i, d, e, why)
        if r: res[i] = r
    order = sorted(res, key=lambda i: (res[i][0][0, 0] // 1000, res[i][0][0, 1] // 1000)); g = 0
    for i, L, R, far, k in kerbs_lines.grown([(i, *res[i][:3], res[i][4]) for i in order if not res[i][3].any()], f'{out}/{name}-kerbs'): res[i] = res[i][0], L, R, res[i][3], far; g += k
    print(g, 'places where the usual width was right'); neck(res); share(res, C, LN); neck(res); meet(res, G, C); houses(res, FL, out, name, T); J = []
    for i in sorted(res, key=lambda i: (res[i][0][0, 0] // 1000, res[i][0][0, 1] // 1000)):
        P, L, R, sh, far = res[i]; main = C[i] in CLS; m = [0] * len(P)
        if main: u = head(G[i], shapely.line_locate_point(G[i], shapely.points(P))); m = [(count(LN, P[k], u[k], True) or 2) if k % 4 == 0 else 0 for k in range(len(P))]; m = [m[k // 4 * 4] for k in range(len(P))]
        J.append((i, P, L, R, far, main, m))
    odd = []; seen = collections.Counter()
    for i, c, w, o, old in kerbs_lines.run(J, f'{out}/{name}-kerbs'):
        P, L, R, sh, far = res[i]; seen['old, m'] += int(5 * old.sum()); res[i] = P, L, R, sh, far | old, np.where(w > 2, (L - R) / 2 + c, 0), w; seen[C[i], 'lines read' if (w > 2).any() else 'no line painted' if (w == 1).any() else 'not readable'] += 1
        for k, m, b, sc, wd in o: q = T.transform(*res[i][0][k], direction='INVERSE'); odd.append((round(q[0], 6), round(q[1], 6), C[i], m, b, sc, wd))
    json.dump(odd, open(f'{out}/{name}-lanes.json', 'w')); print(len(odd), 'places where the lines say another number of lanes'); print(dict(seen))
    pickle.dump(res, open(f'{out}/{name}-kerbs.clean', 'wb')); print(len(res), 'streets', dict(why)); Z = 16384; cells = collections.defaultdict(list)
    for P, L, R, sh, far, mc, lw in res.values():
        lng, lat = T.transform(P[:, 0], P[:, 1], direction='INVERSE'); x, y = merc(np.c_[lng, lat]); x *= Z; y *= Z; run = []
        def put():
            if len(run) < 2: return
            keep = [run[0]] # only the points that say something new
            for k in range(1, len(run) - 1):
                a, b, c = keep[-1], run[k], run[k + 1]; 
                if math.hypot(c[0] - a[0], c[1] - a[1]) * 1676 > 32 or abs(b[2] - a[2]) > .15 or abs(b[3] - a[3]) > .15 or abs(b[4] - a[4]) > .15 or abs(b[5] - a[5]) > .15 or (b[5] > 2) != (c[5] > 2): keep.append(b)
            keep.append(run[-1]); xs = [q[0] for q in keep]; ys = [q[1] for q in keep]
            for cx in range(int(min(xs)), int(max(xs)) + 1):
                for cy in range(int(min(ys)), int(max(ys)) + 1):
                    inn = [n for n, q in enumerate(keep) if int(q[0]) == cx and int(q[1]) == cy]
                    if inn: a, b = max(0, inn[0] - 1), min(len(keep), inn[-1] + 2); cells[cx * Z + cy].append([(q[0] - cx, q[1] - cy, *q[2:]) for q in keep[a:b]])
        for k in range(len(P)):
            if far[k]: put(); run = []; continue
            run.append((x[k], y[k], L[k], R[k], mc[k], lw[k]))
        put()
    head_, body = [], []; zz = lambda v: v * 2 if v >= 0 else -v * 2 - 1
    def vi(o, v):
        while v > 127: o.append(v & 127 | 128); v >>= 7
        o.append(v)
    for c in sorted(cells):
        o = bytearray()
        for st in cells[c]:
            vi(o, len(st)); q = (0,) * 6
            for a in st:
                v = (round(a[0] * 8192), round(a[1] * 8192), round(a[2] * 10), round(a[3] * 10), round(a[4] * 10), round(a[5] * 100) if a[5] > 2 else round(a[5]))
                for m, w in zip(v, q): vi(o, zz(m - w))
                q = v
        b = gzip.compress(bytes(o), 9, mtime=0); head_.append(struct.pack('<II', c, len(b))); body.append(b)
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{name}.kerbs')
    open(f, 'wb').write(b'GKB2' + struct.pack('<I', len(head_)) + b''.join(head_) + b''.join(body)); print(len(head_), 'squares', round(os.path.getsize(f) / 1e6, 2), 'MB')
    f = os.path.dirname(f) + '/index.json'; idx = json.load(open(f)); idx[name] = idx[name][:5] + [time.strftime('%Y%m%d')]; json.dump(idx, open(f, 'w'), indent=1)
