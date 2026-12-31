"""Corrects gps-os/world/lanes.pack after lanes.py: turn arrows drawn on the wrong side of the junction.
A mapper sometimes enters the turn lanes of an approach for the direction that drives away from the lights. The arrows then
stand just behind the junction and the approach has none (Rue Cormier at Rue Janelle in Drummondville, seen from above). The two
directions of that piece change places, only when all of this agrees: the piece is short, only the direction leaving the junction
has arrows, two other approaches of the same junction have theirs, and at the far end the street simply goes on without arrows.
  python3 factory/gps-world/turnside.py [list.json]"""
import collections, gzip, json, math, os, struct, sys
FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/lanes.pack')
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
        if len(set(l)) > 1: W.append((at, h, q, fb, l))
    o += w + x
at = collections.defaultdict(dict) # the pieces that meet at a point, once each
for i, w in enumerate(W):
    for e in (0, -1): at[w[4][e]].setdefault((min(w[4][0], w[4][-1]), max(w[4][0], w[4][-1]), len(w[4])), []).append(i)
def go(i, e): # the direction in which piece i leaves its end e
    l = W[i][4]; a = l[0 if e == 0 else -1]; k = math.cos(math.radians(a[1] / 1e5)); q = a
    for c in (l[1:] if e == 0 else l[-2::-1]):
        q = c
        if math.hypot((c[0] - a[0]) * k, c[1] - a[1]) > 9: break
    x, y = (q[0] - a[0]) * k, q[1] - a[1]; d = math.hypot(x, y) or 1; return x / d, y / d
def arms(i, e): # the other pieces at that end: which, whether they start there, how straight on
    p = W[i][4][e]; u = go(i, e); out = []
    for v in at[p].values():
        if i in v: continue
        j = v[0]; s = 0 if W[j][4][0] == p else -1; d = go(j, s); out.append((j, s, -(u[0] * d[0] + u[1] * d[1])))
    return out
def toward(j, s): # arrows for the traffic that arrives at end s of piece j
    return bool(W[j][2] & (2 if s == 0 else 1)) and (s == -1 or not W[j][1] & 1)
swap = []
for i, (_, h, q, fb, l) in enumerate(W):
    if h & 1 or h & 128 or q & 3 not in (1, 2): continue
    J = 0 if q & 1 else -1; far = -1 if q & 1 else 0 # the arrows lead from J to far
    if fb & 15 == fb >> 4 == 1 or math.hypot((l[0][0] - l[-1][0]) * .7, l[0][1] - l[-1][1]) * 1.11 > 160 or math.hypot((l[0][0] - l[-1][0]) * .7, l[0][1] - l[-1][1]) * 1.11 < 20: continue
    A, B = arms(i, J), arms(i, far)
    if len(B) != 1 or B[0][2] < .85 or W[B[0][0]][1] >> 4 & 7 != h >> 4 & 7: continue
    if W[B[0][0]][2] & 3: continue # arrows further on: the lanes may belong to the next junction
    if not any(abs(c) < .7 for _, _, c in A) or sum(toward(j, s) for j, s, _ in A) < 2: continue # at least two other approaches show their arrows
    nb = W[B[0][0]]; away = nb[3] & 15 if B[1 - 1][1] == 0 else nb[3] >> 4; mine = fb & 15 if q & 1 else fb >> 4 # lanes further on in the direction of the arrows, and here
    if mine <= away: continue
    swap.append(i)
if len(sys.argv) > 1: json.dump([[[W[i][4][k][0] / 1e5, W[i][4][k][1] / 1e5] for k in ((0, -1) if W[i][2] & 1 else (-1, 0))] for i in swap], open(sys.argv[1], 'w'))
for i in swap:
    a, h, q, fb, _ = W[i]; f, k = fb & 15, fb >> 4; t = b[a + 4:a + 4 + (f if q & 1 else k)]
    b[a + 1] = q & 252 | (2 if q & 1 else 1); b[a + 2] = k | f << 4
if swap and '--dry' not in sys.argv: open(FILE, 'wb').write(gzip.compress(bytes(b), 9, mtime=0))
print(len(W), 'pieces of road,', len(swap), 'with the arrows on the wrong side')
