"""Adds to gps-os/world/lanes.pack the lane counts the laser survey shows on two-way main streets where the map has none
(<work folder>/<city>-lanes-add.json, written by kerbs_pack.py: four lanes, two each way, seen along the whole stretch).
Streets the map knows are never touched, and running it again adds nothing twice. After lanes.py and lanes_fix.py.
  python3 factory/gps-world/lanes_add.py /tmp/city quebec montreal"""
import collections, gzip, json, math, os, struct, sys
import numpy as np, shapely
FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/lanes.pack'); Z = 4096; CLS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']
b = gzip.decompress(open(FILE, 'rb').read()); assert b[:4] == b'GLN1'; n, = struct.unpack_from('<I', b, 4); o = 8 + n * 12; CELL = {}
for i in range(n): k, w, x = struct.unpack_from('<III', b, 8 + i * 12); CELL[k] = [b[o:o + w], b[o + w:o + w + x]]; o += w + x
def ways(d): # (class, one-way or ramp, line)
    p = 0
    def vi():
        nonlocal p
        r = s = 0
        while 1:
            y = d[p]; p += 1; r |= (y & 127) << s; s += 7
            if y < 128: return (r >> 1) ^ -(r & 1)
    while p < len(d):
        h, q, fb, m = d[p:p + 4]; p += 4; p += (fb & 15 if q & 1 else 0) + (fb >> 4 if q & 2 else 0); c = vi(); X, Y = struct.unpack_from('<ii', d, p); p += 8; l = [(X, Y)]
        for _ in range(1, c): X += vi(); Y += vi(); l.append((X, Y))
        yield h >> 4 & 7, bool(h & 0x81), l
def cell(x, y): return int((x + 180) / 360 * Z) * Z + int((1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * Z)
def vi(o, v):
    v = v * 2 if v >= 0 else -v * 2 - 1
    while v > 127: o.append(v & 127 | 128); v >>= 7
    o.append(v)
new = [(CLS.index(c), l) for name in sys.argv[2:] for c, l in json.load(open(f'{sys.argv[1]}/{name}-lanes-add.json')) if len(l) > 1]; had = collections.defaultdict(list)
for k in {cell(*l[len(l) // 2]) + dx * Z + dy for _, l in new for dx in (-1, 0, 1) for dy in (-1, 0, 1)}:
    for c, one, l in ways(CELL.get(k, [b''])[0]):
        if not one and len(set(l)) > 1: had[c].append(shapely.LineString(np.array(l) / 1e5))
T = {c: shapely.STRtree(g) for c, g in had.items()}; add = 0
for c, l in new:
    g = shapely.LineString(l); m = g.interpolate(.5, normalized=True)
    if c in T and any(had[c][j].distance(m) < 3e-5 and shapely.hausdorff_distance(shapely.intersection(had[c][j].buffer(6e-5), g), g) < 1e-4 for j in T[c].query(m, predicate='dwithin', distance=3e-5)): continue
    q = [(round(x * 1e5), round(y * 1e5)) for x, y in l]; r = bytearray([c << 4, 4 << 2, 2 | 2 << 4, 0]); vi(r, len(q)); r += struct.pack('<ii', *q[0])
    for a, z in zip(q, q[1:]): vi(r, z[0] - a[0]); vi(r, z[1] - a[1])
    e = CELL.setdefault(cell(*l[len(l) // 2]), [b'', b'']); e[0] += bytes(r); add += 1
if add:
    K = sorted(CELL); f = b'GLN1' + struct.pack('<I', len(K)) + b''.join(struct.pack('<III', k, len(CELL[k][0]), len(CELL[k][1])) for k in K) + b''.join(CELL[k][0] + CELL[k][1] for k in K); open(FILE, 'wb').write(gzip.compress(f, 9, mtime=0))
print(len(new), 'stretches with 4 lanes seen,', add, 'added')
