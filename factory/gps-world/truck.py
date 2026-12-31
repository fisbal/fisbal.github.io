"""Builds gps-os/world/truck-ca.pack: what a truck or a bus must know about the roads of Canada, for truck.js and router-worker.js.
Sources, all free, also for a paid app:
 - Overture Maps (OpenStreetMap, ODbL): signed heights, weights, lengths and widths, "no trucks" roads, and every place where a
   road passes under a bridge whose height nobody has written down.
 - Réseau de camionnage, Ministère des Transports et de la Mobilité durable du Québec (CC BY 4.0): the official truck road
   rules of every town in Québec, put on the OpenStreetMap roads.
About 5 minutes. Needs: pip install pyarrow shapely numpy; gps-os/world/signs.pack (which map squares are Canada).
  python3 factory/gps-world/truck.py 2026-12-16.0 /tmp/truck      (the 1.1 GB Québec file is downloaded by itself)
File (gzip): 'GTL1', length of the JSON head, the head {date, n, win: [[from hour, to hour, from MMDD, to MMDD, note]...]}, number of
squares, then per square (zoom 12, x*4096+y, bytes), then the pieces: kind | direction << 4 | local << 6, value (u16), number of points,
first point (i32 x 1e-5 degrees), the others as differences."""
import collections, gzip, glob, json, math, multiprocessing as mp, os, pickle, re, struct, sys, time, urllib.request
import numpy as np, pyarrow.dataset as ds, pyarrow.parquet as pq, shapely
from shapely.ops import substring
REL, OUT = sys.argv[1], sys.argv[2]
import signs as g
F = g.F; HERE = os.path.dirname(os.path.abspath(__file__)); WORLD = HERE + '/../../gps-os/world/'
AQ = 'https://ws.mapserver.transports.gouv.qc.ca/donnees/geomatique/aq_camion.geojson'
RULE = g.BOX & ((F('subtype') == 'rail') | ((F('subtype') == 'road') & ~F('class').isin(g.NOCAR)))
COLS = ['id', 'subtype', 'class', 'subclass', 'road_flags', 'rail_flags', 'level_rules', 'access_restrictions', 'geometry']
HEIGHT, WEIGHT, LENGTH, WIDTH, BAN, UNDER = 1, 2, 3, 4, 5, 6   # kinds. UNDER = a few metres of road under a bridge of unknown height, value 1 = railway above, + 2 = the road below is a highway
KX = lambda lat: 111320 * math.cos(math.radians(lat)); KY = 110540
z = lambda x, y, n: int((x + 180) / 360 * n) * n + int((1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * n)

def cells():
    b = gzip.decompress(open(WORLD + 'signs.pack', 'rb').read()); n, c = struct.unpack('<II', b[4:12]); return set(struct.unpack(f'<{c}I', b[12:12 + 4 * c]))
def pull(p):
    o = f'{OUT}/seg/{os.path.basename(p)}'
    if os.path.exists(o): return
    for k in range(4):
        try: t = ds.dataset(p, filesystem=g.s3(), format='parquet').to_table(filter=RULE, columns=COLS); break
        except Exception:
            if k == 3: raise
            time.sleep(5)
    pq.write_table(t, o + '.t'); os.rename(o + '.t', o)

# ---- limits written on the map ----
TO = {'height': (HEIGHT, {'ft': 30.48, 'in': 2.54, 'm': 100, 'cm': 1}), 'weight': (WEIGHT, {'st': 9.0718, 'lt': 10.16, 't': 10, 'kg': .01, 'lb': .0045359}),
      'length': (LENGTH, {'ft': 3.048, 'm': 10, 'in': .254}), 'width': (WIDTH, {'ft': 30.48, 'in': 2.54, 'm': 100, 'cm': 1})}
WIN, WI = [], {}
def window(*w):
    if w not in WI: WI[w] = len(WIN); WIN.append(list(w))
    return WI[w]
def rules(rr): # -> [(kind, value, direction, local, a, b, window or None)]
    o = []; rr = [(r, r.get('when') or {}) for r in rr or []]
    ok = lambda b: any(r['access_type'] == 'allowed' and set(w.get('using') or []) & {'at_destination', 'to_deliver', 'as_customer'} and (r.get('between') or [0, 1]) == b and (w.get('vehicle') or 'hgv' in (w.get('mode') or [])) for r, w in rr)
    for r, w in rr:
        b = r.get('between') or [0, 1]; d = {'forward': 1, 'backward': 2}.get(w.get('heading'), 0); m = w.get('mode') or []; du = w.get('during')
        if r['access_type'] != 'denied':
            # "hgv=destination" comes as: allowed for trucks at their destination, and nothing else
            if r['access_type'] == 'allowed' and 'hgv' in m and set(w.get('using') or []) & {'at_destination', 'to_deliver', 'as_customer'} and not w.get('vehicle') and not any(q['access_type'] == 'denied' and 'hgv' in (v.get('mode') or []) for q, v in rr):
                o.append((BAN, 0, d, 1, *b, du))
            continue
        if w.get('using') or w.get('recognized'): continue
        if w.get('vehicle'):
            if m and not set(m) & {'hgv', 'motor_vehicle', 'bus'}: continue
            for v in w['vehicle']:
                if v['dimension'] not in TO or not v['comparison'].startswith('greater'): continue
                k, u = TO[v['dimension']]; f = u.get(v['unit'])
                if not f or not v['value']: continue
                x = round(v['value'] * f)
                if (k == HEIGHT and not 150 < x < 1000) or (k == WEIGHT and not 10 < x < 1500) or (k == LENGTH and not 40 < x < 600) or (k == WIDTH and not 150 < x < 800): continue
                o.append((k, x, d, int(ok(b)), *b, du))
        elif 'hgv' in m: o.append((BAN, 0, d, int(ok(b)), *b, du))
    return o
HRS = re.compile(r'(\d\d?):(\d\d)\s*-\s*(\d\d?):(\d\d)')
def osm_window(s): # the days are left out on purpose: the hours count every day
    m = HRS.search(s or ''); return window(int(m[1]) + int(m[2]) / 60, int(m[3]) + int(m[4]) / 60, 0, 0, '') if m else None

CA = None
def load(f):
    global CA
    CA = CA or cells(); t = pq.read_table(f); lim, roads, bridges = [], [], []
    if not t.num_rows: return lim, roads, bridges
    gg = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)); c = {k: t[k].to_pylist() for k in ('subtype', 'class', 'road_flags', 'rail_flags', 'level_rules', 'access_restrictions')}
    x0 = shapely.get_coordinates(shapely.get_point(gg, 0)); x1 = shapely.get_coordinates(shapely.get_point(gg, -1))
    for i, q in enumerate(gg):
        if z(*x0[i], 1024) not in CA and z(*x1[i], 1024) not in CA: continue
        rail = c['subtype'][i] == 'rail'; cl = c['class'][i] or 'unknown'
        fl = (c['rail_flags'] if rail else c['road_flags'])[i] or []; br = [f.get('between') or [0, 1] for f in fl if set(f['values'] or []) & {'is_bridge'}]
        tu = [f.get('between') or [0, 1] for f in fl if set(f['values'] or []) & {'is_tunnel', 'is_covered'}]
        lv = [(l['value'], *(l.get('between') or [0, 1])) for l in c['level_rules'][i] or []]
        for a, b in br: bridges.append((shapely.to_wkb(q if (a, b) == (0, 1) else substring(q, a, b, True)), rail, max([v for v, p, r in lv if p < b and r > a] or [1])))
        if rail: continue
        rr = rules(c['access_restrictions'][i]) if c['access_restrictions'][i] else []
        for k, v, d, loc, a, b, du in rr:
            if k == WEIGHT and v < 100 and cl == 'motorway' and not any('is_link' in (f['values'] or []) for f in fl): continue # 4.5 t on a whole highway (Deerfoot Trail in Calgary): the sign of one lane
            lim.append((k, v, d, loc, shapely.to_wkb(q if (a, b) == (0, 1) else substring(q, a, b, True)), du))
        if cl not in ('service', 'unknown', 'driveway'): roads.append((shapely.to_wkb(q), cl, br, tu, lv, [(r[4], r[5]) for r in rr if r[0] == HEIGHT]))
    return lim, roads, bridges

# ---- under a bridge, height unknown ----
def under(args):
    roads, B = args; o = []; geo = shapely.from_wkb([r[0] for r in roads]); bg = shapely.from_wkb([b[0] for b in B]); tr = shapely.STRtree(bg)
    for i, j in zip(*tr.query(geo, predicate='intersects')):
        q, (w, cl, br, tu, lv, hs) = geo[i], roads[i]; x = shapely.intersection(q, bg[j])
        for p in shapely.get_parts(x):
            if p.geom_type != 'Point': continue
            at = shapely.line_locate_point(q, p, normalized=True); L = shapely.length(q) * 90000 or 1; e = 8 / L
            if any(a - 1e-9 <= at <= b + 1e-9 for a, b in br) and max([v for v, a, b in lv if a <= at <= b] or [1]) >= B[j][2]: continue # on the bridge itself, or the higher one of two
            if at * L < 1 or (1 - at) * L < 1: continue # they meet: a junction, not a crossing
            if any(a - e <= at <= b + e for a, b in hs): continue
            a, b = shapely.get_coordinates(shapely.line_interpolate_point(q, [max(0, at - e * .75), min(1, at + e * .75)], normalized=True)) # a short piece of the road below, so its direction is known
            o.append((tuple(a), tuple(b), int(B[j][1]), cl))
    return o

# ---- the official truck roads of Québec ----
def hour(s):
    m = re.match(r'\s*(\d\d?)\s*[hH:]\s*(\d\d)?', s or ''); return int(m[1]) + int(m[2] or 0) / 60 if m else None
def day(s):
    m = re.match(r'\s*(\d\d)-(\d\d)\s*$', s or ''); return int(m[2]) * 100 + int(m[1]) if m else 0
def quebec():
    f = f'{OUT}/aq_camion.geojson'
    if not os.path.exists(f): urllib.request.urlretrieve(AQ, f + '.t'); os.rename(f + '.t', f)
    if not os.path.exists(OUT + '/aq.pkl'):
        o = []
        for x in json.load(open(f))['features']:
            p = x['properties']
            if not x['geometry'] or re.match('Demi-tour|Rue piét', p['caractrte'] or '') or p['clsrte'] == 'Rue piétonne': continue # the gaps in a median are not streets
            o.append((p['codeclasse'], p['remarques'], p['intdebjrm'], p['intfinjrm'], p['intdebhre'], p['intfinhre'], [l for l in (x['geometry']['coordinates'] if x['geometry']['type'].startswith('Multi') else [x['geometry']['coordinates']])]))
        pickle.dump(o, open(OUT + '/aq.pkl', 'wb'))
    lines, code = [], []
    for c, note, d0, d1, h0, h1, ls in pickle.load(open(OUT + '/aq.pkl', 'rb')):
        k = 0                                    # free for trucks
        if c == '3': k = 1                       # no trucks, except to load, deliver or work there
        elif c == '6': k = 2                     # never
        elif c == '9':                           # part of the day or of the year, or some trucks only
            a, b = hour(h0), hour(h1); two = '/' in (h0 or ''); p, q = day(d0), day(d1)
            if a is not None and a == 0 and b is not None and b > 23.9: a = b = None
            k = 3 + (window(a, b, 0, 0, '') if a is not None and b is not None and a != b and not two and not p and not re.search('essieux', note or '') else window(0, 24, p, q, '') if p and q and a is None else window(0, 24, 0, 0, (note or '')[:90]))
        for l in ls:
            if len(l) > 1: lines.append(l); code.append(k)
    G = shapely.linestrings(np.concatenate([np.array(l)[:, :2] for l in lines]), indices=np.repeat(np.arange(len(lines)), [len(l) for l in lines]))
    return G, np.array(code)
def match(args): # which rule holds where along each road
    roads, G, code = args; o = []; tr = shapely.STRtree(G); lat = 47; kx = KX(lat); T = 14
    geo = shapely.from_wkb(roads); L = shapely.length(shapely.transform(geo, lambda c: c * [kx, KY])); n = np.maximum(2, np.ceil(L / 15).astype(int)); idx = np.repeat(np.arange(len(geo)), n)
    f = np.concatenate([(np.arange(k) + .5) / k for k in n]); P = shapely.line_interpolate_point(geo[idx], f, normalized=True); e = 3 / L[idx]
    A = shapely.get_coordinates(shapely.line_interpolate_point(geo[idx], np.clip(f - e, 0, 1), normalized=True)); Bq = shapely.get_coordinates(shapely.line_interpolate_point(geo[idx], np.clip(f + e, 0, 1), normalized=True)); D = (Bq - A) * [kx, KY]; xy = shapely.get_coordinates(P)
    i, j = tr.query(shapely.buffer(P, T / 80000, quad_segs=2)); m = G[j]; at = shapely.line_locate_point(m, P[i]); q = shapely.get_coordinates(shapely.line_interpolate_point(m, at))
    d = np.hypot((q[:, 0] - xy[i, 0]) * kx, (q[:, 1] - xy[i, 1]) * KY); s = 3 / 80000
    v = (shapely.get_coordinates(shapely.line_interpolate_point(m, at + s)) - shapely.get_coordinates(shapely.line_interpolate_point(m, np.maximum(at - s, 0)))) * [kx, KY]
    cos = np.abs((v * D[i]).sum(1)) / (np.hypot(*v.T) * np.hypot(*D[i].T) + 1e-9); keep = (cos > .9) & (d < T); i, j, d = i[keep], j[keep], d[keep]
    best = np.full(len(P), 0); bd = np.full(len(P), 1e9); order = np.argsort(-d); best[i[order]] = code[j[order]]; start = np.concatenate([[0], np.cumsum(n)])
    for r in range(len(geo)):
        c = best[start[r]:start[r + 1]].copy(); k = len(c)
        if not c.any(): continue
        for t in range(1, k - 1): # one odd point between two that agree
            if c[t - 1] == c[t + 1]: c[t] = c[t - 1]
        t = 0
        while t < k:
            u = t
            while u < k and c[u] == c[t]: u += 1
            if c[t] and ((u - t) * L[r] / k > 25 or u - t == k): o.append((int(c[t]), shapely.to_wkb(geo[r] if u - t == k else substring(geo[r], t / k, u / k, True))))
            t = u
    return o

def ramps(Q, main): # an exit ramp closed to trucks starts on the highway itself: cut away what lies on a main road that is open
    K = np.array([KX(47), KY]); geo = shapely.transform(shapely.from_wkb([q for _, q in Q]), lambda c: c * K); shut = shapely.STRtree(geo)
    M = shapely.transform(main, lambda c: c * K); on = [np.isin(np.arange(len(M)), shut.query(shapely.line_interpolate_point(M, f, normalized=True), predicate='dwithin', distance=3)[0]) for f in (.3, .7)]
    M = M[~(on[0] & on[1])]; i, j = shut.query(M, predicate='dwithin', distance=8); by = collections.defaultdict(list); o = [] # a main road that is closed itself cuts nothing
    for x, y in zip(i, j): by[y].append(x)
    for y, (c, q) in enumerate(Q):
        if y not in by: o.append((c, q)); continue
        d = shapely.difference(geo[y], shapely.union_all(shapely.buffer(M[by[y]], 8)))
        for p in shapely.get_parts(shapely.line_merge(d) if d.geom_type == 'MultiLineString' else d):
            if p.length > 15: o.append((c, shapely.to_wkb(shapely.transform(p, lambda c: c / K))))
    return o

def vi(o, v):
    v = (v << 1) ^ (v >> 63)
    while v > 127: o.append(v & 127 | 128); v >>= 7
    o.append(v)
if __name__ == '__main__':
    os.makedirs(OUT + '/seg', exist_ok=True); t0 = time.time(); say = lambda *a: print(int(time.time() - t0), 's', *a, flush=True)
    with mp.Pool(6) as p: p.map(pull, [x.path for x in g.read('theme=transportation/type=segment/').get_fragments(filter=RULE)], chunksize=1)
    lim, roads, bridges = [], [], []
    with mp.Pool(4) as p:
        for a, b, c in p.imap_unordered(load, sorted(glob.glob(OUT + '/seg/*.parquet'))): lim += a; roads += b; bridges += c
    say(len(lim), 'limits', len(roads), 'roads', len(bridges), 'bridges')
    mid = [struct.unpack('<dd', r[0][9:25]) for r in roads]; order = sorted(range(len(roads)), key=lambda i: z(*mid[i], 64)); N = 60000
    parts = [[roads[i] for i in order[k:k + N]] for k in range(0, len(order), N)]; bb = shapely.bounds(shapely.from_wkb([b[0] for b in bridges]))
    def near(p):
        e = shapely.total_bounds(shapely.from_wkb([r[0] for r in p])); k = np.where((bb[:, 0] < e[2]) & (bb[:, 2] > e[0]) & (bb[:, 1] < e[3]) & (bb[:, 3] > e[1]))[0]; return p, [bridges[i] for i in k]
    U = []
    with mp.Pool(4) as p:
        for o in p.imap_unordered(under, (near(x) for x in parts)): U += o
    say(len(U), 'places under a bridge of unknown height', collections.Counter((u[2], u[3]) for u in U).most_common(12))
    G, code = quebec(); say(len(G), 'official road pieces'); w, s, e, n = shapely.total_bounds(G); gb = shapely.bounds(G); Q = []
    qr = [roads[i][0] for i in order if w < mid[i][0] < e and s < mid[i][1] < n]; jobs = [np.array(qr[k:k + 12000], dtype=object) for k in range(0, len(qr), 12000)]
    def gnear(p): a = shapely.total_bounds(shapely.from_wkb(p)); k = (gb[:, 0] < a[2]) & (gb[:, 2] > a[0]) & (gb[:, 1] < a[3]) & (gb[:, 3] > a[1]); return p, G[k], code[k]
    with mp.Pool(4) as p:
        for o in p.imap_unordered(match, (gnear(j) for j in jobs)): Q += o
    say(len(Q), 'pieces with a Québec truck rule', collections.Counter(min(c, 3) for c, _ in Q))
    Q = ramps(Q, shapely.from_wkb([roads[i][0] for i in order if roads[i][1] in ('motorway', 'trunk', 'primary') and w < mid[i][0] < e and s < mid[i][1] < n])); say(len(Q), 'after cutting the ramps')
    k = [i for i, x in enumerate(lim) if x[0] == BAN]; done = ramps([(x[:4] + x[5:], x[4]) for x in (lim[i] for i in k)], shapely.from_wkb([r[0] for r in roads if r[1] in ('motorway', 'trunk')])); lim = [x for x in lim if x[0] != BAN] + [(*c[:4], q, *c[4:]) for c, q in done]; say(len(k), 'signed bans,', len(done), 'after the same')
    pickle.dump((lim, U, Q, WIN), open(OUT + '/all.pkl', 'wb'))
    # ---- the file ----
    cell = collections.defaultdict(bytearray); cnt = collections.Counter(); seen = set()
    def put(kind, val, d, loc, q):
        c = np.round(shapely.get_coordinates(shapely.simplify(q, 2.2e-5, preserve_topology=False)) * 1e5).astype(int); c = [tuple(map(int, p)) for i, p in enumerate(c) if not i or tuple(p) != tuple(c[i - 1])]
        if len(c) < 2: return
        k = (kind, val, d, tuple(c))
        if k in seen: return
        seen.add(k); cnt[kind] += 1; o = cell[z(c[0][0] / 1e5, c[0][1] / 1e5, 4096)]; o += struct.pack('<BHB', kind | d << 4 | loc << 6, min(val, 65535), min(len(c), 255)); c = c[:255]; o += struct.pack('<ii', *c[0])
        for a, b in zip(c, c[1:]): vi(o, b[0] - a[0]); vi(o, b[1] - a[1])
    # BAN value: 0 = all day, 1 = never, not even to deliver, 2 + n = window n of the head
    # a plain "no trucks" in Québec: the sign there lets deliveries through, unless the official list says never (put on its own below)
    qt = shapely.STRtree(G)
    for k, v, d, loc, wkb, du in lim:
        q = shapely.from_wkb(wkb)
        if k == BAN and not loc and len(qt.query(shapely.line_interpolate_point(q, .5, normalized=True), predicate='dwithin', distance=15 / 80000)): loc = 1
        if k == BAN and du: x = osm_window(du); v = 0 if x is None else 2 + x
        put(k, v, d, loc, q)
    for a, b, r, cl in U: put(UNDER, r | (2 if cl in ('motorway', 'trunk') else 0), 0, 0, shapely.LineString([a, b]))
    for c, wkb in Q: put(BAN, {1: 0, 2: 1}.get(c, c - 1), 0, int(c != 2), shapely.from_wkb(wkb))
    head = json.dumps(dict(date=REL[:10], n=dict(cnt), win=WIN), ensure_ascii=False, separators=(',', ':')).encode(); ks = sorted(cell)
    b = b'GTL1' + struct.pack('<I', len(head)) + head + struct.pack('<I', len(ks)) + b''.join(struct.pack('<II', k, len(cell[k])) for k in ks) + b''.join(bytes(cell[k]) for k in ks)
    open(WORLD + 'truck-ca.pack', 'wb').write(gzip.compress(b, 9, mtime=0)); say(dict(cnt), len(WIN), 'windows', len(b), '->', os.path.getsize(WORLD + 'truck-ca.pack'))
