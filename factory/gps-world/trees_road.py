"""No tree stands on a road. After kerbs_pack.py: takes gps-os/world/city/<id>.pack and looks where every tree stands on the
measured asphalt. One just inside the kerb (the laser sees the top of a tree, and a crown leans over the street) goes back
behind the kerb; one further in goes away; one on a middle strip (kerbs_isles.py) stays, but not on a
streetcar track (the survey takes the poles of its wires for small trees).
  python3 factory/gps-world/trees_road.py /tmp/city quebec 2960"""
import collections, json, math, os, pickle, struct, sys
import numpy as np, shapely
from pyproj import Transformer
from trees import merc, spread
if __name__ == '__main__':
    out, name, epsg = sys.argv[1], sys.argv[2], int(sys.argv[3]); T = Transformer.from_crs(4326, epsg, always_xy=True); D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/city'); Z = 16384
    b = open(f'{D}/{name}.pack', 'rb').read(); n, = struct.unpack_from('<I', b, 4); o = 8 + n * 12; H, X, Y, K, M = [], [], [], [], []
    ev = lambda v: (lambda a: (a | a >> 8) & 0xFFFF)((lambda a: (a | a >> 4) & 0x00FF00FF)((lambda a: (a | a >> 2) & 0x0F0F0F0F)((lambda a: (a | a >> 1) & 0x33333333)(v & 0x55555555))))
    for i in range(n):
        k, h, t = struct.unpack_from('<III', b, 8 + i * 12); H.append((k, b[o:o + h])); p = o + h; o = p + t; z = 0
        while p < o:
            r = s = 0
            while 1:
                y = b[p]; p += 1; r |= (y & 127) << s; s += 7
                if y < 128: break
            z += r >> 2; X.append(k // Z + (ev(z) + .5) / 2048); Y.append(k % Z + (ev(z >> 1) + .5) / 2048); K.append(r & 3); M.append(b[p]); p += 1
    X, Y, K, M = np.array(X), np.array(Y), np.array(K), np.array(M); lng = X / Z * 360 - 180; lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * Y / Z)))); P = np.c_[T.transform(lng, lat)]
    res = pickle.load(open(f'{out}/{name}-kerbs.clean', 'rb')); A, B, L0, L1, R0, R1 = [], [], [], [], [], []
    for q in res.values(): p, L, R, far = q[0], q[1], q[2], q[4]; ok = ~(far[1:] | far[:-1]); A.append(p[:-1][ok]); B.append(p[1:][ok]); L0.append(L[:-1][ok]); L1.append(L[1:][ok]); R0.append(R[:-1][ok]); R1.append(R[1:][ok])
    A, B, L0, L1, R0, R1 = map(np.concatenate, (A, B, L0, L1, R0, R1)); ok = np.hypot(*(B - A).T) > .3; A, B, L0, L1, R0, R1 = A[ok], B[ok], L0[ok], L1[ok], R0[ok], R1[ok]; tr = shapely.STRtree(shapely.linestrings(np.stack([A, B], 1)))
    f = f'{D}/{name}.isles.json'; isle = []
    for q in json.load(open(f)) if os.path.exists(f) else []: c = np.cumsum(np.array(q[1:]).reshape(-1, 2), 0) / 1e6; isle.append(shapely.Polygon(np.c_[T.transform(c[:, 0], c[:, 1])]))
    it = shapely.STRtree(isle) if isle else None; gone = np.zeros(len(P), bool); moved = np.zeros(len(P), bool)
    from tracks import tracks; rail = tracks(out, name, T)
    if len(rail): gone[shapely.STRtree(rail).query(shapely.points(P), predicate='dwithin', distance=2.6)[0]] = True; print(int(gone.sum()), 'poles and trees on streetcar tracks gone')
    for turn in range(3): # behind one kerb can be another street
        pt = shapely.points(P); i, j = tr.query(pt, predicate='dwithin', distance=17); u = B[j] - A[j]; l = np.hypot(*u.T); u /= l[:, None]; d = P[i] - A[j]; t = (d * u).sum(1) / l; s = d[:, 1] * u[:, 0] - d[:, 0] * u[:, 1]; k = np.clip(t, 0, 1)
        e = np.where(s >= 0, L0[j] + (L1[j] - L0[j]) * k, R0[j] + (R1[j] - R0[j]) * k); deep = e - abs(s); on = (t > -.02) & (t < 1.02) & (deep > -.3) & ~gone[i]
        if it is not None: on &= ~np.isin(i, it.query(pt, predicate='intersects')[0])
        if not on.any(): break
        i, j, s, deep, u = i[on], j[on], s[on], deep[on], u[on]; od = np.argsort(deep); w = {} # the deepest place counts
        for q in od: w[i[q]] = q
        a = np.array(list(w)); q = np.array(list(w.values())); near = deep[q] < (1.8 if turn < 2 else -9); gone[a[~near]] = True; a, q = a[near], q[near]; left = np.c_[-u[q][:, 1], u[q][:, 0]]; P[a] += left * (np.sign(s[q]) * (deep[q] + .7))[:, None]; moved[a] = True
        print('round', turn + 1, ':', int((~near).sum()), 'trees on the road gone,', len(a), 'put back behind the kerb', flush=True)
    moved &= ~gone; x, y = T.transform(P[moved, 0], P[moved, 1], direction='INVERSE'); x, y = merc(np.c_[x, y]); X[moved] = x * Z; Y[moved] = y * Z; X, Y, K, M = X[~gone], Y[~gone], K[~gone], M[~gone]
    cell = X.astype(int) * Z + Y.astype(int); code = spread(((X % 1) * 2048).astype(int)) | spread(((Y % 1) * 2048).astype(int)) << 1; od = np.lexsort((code, cell)); C = collections.defaultdict(list)
    for i in od: C[int(cell[i])].append(i)
    def vi(o, v):
        while v > 127: o.append(v & 127 | 128); v >>= 7
        o.append(v)
    head, body = [], []
    for k, h in H:
        t, z = bytearray(), 0
        for i in C.get(k, []):
            v = int(code[i])
            if v == z and t: continue
            vi(t, (v - z) * 4 + int(K[i])); t.append(int(M[i])); z = v
        head.append(struct.pack('<III', k, len(h), len(t))); body += [h, bytes(t)]
    open(f'{D}/{name}.pack', 'wb').write(b[:4] + struct.pack('<I', len(head)) + b''.join(head) + b''.join(body)); print(len(X) + int(gone.sum()), 'trees,', int(gone.sum()), 'gone,', int(moved.sum()), 'moved')
