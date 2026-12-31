"""Corrects gps-os/world/lanes.pack after lanes.py: lane counts that cannot be true.
When a two-way street with 4 lanes is later drawn as two one-way roads, OpenStreetMap sometimes keeps "4 lanes" on one of
them. Such a count is caught only when several things agree: the road has a twin going the other way so close that the lanes
of both do not fit between their two lines, it has no turn arrows, its count is twice that of its twin, and the street goes on
with half as many lanes. Then it gets that half.
  python3 factory/gps-world/lanes_fix.py"""
import collections, gzip, math, os, struct
import numpy as np, shapely
FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/lanes.pack')
LW = [3.7, 3.7, 3.5, 3.4, 3.3, 3.2]
b = bytearray(gzip.decompress(open(FILE, 'rb').read())); assert b[:4] == b'GLN1'
n, = struct.unpack_from('<I', b, 4); o = 8 + n * 12; W = []
for i in range(n):
    k, w, x = struct.unpack_from('<III', b, 8 + i * 12); p = o; end = o + w
    while p < end:
        at = p; h, q, fb, m = b[p:p + 4]; p += 4; p += (fb & 15 if q & 1 else 0) + (fb >> 4 if q & 2 else 0)
        def vi():
            global p
            r = s = 0
            while 1:
                y = b[p]; p += 1; r |= (y & 127) << s; s += 7
                if y < 128: return (r >> 1) ^ -(r & 1)
        c = vi(); X, Y = struct.unpack_from('<ii', b, p); p += 8; l = [(X, Y)]
        for j in range(1, c): X += vi(); Y += vi(); l.append((X, Y))
        if h & 2: l.reverse()
        if h & 1 and not h >> 7 and len(set(l)) > 1: W.append((at, h >> 4 & 7, q >> 2, bool(q & 3), l))
    o += w + x
S = np.array([shapely.LineString(np.array(w[4]) / 1e5) for w in W]); T = shapely.STRtree(S); starts, ends = collections.defaultdict(list), collections.defaultdict(list)
for i, w in enumerate(W): starts[w[4][0]].append(i); ends[w[4][-1]].append(i)
def line(i): # the pieces that follow each other with the same count
    out, todo = {i}, [i]
    while todo:
        j = todo.pop()
        for q in starts[W[j][4][-1]] + ends[W[j][4][0]]:
            if q not in out and W[q][1:4] == W[i][1:4]: out.add(q); todo.append(q)
    return out
def tight(i): # the count of the twin, if the lanes of both do not fit
    s = S[i]; mid = s.interpolate(.5, normalized=True); kx = 111320 * math.cos(math.radians(mid.y)); twin = None
    f = lambda g, t, d: np.array([(g.interpolate(min(g.length, t + d)).x - g.interpolate(max(0, t - d)).x) * kx, (g.interpolate(min(g.length, t + d)).y - g.interpolate(max(0, t - d)).y) * 110540])
    u = f(s, s.length / 2, 2e-5); u /= np.hypot(*u) or 1
    for j in T.query(mid.buffer(.0003)):
        t = S[j].project(mid); q = S[j].interpolate(t); d = math.hypot((q.x - mid.x) * kx, (q.y - mid.y) * 110540); v = f(S[j], t, 2e-5); v /= np.hypot(*v) or 1
        if j != i and W[j][1] == W[i][1] and u @ v < -.94 and (twin is None or d < twin[0]): twin = (d, W[j][2])
    return twin and twin[1] * 2 == W[i][2] and (W[i][2] + twin[1]) * LW[W[i][1]] / 2 > twin[0] + .3
done, seen = [], set()
for i, (at, cls, k, arrows, l) in enumerate(W):
    if i in seen or cls == 0 or arrows or k < 4 or k % 2: continue
    g = line(i); seen |= g; near = {W[j][2] for q in g for j in starts[W[q][4][-1]] + ends[W[q][4][0]] if j not in g and W[j][1] == cls}
    if k // 2 not in near or max(near) >= k or not any(tight(q) for q in g): continue
    for q in g: done.append((q, k)); at = W[q][0]; b[at + 1] = b[at + 1] & 3 | (k // 2) << 2; b[at + 2] = b[at + 2] & 240 | k // 2
if done: open(FILE, 'wb').write(gzip.compress(bytes(b), 9, mtime=0))
print(len(W), 'one-way roads,', len(done), 'counts corrected'); [print(W[i][2], '->', W[i][2] // 2, [round(v / 1e5, 5) for v in W[i][4][len(W[i][4]) // 2]]) for i, _ in done[:60]]
