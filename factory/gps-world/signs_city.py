"""Adds the stop signs (and missing traffic lights) that cities publish themselves to gps-os/world/signs.pack. OpenStreetMap
lacks many of them: on Martin's drive of 2026-12-31 most stops of Rue Delage and Rue Jacques-Bedard were not on the map.
Run it after signs.mjs. Needs: pip install pyarrow shapely numpy scipy pyproj. About 3 minutes.
  python3 factory/gps-world/signs_city.py 2026-12-16.0 /tmp/signs [qc laval mtl cal ott]
Needs nodes.json of signs.py in the work folder (who stops, as the mappers wrote it).
Sources:
  qc    Ville de Quebec, "Intersection de voie publique" (CC BY 4.0): what controls each junction, and which street stops
  mtl   Ville de Montreal, "Signalisation routiere" (CC BY 4.0): every sign post
  laval Ville de Laval, "Signalisation routiere" (CC BY 4.0): every sign, last updated 2017
  cal   City of Calgary, "Traffic Signs" (Open Government Licence - Calgary)
  ott   City of Ottawa, "Intersections" (Open Data Licence 2.0): all-way stops and lights only, it doesn't tell who stops elsewhere
A sign whose road can't be told for sure is left out, never guessed."""
import collections as C, csv, gzip, json, math, os, struct, subprocess, sys
import numpy as np
from scipy.spatial import cKDTree
HERE = os.path.dirname(os.path.abspath(__file__)); PACK = os.path.join(HERE, '../../gps-os/world/signs.pack')
BOX = dict(qc=(-71.56, 46.72, -71.13, 46.98), laval=(-73.90, 45.50, -73.52, 45.70), mtl=(-73.99, 45.39, -73.46, 45.71), cal=(-114.33, 50.84, -113.85, 51.22), ott=(-76.36, 44.96, -75.24, 45.54))
DQ = 'https://www.donneesquebec.ca/recherche/dataset/'
SRC = dict(qc=DQ + 'f4e537c5-0be4-4041-8a4c-8d8c940fa238/resource/79f29915-18df-4506-b1a7-8d15bcb75641/download/vdq-intersectionvoiepublique.csv',
           laval=DQ + '97c9fa51-fdf4-4485-bf3d-21d40b4fd788/resource/c3ccb850-2d4d-414c-bc6e-aeb99ffcb2aa/download/signalisation-routiere.csv',
           mtl='https://donnees.montreal.ca/api/3/action/datastore_search?resource_id=1f610cd7-c85d-46d8-9c98-86e3f550ee4c&q=ARRET&limit=12000&offset=',
           cal='https://data.calgary.ca/resource/u6ce-yibw.json?blade_type=Stop&$limit=50000',
           ott='https://maps.ottawa.ca/arcgis/rest/services/Intersections/MapServer/0/query?where=CONTROLTYPE+IN+(%274STOP%27,%27TRAFFICSIG%27)&outFields=CONTROLTYPE&outSR=4326&f=geojson&resultRecordCount=1000&resultOffset=')
# junctions of the Quebec City list that are out of date: every road stops there. Confirmed by a driver who lives with them, and
# by the slowing down to a stop in both directions in the drive report (Martin, 2026-12-31): Delage / Thibodeau, Delage / Couventines
ALLWAY = {'108399', '108401'}
diff = lambda a, b: abs((a - b + 540) % 360 - 180)

def load(url, f):
    if not os.path.exists(f): subprocess.run(['curl', '-gsSfL', '--retry', '4', '-m', '180', '-o', f + '~', url], check=True); os.rename(f + '~', f)
    return f
def paged(url, f, step, rows):
    out = []
    while True:
        r = rows(json.load(open(load(url + str(len(out)), f'{f}.{len(out)}.json')))); out += r
        if len(r) < step: return out
def roads(rel, f, box):
    if os.path.exists(f): return json.load(open(f))
    argv, sys.argv = sys.argv, ['', rel, '']
    sys.path.insert(0, HERE); import signs, shapely; sys.argv = argv
    t = signs.read('theme=transportation/type=segment/').to_table(filter=signs.box(*box) & signs.RULE, columns=['class', 'names', 'access_restrictions', 'geometry']); o = []
    for r in t.to_pylist():
        w = [(x, x.get('when') or {}) for x in r['access_restrictions'] or []]
        ow = any(x.get('access_type') == 'denied' and y.get('heading') == 'backward' and not y.get('using') and not y.get('mode') for x, y in w)
        o.append([r['class'] or 'service', ow, (r['names'] or {}).get('primary'), np.round(shapely.get_coordinates(shapely.from_wkb(r['geometry'])), 7).tolist()])
    json.dump(o, open(f, 'w')); return o

class City:
    """The roads of a city as junctions with arms. An arm = the road leaving a junction, up to 45 m of it."""
    def __init__(s, R, box):
        lat = math.radians((box[1] + box[3]) / 2); s.k = np.array([111412.84 * math.cos(lat) - 93.5 * math.cos(3 * lat), 111132.92 - 559.82 * math.cos(2 * lat)])
        s.adj = C.defaultdict(list)
        use = C.Counter()
        for r in R: r.append([(round(p[0], 6), round(p[1], 6)) for p in r[3]]); use.update(set(r[4]))
        pts, svc = [], []
        for ri, (c, ow, nm, g, ks) in enumerate(R):
            cut = [i for i, k in enumerate(ks) if use[k] > 1 or i in (0, len(ks) - 1)]
            for a, b in zip(cut, cut[1:]):
                q = [s.m(p) for p in g[a:b + 1]]
                s.adj[ks[a]].append((ks[b], q, c, nm, not ow)); s.adj[ks[b]].append((ks[a], q[::-1], c, nm, True))
            for p, q in zip(g, g[1:]): # a point every 5 m, to know which kind of road a sign stands on
                p, q = s.m(p), s.m(q); n = max(1, int(math.dist(p, q) / 5))
                for i in range(n + 1): pts.append((p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n)); svc.append(c == 'service')
        s.road = cKDTree(np.array(pts)); s.svc = svc
        s.nodes = [k for k, v in s.adj.items() if sum(x[2] != 'service' for x in v) >= 3 or len(v) >= 3]
        s.real = [k for k in s.nodes if sum(x[2] != 'service' for x in s.adj[k]) >= 3]
        s.tree = cKDTree(np.array([s.m(k) for k in s.nodes])); s.treal = cKDTree(np.array([s.m(k) for k in s.real]))
    def m(s, p): return (p[0] * s.k[0], p[1] * s.k[1])
    def ll(s, p): return (p[0] / s.k[0], p[1] / s.k[1])
    def walk(s, a, way): # carry an arm on over points where only two roads meet
        to, q, c, nm, into = way; q = list(q); frm = a
        while len_(q) < 45 and len(s.adj[to]) == 2:
            nx = [w for w in s.adj[to] if w[0] != frm]
            if len(nx) != 1: break
            frm, (to, r, _, _, i2) = to, nx[0]; q += r[1:]; into = into and i2
        return to, q, c, nm, into
    def arms(s, k): return [s.walk(k, w) for w in s.adj[k]]
    def cross(s, xy, lots): # the whole junction around a place: a divided road crosses in 2 or 4 points
        d, i = s.treal.query(xy)
        if d > 15 and lots: d, i = s.tree.query(xy); first = s.nodes[i]
        else: first = s.real[i]
        if d > 15: return None, []
        grp, todo = {first}, [first]
        while todo:
            for to, q, c, nm, into in s.arms(todo.pop()):
                if to not in grp and len(s.adj[to]) >= 3 and c != 'service' and len_(q) < 26 and math.dist(s.m(to), xy) < 24: grp.add(to); todo.append(to)
        return grp, [(k, q, c, nm) for k in grp for to, q, c, nm, into in s.arms(k) if into and to not in grp and (c != 'service' or lots) and len_(q) > 12]
def len_(q): return sum(math.dist(a, b) for a, b in zip(q, q[1:]))
def along(q, d):
    for a, b in zip(q, q[1:]):
        L = math.dist(a, b)
        if d <= L and L: return (a[0] + (b[0] - a[0]) * d / L, a[1] + (b[1] - a[1]) * d / L), math.degrees(math.atan2(a[0] - b[0], a[1] - b[1])) % 360 # the way you drive toward the junction
        d -= L
    a, b = q[-2:]; return b, math.degrees(math.atan2(a[0] - b[0], a[1] - b[1])) % 360
def sign(c, q, d=9): p, h = along(q, min(d, len_(q) / 2)); return (*c.ll(p), h)

def by_junction(c, rows, axis=None):
    """rows: (lng, lat, who, parking lots too). who: 'all', 'light', or an axis (degrees) of the street that stops."""
    add, lights, cover, st = [], [], [], C.Counter()
    for lng, lat, who, lots in rows:
        xy = c.m((lng, lat))
        if who == 'light': lights.append((lng, lat)); continue
        grp, arms = c.cross(xy, lots)
        if not grp or not arms: st['no junction on the map'] += 1; continue
        b = [along(a[1], 9)[1] for a in arms]
        if who == 'all': pick = arms if len(grp) > 1 or len(arms) > 1 else []
        else:
            off = [min(diff(x, who), diff(x + 180, who)) for x in b]; pick = [a for a, o in zip(arms, off) if o < 45]
            # two arms of one street always go together; a street close to the 45 degree limit is told by the other street
            names = {a[3] for a in pick if a[3]} & {a[3] for a, o in zip(arms, off) if o >= 45 and a[3]}
            stems = [i for i, x in enumerate(b) if not any(j != i and diff(b[j], x) > 145 for j in range(len(b)))] if len(grp) == 1 and len(c.adj[next(iter(grp))]) == 3 else []
            if len(stems) == 1: # the road that ends is the one that stops, as long as the city's compass doesn't clearly say the other street
                rest = [o for i, o in enumerate(off) if i != stems[0]]; other = sum(rest) / max(1, len(rest))
                if pick == [arms[stems[0]]] or off[stems[0]] < 62 or other - off[stems[0]] > -30: # checked on 4,500 junctions where the compass is clear: 97 to 99 % agree
                    if pick != [arms[stems[0]]] or any(38 < o < 52 for o in off): st['told by the road that ends'] += 1; add.append(sign(c, arms[stems[0]][1])); continue # not sure enough to remove another sign
                else: st['unclear'] += 1; continue
            elif names or not pick or len(pick) == len(arms) and len(arms) > 2 or any(38 < o < 52 for o in off):
                sure = [a for a, o in zip(arms, off) if o < 25]; st['in part' if sure else 'unclear'] += 1; add += [sign(c, a[1]) for a in sure]; continue # only the roads that surely stop
        if not pick: st['unclear'] += 1; continue
        st['done'] += 1; cover.append((xy, grp, arms)); add += [sign(c, a[1]) for a in pick]
    if not add: return add, lights, cover, st
    T, out = cKDTree(np.array([c.m(a) for a in add])), [] # a wide road has two entries in the list for one junction: each sign once
    for i, g in enumerate(add):
        if not any(j < i and diff(g[2], add[j][2]) < 45 for j in T.query_ball_point(c.m(g), 10)): out.append(g)
    add = out
    return add, lights, cover, st

def by_post(c, posts):
    """posts: (lng, lat, driving direction or None). A post at a corner stands on the right of exactly one road coming in."""
    add, st, seen, err = [], C.Counter(), set(), []
    for lng, lat, way in posts:
        xy = c.m((lng, lat)); best = []
        for i in c.tree.query_ball_point(xy, 34):
            k = c.nodes[i]
            for j, (to, q, cl, nm, into) in enumerate(c.arms(k)):
                if not into: continue
                s0, hit = 0, None
                for a, b in zip(q, q[1:]):
                    L = math.dist(a, b)
                    if not L: continue
                    ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L; t = (xy[0] - a[0]) * ux + (xy[1] - a[1]) * uy; side = -((xy[0] - a[0]) * uy - (xy[1] - a[1]) * ux) # + = on the right of a driver coming in
                    if (0 <= t <= L or (s0 == 0 and -4 < t < 0)) and s0 + t < 32 and (hit is None or abs(side) < abs(hit[1])): hit = (s0 + max(t, 0), side)
                    s0 += L
                if hit and 0.5 < hit[1] < 15: h = along(q, max(3, hit[0]))[1]; best.append((abs(hit[1] - 5) + abs(hit[0] - 8) * .4 + (4 if cl == 'service' else 0), k, j, q, hit[0], h))
        if not best: st['no road'] += 1; continue
        best.sort(key=lambda x: x[0])
        if way is not None:
            err.append(diff(best[0][5], way)); best = [x for x in best if diff(x[5], way) < 50]
            if not best: st['faces another way'] += 1; continue
        elif len(best) > 1 and any(x[0] < best[0][0] + 1.5 and diff(x[5], best[0][5]) > 40 for x in best[1:]): st['unclear'] += 1; continue
        _, k, j, q, at, h = best[0]
        if (k, j) in seen: st['twice'] += 1; continue
        seen.add((k, j)); st['done'] += 1; add.append(sign(c, q, max(3, at)))
    if err: st['first guess right %'] = round(100 * np.mean(np.array(err) < 50))
    return add, [], None, st

def read(city, W):
    if city == 'qc':
        out = []
        for x in csv.DictReader(open(load(SRC['qc'], f'{W}/qc.csv'), encoding='utf-8-sig')):
            t = x['SIGNALISATION']; lots = 'Stationnement' in x['NOM_INTERSECTION']
            # the city's own compass: "est-ouest" streets run at 55 degrees, "sud-nord" at 145 (checked on 5,800 junctions where one road ends, 95 % agree)
            who = 'light' if t.startswith('Signaux') else 'all' if 'toutes les approches' in t else 55 if 'rue est-ouest' in t else 145 if 'rue sud-nord' in t else None
            if x['ID'] in ALLWAY: who = 'all'
            if who: out.append((float(x['LONGITUDE']), float(x['LATITUDE']), who, lots))
        return by_junction, out
    if city == 'ott':
        f = paged(SRC['ott'], f'{W}/ott', 1000, lambda j: j.get('features', []))
        return by_junction, [(*x['geometry']['coordinates'][:2], 'all' if x['properties']['CONTROLTYPE'] == '4STOP' else 'light', False) for x in f]
    if city == 'mtl':
        r = paged(SRC['mtl'], f'{W}/mtl', 12000, lambda j: j['result']['records'])
        return by_post, [(float(x['Longitude']), float(x['Latitude']), None) for x in r if x['CODE_RPA'] in ('RA-A', 'RA-A-1O', 'RA-A-3', 'RA-A-4') and x['DESCRIPTION_REP'] == 'Réel' and x['Longitude']]
    if city == 'laval':
        import re, pyproj; T = pyproj.Transformer.from_crs(2950, 4326, always_xy=True); out = []
        for x in csv.DictReader(open(load(SRC['laval'], f'{W}/laval.csv'), encoding='utf-8-sig')):
            if re.fullmatch(r'P-10(-P-\w+|-I-L)?', x['NOM_PANNEAU']): a, b = map(float, re.findall(r'-?\d+\.\d+', x['WKT'])); r = float(x['ROTATION'] or 0); out.append((*T.transform(a, b), r or None)) # the way a driver goes when the sign faces him
        return by_post, out
    if city == 'cal':
        face = dict(N=180, NE=225, E=270, SE=315, S=0, SW=45, W=90, NW=135)
        return by_post, [(*x['point']['coordinates'], face.get(x.get('facing_cd'))) for x in json.load(open(load(SRC['cal'], f'{W}/cal.json'))) if x.get('sgn_sta_cd') == 'A' and '11-001' in x.get('book_cd', '') and x.get('point')]

def unpack():
    b = gzip.decompress(open(PACK, 'rb').read()); n, c = struct.unpack_from('<II', b, 4); o = 12 + c * 4
    return b[12:o], np.frombuffer(b, '<i4', n, o), np.frombuffer(b, '<i4', n, o + n * 4), np.frombuffer(b, 'u1', n, o + n * 8)

if __name__ == '__main__':
    rel, W = sys.argv[1:3]; os.makedirs(W, exist_ok=True); cells, X, Y, K = unpack(); keep = np.ones(len(X), bool); new = []
    for city in sys.argv[3:] or list(BOX):
        c = City(roads(rel, f'{W}/r_{city}.json', BOX[city]), BOX[city]); how, rows = read(city, W); add, lights, cover, st = how(c, rows)
        w, s, e, n = BOX[city]; at = np.where((X > w * 1e6) & (X < e * 1e6) & (Y > s * 1e6) & (Y < n * 1e6))[0]; P = np.c_[X[at], Y[at]] / 1e6 * c.k
        stop = K[at] < 255; F = np.array([c.m(a) for a in add]); H = np.array([a[2] for a in add]); T = cKDTree(F); old = was = 0; same = np.zeros(len(F), bool)
        for i in np.where(stop)[0]: # the city's sign takes the place of the OpenStreetMap one on the same road
            near = [j for j in T.query_ball_point(P[i], 30) if K[at[i]] >= 240 or diff(K[at[i]] * 1.5, H[j]) < 45]
            if near: same[near] = True; keep[at[i]] = False; old += 1
        if cover: # the city tells the whole junction: another sign on its streets (not on a driveway) is a wrong guess,
            # unless a mapper wrote down which way it faces or who stops: the city's list is late in places (the all-way stops looked at
            # from above have their painted lines on every road, while the list only knew the side street)
            J = cKDTree(np.array([x[0] for x in cover])); told = {(round(q[0] * 1e6), round(q[1] * 1e6)): q for q in json.load(open(f'{W}/nodes.json'))['nodes'] if q[2] and (q[3] or q[4]) and w < q[0] < e and s < q[1] < n}
            N = list(told.values()); NP = np.array([c.m(q) for q in N]); NT, PT = cKDTree(NP), cKDTree(P); dj, ij = J.query(NP); every, side = set(), set()
            for q, d, i in zip(N, dj, ij):
                if d < 32 and q[4] == 'all': every.add(i)
            for i in np.where(stop)[0]:
                if not keep[at[i]]: continue
                d, j = J.query(P[i]); dn = NT.query(P[i])[0]
                if d < 20 and dn > 10 and not c.svc[c.road.query(P[i])[1]]: keep[at[i]] = False; was += 1
                elif d < 32 and dn <= 10: side.add(j)
            # a mapper says "minor" and stands on the other street than the city's compass: the mapper's sign stays, the compass's goes
            minor = {i for q, d, i in zip(N, dj, ij) if d < 32 and q[4] == 'minor'} & side - every; off = []
            for i, a in enumerate(add):
                d, j = J.query(c.m(a)); off.append(d < 32 and j in minor and not same[i] and not any(K[at[h]] < 240 and keep[at[h]] and diff(K[at[h]] * 1.5, a[2]) < 45 for h in PT.query_ball_point(c.m(a), 20)))
            more = []
            AT = cKDTree(F)
            for j in every: # everybody stops: the roads the city's list forgot
                for a in cover[j][2]:
                    g = sign(c, a[1]); xy = c.m(g)
                    if not any(diff(H[b], g[2]) < 45 for b in AT.query_ball_point(xy, 20)) and not any(keep[at[h]] and K[at[h]] < 240 and diff(K[at[h]] * 1.5, g[2]) < 45 for h in PT.query_ball_point(xy, 20)): more.append(g)
            add = [a for a, x in zip(add, off) if not x] + more; same = np.r_[same[~np.array(off)], np.zeros(len(more), bool)]; print(city, 'every road stops at', len(every), 'junctions,', len(more), 'signs the list forgot,', sum(off), 'on the wrong street')
        if city == 'laval': # a list of 2017: where a traffic light stands today, its stop sign is gone
            lit = cKDTree(P[~stop]).query(F)[0] < 25; add = [a for a, x in zip(add, lit) if not x]; same = same[~lit]
        nl = 0
        if lights:
            L = P[~stop]; far = cKDTree(L).query(np.array([c.m(p) for p in lights]))[0] > 45
            for p, f in zip(lights, far):
                if f: new.append((*p, 255)); nl += 1
        new += [(a, b, round(h / 1.5) % 240) for a, b, h in add]
        print(city, len(rows), 'read |', dict(st), '| signs', len(add), 'of which new', int((~same).sum()), '| replaced', old, 'wrong before', was, '| new lights', nl, flush=True)
    tx = lambda v: math.floor((v + 180) / 360 * 16384); ty = lambda v: math.floor((1 - math.asinh(math.tan(math.radians(v))) / math.pi) / 2 * 16384)
    rows = list(zip(X[keep].tolist(), Y[keep].tolist(), K[keep].tolist())) + [(round(a * 1e6), round(b * 1e6), k) for a, b, k in new]
    rows.sort(key=lambda r: (tx(r[0] / 1e6) * 16384 + ty(r[1] / 1e6), r[0]))
    a = np.array(rows, '<i4'); out = b'GSG1' + struct.pack('<II', len(a), len(cells) // 4) + cells + a[:, 0].tobytes() + a[:, 1].tobytes() + a[:, 2].astype('u1').tobytes()
    z = gzip.compress(out, 9, mtime=0); open(os.environ.get('OUT', PACK), 'wb').write(z); print(len(X), '->', len(a), 'signs', round(len(z) / 1e6, 2), 'MB')
