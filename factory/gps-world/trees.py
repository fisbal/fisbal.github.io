"""Builds gps-os/world/trees.pack: every tree of Canada and Costa Rica that OpenStreetMap knows (many are the cities' own
tree lists), read from Overture Maps (free, ODbL), so GPS OS shows them with no signal and without asking a server.
Needs: pip install pyarrow shapely numpy. About 1 minute.
  python3 factory/gps-world/trees.py 2026-12-16.0 /tmp/trees
File: 'GTR1', counts c and n, c map squares (zoom 10, x*1024+y) that are complete in this file, then n zoom-14 squares
(x*16384+y, bytes), then their trees. A tree is a number written in 7-bit groups: (step along the Z-shaped path of a
2048 x 2048 grid of the square, about 0.8 m) * 4 + kind; kind 0 any, 1 needles, 2 slim (birch, poplar), 3 oval (ash, elm, rows)."""
import re, struct
from signs import * # reads the release and the folder from the command line

CONE = re.compile(r'picea|abies|pinus|thuja|tsuga|larix|juniperus|cedrus|cupressus|pseudotsuga|spruce|pinette|sapin|\bfir\b|\bpine\b|\bpin\b|c[èe]dre|cedar', re.I)
SLIM = re.compile(r'betula|populus|birch|bouleau|aspen|peuplier|poplar', re.I)
OVAL = re.compile(r'fraxinus|ulmus|tilia|gleditsia|\bash\b|fr[êe]ne|\belm\b|\borme\b|linden|tilleul', re.I)
def kind(tags, row):
    g = dict(tags or []); w = ' '.join(g.get(k) or '' for k in ('genus', 'species', 'taxon', 'species:en', 'species:fr', 'genus:en', 'genus:fr'))
    return 1 if g.get('leaf_type') == 'needleleaved' or CONE.search(w) else 2 if SLIM.search(w) else 3 if row or OVAL.search(w) else 0
def merc(c): return (c[:, 0] + 180) / 360, (1 - np.arcsinh(np.tan(np.radians(c[:, 1]))) / np.pi) / 2
def spread(v): # 11 bits, a gap after each
    v = v.astype(np.uint32); v = (v | v << 8) & 0x00FF00FF; v = (v | v << 4) & 0x0F0F0F0F; v = (v | v << 2) & 0x33333333; return (v | v << 1) & 0x55555555

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    t = read('theme=base/type=land/').to_table(filter=ALL & F('class').isin(['tree', 'tree_row']), columns=['class', 'source_tags', 'geometry'])
    a = read('theme=divisions/type=division_area/').to_table(filter=F('country').isin(list(LANDS)) & (F('subtype') == 'country') & (F('class') == 'land'), columns=['geometry'])
    land = shapely.STRtree([p for w in a['geometry'].to_pylist() for p in shapely.get_parts(shapely.from_wkb(w).simplify(0.0005))])
    g = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)); cls = t['class'].to_pylist(); tags = t['source_tags'].to_pylist()
    P, K = [], []
    for i, q in enumerate(g):
        row = cls[i] == 'tree_row'; k = kind(tags[i], row)
        if shapely.get_type_id(q) == 0: P.append(shapely.get_coordinates(q)); K.append(k); continue
        if shapely.get_type_id(q) != 1: continue
        c = shapely.get_coordinates(q); m = c * [111320 * np.cos(np.radians(c[0, 1])), 110540]; d = np.r_[0, np.cumsum(np.hypot(*np.diff(m, axis=0).T))]
        s = np.arange(0, d[-1] + 0.1, 9); P.append(np.c_[np.interp(s, d, c[:, 0]), np.interp(s, d, c[:, 1])]); K += [k] * len(s) # one every 9 m
    c = np.concatenate(P); K = np.array(K); x, y = merc(c)
    cell = (x * 1024).astype(int) * 1024 + (y * 1024).astype(int); cu, ci = np.unique(cell, return_index=True)
    # whole squares that touch the two countries, so also a little of the USA
    sq = [shapely.box(k // 1024 / 1024 * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (k % 1024 + 1) / 1024)))), (k // 1024 + 1) / 1024 * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (k % 1024) / 1024))))) for k in cu]
    cells = cu[np.unique(land.query(np.array(sq), predicate='intersects')[0])]; ok = np.isin(cell, cells)
    x, y, K = x[ok] * 16384, y[ok] * 16384, K[ok]; tile = x.astype(int) * 16384 + y.astype(int)
    z = spread(((x % 1) * 2048).astype(int)) | spread(((y % 1) * 2048).astype(int)) << 1
    _, u = np.unique(tile.astype(np.int64) << 22 | z.astype(np.int64), return_index=True); tile, z, K = tile[u], z[u].astype(np.int64), K[u]
    head, body = [], bytearray(); st = np.flatnonzero(np.r_[True, np.diff(tile) != 0, True])
    for a, b in zip(st[:-1], st[1:]):
        o = len(body)
        for v in (np.diff(np.r_[0, z[a:b]]) * 4 + K[a:b]).tolist():
            while v > 127: body.append(v & 127 | 128); v >>= 7
            body.append(v)
        head.append(struct.pack('<II', int(tile[a]), len(body) - o))
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/trees.pack')
    open(f, 'wb').write(b'GTR1' + struct.pack('<II', len(cells), len(head)) + cells.astype('<u4').tobytes() + b''.join(head) + body)
    print(len(z), 'trees', len(cells), 'squares', np.bincount(K), round(os.path.getsize(f) / 1e6, 2), 'MB')
