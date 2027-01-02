"""The strips in the middle of divided streets as they really are: where the grass or the concrete between the two directions
starts, ends and opens. Seen in the same laser survey as kerbs.py: between the two lines of a divided street, the ground that
sends back clearly more light than the asphalt of its own lanes. Writes
gps-os/world/city/<id>.isles.json: [green 1/0, lng, lat of the first point in 1/1000000 degree, then the steps to the next ones]."""
import pickle, json, numpy as np, shapely
from concurrent.futures import ProcessPoolExecutor
from scipy import ndimage as ni
import kerbs_lines
BRIGHT, GRASS = False, 1.75 # see SURVEY
SURVEY = dict.fromkeys(('montreal', 'rivenord', 'rivesudest', 'vaudreuil', 'rivesud', 'sherbrooke', 'magog', 'ottawa', 'gatineau', 'toronto', 'torontoest'), (True, 1.95)) # the paint shines there, and grass is brighter against its asphalt (looked at from above, 20 places)
def way(L, d): a = shapely.get_coordinates(shapely.line_interpolate_point(L, np.maximum(d - 2, 0))); b = shapely.get_coordinates(shapely.line_interpolate_point(L, np.minimum(d + 2, L.length))); u = b - a; return u / np.maximum(np.hypot(*u.T), 1e-9)[:, None]
def zone(A, B): # the ground between two directions of the same street: from where to where along the first one, and how far over the other one lies
    d = np.arange(0, A.length + .5, 1.).clip(0, A.length); P = shapely.get_coordinates(shapely.line_interpolate_point(A, d)); u = way(A, d); t = shapely.line_locate_point(B, shapely.points(P)); Q = shapely.get_coordinates(shapely.line_interpolate_point(B, t)); v = way(B, t)
    side = (Q - P)[:, 1] * u[:, 0] - (Q - P)[:, 0] * u[:, 1]; dist = np.hypot(*(Q - P).T); ok = ((u * v).sum(1) < -.5) & (side > .3) & (side < 22) & (side > dist * .6); lab, n = ni.label(ok); o = []
    for z in ni.find_objects(lab):
        a, b = z[0].start, z[0].stop
        if b - a < 5 or side[z].max() < 3: continue
        for c in range(a, b, 1200): e = min(b, c + 1200); o.append((A, d[c:e], side[c:e])) if e - c >= 5 else None
    return o
def look(a): # one stretch, laid out straight: along the street in rows, across it in columns, 25 cm each. Gives its strips, each (outline, light against the asphalt)
    A, d, side = a; t = np.arange(d[0], d[-1], .25); P = shapely.get_coordinates(shapely.line_interpolate_point(A, t)); u = ni.gaussian_filter1d(way(A, t), 12, axis=0, mode='nearest'); u /= np.hypot(*u.T)[:, None]; le = np.c_[-u[:, 1], u[:, 0]]; w = np.interp(t, d, side); O = np.arange(-2, w.max() + 2, .25)
    v = kerbs_lines.sample(P[:, :1] + le[:, :1] * O, P[:, 1:] + le[:, 1:] * O); ok = np.isfinite(v); m = (O > .8) & (O < w[:, None] - .8); lane = ok & ((abs(O) < 1.5) | (abs(O - w[:, None]) < 1.5))
    if lane.sum() < 25 or (ok & m).sum() < .06 * m.sum(): return []
    if BRIGHT: # a survey in which the paint shines more than any grass: arrows, dashes and crosswalks go, what is wide or long stays
        z = ni.gaussian_filter(np.where(ok, v, 0), .9) / np.maximum(ni.gaussian_filter(ok.astype('f4'), .9), 1e-6); z = np.where(ni.gaussian_filter(ok.astype('f4'), .9) > .02, z, 1e4); v = np.where(ok, np.minimum(v, np.maximum(ni.grey_opening(z, (7, 7)), ni.grey_opening(z, (49, 3))) * 1.05), v)
    f = lambda k, s: ni.gaussian_filter(np.where(k, v, 0), s) / np.maximum(ni.gaussian_filter(k.astype('f4'), s), 1e-6); g = ni.gaussian_filter1d(np.where(lane, v, 0).sum(1), 24); h = ni.gaussian_filter1d(lane.sum(1).astype('f4'), 24); base = np.where(h > .02, g / np.maximum(h, 1e-6), np.nan); x = np.flatnonzero(np.isfinite(base)); base = np.interp(np.arange(len(t)), x, base[x])[:, None]; l = f(ok, (3, 1.8)); blind = ni.gaussian_filter(ok.astype('f4'), 5) < .05
    disk = np.hypot(*np.mgrid[-4:5, -4:5]); solid = lambda b: ni.binary_opening(ni.binary_closing(np.pad(b, 5), disk <= 4.1)[5:-5, 5:-5], disk <= 2.2); b = solid(m & (l > base * 1.45 + 6) & ~blind); lab, n = ni.label(b); o = []
    for z in range(1, n + 1): # an arrow painted right beside a strip shines more than the strip itself
        k = lab == z; r = float(np.median((l / base)[k]))
        if r < 2.2: b[k] = solid(k & (l < base * r * 1.35))[k]
    line = np.ones((121, 1), bool); far = ni.binary_closing(np.pad(b, ((61, 61), (0, 0))), line)[61:-61] # a strip goes on under a tree, and where it is only a little brighter than the street, up to 30 m; not over clear asphalt
    e = ni.gaussian_filter(b.astype('f4'), (60, 8)); own = np.where(e > 1e-4, ni.gaussian_filter(np.where(b, l, 0), (60, 8)) / np.maximum(e, 1e-6), base * 1.45)
    b |= solid(far & m & (blind | (l > np.maximum(base * 1.2 + 2, base + .4 * (own - base))))); lab, n = ni.label(ni.binary_closing(np.pad(b, 7), np.ones((13, 1), bool))[7:-7, 7:-7])
    for z, q in enumerate(ni.find_objects(lab), 1):
        k = lab[q] == z; long = k.any(1).sum() / 4; big = k.sum() / 16
        if big < 7 or long < 5.5: continue
        c = O[q[1]]; i = np.arange(q[0].start, q[0].stop); y = k.any(1); lo = np.where(y, c[k.argmax(1)], np.nan); hi = np.where(y, c[len(c) - 1 - k[:, ::-1].argmax(1)], np.nan); x = np.flatnonzero(y); s = min(10, len(x) / 6); lo, hi = (ni.median_filter(np.interp(np.arange(len(y)), x, e[x]), 9, mode='nearest') for e in (lo, hi)); z2 = w[i] / 2; size = min(61, len(y) // 2 | 1)
        bump = lambda e: ni.grey_opening(np.pad(e, size, constant_values=np.median(e)), size)[size:-size] # a strip does not get wide for less than 15 m: that is an arrow, a stop line or a pale patch beside it
        hi = bump(hi - z2) + z2; lo = z2 - bump(z2 - lo); hi = np.maximum(hi, lo); lo, hi = (ni.gaussian_filter1d(e, s, mode='nearest') for e in (lo, hi)); r = float(np.median((l / base)[q][k & ~blind[q]])) if (k & ~blind[q]).any() else 1.5
        if (hi - lo).mean() < .7: continue
        g = shapely.make_valid(shapely.Polygon(np.r_[P[i] + le[i] * (lo - .12)[:, None], (P[i] + le[i] * (hi + .12)[:, None])[::-1]])); e = min(.45 * (hi - lo).mean(), 1.2); o += [(p, r) for p in shapely.get_parts(g.buffer(-e).buffer(e)) if p.geom_type == 'Polygon' and p.area > 6]
    return o
def run(G, C, one, folder, box=None): # one(line, metres along it)
    use = np.array([i for i in range(len(G)) if C[i] in ('trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified') and G[i].length > 5 and (box is None or G[i].intersects(box))]); S = G[use]; tr = shapely.STRtree(S); a, b = tr.query(S, predicate='dwithin', distance=22); k = (a < b) & (np.array(C, object)[use[a]] == np.array(C, object)[use[b]]); J = []; O = {}
    for x, y in zip(use[a[k]], use[b[k]]):
        for i in (x, y):
            if i not in O: O[i] = one(G[i], G[i].length / 2)
        if O[x] and O[y]: J += zone(G[x], G[y])
    J.sort(key=lambda j: (j[0].bounds[0] // 1000, j[0].bounds[1] // 1000))
    with ProcessPoolExecutor(4, initializer=kerbs_lines.start, initargs=(folder,)) as ex: R = [r for q in ex.map(look, J, chunksize=8) for r in q]
    print(len(J), 'stretches of divided street,', len(R), 'middle strips seen')
    if not R: return []
    g = np.array([q for q, _ in R]); s = np.array([q for _, q in R]); u = [q for q in shapely.get_parts(shapely.union_all(g).buffer(.5).buffer(-.5)) if q.geom_type == 'Polygon']; t = shapely.STRtree(g)
    return [(shapely.simplify(shapely.Polygon(q.exterior), .15), float(np.max(s[t.query(q, predicate='intersects')]))) for q in u]
def save(R, T, f, keep=None): # brighter than GRASS times the asphalt = grass, below = concrete (looked at from above, 20 places of every brightness); a very thin one is concrete
    if keep: pickle.dump([(T.transform(*q.representative_point().coords[0], direction='INVERSE'), l, 2 * q.area / q.length, q.area) for q, l in R], open(keep, 'wb'))
    o = []
    for q, l in R:
        r = q.exterior; n = max(12, int(r.length / .5)); c = shapely.get_coordinates(shapely.line_interpolate_point(r, np.arange(n) * r.length / n)); g = shapely.Polygon(ni.gaussian_filter1d(c, 1.2, axis=0, mode='wrap')) # an even kerb
        if g.geom_type == 'Polygon' and g.area > 5: q = shapely.simplify(g, .08)
        green = int(l >= GRASS and 2 * q.area / q.length > 1.4)
        if not green and q.length < 23: continue # a short pale spot alone on the asphalt: an arrow or a patch, not a strip
        c = np.round(np.c_[T.transform(*shapely.get_coordinates(q)[:-1].T, direction='INVERSE')] * 1e6).astype(int); o.append([green, *map(int, c[0]), *map(int, np.diff(c, axis=0).ravel())])
    json.dump(o, open(f, 'w'), separators=(',', ':')); print(len(o), 'middle strips,', sum(q[0] for q in o), 'with grass')
if __name__ == '__main__': # python3 kerbs_isles.py <work folder> <city> <EPSG of the survey>, after kerbs_pack.py
    import os, sys, kerbs_pack as K
    out, name, epsg = sys.argv[1], sys.argv[2], int(sys.argv[3]); BRIGHT, GRASS = SURVEY.get(name, (BRIGHT, GRASS)); G, s, T = K.load(out, name, epsg); W = {id(g): w for g, w in zip(G, K.oneway(out, name, s))}
    save(run(G, s['class'], lambda L, d: W[id(L)], f'{out}/{name}-kerbs'), T, os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{name}.isles.json'), f'{out}/{name}-isles.pickle')
