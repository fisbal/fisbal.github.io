"""Builds gps-os/world/park-cities.pack: paid street parking, city lots, prices and time limits of the cities outside Montréal that publish them openly.
  Vancouver  opendata.vancouver.ca, parking-meters (OGL Vancouver)      Calgary  data.calgary.ca, 45az-7kh9 and ggxk-g2u3 (OGL Calgary)
  Winnipeg   data.winnipeg.ca, rmsh-97k4 (OGL Canada)                   Ottawa   maps.ottawa.ca, Parking 0, 2 and 4 (Open Data Licence Ottawa)
  Edmonton   data.edmonton.ca, 5n7q-vvzu, also the free spaces now      Sherbrooke, Rimouski  donneesquebec.ca (CC BY 4.0)
Street names of Vancouver: Overture Maps / OpenStreetMap (ODbL). Needs: pip install pyarrow shapely numpy. About 1 minute.
  python3 factory/gps-parking/cities.py 2026-12-16.0 /tmp/park [out folder]
Same file as montreal.py makes (rules, names, paid), with a price in a rule where it changes with the hour (8th value, cents an hour), and lots as places.py
makes them. Rule kind N = the city does not say what counts at these hours: the app then says so and never calls it free. These lists hold paid parking, not
every sign, so the night (1:00 to 6:00) is always N, and so are the rush hours that a price leaves open.
A city that does not answer, or gives too little, keeps its part of the week before: see OLD."""
import collections as C, gzip, html, json, os, re, subprocess, sys, time
import numpy as np, shapely
REL, TMP = sys.argv[1], sys.argv[2]; HERE = os.path.dirname(os.path.abspath(__file__)); OUT = sys.argv[3] if len(sys.argv) > 3 else HERE + '/../../gps-os/world'; os.makedirs(TMP, exist_ok=True)
DAY, WEEK, SAT, SUN, ALL, YEAR = ((0, 1440),), 31, 32, 64, 127, (101, 1231)
NIGHT = ('N', 0, ((60, 360),), ALL, YEAR, '')
def get(name, url):
    f = f'{TMP}/{name}.json'
    if not os.path.exists(f): subprocess.run(['curl', '-sSfL', '--retry', '3', '-m', '90', '-o', f + '~', url], check=True); os.rename(f + '~', f)
    return json.load(open(f))
def ds(name, res): return get(name, f'https://www.donneesquebec.ca/recherche/api/3/action/datastore_search?resource_id={res}&limit=30000')['result']['records']
def clk(s): # "7:00am", "3:30 PM", "15:30", "Noon", "9:00am" → minutes
    m = re.match(r'\s*(\d+)(?::(\d\d))?\s*([ap])?', s, re.I)
    if not m: return {'noon': 720, 'midnight': 1440}[s.strip().lower()]
    h = int(m[1]) % 12 + 12 * (m[3].lower() == 'p') if m[3] else int(m[1]); return h * 60 + int(m[2] or 0)
def span(s): a, b = re.split(r'\s+to\s+|\s*-\s*', s.strip()); a, b = clk(a), clk(b); return (a, b or 1440)
def U(cents, lim, a, b, d): return ('U', lim or 0, ((a, b),), d, YEAR, '', cents)
def ban(k, a, b, d): return (k, 0, ((a, b),), d, YEAR, '')
def mid(g): p = shapely.from_geojson(json.dumps(g)); return shapely.get_coordinates(shapely.line_interpolate_point(max(shapely.get_parts(p), key=shapely.length), .5, normalized=True) if 'Line' in g['type'] else shapely.point_on_surface(p))[0]
paid, lots = [], [] # (city, name, x, y, spaces, rules, most, kind) and (city, x, y, kind, fee, spaces, name, most time)

# ---------------- Vancouver: every meter, with prices for the day and the evening ----------------
def vancouver():
    import pyarrow.dataset as pds, pyarrow.fs as fs; F = pds.field; R = get('van', 'https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/parking-meters/exports/json')
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'), tls_ca_file_path=os.environ.get('SSL_CERT_FILE', ''))
    t = pds.dataset(f'overturemaps-us-west-2/release/{REL}/theme=transportation/type=segment/', filesystem=s3, format='parquet').to_table(filter=(F('bbox', 'xmin') < -123.02) & (F('bbox', 'xmax') > -123.23) & (F('bbox', 'ymin') < 49.32) & (F('bbox', 'ymax') > 49.19) & F('class').isin(['trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street']), columns=['names', 'geometry']).to_pylist()
    t = [(r['names']['primary'], shapely.from_wkb(r['geometry'])) for r in t if (r['names'] or {}).get('primary')]; flat = lambda g: shapely.transform(g, lambda c: c * [72600, 111200]); T = shapely.STRtree([flat(g) for _, g in t])
    lim = lambda s: None if s is None else 0 if s == 'No Time Limit' else int(re.match(r'\d+', s)[0]) * (60 if 'Hr' in s else 1); why, G = C.Counter(), C.defaultdict(list)
    for r in R:
        L = [lim(r[k]) for k in ('time_limit_9am_6pm', 'time_limit_6pm_10pm', 'time_limit_weekend_9am_6pm', 'time_limit_weekend_6pm_10pm')]; c = [round(float(r[k].strip('$')) * 100) if r[k] else None for k in ('rate_9am_6pm', 'rate_6pm_10pm')]
        k = 'not in service' if r['service_status'] != 'In Service' else 'other vehicles' if r['vehicle_type'] not in ('Any Vehicle', 'Electric Vehicle') else 'no price or limit' if None in L + c else 'exception' if r['time_limit_override'] == 'Yes' or r['prohibition_override'] == 'Yes' else 'ok'; why[k] += 1
        if k != 'ok': continue
        rs = [NIGHT, U(c[0], L[0], 540, 1080, WEEK), U(c[1], L[1], 1080, 1320, WEEK), U(c[0], L[2], 540, 1080, 96), U(c[1], L[3], 1080, 1320, 96)]
        for f in ('am_rush_hours', 'pm_rush_hours'): # the list does not name the days: every day, so never too short
            if r[f]: rs.append(ban('A', *span(r[f]), ALL))
        for i in '12':
            if r[f'prohibition_{i}_zone']:
                d = {'7 Days a Week': 127, 'Mon-Sat': 63, 'Mon-Fri': 31, 'Sat-Sun': 96, 'Tuesdays': 2, 'Wednesdays': 4, 'Thursdays': 8}.get(r[f'prohibition_{i}_days'], 127); a, b = span(r[f'prohibition_{i}_time']) if ' to ' in (r[f'prohibition_{i}_time'] or '') else (0, 1440); rs.append(ban('A' if 'STOPPING' in r[f'prohibition_{i}_zone'] else 'P', a, b, d))
        p = (r['geo_point_2d']['lon'], r['geo_point_2d']['lat']); g = flat(shapely.Point(p)); n = T.query_nearest(g, max_distance=30); name = t[n[0]][0] if len(n) else r['local_area']
        G[name, tuple(sorted(set(rs))), r['vehicle_type'] == 'Electric Vehicle'].append((*p, {'Single': 1, 'Twin': 2, 'Dual': 2}.get(r['meter_head'], 0)))
    print('Vancouver', dict(why)); rows(G, 'van', 72600)
def rows(G, city, kx, reach=45): # neighbours with the same rules are one row
    for (name, rs, ev), g in G.items():
        P = np.array([q[:2] for q in g]) * [kx, 111200]; left = set(range(len(g)))
        while left:
            todo = [left.pop()]; row = todo[:]
            while todo:
                i = todo.pop(); near = [j for j in left if np.hypot(*(P[i] - P[j])) < reach and np.hypot(*(P[row[0]] - P[j])) < 90]; left -= set(near); todo += near; row += near
            m = row[np.argmin(np.hypot(*(P[row] - P[row].mean(0)).T))]; n = [g[i][2] for i in row]; paid.append((city, name, *g[m][:2], 0 if 0 in n else sum(n), rs, 0, 2 if ev else 0))

# ---------------- Calgary: prices by hour, limits, rush hours ----------------
D = dict(MON=0, TUE=1, WED=2, THU=3, FRI=4, SAT=5, SUN=6)
def calgary():
    why = C.Counter()
    for r in get('cal', 'https://data.calgary.ca/resource/45az-7kh9.json?$limit=5000'):
        h = r.get('html_zone_rate'); why['all'] += 1
        if r['status'] != 'Active' or r['zone_type'] != 'Parking Zone' or not h or not r.get('permit_zone', '').isdigit() or not r.get('max_time') or r.get('no_parking') or r.get('no_stopping'): why['not for all, or no price'] += 1; continue
        rs, ok, day = [NIGHT], True, C.Counter(); lim = round(float(r['max_time']))
        x = [re.sub(r'<[^>]+>', '', html.unescape(s)).strip() for s in re.split(r'(?:<br\s*/?>\s*)+', h)]; x = [s for s in x if s]; head = None
        for s in x:
            m = re.match(r'(?:(Mon-Fri|Mon-Sat|Mon-Sun)|(Saturday|Sunday)):? (\d.*? to .*)$', s)
            if m: head = ({'Mon-Fri': 31, 'Mon-Sat': 63, 'Mon-Sun': 127, 'Saturday': 32, 'Sunday': 64}[m[1] or m[2]], *span(m[3])); continue
            if head:
                p = re.match(r'\$([\d.]+) per Hour', s); f = re.match(r'Free (\d+) Hours?', s)
                if p: rs.append(U(round(float(p[1]) * 100), lim, head[1], head[2], head[0]))
                elif f: rs.append(('L', int(f[1]) * 60, (head[1:],), head[0], YEAR, ''))
                elif re.match(r'Free', s): pass
                else: ok = False; why[s[:40]] += 1
                day[head[0]] += 1; head = None
            elif not re.match(r'Sunday/Holidays|Free|See (Street )?Signs|No Parking at this time', s): ok = False; why[s[:40]] += 1
        t = r.get('parking_restrict_time') or 'none'
        if t != 'none':
            for q in t.split(','): rs.append(ban('A', *span(q), WEEK))
        # what can be stood on only at the hours the city enforces, although no price says why
        en = [(span(re.sub(r'(\d\d)(\d\d)-(\d\d)(\d\d)', r'\1:\2-\3:\4', a)), D[b], D[c]) for a, b, c in re.findall(r'(\d{4}-\d{4}) (\w{3})-(\w{3})', r.get('enforceable_time') or '')]
        wk = [e for e, b, c in en if b == 0]
        if t == 'none' and wk and max(b for a, b in wk) < 1000: rs.append(ban('N', 930, 1080, WEEK))
        if not ok or not day: why['not read'] += 1; continue
        why['ok'] += 1; m = re.match(r'(.*?) ,', r['address_desc']); paid.append(('cal', re.sub(r'\bAv\b', 'Ave', m[1] if m else r['address_desc']), *mid(r['the_geom']), int(float(r.get('zone_cap') or 0)), tuple(sorted(set(rs))), 0, 0))
    print('Calgary', dict(why))
    for r in get('caloff', 'https://data.calgary.ca/resource/ggxk-g2u3.json?$limit=2000'): lots.append(('cal', *mid(r['multipolygon']), 'g' if r['parking_type'] == 'PARKADE' else 's', 2, 0, r['address_desc'].split(':')[0].strip() if ':' in r['address_desc'] else r['lot_name'].title() if re.search(r'[A-Z]{4}', r['lot_name']) else r['lot_name'], ''))

# ---------------- Winnipeg: block by block. Saturday two hours are free, Sunday free; not near the two hospitals ----------------
def winnipeg():
    why = C.Counter()
    for r in get('wpg', 'https://data.winnipeg.ca/resource/rmsh-97k4.json?$limit=5000'):
        if not all(r.get(k) for k in ('time_limit', 'hourly_rate', 'payment_time', 'center_point', 'restriction')): why['something missing'] += 1; continue
        lim, c = round(float(r['time_limit'].split()[0]) * 60), round(float(r['hourly_rate']) * 100); a, b = span(r['payment_time']); hos = 'Health' in r.get('business_zone', '')
        rs = [NIGHT, U(c, lim, a, b, WEEK), U(c, lim, 480, 1050, SAT) if hos else ('L', 120, ((480, 1050),), SAT, YEAR, ''), ('N', 0, ((120, 420),), ALL, (1115, 415), '')] # winter night bans on the snow routes
        if 'AM' in r['restriction'] or a > 480: rs.append(ban('A', 420, max(540, a), WEEK))
        if 'PM' in r['restriction'] or b < 1050: rs.append(ban('A', min(930, b), 1050, WEEK))
        why['ok'] += 1; paid.append(('wpg', r['street'], *r['center_point']['coordinates'], int(float(r['total_space'] or 0)), tuple(sorted(rs)), 0, 0))
    print('Winnipeg', dict(why))

# ---------------- Ottawa: the rows of paid spaces, their hours from the pay machine with the same rate number ----------------
def ottawa():
    B = 'https://maps.ottawa.ca/arcgis/rest/services/Parking/MapServer/%d/query?where=1%%3D1&outFields=*&outSR=4326&f=geojson&orderByFields=OBJECTID&resultRecordCount=1000&resultOffset=%d'; why = C.Counter(); num = lambda s: re.sub(r'(PH|DC)+$', '', s)
    M = C.defaultdict(list)
    for f in get('ott0', B % (0, 0))['features']:
        p = f['properties']; m = re.match(r'on ?-?(?:street|screen) *# *(\w+)', re.sub(r'\s+', ' ', p['Details'] or ''), re.I)
        if not m or p['STATUS'] == 'c': continue
        w = []; d = p['RATE_DESC']
        for q in re.finditer(r'(Monday|Saturday) / \w+(?: to / à (Friday|Saturday|Sunday) / \w+)? *\(([^)]*)\)', d): w.append(({('Monday', 'Friday'): 31, ('Monday', 'Saturday'): 63, ('Monday', 'Sunday'): 127, ('Saturday', None): 32}[q[1], q[2]], [span(x) for x in re.split(r'\s*[+,]\s*', q[3].strip())]))
        if w: M[num(m[1])].append((np.array(f['geometry']['coordinates'][:2]), w))
    L, o = [], 0
    while True:
        q = get(f'ott2.{o}', B % (2, o))['features']; L += q; o += len(q)
        if len(q) < 1000: break
    for f in L:
        p = f['properties']; k = num(p['RATE_STRUCTURE'] or '')
        if p['IN_USE'] != 'a' or not M.get(k) or not p['HOURLY_RATE'] or not p['MAX_STAY'] or p['SIDE'] == 'OFF': why['no hours or not in use'] += 1; continue
        m = mid(f['geometry']); w = min(M[k], key=lambda x: np.hypot(*((x[0] - m) * [78200, 111200])))[1]; c, lim = round(float(p['HOURLY_RATE']) * 100), round(float(p['MAX_STAY'].split()[0]) * 60); rs = [NIGHT]
        for d, ws in w:
            for a, b in ws: rs.append(U(c, lim, a, b, d))
            if d & 1: # rush hours that the price leaves open
                if ws[0][0] > 510: rs.append(ban('N', 420, ws[0][0], WEEK))
                for x, y in zip(ws, ws[1:]): rs.append(ban('N', x[1], y[0], WEEK))
                if ws[-1][1] < 1050: rs.append(ban('N', ws[-1][1], 1080, WEEK))
        n = p['ROAD'].title().replace('Oconnor', "O'Connor"); why['ok'] += 1; paid.append(('ott', n, *m, int(p['PARKING_SUPPLY'] or 0), tuple(sorted(set(rs))), 0, 0))
    print('Ottawa', len(L), dict(why))
    for f in get('ott4', B % (4, 0))['features']: p = f['properties']; lots.append(('ott', *f['geometry']['coordinates'][:2], 'g' if p['TYPE'] == 'Enclosed' else 's', 2, int(p['SPACES'] or 0), p['ADDRESS'].strip(' .'), ''))

def edmonton():
    for r in get('edm', 'https://data.edmonton.ca/resource/5n7q-vvzu.json'): lots.append(('edm', *r['point']['coordinates'], 'g', 2, int(r['total_spaces']), r['location_name'], ''))
def sherbrooke():
    G = C.defaultdict(list)
    for r in ds('she', '518f1bc8-93f6-42ae-aaef-166c4e23d945'):
        k = 1 if r['TYPE'] == '15 min gratuit' else 2 if r['TYPE'].startswith('Journalier') else 0
        if k: G[r['NOM'], {'Sur rue': 't', 'En parc surface': 's'}.get(r['EMPLACEMENT'], 'g'), k].append((float(r['X']), float(r['Y'])))
    for (n, kind, k), g in G.items():
        P = np.array(g) * [78200, 111200]; left = set(range(len(g)))
        while left:
            s = min(left); near = {j for j in left if kind != 't' or np.hypot(*(P[s] - P[j])) < 60}; left -= near; q = np.array([g[j] for j in near]).mean(0); lots.append(('she', *q, kind, k, len(near), n[0].upper() + n[1:], '15 min' if k == 1 else ''))
def rimouski():
    Z = 'https://www.donneesquebec.ca/recherche/dataset/'; M = [(shapely.Point(f['geometry']['coordinates'][:2]), int(f['properties']['DUREE'] or 0)) for f in get('rimp', Z + 'b1eb4ca7-ad53-46a7-bb64-1f98339d3f8a/resource/ecd95f5c-8c4d-4d04-bdfc-33f78ed74dbb/download/parcometre.json')['features']]; T = shapely.STRtree([p for p, _ in M])
    G = C.defaultdict(list)
    for f in get('riml', Z + 'dce92992-e313-4457-aaad-c5109d89e67a/resource/a4717dcb-0bdd-4260-986c-68cedeb10e40/download/stationnement.json')['features']:
        p, g = f['properties'], shapely.from_geojson(json.dumps(f['geometry'])); t = p['TYPE'] or ''
        if t in ('Vignette', 'Usage municipale', ''): continue # permits, the city's own cars
        d = {M[i][1] for i in T.query(g.buffer(.00003), predicate='intersects')} - {0}; k = 1 if 'ratuit' in t else 2 if re.search('Horodateur|Parcom', t) else 0
        most = f'{m[0]} min' if (m := re.match(r'\d+', t)) else f'{min(d)} min' if d and k == 2 else ''; n = str(p['NB_TOTAL']); G[p['NOM'] or '', k, most].append((*mid(f['geometry']), int(n) if n.isdigit() else 0))
    for (n, k, most), g in G.items(): # one street or lot is drawn in many small pieces: one entry per 80 m
        P = np.array([q[:2] for q in g]) * [73900, 111200]; left = set(range(len(g)))
        while left:
            s = max(left, key=lambda i: (g[i][2], -i)); near = sorted(j for j in left if np.hypot(*(P[s] - P[j])) < 80); left -= set(near); street = bool(re.match(r'(\d+e )?(rue|avenue|boul)', n, re.I)) or not n
            lots.append(('rim', *g[s][:2], 't' if street else 's', k, sum(g[j][2] for j in near), n, most))

CITY = dict(van=(vancouver, 'City of Vancouver', 'https://opendata.vancouver.ca/explore/dataset/parking-meters/', 1200), cal=(calgary, 'City of Calgary', 'https://data.calgary.ca/d/45az-7kh9', 700), wpg=(winnipeg, 'City of Winnipeg', 'https://data.winnipeg.ca/d/rmsh-97k4', 600),
            ott=(ottawa, 'City of Ottawa', 'https://open.ottawa.ca/datasets/paid-parking-spaces', 800), edm=(edmonton, 'City of Edmonton', 'https://data.edmonton.ca/d/5n7q-vvzu', 3), she=(sherbrooke, 'Ville de Sherbrooke', 'https://www.donneesquebec.ca/recherche/dataset/cases-de-stationnement', 20), rim=(rimouski, 'Ville de Rimouski', 'https://www.donneesquebec.ca/recherche/dataset/stationnement-public', 60))
def old(): # what the app has now, to keep the part of a city that fails today
    f = HERE + '/../../gps-os/world/park-cities.pack'; j = None
    try: j = json.loads(subprocess.run(['curl', '-sSfL', '-m', '60', 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/parking/park-cities.pack'], capture_output=True, check=True).stdout and gzip.decompress(subprocess.run(['curl', '-sSfL', '-m', '60', 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/parking/park-cities.pack'], capture_output=True, check=True).stdout))
    except Exception: j = json.loads(gzip.open(f).read()) if os.path.exists(f) else None
    return j
def main():
    today, date, failed = time.strftime('%Y-%m-%d'), {}, []
    for k, (f, name, web, least) in CITY.items():
        a, b = len(paid), len(lots)
        try:
            f(); n = len(paid) - a + len(lots) - b; assert n >= least, f'only {n}'; date[k] = today; print(k, 'rows', len(paid) - a, 'lots', len(lots) - b)
        except Exception as e: del paid[a:], lots[b:]; failed.append(k); print('NOT TAKEN', k, type(e).__name__, str(e)[:200])
    if failed and (O := old()):
        inv = [(r[0], r[1], tuple(zip(r[2][::2], r[2][1::2])), r[3], (r[4], r[5]), r[6], *r[7:]) for r in O['rules']]; y = np.cumsum(O['lots']['y'])
        for i, c in enumerate(O['cities']):
            if c['id'] not in failed: continue
            date[c['id']] = c['date']; q = O['lots']
            for p in O['paid']:
                if p[8] == i: paid.append((c['id'], O['names'][p[0]], p[1] / 1e5, p[2] / 1e5, p[3], tuple(inv[r] for r in p[5]), p[6], p[7]))
            for n in range(len(q['x'])):
                if q['s'][n] == i: lots.append((c['id'], q['x'][n] / 1e5, y[n] / 1e5, q['k'][n], int(q['f'][n]), q['c'][n], q['n'][n], (q['i'].get(str(n)) or [''])[0]))
    keep = [k for k in CITY if k in date]; assert len(keep) >= 5, 'too many cities missing'
    names, rules, NM, RL = [], [], {}, {}
    def idx(v, l, m):
        if v not in m: m[v] = len(l); l.append(v)
        return m[v]
    pd = [[idx(n, names, NM), round(x * 1e5), round(y * 1e5), c, 0, [idx(r, rules, RL) for r in rs], most, kind, keep.index(k)] for k, n, x, y, c, rs, most, kind in paid]
    lots.sort(key=lambda l: l[2]); Y = [round(l[2] * 1e5) for l in lots]; box = []
    for k in keep: P = np.array([(q[2], q[3]) for q in paid if q[0] == k] + [(q[1], q[2]) for q in lots if q[0] == k]); box.append([round(float(v), 3) for v in (*(P.min(0) - .02), *(P.max(0) + .02))])
    pack = dict(v=1, made=today, cities=[dict(id=k, name=CITY[k][1], web=CITY[k][2], date=date[k], box=b) for k, b in zip(keep, box)], names=names, rules=[[r[0], r[1], [x for h in r[2] for x in h], r[3], *r[4], r[5], *r[6:]] for r in rules], kerbs=[], paid=pd,
        lots=dict(x=[round(l[1] * 1e5) for l in lots], y=np.diff([0] + Y).tolist(), k=''.join(l[3] for l in lots), f=''.join(str(l[4]) for l in lots), a='0' * len(lots), c=[l[5] for l in lots], n=[l[6] for l in lots], i={i: [l[7]] for i, l in enumerate(lots) if l[7]}, s=[keep.index(l[0]) for l in lots]))
    z = gzip.compress(json.dumps(pack, ensure_ascii=False, separators=(',', ':')).encode(), 9, mtime=0); os.makedirs(OUT, exist_ok=True); open(f'{OUT}/park-cities.pack', 'wb').write(z); print(round(len(z) / 1e3), 'kB', len(rules), 'rules', len(pd), 'rows', len(lots), 'lots', box)
if __name__ == '__main__': main()
