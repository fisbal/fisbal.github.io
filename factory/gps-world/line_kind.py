"""What the yellow middle line of a two-lane street is: 1 one solid line, 2 double, 3 dashed (0 = not known).
Streets with more lanes always have the double one: the app knows that by itself (roads3d.js).
Dashes are read in the laser survey: 3 m of paint every 9 m gives a clear beat along the line. One line or two cannot be told
apart there (they are 25 cm apart), so that comes from the kind of road and its speed limit, a rule checked on 60 streets of
Québec City seen from straight above: numbered main roads and fast secondary ones have two lines, all others one. The survey is some
years old: below 70 km/h its dashes had been repainted as a solid line, so there they do not count."""
import numpy as np, pyarrow.parquet as pq
from concurrent.futures import ProcessPoolExecutor
from scipy import ndimage as ni
import kerbs_lines as K
OFF = np.arange(-2, 2.01, .125)
def along(P, mc): # how bright the paint is on the line itself, every 25 cm, against the asphalt on both sides
    u = np.gradient(P, axis=0); u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]; le = np.c_[-u[:, 1], u[:, 0]]; Q = P + le * mc[:, None]; d = np.r_[0, np.cumsum(np.hypot(*np.diff(Q, axis=0).T))]; t = np.arange(0, d[-1], .25)
    f = lambda v: np.interp(t, d, v)[:, None]; v = K.sample(f(Q[:, 0]) + f(le[:, 0]) * OFF, f(Q[:, 1]) + f(le[:, 1]) * OFF); b = np.nanmedian(v[:, abs(OFF) > .7], 1); ok = np.isfinite(b)
    if ok.sum() < 40: return t, d, np.full(len(t), np.nan)
    v = v / ni.uniform_filter1d(np.interp(t, t[ok], b[ok]), 41)[:, None]; n = len(t); g = np.arange(0, n, 40); pos = []
    for a in g: # where across: the line wanders a little against the drawn one
        m = ni.uniform_filter1d(np.nan_to_num(np.nanmean(v[max(0, a - 80):a + 80], 0), nan=1), 3); m[abs(OFF) > .9] = 0; pos.append(OFF[m.argmax()])
    c = np.interp(np.arange(n), g, ni.median_filter(pos, 3)); return t, d, np.nanmean(np.where(abs(OFF[None] - c[:, None]) < .3, v, np.nan), 1) - 1
def dashes(a): # True for every point of the street that lies in a passing zone
    P, mc = a; no = np.zeros(len(P), bool)
    with np.errstate(all='ignore'): t, d, g = along(P, mc)
    if len(t) < 600 or np.isfinite(g).mean() < .5: return no
    g = np.clip(np.nan_to_num(g), -.3, 1.2); W = 400; S = 200; per = np.arange(8.6, 9.45, .1); hit = []
    for a in range(0, max(1, len(g) - S), S):
        z, x = g[a:a + W], t[a:a + W]; best = 0
        for p in per:
            b = np.bincount(((x % p) / p * 18).astype(int), z, 18); n = np.maximum(np.bincount(((x % p) / p * 18).astype(int), minlength=18), 1); r = lambda q, k: np.convolve(np.r_[q, q[:k - 1]], np.ones(k), 'valid'); on, k = r(b, 6), r(n, 6); m1 = on / k; m0 = (z.sum() - on) / np.maximum(len(z) - k, 1); q = (m1 - m0).argmax()
            if m1[q] - m0[q] > .12: best = max(best, (m1[q] - m0[q]) / (z.std() + 1e-6))
        hit.append(best)
    hit = np.array(hit); lab, _ = ni.label(ni.binary_closing(np.r_[False, hit > .46, False])[1:-1]); o = np.zeros(len(t), bool)
    for q in ni.find_objects(lab):
        if q[0].stop - q[0].start > 1 and hit[q].mean() > .48: o[q[0].start * S + S // 2:(q[0].stop - 1) * S + W - S // 2] = True
    return o[np.clip(np.searchsorted(t, d), 0, len(t) - 1)]
def limits(out, name, s): # the speed limit of every street, 0 where the map has none
    v = pq.read_table(f'{out}/{name}-v.parquet').to_pydict(); w = {g: max([r['max_speed']['value'] * (1.609 if r['max_speed']['unit'] == 'mph' else 1) for r in l or [] if r.get('max_speed')] or [0]) for g, l in zip(v['geometry'], v['speed_limits'])}; return [w.get(g, 0) for g in s['geometry']]
def kind(cls, v): return 2 if cls in ('trunk', 'primary') or cls == 'secondary' and v >= 70 else 1
def run(J, name): # J: [(points, middle, class, speed limit)]
    with ProcessPoolExecutor(3, initializer=K.start, initargs=(name,)) as ex: return [np.where(h & (v >= 70), 3, kind(c, v)) for h, (_, _, c, v) in zip(ex.map(dashes, [q[:2] for q in J], chunksize=20), J)]

def sharp(a): # every 20 m along a street: how much brighter than the asphalt its middle line is, in the 80 m around (nan = not seen)
    P, mc = a; u = np.gradient(P, axis=0); u /= np.maximum(np.hypot(*u.T), 1e-9)[:, None]; le = np.c_[-u[:, 1], u[:, 0]]; Q = P + le * mc[:, None]; d = np.r_[0, np.cumsum(np.hypot(*np.diff(Q, axis=0).T))]; t = np.arange(0, max(d[-1], .5), .25); f = lambda v: np.interp(t, d, v)[:, None]; o = []
    v = K.sample(f(Q[:, 0]) + f(le[:, 0]) * OFF, f(Q[:, 1]) + f(le[:, 1]) * OFF)
    for a in range(0, max(1, len(t) - 79), 80):
        z = v[max(0, a - 80):a + 240]
        if np.isfinite(z).mean() < .15: o.append(np.nan); continue
        with np.errstate(all='ignore'): m = np.nanmean(z, 0) / np.nanmedian(z)
        ok = np.isfinite(m); m = np.interp(OFF, OFF[ok], m[ok]); e = ni.uniform_filter1d(m - ni.median_filter(m, 17, mode='nearest'), 3); e[abs(OFF) > 1.2] = -1; o.append(e.max())
    return np.array(o), np.interp(np.arange(len(o)) * 20 + 10, d, np.arange(len(P)))
BARE = dict(ottawa=.3, gatineau=.3, toronto=.15, torontoest=.15) # cities looked at from above where many through streets (tertiary) have no middle line at all: how clear it must be up to 40 km/h
def none(J, name, slow=.3): # J: one list per whole street, [(points, middle, speed limit, turned round?, more than two lanes?)]; True for every point with no line painted
    """100 streets of Ottawa seen from above beside the survey of 2020. Up to 40 km/h a faint line of then is gone today, only a
    strong one (.3) is still there; from 50 km/h and where the limit is not known there is a line wherever the survey saw any (.055)."""
    flat = [q[:2] for ch in J for q in ch]; out = []; z = 0
    with ProcessPoolExecutor(3, initializer=K.start, initargs=(name,)) as ex: S = list(ex.map(sharp, flat, chunksize=20))
    for ch in J:
        s = S[z:z + len(ch)]; z += len(ch); v = np.concatenate([(a[::-1] if q[3] else a) / (slow if 0 < q[2] <= 40 else .055) for (a, _), q in zip(s, ch)]); ok = np.isfinite(v)
        if not ok.any(): out.append([np.zeros(len(q[0]), bool) for q in ch]); continue
        v = np.interp(np.arange(len(v)), np.flatnonzero(ok), v[ok]); b = ni.median_filter(v, 9, mode='nearest') < 1
        while True: # no stretch shorter than 160 m: a line does not come and go
            lab = np.r_[0, np.cumsum(np.diff(b.astype(int)) != 0)]; n = np.bincount(lab)
            if len(n) < 2 or n.min() >= 8: break
            b[lab == n.argmin()] ^= True
        r = []; k = 0
        for (a, at), q in zip(s, ch): w = b[k:k + len(a)]; k += len(a); w = w[::-1] if q[3] else w; r.append(w[np.abs(np.arange(len(q[0]))[:, None] - at[None]).argmin(1)] & ~q[4])
        out.append(r)
    return out
