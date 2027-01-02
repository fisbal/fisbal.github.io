"""Second half of kerbs.py: cleans the measured edges and writes them where the app reads them.
  python3 factory/gps-world/kerbs_pack.py /tmp/city quebec 2960          (+ lines: only the painted lines again; + lines curve: only the curves again)
gps-os/world/city/<id>.kerbs: 'GKB3', count, then (zoom-14 square x*16384+y, bytes) and for each square a gzipped list of
streets: number of points, then for each point x, y (1/8192 of the square, steps from the one before), the edge on the left
and on the right of the line in decimetres (steps too), all zigzag varints. Two directions
on the same asphalt share it by their numbers of lanes. Then the painted middle line (one-way: the middle of the lanes), left of the map's line in decimetres, and the
width of one lane in centimetres: 0 = the lines could not be read, 1 = no line is painted, 2 = only the middle is known (kerbs_lines.py).
Last the kind of middle line: 1 one solid line, 2 double, 3 dashed, 0 = one-way or small street (line_kind.py)."""
import collections, glob, gzip, json, math, os, pickle, struct, sys, time, numpy as np, shapely, pyarrow.parquet as pq
from pyproj import Transformer
from scipy import ndimage as ni, signal
from trees import merc
import kerbs_lines, kerbs_aside, line_kind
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
            if len(set(l)) > 1 and BOX[0] < l[0][0] / 1e5 < BOX[2] and BOX[1] < l[0][1] / 1e5 < BOX[3]: G.append(shapely.LineString(np.c_[T.transform(*(np.array(l[::-1] if h & 2 else l) / 1e5).T)])); N.append((q >> 2, h & 1, h >> 7, (fb & 15) - (fb >> 4) if (fb & 15) and fb >> 4 and not h & 1 else 0))
        o += w + x
    return np.array(G), N, shapely.STRtree(G)
def count(LN, p, u, any_=False): # lanes of the one-way street at p toward u; 0 = not known
    G, N, TR = LN; best = (4, 0, 0)
    for j in TR.query(shapely.Point(p), predicate='dwithin', distance=4):
        if not any_ and (not N[j][1] or N[j][2]): continue
        t = G[j].line_locate_point(shapely.Point(p)); v = head(G[j], np.array([t]))[0]; k = G[j].distance(shapely.Point(p))
        if abs(v @ u) > .93 and k < best[0]: best = (k, N[j][0], N[j][3] * (1 if v @ u > 0 else -1))
    return best[1:] if any_ == 2 else best[1]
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
def exact(out, name): # pieces whose edges come from the city's own map (kerbs_city.py): they can be trusted further than the survey's
    o = set()
    for f in glob.glob(f'{out}/{name}-kerbs/*.laser'):
        if not os.path.exists(f[:-6] + '.pkl'): continue
        for (i, d, e), (_, _, z) in zip(pickle.load(open(f[:-6] + '.pkl', 'rb')), pickle.load(open(f, 'rb'))):
            if len(d) and (~((e == z) | (np.isnan(e) & np.isnan(z))).all(1)).mean() > .6: o.add(i)
    return o
HALF = {} # piece: how far the middle between the two directions lies to its left
def clean(G, C, FL, tree, i, d, e, why, sure=False, one=False):
    L = G[i]; n = len(d); u = head(L, d); P = shapely.get_coordinates(shapely.line_interpolate_point(L, d)); left = np.c_[-u[:, 1], u[:, 0]]
    e = e.copy(); shared = np.zeros(n, bool); twin = np.full(n, np.nan); busy = np.zeros(n, bool); h = np.full(n, np.nan)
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
        if one and C[i] not in ('motorway', 'trunk'): k = par & (side > 0) & (side < 26) & ((u * v).sum(1) < 0) & ~(h < side / 2); h[k] = side[k] / 2
        same = par & (side > 1) & ((u * v).sum(1) < 0) & np.where(np.isfinite(e[:, 0]), e[:, 0] > side + 1, False); shared |= same; twin[same] = side[same]
        r = par & (side < -1) & np.where(np.isfinite(e[:, 1]), e[:, 1] > -side, False); e[r, 1] = np.nan # something parallel on the right on the same asphalt: a ramp or a service lane
        f = par & (side > 1) & ((u * v).sum(1) > 0) & np.where(np.isfinite(e[:, 0]), e[:, 0] > side, False); e[f, 0] = np.nan
    # Where a street splits into its two directions the map's lines swing out within a few metres, the kerbs run straight on: the
    # outer kerb is cleaned as seen from the middle between the two directions
    if np.isfinite(h).sum() > 2:
        k = np.flatnonzero(np.isfinite(h))
        for end, z in ((0, 0), (n - 1, L.length)): # the two lines meet at the node
            p = L.interpolate(z)
            q = [(ONE_[j], head(G[j], np.array([G[j].line_locate_point(p)]))[0] @ u[end]) for j in tree.query(p, predicate='dwithin', distance=.2) if j != i and C[j] == C[i]]
            if any(w and v < .6 for w, v in q) and (any(not w for w, _ in q) or any(w and v < -.5 for w, v in q)): h[end] = 0
        k = np.flatnonzero(np.isfinite(h)); h = np.interp(np.arange(n), k, h[k]); HALF[i] = h
    else: h = np.zeros(n)
    R = e[:, 1]; Lf = e[:, 0]; Lf[busy] = np.nan; R[busy] = np.nan; R0 = R + h; big = MAX[C[i]] * (1.35 if sure else 1) # seven lanes between two divided parts of Dufferin Street in Toronto: 27 m
    wide = Lf + R; bad = (wide > np.where(shared, 1.6 * big, big)) | (wide < (4.2 if not sure else 3 if one else 3.4)); Lf[bad] = np.nan; R[bad] = np.nan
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
    if i in HALF and np.isfinite(R0).sum() > 4: # one kerb counts also where the other one was not clear
        k = np.flatnonzero(np.isfinite(R0)); g = np.flatnonzero(np.isfinite(R)); v = R0[k]; m = np.median((R + h)[g]) if len(g) > 4 else np.percentile(v, 40); b = (abs(v - ni.median_filter(v, min(9, len(k)), mode='nearest')) < 1.2) & (abs(v - m) < 2.5) & (v > h[k] + 1.5); Ro = np.full(n, np.nan); Ro[k[b]] = v[b]
    else: Ro = R + h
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
    k = np.flatnonzero(np.isfinite(Ro))
    if i in HALF and len(k) > 2: R = np.maximum(ni.gaussian_filter1d(ni.median_filter(np.interp(x, k, Ro[k]), min(7, n | 1), mode='nearest'), 1.2, mode='nearest') - h, 1.5); R = np.where(Lf + R > 1.35 * big, np.maximum(np.minimum(R, 1.35 * big - Lf), 1.5), R)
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
        f = lambda a: ni.gaussian_filter1d(ni.grey_opening(ni.grey_closing(np.pad(a, 8, mode='edge'), 7), 5)[8:-8], 1, mode='nearest'); res[i] = P, f(L), f(R + HALF.get(i, 0)) - HALF.get(i, 0), sh, far
def meet(res, G, C, last=False): # last: with the finished edges, bigger steps too, eased out over 10 m for every metre; where a street goes on as another piece, or splits into its two directions, the kerb goes on without a step
    N = collections.defaultdict(list); n = 0
    for i in res:
        c = shapely.get_coordinates(G[i]); P = res[i][0]
        if len(P) < 6: continue
        for end in (0, 1): p = c[0] if end == 0 else c[-1]; q = shapely.get_coordinates(shapely.line_interpolate_point(G[i], min(18, G[i].length / 2) if end == 0 else max(G[i].length - 18, G[i].length / 2)))[0]; v = q - p; N[round(p[0], 1), round(p[1], 1)].append((i, end, v / max(np.hypot(*v), 1e-9)))
    def fix(i, end, right, want): # right: seen by someone walking away from the node
        r = list(res[i]); k = 2 if right == (end == 0) else 1; a = r[k].copy(); m = min(max(7, int(2 * abs(want - (a[0] if end == 0 else a[-1])))) if last else 7, len(a) - 1); w = np.linspace(1, 0, m + 1)[:-1]; e = a[0] if end == 0 else a[-1]
        if end == 0: a[:m] += (want - e) * w
        else: a[-m:] += (want - e) * w[::-1]
        r[k] = a; res[i] = tuple(r)
    def edge(i, end, right): a = res[i][2 if right == (end == 0) else 1]; return a[0] if end == 0 else a[-1]
    def far(i, end): return res[i][4][0 if end == 0 else -1]
    for q in N.values():
        if last: k = [b for b in q if C[b[0]] in CLS]; q = k if len(k) > 1 else q # a small side street changes nothing for the main one
        if len(q) < 2 or len(q) > 3 or len({C[i] for i, _, _ in q}) > 1 or any(far(i, e) for i, e, _ in q): continue
        for a in q:
            o = [b for b in q if b is not a]
            if not all(b[2] @ a[2] < -.9 for b in o) or len(o) == 1 and a[0] > o[0][0]: continue
            if len(o) == 2: x = o[0][2]; y = o[1][2]; o = o if x[0] * y[1] - x[1] * y[0] > 0 else o[::-1] # seen from the node into them: first the one on the right
            for right, b in ((True, o[-1]), (False, o[0])): # my right hand walking away is their left hand
                e, f = edge(a[0], a[1], right), edge(b[0], b[1], not right)
                if .15 < abs(e - f) < 4.5: m = e if len(o) == 2 else (e + f) / 2; fix(a[0], a[1], right, m); fix(b[0], b[1], not right, m); n += 1
                elif last and 4.5 <= abs(e - f) < 16: # one of them was cut short by bright paint: the one whose street further on agrees with the other one gives in
                    g = lambda i, end, right: (lambda v: v[min(12, len(v) - 1)] if end == 0 else v[-1 - min(12, len(v) - 1)])(res[i][2 if right == (end == 0) else 1]); x = abs(g(a[0], a[1], right) - f) < 3; y = abs(g(b[0], b[1], not right) - e) < 3; m = f if x and not y else e if y and not x else max(e, f) if x else (e + f) / 2
                    fix(a[0], a[1], right, m); fix(b[0], b[1], not right, m); n += 1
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
def oneway(out, name, s): # which streets go one way only (they are drawn in the direction of the traffic)
    o = pq.read_table(f'{out}/{name}-o.parquet').to_pydict(); w = {g for g, r in zip(o['geometry'], o['access_restrictions']) if any(q['access_type'] == 'denied' and q['when'] and q['when']['heading'] == 'backward' and not q['when']['mode'] and not q['between'] for q in r or [])}; return [g in w for g in s['geometry']]
def chains(res, G, C, ONE): # the pieces that make one street: [(piece, turned round?)]
    N = collections.defaultdict(list); nxt = {}
    for i in res:
        if C[i] not in CLS: continue
        c = shapely.get_coordinates(G[i]); r = min(15, G[i].length / 2)
        for end, p, d in ((0, c[0], r), (1, c[-1], G[i].length - r)): v = shapely.get_coordinates(G[i].interpolate(d))[0] - p; N[round(p[0], 1), round(p[1], 1), C[i], ONE[i]].append((i, end, v / max(np.hypot(*v), 1e-9)))
    for q in N.values():
        o = sorted((a[2] @ b[2], a[0], a[1], b[0], b[1]) for x, a in enumerate(q) for b in q[x + 1:] if a[0] != b[0] and a[2] @ b[2] < -.85 and not (ONE[a[0]] and a[1] == b[1]))
        for _, a, x, b, y in o:
            if (a, x) not in nxt and (b, y) not in nxt: nxt[a, x] = b, y; nxt[b, y] = a, x
    done = set(); out = []
    for i in res:
        if i in done: continue
        j, end, seen = i, 0, {i} # back to where the street begins
        while (j, end) in nxt and nxt[j, end][0] not in seen: j, e = nxt[j, end]; end = 1 - e; seen.add(j)
        ch = []; far = 1 - end
        while j not in done:
            done.add(j); ch.append((j, far == 0))
            if (j, far) not in nxt: break
            j, e = nxt[j, far]; far = 1 - e
        out.append(ch)
    return out
def bridge(L, d, flags): # there the deck stays where the map has it
    b = np.zeros(len(d), bool)
    for f in flags or []:
        if 'is_bridge' in (f['values'] or []): x, y = f['between'] or (0, 1); b |= (d > x * L.length - 12) & (d < y * L.length + 12)
    return b
def local(y, w, h, deg, soft=1e-6): # a line (1) or a parabola (2) through the places around every place, 5 m apart, the near ones count more
    k = np.arange(-h, h + 1); t = (1 - (abs(k) / (h + 1.)) ** 3) ** 3; f = lambda q, p: np.convolve(np.pad(q, h), (t * (k / h) ** p)[::-1], 'valid'); M = [f(w, p) for p in range(2 * deg + 1)]; V = [f(w * y, p) for p in range(deg + 1)]
    A = np.stack([np.stack([M[i + j] for j in range(deg + 1)], -1) for i in range(deg + 1)], -2); A += np.eye(deg + 1) * 1e-9 * (M[0][:, None, None] + 1); A[:, 1:, 1:] += np.eye(deg) * soft * M[0][:, None, None]; return np.linalg.solve(A, np.stack(V, -1)[..., None])[:, 0, 0], M[0]
def straight(P, L, R, far, c, w, N, one, FB, old, keep):
    """The middle line of a real street is one smooth curve, also where a kerb makes room for a side street, a bus stop or a parked
    car, and where the survey saw nothing for a while. Gives back that line (in a one-way
    street the middle of its lanes), the edges and what is still unknown."""
    n = len(P); d = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]; x = np.r_[True, np.diff(d) > .5]; g = np.arange(0, d[-1] + 2.5, 5.); mid = (L - R) / 2; known = ~far & ~old
    if n < 9 or len(g) < 9 or known.sum() < 4: return mid + np.where(w > 2, c, 0), L, R, far | old, w
    u = np.stack([np.interp(np.clip(d + 4, 0, d[-1]), d, P[:, k]) - np.interp(np.clip(d - 4, 0, d[-1]), d, P[:, k]) for k in (0, 1)], 1); u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]; left = np.c_[-u[:, 1], u[:, 0]]
    lw = np.where(w > 2, w, 3.3); sh = FB / 2 * lw; Q = P + left * (mid + np.where(w > 2, c, 0) + sh)[:, None] # the yellow line itself: with two lanes one way and one the other it is not in the middle of them
    P0 = P[0].copy(); P = P - P0; Q = Q - P0; G = np.stack([np.interp(g, d[x], P[x, k]) for k in (0, 1)], 1); one_ = np.ones(len(g)); m = len(g); pad = 12; ends = lambda v: np.r_[2 * v[0] - v[pad:0:-1], v, 2 * v[-1] - v[-2:-pad - 2:-1]] if m > pad + 1 else v; cut = lambda v: v[pad:-pad] if m > pad + 1 else v
    far_, near_ = (np.stack([cut(local(ends(G[:, k]), np.ones(len(ends(G[:, k]))), h, 2)[0]) for k in (0, 1)], 1) for h in (12, 5))
    a = np.unwrap(np.arctan2(*np.gradient(near_, axis=0).T[::-1])); t = abs(np.r_[a[5:], np.full(5, a[-1])] - np.r_[np.full(5, a[0]), a[:-5]]); bend = ni.gaussian_filter1d(ni.maximum_filter1d(np.clip((np.degrees(t) - 8) / 14, 0, 1), 7), 3, mode='nearest')[:, None]
    ref = far_ + (near_ - far_) * bend; v = np.gradient(ref, axis=0); v /= np.maximum(np.hypot(*v.T), 1e-9)[:, None]; nl = np.c_[-v[:, 1], v[:, 0]]
    i = np.clip(np.round(d / 5).astype(int), 0, m - 1); D = np.zeros(m); W = np.zeros(m); q = np.where(known, np.where(w > 2, 1., .3), 0); o = ((Q - ref[i]) * nl[i]).sum(1); np.add.at(W, i, q); np.add.at(D, i, q * o); D = np.where(W > 0, D / np.maximum(W, 1e-9), 0); r = np.ones(m)
    for _ in range(6): # what lies far from the curve counts less the next time
        F, M = local(D, W * r, 12, 1, .02); ok = M > .8
        if ok.sum() < 2: ok = M > 0
        F = np.interp(np.arange(m), np.flatnonzero(ok), F[ok]); e = abs(D - F)[W > 0]; r = np.clip(1 - ((D - F) / max(1.2, 3 * np.median(e))) ** 2, .02, 1) ** 2
    F = ni.gaussian_filter1d(F, 2, mode='nearest'); Z = ref + nl * F[:, None]; Z = np.stack([np.interp(d, g, Z[:, k]) for k in (0, 1)], 1); T = ((Z - P) * left).sum(1) - sh
    half = np.where(N > 0, N, 1 if one else 2) * lw / 2 + .25; a, b = L - T, R + T; s = np.flatnonzero(known); z = np.interp(d, d[s], a[s]); a = np.where(known, a, z); z = np.interp(d, d[s], b[s]); b = np.where(known, b, z)
    pos = np.searchsorted(d[s], d); lo = np.where(pos > 0, d - d[s][np.clip(pos - 1, 0, len(s) - 1)], 1e9); hi = np.where(pos < len(s), d[s][np.clip(pos, 0, len(s) - 1)] - d, 1e9); lost = ~known & (np.where((lo < 1e8) & (hi < 1e8), lo + hi, 2.5 * np.minimum(lo, hi)) > 400) | keep & far
    half = np.where(known, np.minimum(half, np.maximum((a + b) / 2, np.where(N > 0, N, 1 if one else 2) * 1.375)), half) # where both kerbs were seen the lanes are as narrow as they are in real life, down to 2.75 m
    if one: # the outer kerb of a divided street was seen clearly: what the lanes still need lies on the inner side, unless a whole lane is missing
        miss = 2 * half - a - b; k = known & (b < half) & (miss < 3.2); need = np.where(k, np.maximum(miss, 0), 0); a = np.where(k, np.maximum(a, 0) + need, np.maximum(a, half)); b = np.where(k, b, np.maximum(b, half)); mv = np.where(k & (w <= 2), (a - b) / 2, 0); mv = ni.gaussian_filter1d(mv, 4, mode='nearest')
        return T + sh + mv, T + a, b - T, lost, np.where(w > 2, w, 2.)
    return T + sh, T + np.maximum(a, half), np.maximum(b, half) - T, lost, np.where(w > 2, w, 2.)
if __name__ == '__main__':
    out, name, epsg = sys.argv[1], sys.argv[2], int(sys.argv[3]); G, s, T = load(out, name, epsg); C, FL = s['class'], s['road_flags']; tree = shapely.STRtree(G); b = shapely.bounds(shapely.from_wkb(s['geometry'])); BOX = (b[:, 0].min(), b[:, 1].min(), b[:, 2].max(), b[:, 3].max()); LN = lanes(T); print(len(LN[1]), 'one-way pieces with lanes'); why = collections.Counter(); res = {}; half = f'{out}/{name}-kerbs.half'
    if 'lines' in sys.argv: res = pickle.load(open(half, 'rb')) # only the painted lines again
    else:
        EX, W1 = exact(out, name), oneway(out, name, s); ONE_ = W1
        A = {i: (d, e) for i, d, e in raw(out, name)}; J = [] # main streets whose edge may be paint
        for i, (d, e) in A.items():
            if i in EX or C[i] not in ('primary', 'secondary', 'tertiary') or len(d) < 5: continue
            P = shapely.get_coordinates(shapely.line_interpolate_point(G[i], d)); u = head(G[i], d); N = [count(LN, P[k], u[k], 2)[0] for k in (len(d) // 4, len(d) // 2, 3 * len(d) // 4)]; J.append((i, P, u, e, max(2 if not W1[i] else 1, sorted(N)[1]), W1[i]))
        J.sort(key=lambda q: (q[1][0, 0] // 1000, q[1][0, 1] // 1000)); PAST = []
        for i, e, k in kerbs_lines.passed(J, f'{out}/{name}-kerbs'):
            if k: PAST.append((int(i), k)); A[i] = A[i][0], e
        print(sum(k for _, k in PAST), 'places in', len(PAST), 'main streets where paint was taken for the kerb'); json.dump(PAST, open(f'{out}/{name}-past.json', 'w'))
        for i, (d, e) in A.items():
            r = clean(G, C, FL, tree, i, d, e, why, i in EX, W1[i])
            if r: res[i] = r
        order = sorted(res, key=lambda i: (res[i][0][0, 0] // 1000, res[i][0][0, 1] // 1000)); g = 0
        for i, L, R, far, k in kerbs_lines.grown([(i, *res[i][:3], res[i][4]) for i in order if not res[i][3].any()], f'{out}/{name}-kerbs'): res[i] = res[i][0], L, R, res[i][3], far; g += k
        print(g, 'places where the usual width was right'); neck(res); share(res, C, LN); neck(res); meet(res, G, C); houses(res, FL, out, name, T); pickle.dump(res, open(half, 'wb'))
    kerbs_aside.put(res, G, C, tree, T, f'{out}/{name}-kerbs') # where the map's line lies metres beside the street
    J = []; V = line_kind.limits(out, name, s)
    ONE = oneway(out, name, s); add = []
    for ch in chains(res, G, C, ONE): # a whole street at once, so that its middle line runs on from piece to piece
        ch_ = []
        for i, back in ch:
            P, L, R, sh, far = res[i]; main = C[i] in CLS; m = np.zeros((len(P), 2), int); br = np.zeros(len(P), bool)
            if main: at = shapely.line_locate_point(G[i], shapely.points(P)); br = bridge(G[i], at, FL[i]); u = head(G[i], at); m = np.array([count(LN, P[k], u[k], 2) if k % 4 == 0 else (0, 0) for k in range(len(P))]); m = m[np.arange(len(P)) // 4 * 4]
            ch_.append((P[::-1], R[::-1], L[::-1], far[::-1], m[::-1, 0], -m[::-1, 1], br[::-1]) if back else (P, L, R, far, m[:, 0], m[:, 1], br))
        J.append((ch, tuple(np.concatenate([q[k] for q in ch_]) for k in range(7)), main, ONE[ch[0][0]]))
    FOUR = {'quebec'} # where four lanes the map does not have may be read from the paint. Not in Montréal: 12 of 12 looked at from above were two lanes with a line beside the parked cars or the bikes
    J.sort(key=lambda j: (j[1][0][0, 0] // 1000, j[1][0][0, 1] // 1000)); odd = []; seen = collections.Counter()
    f = f'{out}/{name}-kerbs.paint'; Y = pickle.load(open(f, 'rb')) if 'curve' in sys.argv else kerbs_lines.run([(q[1][0], q[1][1], q[1][2], q[1][3], q[2], q[1][4], q[3]) for q in J], f'{out}/{name}-kerbs'); pickle.dump(Y, open(f, 'wb'))
    for (ch, (P, L, R, far, m, fb, br), main, one), (c, w, o, old, got) in zip(J, Y):
        if name not in FOUR: got = got * 0
        for k, a, b, sc, wd in o: q = T.transform(*P[k], direction='INVERSE'); odd.append((round(q[0], 6), round(q[1], 6), C[ch[0][0]], a, b, sc, wd))
        T_ = (L - R) / 2 + np.where(w >= 2, c, 0); gone = far | old
        if main: T_, L, R, gone, w = straight(P, L, R, far, c, w, np.where(got > 0, got, m), one, fb, old, br); seen['filled in, m'] += int(5 * ((far | old) & ~gone).sum())
        if main and not one and max(V[i] for i, _ in ch) >= 60: # a fast road does not get narrow for a few metres and wide again (parked cars and wide kerbs do that, in town)
            e = []
            for S in (L, R): S2 = ni.grey_closing(S, 15, mode='nearest'); k = (S2 - S > .8) & ~br; seen['narrow places filled, m'] += int(5 * k.sum()); e.append(np.where(ni.binary_dilation(k, iterations=3) & ~br, ni.gaussian_filter1d(np.where(k, S2, S), 1.5, mode='nearest'), S))
            L, R = e
        LL, RR = L, R
        z = 0
        for i, back in ch:
            n = len(res[i][0]); t = slice(z, z + n); z += n; d = -1 if back else 1; sh = res[i][3]; cc, ww, oo, gg, ff, l_, r_ = (q[t][::d] for q in (T_ * d, w, old, got, gone, LL, RR)); l_, r_ = (r_, l_) if back else (l_, r_); seen['old, m'] += int(5 * oo.sum())
            seen[C[i], 'lines read' if (ww > 2).any() else 'no line painted' if (ww == 1).any() else 'not readable'] += 1; res[i] = res[i][0], l_, r_, sh, ff, np.where(ww >= 2, cc, 0), ww
            lab, q = ni.label(gg == 4)
            for r in ni.find_objects(lab):
                if r[0].stop - r[0].start > 2: l = shapely.get_coordinates(shapely.simplify(shapely.LineString(res[i][0][r]), .15)); add.append((C[i], [[round(v, 5) for v in T.transform(*q, direction='INVERSE')] for q in l])); seen['4 lanes the map did not have, m'] += 5 * (r[0].stop - r[0].start)
    meet(res, G, C, True)
    json.dump(add, open(f'{out}/{name}-lanes-add.json', 'w'))
    json.dump(odd, open(f'{out}/{name}-lanes.json', 'w')); print(len(odd), 'places where the lines say another number of lanes'); print(dict(seen))
    K = {} # one line, double or dashed
    for i in res:
        if C[i] in CLS: K[i] = np.zeros(len(res[i][0]), int) if ONE[i] else None
    J = sorted((i for i in K if K[i] is None), key=lambda i: (res[i][0][0, 0] // 1000, res[i][0][0, 1] // 1000))
    for i, k in zip(J, line_kind.run([(res[i][0], res[i][5], C[i], V[i]) for i in J], f'{out}/{name}-kerbs')): K[i] = k
    if name in line_kind.BARE: # streets with no middle line in real life
        W = [[(i, back) for i, back in ch] for ch in chains(res, G, C, ONE) if C[ch[0][0]] == 'tertiary' and not ONE[ch[0][0]]]; m = 0
        big = lambda i: (lambda P, u: np.array([count(LN, P[k], u[k], 2)[0] > 2 if k % 4 == 0 else False for k in range(len(P))])[np.arange(len(P)) // 4 * 4])(res[i][0], head(G[i], shapely.line_locate_point(G[i], shapely.points(res[i][0]))))
        for ch, o in zip(W, line_kind.none([[(res[i][0], res[i][5], V[i], back, big(i)) for i, back in ch] for ch in W], f'{out}/{name}-kerbs', line_kind.BARE[name])):
            for (i, _), b in zip(ch, o): r = list(res[i]); r[6] = np.where(b, 1., r[6]); r[5] = np.where(b, 0, r[5]); res[i] = tuple(r); K[i] = np.where(b, 1, K[i]); m += int(5 * b.sum())
        print(m, 'm of through streets without a middle line')
    n = collections.Counter(); [n.update({k: int(5 * (K[i] == k).sum()) for k in (1, 2, 3)}) for i in J]; print('metres with one line, double, dashed', dict(n))
    pickle.dump(res, open(f'{out}/{name}-kerbs.clean', 'wb')); print(len(res), 'streets', dict(why)); Z = 16384; cells = collections.defaultdict(list)
    for i, (P, L, R, sh, far, mc, lw) in res.items():
        kd = K.get(i); kd = np.zeros(len(P), int) if kd is None else kd
        lng, lat = T.transform(P[:, 0], P[:, 1], direction='INVERSE'); x, y = merc(np.c_[lng, lat]); x *= Z; y *= Z; run = []
        def put():
            if len(run) < 2: return
            keep = [run[0]] # only the points that say something new
            for k in range(1, len(run) - 1):
                a, b, c = keep[-1], run[k], run[k + 1]; 
                if math.hypot(c[0] - a[0], c[1] - a[1]) * 1676 > 32 or abs(b[2] - a[2]) > .15 or abs(b[3] - a[3]) > .15 or abs(b[4] - a[4]) > .15 or abs(b[5] - a[5]) > .15 or (b[5] > 2) != (c[5] > 2) or (b[5] >= 2) != (c[5] >= 2) or a[6] != b[6] or b[6] != c[6]: keep.append(b)
            keep.append(run[-1]); xs = [q[0] for q in keep]; ys = [q[1] for q in keep]
            for cx in range(int(min(xs)), int(max(xs)) + 1):
                for cy in range(int(min(ys)), int(max(ys)) + 1):
                    inn = [n for n, q in enumerate(keep) if int(q[0]) == cx and int(q[1]) == cy]
                    if inn: a, b = max(0, inn[0] - 1), min(len(keep), inn[-1] + 2); cells[cx * Z + cy].append([(q[0] - cx, q[1] - cy, *q[2:]) for q in keep[a:b]])
        for k in range(len(P)):
            if far[k]: put(); run = []; continue
            run.append((x[k], y[k], L[k], R[k], mc[k], lw[k], kd[k]))
        put()
    head_, body = [], []; zz = lambda v: v * 2 if v >= 0 else -v * 2 - 1
    def vi(o, v):
        while v > 127: o.append(v & 127 | 128); v >>= 7
        o.append(v)
    for c in sorted(cells):
        o = bytearray()
        for st in cells[c]:
            vi(o, len(st)); q = (0,) * 7
            for a in st:
                v = (round(a[0] * 8192), round(a[1] * 8192), round(a[2] * 10), round(a[3] * 10), round(a[4] * 10), round(a[5] * 100) if a[5] > 2.01 else round(a[5]), int(a[6]))
                for m, w in zip(v, q): vi(o, zz(m - w))
                q = v
        b = gzip.compress(bytes(o), 9, mtime=0); head_.append(struct.pack('<II', c, len(b))); body.append(b)
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{name}.kerbs')
    open(f, 'wb').write(b'GKB3' + struct.pack('<I', len(head_)) + b''.join(head_) + b''.join(body)); print(len(head_), 'squares', round(os.path.getsize(f) / 1e6, 2), 'MB')
    f = os.path.dirname(f) + '/index.json'; idx = json.load(open(f)); idx[name] = idx[name][:5] + [time.strftime('%Y%m%d')]; json.dump(idx, open(f, 'w'), indent=1)
