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
