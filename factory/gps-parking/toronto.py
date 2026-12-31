"""Builds gps-os/world/park-tor.pack: where the parking by-law of Toronto forbids stopping, standing or parking, and where it limits the stay.
  Schedules 13 (no parking), 14 (no stopping), 15 (parking for restricted periods), 16 (no standing) of Municipal Code chapter 950
  and the Toronto Centreline: open.toronto.ca, "Contains information licensed under the Open Government Licence – Toronto".
  python3 factory/gps-parking/toronto.py /tmp/park [out folder]          about 2 minutes, reads 1.2 GB
The by-law says "Highland Avenue, south side, between a point 30 metres east of Yonge Street and ...". Here that text becomes a line on the kerb. A text that does
not lead to exactly one place is left out and counted: nothing is guessed. The by-law does not list paid parking (chapter 910), permit parking at night (925)
or signs of a building site, so the app never calls these places free: see part in parking.js."""
import collections as C, gzip, heapq, json, math, os, re, subprocess, sys, time
from toronto_times import when, most
TMP = sys.argv[1]; HERE = os.path.dirname(os.path.abspath(__file__)); OUT = sys.argv[2] if len(sys.argv) > 2 else HERE + '/../../gps-os/world'; os.makedirs(TMP, exist_ok=True)
API = 'https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/package_show?id='; KX, KY = 80600., 111120.; X0, Y0 = -79.38, 43.7
def fetch(name, pack, want):
    f = f'{TMP}/{name}'
    if not os.path.exists(f):
        r = json.loads(subprocess.run(['curl', '-sSfL', '--retry', '3', API + pack], capture_output=True, check=True).stdout)['result']['resources']; url = next(q['url'] for q in r if want(q))
        for i in range(8): # the city's server often cuts such a long answer: go on from where it stopped
            if subprocess.run(['curl', '-sSfL', '--http1.1', '-m', '600', '-C', '-', '-o', f + '~', url]).returncode == 0: break
            time.sleep(5 * i)
        else: raise RuntimeError('no full answer: ' + url)
        os.rename(f + '~', f)
    return json.load(open(f))

# ---------------- the streets ----------------
AB = dict(st='street', ave='avenue', av='avenue', rd='road', dr='drive', cres='crescent', crt='court', ct='court', blvd='boulevard', pl='place', ln='lane', lane='lane', ter='terrace', terr='terrace', sq='square', pkwy='parkway', gdns='gardens', gdn='garden', grv='grove', gt='gate', cir='circle', crcl='circle', hts='heights', trl='trail', pk='park', w='west', e='east', n='north', s='south', hwy='highway', xrd='crossroad', mews='mews', grn='green', hill='hill', lwn='lawn', ptwy='pathway', wds='woods', rdwy='roadway', cl='close', ramp='ramp', esplanade='esplanade')
def key(s, tcl=False):
    s = re.sub(r"\((?:to|ny|sc|et|yk|ey|toronto|north york|scarborough|etobicoke|york|east york)\)", '', s.lower().replace('\u2019', "'")); s = re.sub(r"[.']", '', s); s = re.sub(r'[^a-z0-9& -]', ' ', s).replace('-', ' ')
    w = s.split()
    if tcl and len(w) > 1: # only the kind of street and the direction at the end are shortened there
        for i in range(max(1, len(w) - 2), len(w)): w[i] = AB.get(w[i], w[i])
    w = ['saint' if q == 'st' else q for q in w]; return ' '.join(w)
class Seg: __slots__ = ('p', 'a', 'b', 'n', 'len', 'cum', 'cls')
SEG, BY = [], C.defaultdict(list)
def streets(g):
    for f in g['features']:
        p = f['properties']; c = p['FEATURE_CODE_DESC']
        if c not in ('Local', 'Collector', 'Major Arterial', 'Minor Arterial', 'Laneway', 'Pending', 'Access Road', 'Other', 'Busway') or not p['LINEAR_NAME_FULL_LEGAL'] or p['LINEAR_NAME_FULL_LEGAL'] == 'None': continue
        for l in f['geometry']['coordinates'] if f['geometry']['type'] == 'MultiLineString' else [f['geometry']['coordinates']]:
            s = Seg(); s.p = [((x - X0) * KX, (y - Y0) * KY) for x, y in l]; s.a, s.b = p['FROM_INTERSECTION_ID'], p['TO_INTERSECTION_ID']; s.n = p['LINEAR_NAME_FULL_LEGAL']; s.cls = c; s.cum = [0.]
            for u, v in zip(s.p, s.p[1:]): s.cum.append(s.cum[-1] + math.dist(u, v))
            s.len = s.cum[-1]
            if s.len < .5: continue
            i = len(SEG); SEG.append(s)
            for k in {key(p['LINEAR_NAME_FULL_LEGAL']), key(p['LINEAR_NAME_FULL'], True)}: BY[k].append(i)
def at(s, m): # the point m metres along a piece
    m = max(0, min(s.len, m)); i = 1
    while i < len(s.cum) - 1 and s.cum[i] < m: i += 1
    t = (m - s.cum[i - 1]) / ((s.cum[i] - s.cum[i - 1]) or 1); a, b = s.p[i - 1], s.p[i]; return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
class Street: # one name, as a graph; parts that don't touch are separate places with the same name
    def __init__(o, k):
        o.seg = BY[k]; o.adj = C.defaultdict(list); o.xy = {}
        for i in o.seg: s = SEG[i]; o.adj[s.a].append((i, s.b)); o.adj[s.b].append((i, s.a)); o.xy[s.a] = s.p[0]; o.xy[s.b] = s.p[-1]
        o.comp = {}
        for n in o.adj:
            if n in o.comp: continue
            c = len(set(o.comp.values())); q = [n]; o.comp[n] = c
            while q:
                for _, m in o.adj[q.pop()]:
                    if m not in o.comp: o.comp[m] = c; q.append(m)
SC = {}
def street(name):
    for k in dict.fromkeys((key(name), key(name, True))):
        if k in BY:
            if k not in SC: SC[k] = Street(k)
            return SC[k]
# the streets of Toronto lie turned by about 16.7 degrees, and its by-law calls Yonge Street north
R = math.radians(16.7); DIR = dict(north=(-math.sin(R), math.cos(R)), south=(math.sin(R), -math.cos(R)), east=(math.cos(R), math.sin(R)), west=(-math.cos(R), -math.sin(R)))
DIR |= {a + b: ((DIR[a][0] + DIR[b][0]) / 2 ** .5, (DIR[a][1] + DIR[b][1]) / 2 ** .5) for a in ('north', 'south') for b in ('east', 'west')}
NUM = r'(\d+(?:\.\d+)?)'; PT = rf"(?:a )?point (?:approximately )?{NUM} ?(metres|metre|meters|m|kilometres|feet)\.? (?:further )?(north|south|east|west|northeast|northwest|southeast|southwest)(?:erly)?(?: of (.+))?"
class No(Exception): pass
def cross(S, ref, note=''): # the crossings of street S with the street called ref: [node]
    T = [street(ref)]; n = [q for q in S.adj if T[0] and q in T[0].adj]
    if not n and not re.search(r'\b(north|south|east|west|[nsew])$', ref.strip(), re.I): # "Wellington Street" for its west or east part
        T += [street(ref + d) for d in (' West', ' East', ' North', ' South')]; n = list({q for t in T if t for q in S.adj if q in t.adj})
    if not any(T): raise No('street not found')
    if not n: raise No('streets do not meet')
    m = re.search(r'\b(north|south|east|west)\w* (?:intersection|leg|branch|junction)', note)
    if m and len(n) > 1:
        d = DIR[m[1]]; n.sort(key=lambda q: -(S.xy[q][0] * d[0] + S.xy[q][1] * d[1])); return n[:1]
    if m is None and note: raise No('note not read')
    return n
def walk(S, n, d, m): # m metres from node n in direction d: (piece, metres along it), and the direction taken
    best = None
    for i, _ in S.adj[n]:
        s = SEG[i]; q = at(s, min(25, s.len) if s.a == n else s.len - min(25, s.len)); o = S.xy[n]; l = math.dist(q, o) or 1; c = ((q[0] - o[0]) * d[0] + (q[1] - o[1]) * d[1]) / l
        if best is None or c > best[0]: best = (c, i)
    if best is None or best[0] < .5: raise No('no street in that direction')
    i, left, cur = best[1], m, n
    while True:
        s = SEG[i]
        if left <= s.len + 3: return i, (left if s.a == cur else s.len - left), cur
        left -= s.len; nxt = s.b if s.a == cur else s.a; h = at(s, s.len - min(15, s.len) if s.a == cur else min(15, s.len)); o = S.xy[nxt]; v = (o[0] - h[0], o[1] - h[1]); b = None
        for j, _ in S.adj[nxt]: # straight on
            if j == i: continue
            t = SEG[j]; q = at(t, min(15, t.len) if t.a == nxt else t.len - min(15, t.len)); w = (q[0] - o[0], q[1] - o[1]); c = (v[0] * w[0] + v[1] * w[1]) / ((math.hypot(*v) * math.hypot(*w)) or 1)
            if b is None or c > b[0]: b = (c, j)
        if b is None or b[0] < .3:
            if left < 12: return i, (s.len if s.a == cur else 0), cur
            raise No('street too short')
        i, cur = b[1], nxt
UNIT = lambda v, u: float(v) * (1000 if u.startswith('kilo') else .3048 if u == 'feet' else 1)
def place(S, t, first=None): # every reading of one end: [(piece, metres along)]
    t = re.sub(r'\s+', ' ', t.strip(' .,')); m = re.fullmatch(PT.replace('of (.+)', r'(?:of|from) (.+)'), t, re.I)
    note = ' '.join(re.findall(r'\(([^)]*)\)', t)).lower(); note = re.sub(r'^(to|ny|sc|et|yk|ey)$', '', note)
    if m:
        d, k = DIR[m[3].lower()], UNIT(m[1], m[2].lower()); ref = m[4]
        if not ref: raise No('further')
        ref = re.sub(r'^the (?:north|south|east|west)\w* (?:side|limit|curb|kerb|limits|curb line)s? of ', '', ref, flags=re.I)
        e = re.fullmatch(r'the (north|south|east|west)\w* end of (.+)', ref, re.I)
        if e: raise No('from an end')
        return [walk(S, n, d, k)[:2] for n in cross(S, re.sub(r'\([^)]*\)', '', ref), note)]
    e = re.fullmatch(r'(?:the )?(north|south|east|west|northeast|northwest|southeast|southwest)\w* (?:end|limit|terminus|dead end) of (?:the )?(.+)', t, re.I)
    if e:
        if e[2].lower() not in ('street', 'road', 'highway') and street(re.sub(r'\([^)]*\)', '', e[2])) is not S: raise No('end of another street')
        d = DIR[e[1].lower()]; out = []
        for c in set(S.comp.values()):
            N = [n for n in S.comp if S.comp[n] == c]; b = max(N, key=lambda n: S.xy[n][0] * d[0] + S.xy[n][1] * d[1])
            if len(S.adj[b]) != 1: continue
            i = S.adj[b][0][0]; out.append((i, 0 if SEG[i].a == b else SEG[i].len))
        if not out: raise No('no end there')
        return out
    t = re.sub(r'^the (?:north|south|east|west)\w* (?:side|limit|curb|kerb)s? of ', '', t, flags=re.I); out = []
    for n in cross(S, re.sub(r'\([^)]*\)', '', t), note): i = S.adj[n][0][0]; out.append((i, 0 if SEG[i].a == n else SEG[i].len))
    return out
def path(S, A, B): # the way along the street between two places: [(piece, from, to)] with from < to or > as walked
    (i, a), (j, b) = A, B
    if i == j: return abs(a - b), [(i, a, b)]
    s, best, done = SEG[i], {}, set(); q = [(a, s.a, ((i, a, 0.),)), (s.len - a, s.b, ((i, a, s.len),))]; heapq.heapify(q); t = SEG[j]; res = None
    while q:
        d, n, w = heapq.heappop(q)
        if n in done or d > 12000: continue
        done.add(n)
        for e, r in ((t.a, b), (t.b, t.len - b)):
            if n == e and (res is None or d + r < res[0]): res = (d + r, [*w, (j, 0. if e == t.a else t.len, b)])
        if res and d > res[0]: break
        for k, m in S.adj[n]:
            if k in (i, j) or m in done: continue
            u = SEG[k]; heapq.heappush(q, (d + u.len, m, (*w, (k, 0. if u.a == n else u.len, u.len if u.a == n else 0.))))
    if not res: raise No('ends not connected')
    return res
def line(name, text): # the pieces of street a by-law line speaks of
    S = street(name)
    if not S: raise No('street not found')
    t = re.sub(r'\s+', ' ', text.replace('\u2019', "'")).strip(' .'); t = re.sub(r'^between ', '', t, flags=re.I); t = re.sub(r'^from ', '', t, flags=re.I)
    if re.fullmatch(r'(?:the )?entire length|full length|entire', t, re.I):
        if len(set(S.comp.values())) > 1: raise No('two streets of that name')
        return [(i, 0., SEG[i].len) for i in S.seg]
    cuts = [m for m in re.finditer(r' and (?!Avenue\b|Road\b|Street\b)| to ', t)]; got, err = [], None
    for m in cuts:
        a, b = t[:m.start()].strip(' ,'), t[m.end():].strip(' ,')
        try:
            f = re.fullmatch(rf'(?:a )?(?:point )?{NUM} ?(metres|metre|meters|m|kilometres|feet)\.? (?:further )?(north|south|east|west|northeast|northwest|southeast|southwest)(?:erly)?(?: thereof| therefrom)?(?: thereof)?|(?:a )?point {NUM} ?(metres|metre|meters|m) further', b, re.I); A = place(S, a); c = []
            if f: # "... and a point 24 metres further east"
                p = re.fullmatch(PT, re.sub(r'\([^)]*\)', '', a).strip(), re.I); k = UNIT(f[1] or f[4], (f[2] or f[5]).lower()); dn = (f[3] or (p and p[3]) or '').lower()
                if not dn: raise No('no direction')
                for q in A: c.append(on(S, q, DIR[dn], k))
            else:
                for q in A:
                    for r in place(S, b):
                        if S.comp[SEG[q[0]].a] == S.comp[SEG[r[0]].a]: c.append(path(S, q, r))
            c = [q for q in c if q[0] > 1.5]
            if not c: raise No('ends not connected')
            c.sort(key=lambda q: q[0])
            if len(c) > 1 and c[-1][0] - c[0][0] > 25 or len(c) > 1 and math.dist(at(SEG[c[0][1][0][0]], c[0][1][0][1]), at(SEG[c[-1][1][0][0]], c[-1][1][0][1])) > 60: raise No('more than one such place')
            got.append(c[0][1])
        except No as e: err = err or e
    if len(got) == 1: return got[0]
    raise err if err and not got else No('text not read')
def on(S, q, d, m): # from a place, m metres further in direction d
    i, a = q; s = SEG[i]; u, v = at(s, a - min(10, a)), at(s, a + min(10, s.len - a)); l = math.dist(u, v) or 1; c = ((v[0] - u[0]) * d[0] + (v[1] - u[1]) * d[1]) / l
    if a > .5 and a < s.len - .5:
        if abs(c) < .4: raise No('no street in that direction')
        f = c > 0; room = s.len - a if f else a
        if m <= room: return m, [(i, a, a + m if f else a - m)]
        n = s.b if f else s.a; j, b, _ = straight(S, i, n, m - room); return path(S, q, (j, b))
    n = s.a if a <= .5 else s.b; j, b, _ = walk(S, n, d, m); return path(S, (i, a), (j, b))
def straight(S, i, n, m):
    o = S.xy[n]; s = SEG[i]; h = at(s, s.len - min(15, s.len) if s.b == n else min(15, s.len)); l = math.dist(o, h) or 1; return walk(S, n, ((o[0] - h[0]) / l, (o[1] - h[1]) / l), m)

# ---------------- which side ----------------
def sides(w, name): # [+1 = left of the piece as drawn, -1 = right] for each piece of the way
    name = name.lower().strip(); 
    if name in ('both', 'both sides', 'all'): return [(1, -1)] * len(w)
    ds = re.findall('northeast|northwest|southeast|southwest|north|south|east|west', name)
    if not ds or re.search(r'cul|circle|island|median|cent', name): raise No('side not read')
    if {'north', 'south'} <= set(ds) or {'east', 'west'} <= set(ds):
        if len(ds) == 2: return [(1, -1)] * len(w)
        raise No('side not read')
    score = [] # the way is walked: is the named side on the left hand?
    for i, a, b in w:
        s = SEG[i]; n = max(1, int(abs(b - a) / 20)); 
        for k in range(n):
            u, v = at(s, a + (b - a) * k / n), at(s, a + (b - a) * (k + 1) / n); l = math.dist(u, v)
            if l > .1: score.append((max((-(v[1] - u[1]) * DIR[d][0] + (v[0] - u[0]) * DIR[d][1]) / l for d in ds), max(((v[1] - u[1]) * DIR[d][0] - (v[0] - u[0]) * DIR[d][1]) / l for d in ds), l))
    t = sum(q[2] for q in score) or 1; L, Rr = sum(q[0] * q[2] for q in score) / t, sum(q[1] * q[2] for q in score) / t
    if max(L, Rr) < .5 or abs(L - Rr) < .5: raise No('side not clear')
    h = 1 if L > Rr else -1; return [((h if b > a else -h),) for i, a, b in w]

def main():
    streets(fetch('tcl.geojson', 'toronto-centreline-tcl', lambda q: q['name'].endswith('4326.geojson'))); print(len(SEG), 'pieces of street')
    comp = TMP + '/c.json'
    if os.path.exists(comp): L = json.load(open(comp))
    else:
        L = []
        for r in fetch('b.json', 'traffic-and-parking-by-law-schedules', lambda q: q['format'] == 'JSON')['value']:
            d, s = {}, None
            for k, v in r['byLawDetailFields'].items():
                if v not in (None, '') and (m := re.match(r'templateID_950_(\w+?)_(.*)', k)): s = m[1]; d[m[2]] = v
            L.append((s, d, {'latestRegulationActionByStatus': r.get('latestRegulationActionByStatus')}))
    K = {'13': 'P', '14': 'A', '16': 'P', '15': 'L'}; why, cut, n = C.Counter(), C.defaultdict(list), C.Counter(); bad = open(TMP + '/left.txt', 'w'); track = []; doubt = set()
    for s, d, o in L:
        if s not in K or o.get('latestRegulationActionByStatus') == 'Repealed': continue
        k = K[s]; n['all'] += 1; tt = d.get('Prohibited_Times_and_or_Days') or d.get('Times_and_or_Days') or ''; w = when(tt) if tt else None
        if w == []: n['over'] += 1; continue
        lim = 0
        if k == 'L':
            lim = most(d.get('Maximum_Period_Permitted'))
            if lim is None or w is None: why[k, 'limit or hours not read'] += 1; n['left'] += 1; continue
        rs = [('N', 0, ((0, 1440),), 127, 101, 1231)] if w is None else [(k, lim, h, dd, *q) for h, dd, q in w]
        try: way = line(d['Highway'], d['Between']); sd = sides(way, d.get('Side') or '')
        except (No, KeyError) as e:
            if k != 'L' and d.get('Highway'): doubt.add(key(d['Highway']))
            why[k, str(e)] += 1; n['left'] += 1; bad.write(f"{k} | {e} | {d.get('Highway')} | {d.get('Between')} | {d.get('Side')}\n"); continue
        n['ok'] += 1; track.append((d, way, sd, k))
        for (i, a, b), hs in zip(way, sd):
            for h in hs: cut[i, h].append((min(a, b), max(a, b), rs))
    print(dict(n)); print(*why.most_common(24), sep='\n'); assert n['ok'] > 15000, 'too few lines placed'; return cut, track, doubt
HALF = {'Local': 4, 'Laneway': 2.5, 'Collector': 5.5, 'Minor Arterial': 7, 'Major Arterial': 9}
def kerb(s, a, b, h): # the line of the kerb: the middle of the street moved to its side
    m = [a] + [c for c in s.cum if a < c < b] + [b]; P = [at(s, q) for q in m]; w = HALF.get(s.cls, 4) * h; out = []
    for i, p in enumerate(P):
        u, v = P[max(0, i - 1)], P[min(len(P) - 1, i + 1)]; l = math.dist(u, v) or 1; out.append((p[0] - (v[1] - u[1]) / l * w, p[1] + (v[0] - u[0]) / l * w))
    keep = [out[0]] # bends below half a metre are not kept
    for i in range(1, len(out) - 1):
        u, p, v = keep[-1], out[i], out[i + 1]; l = math.dist(u, v) or 1
        if abs((v[0] - u[0]) * (p[1] - u[1]) - (v[1] - u[1]) * (p[0] - u[0])) / l > .5: keep.append(p)
    return keep + [out[-1]]
YEAR = (101, 1231); PERMIT = ('N', 0, ((0, 420),), 127, *YEAR); THREE = ('L', 180, ((0, 1440),), 127, *YEAR) # permit streets are not in this list; 950-400 D(5): three hours at most anywhere
def pack(cut, doubt):
    names, rules, NM, RL, K, n = [], [], {}, {}, [], C.Counter()
    def idx(v, l, m):
        if v not in m: m[v] = len(l); l.append(v)
        return m[v]
    for (i, h), L in cut.items():
        s = SEG[i]; B = sorted({0., *(q for l in L for q in l[:2])}); c = [B[0]]
        for b in B[1:]:
            if b - c[-1] >= 2: c.append(b)
        for a, b in zip(c, c[1:]):
            m = (a + b) / 2; R = {r for x, y, rs in L if x <= m <= y for r in rs}
            if not R or b - a < 4: continue
            if key(s.n) in doubt and any(r[0] == 'L' for r in R): R = {r for r in R if r[0] != 'L'}; n['limit not shown, a ban on that street was not placed'] += 1
            if not R: continue
            if any(r[0] == 'L' for r in R): R |= {PERMIT} if any(r[0] == 'L' and r[1] <= 180 and r[2:6] == THREE[2:6] for r in R) else {THREE, PERMIT}; n['with a limit'] += 1
            anyt = [r for r in R if r[2] == ((0, 1440),) and r[3] == 127 and r[4:] == YEAR]
            if any(r[0] == 'A' for r in anyt): R = {r for r in R if r[0] == 'A'}
            elif any(r[0] == 'P' for r in anyt): R = {r for r in R if r[0] in 'AP'}
            p = [(round((x / KX + X0) * 1e5), round((y / KY + Y0) * 1e5)) for x, y in kerb(s, a, b, h)]; q = [p[0]] + [w for v, w in zip(p, p[1:]) if w != v]
            if len(q) < 2: continue
            f = [*q[0]]; [f.extend((w[0] - v[0], w[1] - v[1])) for v, w in zip(q, q[1:])]
            K.append([idx(s.n, names, NM), sorted(idx(r, rules, RL) for r in R), *f]); n['kerbs'] += 1
    K.sort(key=lambda k: (k[3], k[2])); day = time.strftime('%Y-%m-%d')
    j = dict(v=1, made=day, part=1, cities=[dict(id='tor', name='City of Toronto', web='https://open.toronto.ca/dataset/traffic-and-parking-by-law-schedules/', date=day, box=[-79.65, 43.57, -79.1, 43.86])], names=names, rules=[[r[0], r[1], [x for v in r[2] for x in v], *r[3:6], ''] for r in rules], kerbs=K, paid=[])
    z = gzip.compress(json.dumps(j, ensure_ascii=False, separators=(',', ':')).encode(), 9, mtime=0); open(f'{OUT}/park-tor.pack', 'wb').write(z); print(round(len(z) / 1e3), 'kB', len(rules), 'rules', dict(n))
if __name__ == '__main__': cut, track, doubt = main(); pack(cut, doubt)
