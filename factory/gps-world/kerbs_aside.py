"""Where the map drew a street metres beside the real asphalt (often a bend cut short, a ramp, a lane in the woods), the edges
measured from the map's line say nothing. This looks up to 12 m to both sides for the dark band of asphalt, follows it along the
whole piece and gives back the edges around it. Only at the places of aside.json: each was looked at from above, because a road
rebuilt after the survey would be moved to where it no longer is.
  python3 factory/gps-world/kerbs_aside.py /tmp/city quebec 2960      lists the candidates, in <work folder>/<city>-aside.json"""
import json, os, pickle, sys, numpy as np, shapely
from scipy import ndimage as ni
import kerbs_lines as K
S = np.arange(-12, 12.1, .5); HALF = 3.
def light(P, left, o): # the usual light at o metres left of the line, every 5 m along it, over 10 m
    a = np.gradient(P, axis=0); a /= np.maximum(np.hypot(*a.T), 1e-9)[:, None]; v = []
    for t in (-4, -2, 0, 2, 4): X = P[:, None] + a[:, None] * t + left[:, None] * o[None, :, None]; v.append(K.sample(X[..., 0], X[..., 1]))
    v = np.array(v, 'f4'); v[~(v > 0)] = np.nan
    with np.errstate(all='ignore'): return np.nanmedian(v, 0)
def follow(P, near): # near: lines of the streets beside it, whose asphalt is not ours
    n = len(P); a = np.gradient(ni.gaussian_filter1d(P, 1, axis=0, mode='nearest'), axis=0); a /= np.maximum(np.hypot(*a.T), 1e-9)[:, None]; left = np.c_[-a[:, 1], a[:, 0]]; o = np.arange(-22, 22.1, .25); V = light(P, left, o)
    M = np.stack([np.nanmean(V[:, abs(o - s) < HALF], 1) for s in S], 1); base = np.nanpercentile(M, 10); M = np.where(np.isfinite(M), M / max(base, 1), 3.) + abs(S) * .012
    if near is not None:
        for j, s in enumerate(S): q = shapely.points(P + left * s); M[shapely.distance(q, near) < abs(s), j] += 3 # nearer to another street's line
    C = M.copy(); B = np.zeros(M.shape, int); D = abs(S[:, None] - S[None]); D = np.where(D > 2, 1e3, D ** 2 * .6)
    for k in range(1, n): t = C[k - 1][None] + D; B[k] = t.argmin(1); C[k] += t.min(1)
    j = [int(C[-1].argmin())]
    for k in range(n - 1, 0, -1): j.append(B[k][j[-1]])
    s = S[j[::-1]]; gain = M[:, len(S) // 2] - M[np.arange(n), j[::-1]]; s = ni.gaussian_filter1d(s, 1.5, mode='nearest'); E = []
    for sg in (1, -1): # out from the middle of the band to where the ground turns lighter
        e = np.full(n, np.nan)
        for k in range(n):
            c = np.interp(s[k] + sg * np.arange(0, 9, .25), o, np.where(np.isfinite(V[k]), V[k], np.nan)); road = np.nanmedian(c[:9]) if np.isfinite(c[:9]).any() else np.nan
            for t in range(8, 33):
                if np.nanmedian(np.r_[c[t:t + 3], np.nan]) > road * 1.45 + 6: e[k] = t * .25; break
        g = np.isfinite(e); e = np.interp(np.arange(n), np.flatnonzero(g), e[g]) if g.any() else np.full(n, 3.5); E.append(ni.gaussian_filter1d(ni.median_filter(e, min(9, n | 1), mode='nearest'), 1.5, mode='nearest'))
    return s, s + E[0], E[1] - s, gain # the left edge, the right edge, both from the map's line
def others(i, P, G, C, tree):
    a = P[-1] - P[0]; a = a / max(np.hypot(*a), 1e-9); o = []
    for j in tree.query(shapely.LineString(P), predicate='dwithin', distance=25):
        if j == i or C[j] in ('unknown', 'service'): continue
        q = shapely.get_coordinates(G[j]); b = q[-1] - q[0]
        if abs(b @ a) / max(np.hypot(*b), 1e-9) > .8 and shapely.distance(G[j], G[i]) > 1: o.append(G[j])
    return shapely.union_all(o) if o else None
def put(res, G, C, tree, T, folder): # res: what kerbs_pack.py has measured so far
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'aside.json'); n = 0
    if not os.path.exists(f): return
    K.start(folder)
    for lng, lat in json.load(open(f)):
        p = shapely.Point(T.transform(lng, lat)); d = [(shapely.distance(G[i], p), i) for i in tree.query(p, predicate='dwithin', distance=2) if i in res]
        if not d: continue
        i = min(d)[1]; P, L, R, sh, far = res[i]; s, l, r, g = follow(P, others(i, P, G, C, tree)); res[i] = P, l, r, np.zeros(len(P), bool), np.zeros(len(P), bool); n += 1
    print(n, 'streets moved onto their real asphalt')
if __name__ == '__main__':
    import kerbs_pack as KP
    out, name, e = sys.argv[1], sys.argv[2], int(sys.argv[3]); G, s, T = KP.load(out, name, e); C = s['class']; tree = shapely.STRtree(G); K.start(f'{out}/{name}-kerbs'); res = pickle.load(open(f'{out}/{name}-kerbs.half', 'rb')); O = []
    for i in sorted(res, key=lambda i: (res[i][0][0, 0] // 1000, res[i][0][0, 1] // 1000)):
        P, L, R, sh, far = res[i]
        if len(P) < 9 or any('is_bridge' in (q['values'] or []) or 'is_tunnel' in (q['values'] or []) for q in s['road_flags'][i] or []): continue
        a, l, r, g = follow(P, others(i, P, G, C, tree)); mid = (L - R) / 2; off = (abs(a) > 2.2) & (abs(a - mid) > 2) & (g > .35); lab, m = ni.label(off)
        if m and np.bincount(lab)[1:].max() >= 5:
            k = np.flatnonzero(lab == np.bincount(lab)[1:].argmax() + 1); x = k[len(k) // 2]; O.append([*(round(float(v), 6) for v in T.transform(*P[x], direction='INVERSE')), round(float(a[x]), 1), round(float(g[x]), 2), len(k), len(P), C[i]])
    json.dump(O, open(f'{out}/{name}-aside.json', 'w')); print(name, len(res), 'streets,', len(O), 'beside their asphalt'); [print(*o) for o in sorted(O, key=lambda o: -o[3] * o[4])[:12]]
