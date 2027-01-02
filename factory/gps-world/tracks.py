"""Streetcar and light-rail tracks in the open air (from <work folder>/<city>-r.parquet, written by city.py), in the survey's metres."""
import os, numpy as np, shapely, shapely.ops
def tracks(out, name, T, kinds=('tram', 'light_rail')):
    f = f'{out}/{name}-r.parquet'; r = []
    if not os.path.exists(f): return np.array(r, object)
    import pyarrow.parquet as pq; t = pq.read_table(f).to_pydict()
    for g, k, f in zip(t['geometry'], t['class'], t['rail_flags']):
        if k not in kinds: continue
        g = shapely.transform(shapely.from_wkb(g), lambda c: np.c_[T.transform(c[:, 0], c[:, 1])]); e = [0]
        for a, b in sorted(v['between'] or [0, 1] for v in f or [] if 'is_tunnel' in (v['values'] or [])): e += [max(a, e[-1]), max(b, e[-1])]
        e += [max(1, e[-1])]; r += [shapely.ops.substring(g, a, b, normalized=True) for a, b in zip(e[::2], e[1::2]) if b - a > 1e-6]
    return np.array(r, object)
