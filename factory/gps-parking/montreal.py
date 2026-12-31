"""Builds gps-os/world/park-mtl.pack: where a car may stand in the streets of Montréal, when, how long and for how much.
Sources, both CC BY 4.0, from donnees.montreal.ca (its public data API):
  - Ville de Montréal: every parking sign (about 120,000 standing ones), one place, one text and one arrow each;
  - Agence de mobilité durable: the paid spaces, their price and hours, one by one.
The streets themselves: Overture Maps / OpenStreetMap (ODbL). Needs: pip install pyarrow shapely numpy. About 2 minutes.
  python3 factory/gps-parking/montreal.py 2026-12-16.0 /tmp/park [out folder]

From signs to kerbs: a sign goes to the nearest street and to its side of it. An arrow carries the rule along the kerb to the sign that
ends it, or to the end of the block; a sign with no arrow counts both ways. A pole at a corner counts on both streets. So when the list is
not clear a ban is made longer, never shorter. Texts that are not understood close that piece of kerb: it is left out of the file.
Checked against the paid spaces, which carry their own hours: see the figures printed at the end.

File (gzip JSON): rules [kind, minutes, [from, to, ...], days (Monday = 1), first date, last date, except] (see rules.py; kind U = must be paid, with the usual
longest stay, M = another longest stay at these hours, G = no charge); streets [names]; kerbs [street, [rules], x, y, dx, dy, ...] in 1e-5 degrees; paid [street, x, y, spaces, cents an hour,
[rules], most cents a day, 1 = lot, 2 = electric cars only]; lots with one pay machine are in paid too."""
import collections as C, gzip, json, math, os, re, subprocess, sys, time
import numpy as np, pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, shapely
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rules import ALLDAY, ALLWEEK, ALLYEAR, parse
REL, TMP = sys.argv[1], sys.argv[2]; OUT = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world')
API = 'https://donnees.montreal.ca/api/3/action/datastore_search?limit=20000&resource_id='
IDS = dict(places='32821ddd-d893-41ff-9d02-ea94fbc6c930', codes='6fb60df7-f1ef-4375-bc0f-c433040207a4', of='e915d611-87d1-4ae1-a127-33a98ccf84f7', per='bd0df28d-7813-4d27-b445-129fb214f7f7',
           times='ac63b662-f3c9-4f36-960b-d47af185762b', machines='405be92c-36c5-4382-8c27-b29105f13190', date='320262ae-0522-4188-8c08-2086c7666c4c', signs='7f1d4ae9-1a12-46d7-953e-6b9c18c78680')
os.makedirs(TMP, exist_ok=True)
def get(name):
    out = []
    while True:
        f = f'{TMP}/{name}.{len(out)}.json'
        if not os.path.exists(f): subprocess.run(['curl', '-sSf', '--retry', '4', '-m', '180', '-o', f + '~', f'{API}{IDS[name]}&offset={len(out)}'], check=True); os.rename(f + '~', f); time.sleep(.5)
        r = json.load(open(f))['result']['records']; out += r
        if len(r) < 20000: return out

# metres on a flat plane: right to 0.1 % inside one city
X0, Y0 = -73.6, 45.52; a = math.radians(Y0)
KX, KY = 111412.84 * math.cos(a) - 93.5 * math.cos(3 * a), 111132.92 - 559.82 * math.cos(2 * a)
def xy(p): p = np.asarray(p, float); return np.c_[(p[:, 0] - X0) * KX, (p[:, 1] - Y0) * KY]
def ll(p): return np.c_[np.asarray(p)[:, 0] / KX + X0, np.asarray(p)[:, 1] / KY + Y0]

def blocks():
    F = ds.field; s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'), tls_ca_file_path=os.environ.get('SSL_CERT_FILE', ''))
    t = ds.dataset(f'overturemaps-us-west-2/release/{REL}/theme=transportation/type=segment/', filesystem=s3, format='parquet').to_table(
        filter=(F('bbox', 'xmin') < -73.46) & (F('bbox', 'xmax') > -73.99) & (F('bbox', 'ymin') < 45.71) & (F('bbox', 'ymax') > 45.39) & F('class').isin(['trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street']),
        columns=['subclass', 'names', 'geometry', 'road_flags']).to_pylist()
    S, E, deg = [], [], C.Counter()
    for r in t:
        if r['subclass'] == 'link' or any('is_tunnel' in (f['values'] or []) for f in r['road_flags'] or []): continue
        c = np.round(shapely.get_coordinates(shapely.from_wkb(r['geometry'])), 7); S.append(((r['names'] or {}).get('primary') or '', c))
        for i, p in enumerate(map(tuple, c)): deg[p] += 1 if i in (0, len(c) - 1) else 2
    for n, c in S:
        k = 0
        for i in range(1, len(c)):
            if i == len(c) - 1 or deg[tuple(c[i])] > 2: E.append((n, xy(c[k:i + 1]))); k = i
    # pieces of one street that only follow each other become one block
    key = lambda p: tuple(p.round(1)); ends, dead = C.defaultdict(list), set()
    for i, (n, c) in enumerate(E): ends[key(c[0])].append(i); ends[key(c[-1])].append(i)
    for p in list(ends):
        l = [i for i in ends[p] if i not in dead]
        if len(l) != 2 or l[0] == l[1] or E[l[0]][0] != E[l[1]][0]: continue
        A, B = E[l[0]][1], E[l[1]][1]; A = A if key(A[-1]) == p else A[::-1]; B = B if key(B[0]) == p else B[::-1]
        if key(A[-1]) != p or key(B[0]) != p: continue
        E.append((E[l[0]][0], np.r_[A, B[1:]])); dead |= set(l); q = len(E) - 1
        for e in (E[q][1][0], E[q][1][-1]): ends[key(e)] = [q if i in l else i for i in ends[key(e)]]
    return [e for i, e in enumerate(E) if i not in dead]

def side_of(line, n, p): # how far along, +1 right / -1 left of the line, how far from it
    t = shapely.line_locate_point(line, shapely.Point(p)); q = shapely.get_coordinates(shapely.line_interpolate_point(line, [max(0, t - 1), min(n, t + 1)])); v, w = q[1] - q[0], p - q.mean(0)
    cr = v[0] * w[1] - v[1] * w[0]; return t, 1 if cr < 0 else -1, abs(cr) / (np.hypot(*v) + 1e-9)

def zones(signs, n, sd): # [(t, arrow, rule)] of one kerb → [(rule, from, to)]
    ev, out = C.defaultdict(list), []
    for t, a, r in signs: ev[r].append((t, 0 if a == 0 else (1 if (a == 'l') == (sd == 1) else -1))) # facing the kerb: left = forward on the right-hand side
    for r, l in ev.items():
        l.sort()
        for t, g in l:
            if g >= 0: out.append((r, t, next((u for u, h in l if u > t + .5 and h == -1), n)))
            if g <= 0: out.append((r, next((u for u, h in reversed(l) if u < t - .5 and h == 1), 0), t))
    return out

BAN = lambda r: r[0] in 'AP' and r[2] == ALLDAY and r[3] == ALLWEEK and r[4] == ALLYEAR and r[5] != 'S'
def paid_codes(): # what each code of the Agence says. Its hours are written twice, as numbers and as words, and do not always agree: a ban then covers both
    times = {p['nID']: p for p in get('times')}; per, say = C.defaultdict(set), C.defaultdict(set)
    for r in get('per'): per[r['sCode']].add(r['noPeriode']); say[r['sCode']].add(r['sDescription'] or '')
    mm = lambda h: 1440 if h.startswith('23:59') else int(h[:2]) * 60 + int(h[3:5]); out, differ = {}, 0
    for c in get('codes'):
        k, name = c['Type'], c['Name']; year = tuple(int(c[f][2:] + c[f][:2]) for f in ('DateDebut', 'DateFin')); own, said = C.defaultdict(int), C.defaultdict(int)
        for p in per[name]:
            q = times.get(p); d = sum(1 << i for i, f in enumerate(('bLun', 'bMar', 'bMer', 'bJeu', 'bVen', 'bSam', 'bDim')) if q and q[f] == '1')
            if d: own[(mm(q['dtHeureDebut']), mm(q['dtHeureFin']) or 1440)] |= d
        if k in 'IR':
            exc = 'D' if any(re.search(r'LIV|DEB|DÉB', s, re.I) for s in say[name]) else ''
            for s in say[name]:
                s = re.sub(r'\(.*?\)|AVEC\s+REMORQUAGE|ARR.T INT|EXCEPT.*|D.B\..*', '', s, flags=re.I); s = re.sub(r'(\d+) *h *(\d\d)?(?!\d)', lambda m: m[1] + 'h' + (m[2] or '') + ' ', s)
                for x in parse('\\P ' + s):
                    if x[0] == 'P' and x[2] != ALLDAY:
                        for h in x[2]: said[h] |= x[3]
            if said and dict(said) != dict(own): differ += 1
            for h, d in said.items(): own[h] |= d
            out[name] = [('A' if k == 'R' else 'P', 0, (h,), d, year, exc) for h, d in own.items()] or [('X',)]
        elif k == 'U': out[name] = [('U', int(float(c['maxHeures'] or 0) * 60), (h,), d, year, '') for h, d in own.items()] or [('X',)]
        elif k in 'PQ': out[name] = [('M', int(float(c['maxHeures'] or 0) * 60), (h,), d, year, '') for h, d in own.items() if float(c['maxHeures'] or 0)]
        elif k == 'G': out[name] = [('G', 0, (h,), d, year, '') for h, d in own.items()]
        elif k == 'D': out[name] = [('U', 0, ALLDAY, ALLWEEK, ALLYEAR, '')]
        elif k == 'B': out[name] = [('E',)]
        elif k == 'H': out[name] = [('H',)]
        else: out[name] = []
    print('paid codes', len(out), 'hours that did not agree', differ); return out

def main():
    E = blocks(); lines = np.array([shapely.LineString(c) for _, c in E]); tree = shapely.STRtree(lines); LEN = shapely.length(lines); print('blocks', len(E))
    names, rules, NM, RL = [], [], {}, {}
    def idx(v, l, m):
        if v not in m: m[v] = len(l); l.append(v)
        return m[v]
    # ---- the signs
    poles, no = C.defaultdict(list), C.Counter()
    for s in get('signs'):
        if s['DESCRIPTION_REP'] != 'Réel' or s['DESCRIPTION_CAT'] == 'STAT. HORS RUE' or s['PAS_SUR_RUE'] == '1' or not s['Longitude']: continue
        for r in parse(s['DESCRIPTION_RPA']): no[r[0]] += 1; poles[(float(s['Longitude']), float(s['Latitude']))].append(({'2': 'l', '3': 'r'}.get(s['FLECHE_PAN'], 0), r))
    print('signs read', dict(no), 'poles', len(poles)); assert sum(no.values()) > 90000 and no['X'] < .06 * sum(no.values()), 'the list of signs looks broken'
    P = xy(list(poles)); pts = shapely.points(P); near = C.defaultdict(list); u, v = tree.query(pts, predicate='dwithin', distance=22.0)
    for i, e, d in zip(u, v, shapely.distance(pts[u], lines[v])): near[i].append((d, e))
    side, off = C.defaultdict(list), C.defaultdict(list)
    for i, sg in enumerate(poles.values()):
        n = sorted(near.get(i, []))
        for k, (d, e) in enumerate(n):
            if k and not (E[e][0] != E[n[0][1]][0] and d < n[0][0] + 5 and d < 13): continue
            t, sd, o = side_of(lines[e], LEN[e], P[i]); side[e, sd] += [(t, g, r) for g, r in sg]
            if not k: off[e, sd].append(o)
    Z = {k: zones(v, LEN[k[0]], k[1]) for k, v in side.items()}
    # ---- the paid spaces
    code = paid_codes(); of = C.defaultdict(set); [of[e['sNoEmplacement']].add(e['sCodeAutocollant']) for e in get('of')]
    groups, sold, seen = C.defaultdict(list), C.defaultdict(list), C.Counter()
    for p in get('places'):
        rs = {r for c in of[p['sNoPlace']] for r in code.get(c, [('X',)])}; q = (float(p['nPositionCentreLongitude'] or p['nLongitude']), float(p['nPositionCentreLatitude'] or p['nLatitude'])); m = xy([q])[0]; street = p['sLocalisation'] == 'S'
        if street:
            g = shapely.Point(m); n = tree.query(g, predicate='dwithin', distance=20.0)
            if len(n):
                e = min(n, key=lambda i: shapely.distance(g, lines[i])); t, sd, _ = side_of(lines[e], LEN[e], m); sold[e, sd].append(t)
                if (e, sd) in Z: # the two sources against each other: the cleaning hours of this very place
                    a_ = {(h, r[3]) for r in rs if r[0] == 'P' and r[4][0] in (401, 301, 315) for h in r[2]}; b_ = {(h, r[3]) for r, x, y in Z[e, sd] if x - 6 <= t <= y + 6 and r[0] == 'P' and r[4][0] in (401, 301, 315) for h in r[2]}
                    if a_: seen['same' if a_ <= b_ else 'signs miss it' if not b_ else 'other hours'] += 1
        if p['sStatut'] != '1' or p['sGenre'] != 'NORMAL' or ('H',) in rs or not p['nTarifHoraire'] or ('X',) in rs: seen['left out'] += 1; continue
        ev = ('E',) in rs; rs = tuple(sorted(r for r in rs if r[0] != 'E'))
        name = p['sNomRue'].strip() if street else re.sub(r'\s*[-(]?\s*(?:niv(?:eau)?|voie|\(V\d).*$', '', re.sub(r'\bOUT\b|\bTER\b|\(\s*\)', '', p['sNomRue']), flags=re.I).strip(' -()')
        groups[(name, street, int(p['nTarifHoraire']), int(p['nTarifMax'] or 0), rs, ev)].append(m)
    print('cleaning hours of paid spaces, signs against the Agence:', dict(seen))
    paid = []
    def add(name, m, n, cents, rs, most, kind): x, y = ll([m])[0]; paid.append([idx(name, names, NM), round(x * 1e5), round(y * 1e5), n, cents, [idx(r, rules, RL) for r in rs], most, kind])
    for (name, street, cents, most, rs, ev), g in groups.items():
        g = np.array(g); lab = -np.ones(len(g), int); T = shapely.STRtree(shapely.points(g)); k = 0
        for i in range(len(g)): # spaces that follow each other: one row of cars
            if lab[i] >= 0: continue
            todo = [i]; lab[i] = k
            while todo:
                for j in T.query(shapely.Point(g[todo.pop()]), predicate='dwithin', distance=14.0 if street else 60.0):
                    if lab[j] < 0: lab[j] = k; todo.append(j)
            k += 1
        for i in range(k):
            m = g[lab == i]
            # a long row is told in parts of at most about 90 m, so that the walk is right
            ax = m[:, 0] if np.ptp(m[:, 0]) > np.ptp(m[:, 1]) else m[:, 1]; parts = max(1, math.ceil(np.ptp(ax) / 90)) if street else 1
            for h in np.array_split(m[np.argsort(ax)], min(parts, len(m))): add(name, h[np.argmin(np.hypot(*(h - h.mean(0)).T))] if street else h.mean(0), len(h), cents, rs, most, (0 if street else 1) + (2 if ev else 0))
    ter = C.defaultdict(list); [ter[b['sTerrain']].append(b) for b in get('machines') if b['sStatut'] == 'A' and b['nTarifHoraire'] and b['nLongitude']]
    for b in ter.values(): # lots with a pay machine and no numbered spaces
        h = b[0]; f = lambda s: 1440 if s.startswith('23:59') else int(s[:2]) * 60 + int(s[3:5]); d = sum(1 << i for i, k in enumerate(('Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim')) if h[k] == 'True')
        r = ('U', 0, ((f(h['dtHeureDebutAP']), f(h['dtHeureFinAP']) or 1440),), d or 127, ALLYEAR, '')
        add(re.sub(r'^Terrain \d+ - ', '', h['sNomRuePrincipale']), xy([(float(q['nLongitude']), float(q['nLatitude'])) for q in b]).mean(0), 0, int(h['nTarifHoraire']), [r], int(h['nMax'] or 0), 1)
    # ---- the kerbs, cut where the rules change
    kerbs, km = [], C.Counter()
    # "no sign forbids it" is not "free": where the street is a paid one, or paid spaces are all around, a kerb without a posted time limit is not told
    SP, SN = [], []
    for (e, sd), ts in sold.items(): SP += [lines[e].interpolate(t) for t in ts]; SN += [E[e][0]] * len(ts)
    SN = np.array(SN, object); ST = shapely.STRtree(SP); core = shapely.Polygon(xy([(-73.592, 45.491), (-73.5655, 45.5285), (-73.540, 45.522), (-73.550, 45.494), (-73.574, 45.486)])); shapely.prepare(core)
    def unsure(p, name): near = ST.query(p, predicate='dwithin', distance=250.0); return len(near) >= (30 if core.contains(p) else 150) or (SN[ST.query(p, predicate='dwithin', distance=150.0)] == name).any()
    for (e, sd), z in Z.items():
        n = LEN[e]
        if n < 16: continue
        cut = [(t - 4, t + 4) for t in sold.get((e, sd), [])]; at = sorted({5, n - 5, *(min(max(5, x), n - 5) for r, a, b in z for x in (a, b)), *(min(max(5, x), n - 5) for c in cut for x in c)}); out = []
        for a, b in zip(at, at[1:]):
            m = (a + b) / 2; R = sorted({r for r, x, y in z if x <= m <= y}); k = 'sold' if any(x <= m <= y for x, y in cut) else 'nothing said' if not R else 'not read' if any(r[0] in 'X$' for r in R) else 'never' if any(map(BAN, R)) else 'sometimes'; km[k] += b - a
            if k == 'sometimes' and not any(r[0] == 'L' for r in R) and unsure(lines[e].interpolate(m), E[e][0]): k = 'maybe paid'; km['sometimes'] -= b - a; km[k] += b - a
            if k in ('sold', 'nothing said', 'not read', 'maybe paid'): out.append(None); continue
            R = [('P', 0, ALLDAY, ALLWEEK, ALLYEAR, '')] if k == 'never' else [r if r[5] != 'D' else r for r in R]
            if out and out[-1] and out[-1][2] == R: out[-1][1] = b
            else: out.append([a, b, R])
        o = min(12, max(3, float(np.median(off.get((e, sd), [6])))))
        for q in out:
            if not q or q[1] - q[0] < 7: continue # not one car long
            l = shapely.offset_curve(shapely.ops.substring(lines[e], q[0], q[1]).simplify(.5), -sd * (o - .8)); c = shapely.get_coordinates(l)
            if len(c) < 2: continue
            g = np.round(ll(c) * 1e5).astype(int); g = np.r_[g[:1], np.diff(g, axis=0)]; kerbs.append([idx(E[e][0], names, NM), [idx(r, rules, RL) for r in q[2]], *g.ravel().tolist()])
    print('km of kerb:', {k: round(v / 1000) for k, v in km.items()}, 'pieces', len(kerbs), 'paid rows', len(paid), 'spaces', sum(p[3] for p in paid))
    assert len(kerbs) > 20000 and sum(p[3] for p in paid) > 12000, 'too little came out'
    pack = dict(v=1, made=time.strftime('%Y-%m-%d'), prices=get('date')[0]['dDate'][:10], names=names, rules=[[r[0], r[1], [x for h in r[2] for x in h], r[3], r[4][0], r[4][1], r[5]] for r in rules], kerbs=kerbs, paid=paid)
    z = gzip.compress(json.dumps(pack, ensure_ascii=False, separators=(',', ':')).encode(), 9, mtime=0); os.makedirs(OUT, exist_ok=True); open(f'{OUT}/park-mtl.pack', 'wb').write(z); print(round(len(z) / 1e6, 2), 'MB', len(rules), 'rules', len(names), 'names')
if __name__ == '__main__': import shapely.ops; main()
