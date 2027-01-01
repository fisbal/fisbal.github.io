"""Grass or concrete in the middle strips, for surveys whose light alone does not tell them apart (Ottawa, Gatineau: looked at from
above, 82 strips): a strip is grass when it is both wide and clearly brighter than the asphalt 1 to 3 m beside it.
python3 isles_green.py <work folder> <city> <EPSG of the survey>, after kerbs_isles.py."""
import json, os, sys, numpy as np, shapely, kerbs_lines
from pyproj import Transformer
out, name, epsg = sys.argv[1], sys.argv[2], int(sys.argv[3]); T = Transformer.from_crs(4326, epsg, always_xy=True); kerbs_lines.start(f'{out}/{name}-kerbs')
f = os.path.join(os.path.dirname(os.path.abspath(__file__)), f'../../gps-os/world/city/{name}.isles.json'); L = json.load(open(f)); r = np.random.default_rng(1); was = sum(q[0] for q in L)
def light(g, n): # middle light of the ground inside g
    x0, y0, x1, y1 = g.bounds; n = min(400000, int(n * (x1 - x0) * (y1 - y0) / max(g.area, 1)) + 50); x, y = r.uniform(x0, x1, n), r.uniform(y0, y1, n); k = shapely.contains_xy(g, x, y); v = kerbs_lines.sample(x[k][:, None], y[k][:, None]); return np.nanmedian(v) if np.isfinite(v).sum() > 7 else np.nan
for q in L:
    p = np.cumsum(np.array(q[1:]).reshape(-1, 2), 0) / 1e6; g = shapely.make_valid(shapely.Polygon(np.c_[T.transform(p[:, 0], p[:, 1])])); s = light(g, 400) / light(g.buffer(3).difference(g.buffer(1)), 400)
    if np.isfinite(s): q[0] = int(min(2 * g.area / g.length, 6) / 3 + s > 3.37)
json.dump(L, open(f, 'w'), separators=(',', ':')); print(name, len(L), 'strips, with grass', was, 'before,', sum(q[0] for q in L), 'now')
