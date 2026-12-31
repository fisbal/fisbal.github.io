"""Third step after kerbs.py: reads the painted lines. Road paint sends the laser back much brighter than asphalt, so in the
same survey the lane lines show. For every main street this finds where the middle of its lanes is on the asphalt and how
wide they are, and it lists the streets whose number of lanes looks different from the map (<work folder>/<id>-lanes.json,
to be looked at from above, never changed by itself). On residential streets it tells whether there is a centre line at all.
Called by kerbs_pack.py."""
import json, os, struct, zlib, numpy as np
from concurrent.futures import ProcessPoolExecutor
from scipy import ndimage as ni
OFF = np.arange(-15, 15.01, .2); IMG = {}; SQ = None; DIR = None
def start(d): global SQ, DIR; DIR = d; SQ = json.load(open(f'{d}/squares.json'))
def img(k):
    if k not in IMG:
        if len(IMG) > 9: IMG.pop(next(iter(IMG)))
        f = f'{DIR}/{os.path.basename(k)[:-9]}.img'; IMG[k] = None
        if os.path.exists(f): d = open(f, 'rb').read(); x0, y1, h, w = struct.unpack('<4d', d[:32]); IMG[k] = x0, y1, np.frombuffer(zlib.decompress(d[32:]), 'u1').reshape(int(h), int(w))
    return IMG[k]
def sample(X, Y):
    v = np.full(X.shape, np.nan, 'f4'); a, b, c, d = X.min(), Y.min(), X.max(), Y.max()
    for k, q in SQ:
        if q[0] > c or q[2] < a or q[1] > d or q[3] < b or not img(k): continue
        x0, y1, I = img(k); i = ((y1 - Y) / .25).astype(int); j = ((X - x0) / .25).astype(int); ok = (i >= 0) & (j >= 0) & (i < I.shape[0]) & (j < I.shape[1]) & np.isnan(v); g = I[i[ok], j[ok]].astype('f4'); g[g == 0] = np.nan; v[ok] = g
    return v
def strength(P, L, R): # how much brighter than the asphalt beside it, at every 20 cm across the street
    d = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]; t = np.arange(0, d[-1], .25); u = np.gradient(P, axis=0); u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]; le = np.c_[-u[:, 1], u[:, 0]]; c = P + le * ((L - R) / 2)[:, None]; f = lambda v: np.interp(t, d, v)[:, None]
    v = sample(f(c[:, 0]) + f(le[:, 0]) * OFF, f(c[:, 1]) + f(le[:, 1]) * OFF); h = float(np.median(L + R) / 2); m = abs(OFF) < h
    if np.isfinite(v[:, m]).mean() < .2: return None
    base = np.nanmedian(np.where(abs(OFF) < h - .5, v, np.nan), 1); base = ni.uniform_filter1d(np.where(np.isfinite(base), base, np.nanmedian(base)), 61); v = np.clip(v / base[:, None], 0, 3); o = []
    for x in (v[::2], v[1::2], v): w = np.nan_to_num(np.nanmean(x, 0), nan=1); o.append(w - ni.minimum_filter1d(ni.uniform_filter1d(w, 7), 9))
    return o[2], float(np.median(abs(o[0] - o[1])[abs(OFF) < h - .4])) + .012, h
def fits(s, noise, h): # for every number of lanes: (score, middle of the lanes from the middle of the asphalt, lane width)
    p = np.clip(ni.maximum_filter1d(s, 3) / noise - 1.5, 0, 12); g = np.where(abs(OFF) < h + .4, p, 0); inn = abs(OFF) < h - .5; best = {}
    for n in range(1, 7):
        for lw in np.arange(2.9, 4.05, .1):
            W = n * lw
            if W > 2 * h + .5: continue
            r = max(0, h - W / 2 + .2); cs = np.arange(-r, r + .01, .2); x = cs[:, None] + (np.arange(n + 1) - n / 2) * lw; v = np.minimum(np.interp(x, OFF, g), 6).sum(1)
            e = np.where(abs(OFF[None, :, None] - x[:, None, :]).min(2) > .5, g, 0)[:, inn] # bright lines this would leave unexplained
            sc = v - 1.6 * (n + 1) - (1.05 * np.sort(e, 1)[:, -6:].mean(1) if e.shape[1] > 6 else 0) - .25 * abs(lw - 3.5); k = sc.argmax()
            if n not in best or sc[k] > best[n][0]: best[n] = float(sc[k]), float(cs[k]), float(lw), float(np.interp(x[k], OFF, g).min())
    return best
def work(a): # one street: middle of the lanes [m left of the asphalt's middle] and lane width at each place, 0 = not seen, 1 = no line painted
    i, P, L, R, far, main, N = a; n = len(P); c = np.zeros(n); w = np.zeros(n); odd = []; at = []; old = np.zeros(n, bool)
    if main: old = ni.binary_closing(L + R < np.maximum(np.array(N) * 2.6, 0), iterations=2) if n > 4 else old # the lanes there are now would not fit on what was measured
    if n < 5: return i, c, w, odd, old
    for x in range(0, max(1, n - 6), 8):
        y = min(n, x + 17); s = strength(P[x:y], L[x:y], R[x:y]) if not far[x:y].any() else None; k = (x + y - 1) // 2
        if not s: continue
        if not main:
            m = abs(OFF) < 1.3; z = s[0][m].max() / s[1]
            if s[1] < .06: at.append((k, 0, 1. if z < 4 else 2.))
            continue
        F = fits(*s)
        if not F: continue
        b = max(F, key=lambda q: F[q][0]); m = N[k]
        if m in F and (F[m][0] > 4 and F[m][0] > F[b][0] - 3 or b > m and F[m][3] > 1.5): at.append((k, F[m][1], F[m][2]))
        elif b < m and F[b][0] > 7 and F[b][0] > (F[m][0] if m in F else -9) + 5: old[max(0, x - 4):y + 4] = True # the road has been widened since the survey, or the map counts too many: left as it was
        if m and b != m and F[b][0] > 7 and F[b][0] > (F[m][0] if m in F else -9) + 5: odd.append((k, int(m), b, round(F[b][0], 1), round(s[2] * 2, 1)))
    if at and main:
        k, a, b = (np.array(q) for q in zip(*at)); a = ni.median_filter(a, min(3, len(a)), mode='nearest'); b = ni.median_filter(b, min(3, len(b)), mode='nearest'); x = np.arange(n); near = abs(x[:, None] - k[None]).min(1) < 14; c = np.where(near, np.interp(x, k, a), 0); w = np.where(near, np.interp(x, k, b), 0)
    elif not main: w[:] = 0 if at and np.mean([q[2] == 2 for q in at]) > .5 else 1 # a residential street has a centre line only where one is seen
    return i, c, w, odd, old
def grow(a): # where the edge found is much nearer than on the rest of the same street, and the asphalt goes on just as dark up to a clear bright edge further out: that one is the edge
    i, P, L, R, far = a; n = len(P); hit = np.zeros(n, bool); seen = ~far
    if n < 10 or seen.sum() < 8: return i, L, R, far, 0
    u = np.gradient(P, axis=0); u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]; le = np.c_[-u[:, 1], u[:, 0]]; O = np.arange(-17, 17.01, .25); new = [L.copy(), R.copy()]; V = None
    for g, side in ((0, L), (1, R)):
        ref = np.array([np.percentile(q, 85) if len(q := side[max(0, k - 30):k + 31][seen[max(0, k - 30):k + 31]]) >= 6 else np.nan for k in range(n)]); want = np.isfinite(ref) & ((side < ref - 1.3) | far)
        if not want.any(): continue
        if V is None: v = sample(P[:, :1] + le[:, :1] * O, P[:, 1:] + le[:, 1:] * O); K = ni.uniform_filter(np.isfinite(v).astype('f4'), (5, 5), mode='nearest'); V = ni.uniform_filter(np.nan_to_num(v), (5, 5), mode='nearest') / np.maximum(K, 1e-6); V = np.where(K > .15, V, np.nan); grass = np.nanpercentile(V[:, abs(O) > 9], 65) if np.isfinite(V[:, abs(O) > 9]).any() else 0
        W = V[:, O.size // 2:] if g == 0 else V[:, O.size // 2::-1]; x = np.arange(W.shape[1]) * .25; found = np.full(n, np.nan)
        for k in np.flatnonzero(want):
            r = W[k]; base = np.nanmedian(r[:9]) if np.isfinite(r[:9]).any() else np.nan; g2 = max(grass, base * 1.6); mid = base + .42 * (g2 - base); dark = np.where(np.isfinite(r), r < mid, True); m = min(side[k], ref[k])
            if not base > 0: continue
            for e in np.arange(max(m + .8, 2.5), min(14, ref[k] + 2), .25):
                j = int(e * 4); out = r[j + 1:j + 8]
                if np.isfinite(out).mean() > .5 and np.nanmean(out) > mid * 1.12 and np.nanmin(out) > mid: 
                    while j > 8 and not dark[j]: j -= 1 # back to where the dark ends
                    found[k] = j * .25 if j * .25 > m + .7 and dark[int(m * 4) if not far[k] else 8:j].mean() > .85 else np.nan; break
        ok = np.isfinite(found); med = np.array([np.median(q) if len(q := found[max(0, k - 6):k + 7][ok[max(0, k - 6):k + 7]]) >= 5 else np.nan for k in range(n)]) # several places in a row must agree
        good = ok & (abs(found - med) < 1); new[g][good] = found[good]; hit |= good
    if not hit.any(): return i, L, R, far, 0
    x = np.arange(n); near = far & ~ni.binary_closing(np.pad(seen | hit, 4, mode='edge'), iterations=3)[4:-4]
    for g, side in ((0, L), (1, R)):
        ch = new[g] != side; keep = ch | ~ni.binary_dilation(ch, iterations=6) & seen
        if ch.any() and keep.sum() > 2: new[g] = ni.gaussian_filter1d(ni.median_filter(np.interp(x, x[keep], new[g][keep]), min(7, n | 1), mode='nearest'), 1, mode='nearest')
    return i, new[0], new[1], near, int(hit.sum())
def grown(J, d):
    with ProcessPoolExecutor(4, initializer=start, initargs=(d,)) as e: return list(e.map(grow, J, chunksize=60))
def run(J, d): # J in map order, so that the pictures are read once
    with ProcessPoolExecutor(4, initializer=start, initargs=(d,)) as e: return list(e.map(work, J, chunksize=60))
