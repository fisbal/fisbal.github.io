"""Middle strips from a city's own road polygons (see kerbs_city.py): what lies between the two directions of a street and is not
road there is the strip, to a few centimetres. The ones read in the laser survey stay where the city has nothing: outside its limits, and
thin concrete ones it leaves out. Grass or concrete still comes from the light. Run after kerbs_isles.py (and isles_check.py), before isles_green.py:
  python3 factory/gps-world/isles_city.py /tmp/city toronto 2958 edge-of-roadway-2952.gpkg"""
import json, os, sys, numpy as np, shapely
from concurrent.futures import ProcessPoolExecutor
def gap(a): # one stretch between two directions: the ground that is not road
    A, d, side = a; import kerbs_isles as I
    P = shapely.get_coordinates(shapely.line_interpolate_point(A, d)); u = I.way(A, d); le = np.c_[-u[:, 1], u[:, 0]]; z = shapely.make_valid(shapely.Polygon(np.r_[P, (P + le * side[:, None])[::-1]])); k = TR.query(z, predicate='intersects')
    if not len(k): return []
    R = shapely.union_all(P_[k]); on = shapely.contains_xy(R.buffer(.5), *P.T) & shapely.contains_xy(R.buffer(.5), *(P + le * side[:, None]).T)
    if on.mean() < .5: return []
    if not on.all(): z = z.intersection(shapely.union_all([shapely.make_valid(shapely.Polygon(np.r_[P[a:b + 1], (P[a:b + 1] + le[a:b + 1] * side[a:b + 1, None])[::-1]])) for a, b in zip(range(len(P) - 1), range(1, len(P))) if on[a] and on[b]] or [shapely.Point(0, 0)]))
    return [q for q in shapely.get_parts(z.difference(R.buffer(.15)).buffer(-.2).buffer(.35)) if q.geom_type == 'Polygon' and q.area > 5]
def start(p): global P_, TR; P_ = p; TR = shapely.STRtree(p)
if __name__ == '__main__':
    import kerbs_isles as I, kerbs_pack as K, kerbs_lines; from kerbs_city import polygons; from kerbs_old import older; from pyproj import Transformer
    out, name, epsg, src = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]; G, s, T = K.load(out, name, epsg); C = s['class']; f = os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{name}.isles.json')
    use = np.array([i for i in range(len(G)) if C[i] in ('trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified') and G[i].length > 5]); S = G[use]; a, b = shapely.STRtree(S).query(S, predicate='dwithin', distance=22); k = (a < b) & (np.array(C, object)[use[a]] == np.array(C, object)[use[b]])
    W = {id(g): w for g, w in zip(G, K.oneway(out, name, s))}; J = [j for x, y in zip(use[a[k]], use[b[k]]) if W[id(G[x])] and W[id(G[y])] for j in I.zone(G[x], G[y])]; P = older(polygons(src, epsg), out, name); t = shapely.STRtree(P)
    with ProcessPoolExecutor(3, initializer=start, initargs=(P,)) as ex: R = [q for r in ex.map(gap, J, chunksize=8) for q in r]
    U = np.array([shapely.Polygon(q.exterior) for q in shapely.get_parts(shapely.union_all(np.array(R)).buffer(.3).buffer(-.3)) if q.geom_type == 'Polygon']); tu = shapely.STRtree(U); print(len(J), 'stretches,', len(U), 'strips from the city')
    kerbs_lines.start(f'{out}/{name}-kerbs'); r = np.random.default_rng(1)
    def light(g, n, pc=50): x0, y0, x1, y1 = (g if g.area else shapely.box(0, 0, 1, 1)).bounds; n = min(400000, int(n * (x1 - x0) * (y1 - y0) / max(g.area, 1)) + 50); x, y = r.uniform(x0, x1, n), r.uniform(y0, y1, n); k = shapely.contains_xy(g, x, y); v = kerbs_lines.sample(x[k][:, None], y[k][:, None]); return np.nanpercentile(v, pc) if np.isfinite(v).sum() > 7 else np.nan
    L = json.load(open(f)); keep = []; only = []; stay = 0
    for q in L:
        p = np.cumsum(np.array(q[1:]).reshape(-1, 2), 0) / 1e6; g = shapely.make_valid(shapely.Polygon(np.c_[T.transform(p[:, 0], p[:, 1])])); c = sum(g.intersection(U[i]).area for i in tu.query(g, predicate='intersects'))
        if c > .2 * g.area: continue
        if t.query(g, predicate='intersects').size and shapely.union_all(P[t.query(g, predicate='intersects')]).intersection(g).area > .5 * g.area: # asphalt to the city: paint, but for streetcar lanes, long barriers and solid concrete
            w = 2 * g.area / g.length; q[0] = 0; only.append((*map(float, p.mean(0)), float(g.area), float(w)))
            if w < 4.5 and g.area / w < 130 and not light(g.buffer(-.35), 400, 20) / light(g.buffer(3).difference(g.buffer(1)), 400) > 2.5: continue
            stay += 1
        keep.append(q)
    json.dump(only, open(f'{out}/{name}-isles.only', 'w')); print(len(L), 'read in the survey,', len(keep), 'stay, of them on asphalt of the city', stay, 'from', len(only))
    with np.errstate(all='ignore'): new = [(q, (lambda v: v if np.isfinite(v) else 1.5)(light(q, 400) / light(q.buffer(3).difference(q.buffer(1)), 400))) for q in U]
    I.GRASS = I.SURVEY.get(name, (0, 1.75))[1]; I.save(new, T, f, f'{out}/{name}-isles.city'); N = json.load(open(f)); json.dump(N + keep, open(f, 'w'), separators=(',', ':')); print(len(N) + len(keep), 'strips in all')
