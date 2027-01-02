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
C0 = np.arange(-4, 4.01, .2)
def fits(s, noise, h): # for every number of lanes and every place of their middle [m left of the asphalt's middle]: how well it explains the bright lines, and with which lane width
    p = np.clip(ni.maximum_filter1d(s, 3) / noise - 1.5, 0, 12); g = np.where(abs(OFF) < h + .4, p, 0); inn = abs(OFF) < h - .5; S = np.full((6, len(C0)), -99.); LW = np.zeros((6, len(C0)))
    for n in range(1, 7):
        for lw in np.arange(2.9, 4.05, .1):
            W = n * lw
            if W > 2 * h + .5: continue
            k = np.flatnonzero(abs(C0) <= max(0, h - W / 2 + .2) + .01); x = C0[k][:, None] + (np.arange(n + 1) - n / 2) * lw; v = np.minimum(np.interp(x, OFF, g), 6).sum(1)
            e = np.where(abs(OFF[None, :, None] - x[:, None, :]).min(2) > .5, g, 0)[:, inn] # bright lines this would leave unexplained
            sc = v - 1.6 * (n + 1) - (1.05 * np.sort(e, 1)[:, -6:].mean(1) if e.shape[1] > 6 else 0) - .25 * abs(lw - 3.5); m = sc > S[n - 1, k]; S[n - 1, k[m]] = sc[m]; LW[n - 1, k[m]] = lw
    return S, LW
def three(s, noise, h, c, lw): # the middle line and both edge lines are clearly there, thin and without breaks, and no fourth line one lane further: a street of two lanes, however wide the asphalt beside them
    p = ni.maximum_filter1d(s - ni.grey_opening(s, 7), 3) / noise; p = np.where(abs(OFF) < h - .2, p, 0); v = [np.interp(c + k * lw + np.arange(-.4, .41, .2), OFF, p, left=0, right=0).max() if abs(k) < 2 or abs(c + k * lw) < h - .9 else 0 for k in (-1, 0, 1, -2, 2)]
    return min(v[:3]) > 4 and min(v[:3]) > .4 * max(v[:3]) and max(v[3:]) < .4 * min(v[:3])
def path(E): # the best (lanes, middle) from place to place along a whole street: the middle does not jump, and the number of lanes seldom changes
    D = 3 * abs(C0[:, None] - C0[None]); J = 8 + 1.5 * abs(C0[:, None] - C0[None]); T = E[0].copy(); B = []
    for e in E[1:]:
        stay = T[:, None, :] - D; a = stay.argmax(2); v = np.take_along_axis(stay, a[:, :, None], 2)[:, :, 0]; m = T.argmax(0); go = T.max(0)[None] - J; b = go.argmax(1); w = go.max(1)
        ch = w[None] > v; B.append((np.where(ch, m[b][None], np.arange(6)[:, None]), np.where(ch, b[None], a))); T = np.maximum(v, w[None]) + e
    n, c = np.unravel_index(T.argmax(), T.shape); o = [(n, c)]
    for pn, pc in B[::-1]: n, c = pn[n, c], pc[n, c]; o.append((n, c))
    return o[::-1]
def work(a):
    """One whole street, all its pieces in a row. Middle of the lanes [m left of the asphalt's middle] and lane width at each
    place (0 = not seen, 1 = no line painted), and the number of lanes where the map has none (N = 0) and the paint shows it."""
    P, L, R, far, main, N, one = a; n = len(P); c = np.zeros(n); w = np.zeros(n); got = np.zeros(n, int); odd = []; at = []; old = np.zeros(n, bool)
    if n < 5: return c, w, odd, old, got
    know = np.where(N > 0, N, 1 if one else 2)
    if main and n > 4: old = ni.binary_closing(L + R < know * 2.6, iterations=2) # the lanes there are now would not fit on what was measured
    for x in range(0, max(1, n - 6), 8):
        y = min(n, x + 17); s = strength(P[x:y], L[x:y], R[x:y]) if not far[x:y].any() else None
        if s: at.append(((x + y - 1) // 2, s))
    if not main:
        z = [(s[0][abs(OFF) < 1.3].max() / s[1]) >= 4 for _, s in at if s[1] < .06]; w[:] = 0 if z and np.mean(z) > .5 else 1 # a residential street has a centre line only where one is seen
        return c, w, odd, old, got
    if not at: return c, w, odd, old, got
    k = np.array([q for q, _ in at]); F = [fits(*s) for _, s in at]; H = np.array([s[2] for _, s in at]); E = []; bad = np.zeros(len(k), bool); clear = np.zeros(len(k), bool)
    for i, (S, LW) in enumerate(F):
        m = N[k[i]]; e = np.full(S.shape, -99.); best = S.max(1); b = int(best.argmax()) + 1
        q = S[1].argmax(); clear[i] = m == 0 and not one and LW[1][q] > 0 and three(*at[i][1], C0[q], LW[1][q]) # the bright grass beside the kerb looks like more lanes
        if clear[i]: e[1] = np.clip(S[1], -20, 14) - 3 * abs(C0 - C0[q])
        elif m == 0 and not one: e[1:4] = np.clip(S[1:4], -20, 14) - 1.2 * abs(C0)
        else:
            m = min(m or 1, 6); e[m - 1] = np.clip(S[m - 1], -20, 14) - .8 * abs(C0)
            if b != m and best[b - 1] > 7 and best[b - 1] > best[m - 1] + 5 or not N[k[i]]: bad[i] = True; e[m - 1] = -2 * abs(C0) # the lines say another number: nothing to learn here about the middle
            if bad[i] and N[k[i]]: odd.append((int(k[i]), int(m), b, round(float(best[b - 1]), 1), round(H[i] * 2, 1)))
        E.append(np.maximum(e, -99))
    way = path(E); num = np.array([q + 1 for q, _ in way]); mid = np.array([C0[q] for _, q in way]); val = np.array([F[i][0][q] for i, q in enumerate(way)]); lw = np.array([F[i][1][q] for i, q in enumerate(way)]); ok = ((val > 3) | clear & (num == 2)) & ~bad & (lw > 0)
    for i in range(len(k)): # no lane count on the map: a number is believed only along a good stretch
        if N[k[i]] or one or clear[i] and num[i] == 2: continue
        run = num == num[i]; a = b = i
        while a and run[a - 1] and not N[k[a - 1]]: a -= 1
        while b + 1 < len(k) and run[b + 1] and not N[k[b + 1]]: b += 1
        q = slice(a, b + 1); two = np.mean([F[j][0][1].max() for j in range(a, b + 1)]); sure = num[i] == 4 and ok[q].sum() >= 2 and ok[q].mean() > .5 and val[q].mean() > max(5, two + 3) and np.median(H[q]) > 5.7
        if sure: got[max(0, k[i] - 4):k[i] + 5] = 4
        elif num[i] != 2 or H[i] * 2 - 2 * lw[i] > 5.6: ok[i] = False # room for more lanes, but how many is not clear: the line stays in the middle of the asphalt
    if got.any(): # to the ends of the stretch, over the short holes
        g = ni.binary_closing(np.pad(got > 0, 12, mode='edge'), iterations=10)[12:-12]; got = np.where(g & (N == 0), 4, 0)
        if got[k[0]]: got[:k[0]] = np.where(N[:k[0]] == 0, 4, 0)
        if got[k[-1]]: got[k[-1]:] = np.where(N[k[-1]:] == 0, 4, 0)
    if ok.sum() >= 2 or ok.all():
        kk = k[ok]; x = np.arange(n); d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(P, axis=0).T))]); far_ = abs(d[:, None] - d[kk][None]).min(1); near = far_ < 160; f = np.clip((160 - far_) / 80, 0, 1)
        # between two places where it is seen the line keeps its distance from the map's line, not from an edge that opens for a parking lot
        m = (L - R) / 2; at_ = mid[ok] + np.array([m[max(0, q - 8):q + 9].mean() for q in kk]); c = np.where(near, (ni.gaussian_filter1d(np.interp(d, d[kk], at_), 3, mode='nearest') - m) * f, 0); w = np.where(near, np.interp(d, d[kk], ni.median_filter(lw[ok], min(5, len(kk)), mode='nearest')), 0)
    return c, w, odd, old, got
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
def past(a): # bright paint in the middle of a wide street (a double yellow line, hatched paint) was taken for its kerb: behind it the asphalt goes on, and the lanes on the map need it
    i, P, U, e, N, one = a; n = len(P); e = e.copy(); le = np.c_[-U[:, 1], U[:, 0]]; O = np.arange(-17, 17.01, .25); tot = e.sum(1); need = N * 3.3; hit = np.zeros(n, bool); roof = N * 3.6 + (1.5 if one else 6)
    want = [np.isfinite(e[:, g]) & (e[:, g] < 6.5) & ((tot < .85 * need) | (not one) & (N > 2) & (e[:, g] < 3.1) & (e[:, 1 - g] > e[:, g] + 2)) for g in (0, 1)]
    if n < 5 or not (want[0] | want[1]).any(): return i, e, 0
    t = np.arange(-7, 7.1, 1); v = np.stack([sample(P[:, :1] + U[:, :1] * k + le[:, :1] * O, P[:, 1:] + U[:, 1:] * k + le[:, 1:] * O) for k in t]); V = np.where(np.isfinite(v).sum(0) > 3, np.nanmedian(v, 0), np.nan); c = O.size // 2
    far = V[:, abs(O) > 9]; grass = np.nanpercentile(far, 65) if np.isfinite(far).any() else 0
    for g in (0, 1):
        W = V[:, c:] if g == 0 else V[:, c::-1]; X = V[:, c::-1] if g == 0 else V[:, c:]; found = np.full(n, np.nan)
        for k in np.flatnonzero(want[g]):
            base = np.nanmedian(np.r_[W[k][:max(4, int(e[k, g] * 4) - 2)], X[k][:max(4, int(min(np.nan_to_num(e[k, 1 - g], nan=3), 12) * 4) - 2)]])
            if not base > 0: continue
            r = W[k]; mid = base + .42 * (max(grass, base * 1.6) - base); dark = np.where(np.isfinite(r), r < mid, False); j = j0 = int(e[k, g] * 4)
            while j < j0 + 15 and not dark[j:j + 6].all(): j += 1 # over the paint
            if j == j0 + 15: continue
            z = j + 6
            while z < len(r) - 8 and not (np.isfinite(r[z:z + 7]).mean() > .5 and np.nanmean(r[z:z + 7]) > mid * 1.12 and np.nanmean(r[z:z + 3]) > mid): z += 1
            if z < len(r) - 8 and z - j >= 10 and dark[j:z].mean() > .85 and z * .25 + (e[k, 1 - g] if np.isfinite(e[k, 1 - g]) else 0) <= roof: found[k] = z * .25
        ok = np.isfinite(found); med = np.array([np.median(q) if len(q := found[max(0, k - 5):k + 6][ok[max(0, k - 5):k + 6]]) >= 4 else np.nan for k in range(n)]); good = ok & (abs(found - med) < 1); e[good, g] = found[good]; hit |= good
    return i, e, int(hit.sum())
def passed(J, d):
    with ProcessPoolExecutor(4, initializer=start, initargs=(d,)) as e: return list(e.map(past, J, chunksize=60))
def run(J, d): # J in map order, so that the pictures are read once
    with ProcessPoolExecutor(4, initializer=start, initargs=(d,)) as e: return list(e.map(work, J, chunksize=60))
