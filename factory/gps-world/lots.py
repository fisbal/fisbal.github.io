"""Builds gps-os/world/lots.pack: the parking lots of Canada and Costa Rica that OpenStreetMap knows, and the painted
stalls where someone mapped them, read from Overture Maps (free, ODbL), for lots.js. About 1 minute.
Needs: pip install pyarrow shapely numpy.
  python3 factory/gps-world/lots.py 2026-12-16.0 /tmp/lots
File (gzip): 'GLT1', counts c and n, c map squares (zoom 10, x*1024+y) that are complete in this file, then n zoom-14 squares
(x*16384+y, bytes), then their shapes. A shape: number of corners * 8 + kind, then the corners as steps (zigzag, 7-bit
groups) on a 4096 x 4096 grid of the square, about 0.4 m. A shape belongs to the square of its first corner and may reach out of it.
kind 0 paved, 1 gravel or earth, 2 paved, along a street (no kerb between them), 3 one stall,
4 an island or a building in the lot before it. Garages and roofs are left out."""
import gzip, struct
from signs import * # reads the release and the folder from the command line

HIDE = {'multi-storey', 'underground', 'rooftop', 'carports', 'garage', 'garages', 'garage_boxes', 'sheds'}
SIDE = {'street_side', 'lane', 'layby', 'shoulder', 'on_kerb', 'half_on_kerb'}
EARTH = {'unpaved', 'gravel', 'dirt', 'compacted', 'ground', 'fine_gravel', 'sand', 'pebblestone', 'earth', 'rock'}
def merc(c): return np.c_[(c[:, 0] + 180) / 360, (1 - np.arcsinh(np.tan(np.radians(c[:, 1]))) / np.pi) / 2]
def num(o, v):
    while v > 127: o.append(v & 127 | 128); v >>= 7
    o.append(v)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    t = read('theme=base/type=infrastructure/').to_table(filter=ALL & F('class').isin(['parking', 'parking_space']), columns=['class', 'source_tags', 'geometry'])
    a = read('theme=divisions/type=division_area/').to_table(filter=F('country').isin(list(LANDS)) & (F('subtype') == 'country') & (F('class') == 'land'), columns=['geometry'])
    land = shapely.STRtree([p for w in a['geometry'].to_pylist() for p in shapely.get_parts(shapely.from_wkb(w).simplify(0.0005))])
    g = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)); cls = t['class'].to_pylist(); tags = t['source_tags'].to_pylist()
    # whole squares that touch the two countries, so also a little of the USA
    first = merc(np.array([shapely.get_coordinates(q)[0] for q in g])); cell = (first[:, 0] * 1024).astype(int) * 1024 + (first[:, 1] * 1024).astype(int); cu = np.unique(cell)
    lat = lambda v: np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * v / 1024))))
    sq = shapely.box(cu // 1024 / 1024 * 360 - 180, lat(cu % 1024 + 1), (cu // 1024 + 1) / 1024 * 360 - 180, lat(cu % 1024))
    cells = cu[np.unique(land.query(sq, predicate='intersects')[0])]; ok = np.isin(cell, cells)
    at, n, skip = {}, [0] * 5, 0
    for i in np.flatnonzero(ok):
        k = dict(tags[i] or {}); stall = cls[i] == 'parking_space'; p = k.get('parking')
        if p in HIDE or k.get('surface') == 'grass' or k.get('covered') == 'yes' or k.get('location') in ('underground', 'roof') or int(k['layer'] if k.get('layer', '').lstrip('-').isdigit() else 0) < 0: continue
        kind = 3 if stall else 2 if p in SIDE else 1 if k.get('surface') in EARTH else 0
        for q in shapely.get_parts(g[i]):
            if shapely.get_type_id(q) != 3: continue
            tile = None
            for r, ring in enumerate([shapely.get_exterior_ring(q), *shapely.get_rings(q)[1:]]):
                c = shapely.get_coordinates(ring); kx = 111320 * np.cos(np.radians(c[0, 1])); m = shapely.polygons((c - c[0]) * [kx, 110540])
                if shapely.area(m) < (4 if r else 5 if stall else 60): skip += 1; w = []
                else:
                    c = shapely.get_coordinates(shapely.get_exterior_ring(shapely.simplify(m, 0.25 if stall else 0.7)))[:-1] / [kx, 110540] + c[0]
                    w = np.round(merc(c) * 16384 * 4096).astype(np.int64); w = w[np.r_[True, np.any(np.diff(w, axis=0), axis=1)]]
                if len(w) < 3:
                    if r: continue
                    break
                if not r: tile = w[0] // 4096; o = at.setdefault(int(tile[0] * 16384 + tile[1]), bytearray())
                w = w - tile * 4096; num(o, len(w) * 8 + (4 if r else kind)); n[4 if r else kind] += 1
                for v in np.diff(w, axis=0, prepend=0).ravel().tolist(): num(o, v * 2 if v >= 0 else -v * 2 - 1)
    ks = sorted(at); raw = b'GLT1' + struct.pack('<II', len(cells), len(ks)) + cells.astype('<u4').tobytes() + b''.join(struct.pack('<II', k, len(at[k])) for k in ks) + b''.join(bytes(at[k]) for k in ks)
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/lots.pack')
    open(f, 'wb').write(gzip.compress(raw, 9, mtime=0)); print(n, 'shapes,', skip, 'too small,', len(cells), 'squares', round(len(raw) / 1e6, 2), 'MB', round(os.path.getsize(f) / 1e6, 2), 'MB on disk')
