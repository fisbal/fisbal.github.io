"""Builds gps-os/world/park-ca.pack: the parking lots, garages and marked street parking of Canada that the public may use, and the places
people look for parking at: hotels and other lodging, airports, train, metro and bus stations, ferries.
Source: Overture Maps (parking and stations = OpenStreetMap, ODbL; lodging = Overture places, CDLA Permissive). Needs: pip install pyarrow shapely numpy.
  python3 factory/gps-parking/places.py 2026-12-16.0 [out folder]
File (gzip JSON), sorted by latitude (y as steps), 1e-5 degrees. lots: k = kind (s lot, g garage, u underground, t street), f = 0 not known, 1 free, 2 paid,
a = 0 anyone, 1 customers, c = spaces, n = name or who runs it, i = {row: [most time, hours, price, hours it is paid, 1 = park and ride]} where someone wrote it down.
hubs: k = h lodging, a airport, t train, m metro, b bus, f ferry; n = name, w = official site (airports and stations)."""
import gzip, json, os, re, sys, time
import numpy as np, pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, shapely
REL = sys.argv[1]; HERE = os.path.dirname(os.path.abspath(__file__)); OUT = sys.argv[2] if len(sys.argv) > 2 else HERE + '/../../gps-os/world'; F = ds.field
S3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'), tls_ca_file_path=os.environ.get('SSL_CERT_FILE', ''))
read = lambda p: ds.dataset(f'overturemaps-us-west-2/release/{REL}/{p}', filesystem=S3, format='parquet')
BOX = (F('bbox', 'xmin') < -52.5) & (F('bbox', 'xmax') > -141.1) & (F('bbox', 'ymin') < 70) & (F('bbox', 'ymax') > 41.6)
cut = lambda s, n: re.sub(r'\s+', ' ', s or '').strip()[:n]

if __name__ == '__main__':
    t0 = time.time()
    a = read('theme=divisions/type=division_area/').to_table(filter=(F('country') == 'CA') & (F('subtype') == 'country') & (F('class') == 'land'), columns=['geometry'])
    land = shapely.STRtree([p for w in a['geometry'].to_pylist() for p in shapely.get_parts(shapely.from_wkb(w).simplify(0.0005))])
    def inside(p): h = np.zeros(len(p), bool); h[land.query(p, predicate='within')[0]] = True; return h
    t = read('theme=base/type=infrastructure/').to_table(filter=BOX & F('class').isin(['parking', 'airport', 'international_airport', 'regional_airport', 'railway_station', 'railway_halt', 'subway_station', 'bus_station', 'ferry_terminal']), columns=['class', 'names', 'source_tags', 'geometry'])
    p = shapely.point_on_surface(shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))); ok = inside(p); xy = shapely.get_coordinates(p); lots, hubs = [], []
    cls, names, tags = t['class'].to_pylist(), t['names'].to_pylist(), t['source_tags'].to_pylist()
    for i in np.flatnonzero(ok):
        g = dict(tags[i] or []); name = cut((names[i] or {}).get('primary'), 60); x, y = (round(v * 1e5) for v in xy[i])
        if cls[i] != 'parking':
            k = {'airport': 'a', 'international_airport': 'a', 'regional_airport': 'a', 'railway_station': 't', 'railway_halt': 't', 'subway_station': 'm', 'bus_station': 'b', 'ferry_terminal': 'f'}[cls[i]]
            if k == 't' and (g.get('station') == 'subway' or g.get('subway') == 'yes'): k = 'm'
            if not name or k == 'a' and not (g.get('iata') and (cls[i] != 'airport' or g.get('website'))) or g.get('usage') == 'tourism' or g.get('disused') == 'yes': continue
            hubs.append((y, x, k, name, cut(g.get('website') or g.get('contact:website'), 90))); continue
        if g.get('access', 'yes') not in ('yes', 'permissive', 'destination', 'customers', 'unknown', 'visitors', 'public') or g.get('parking') in ('carports', 'garage_boxes', 'sheds', 'garage', 'no', 'valet', 'event') or g.get('private') == 'yes': continue
        kind = {'multi-storey': 'g', 'underground': 'u', 'street_side': 't', 'lane': 't', 'layby': 't', 'shoulder': 't', 'on_kerb': 't', 'half_on_kerb': 't'}.get(g.get('parking'), 's')
        fee = g.get('fee', ''); f = 1 if fee == 'no' else 2 if fee in ('yes', 'hourly', 'interval') or g.get('charge') or re.match(r'(Mo|Tu|\d\d:)', fee) else 0
        when = cut(g.get('fee:conditional') or (fee if re.match(r'(Mo|Tu|\d\d:)', fee) else ''), 80)
        cap = int(g['capacity']) if g.get('capacity', '').isdigit() else 0
        more = [cut(g.get('maxstay') if g.get('maxstay') not in ('no', 'unlimited') else '', 24), cut(g.get('opening_hours'), 80), cut(g.get('charge'), 60), when, int(g.get('park_ride', 'no') != 'no')]
        lots.append((y, x, kind, f, int(g.get('access') == 'customers'), cap, name or cut(g.get('operator'), 40), more if any(more) else None))
    for iata, name, town, cc, lat, lng, *_ in json.load(open(HERE + '/../../gps-os/airports.json')): # the app's own list of airports with flights, where OpenStreetMap says less
        if cc == 'CA' and not any(h[2] == 'a' and abs(h[0] - lat * 1e5) < 3500 and abs(h[1] - lng * 1e5) < 5500 for h in hubs): hubs.append((round(lat * 1e5), round(lng * 1e5), 'a', cut(name, 60), ''))
    LODGE = ['hotel', 'motel', 'inn', 'hostel', 'resort', 'beach_resort', 'lodge', 'bed_and_breakfast', 'guest_house', 'lodging']
    t = read('theme=places/type=place/').to_table(filter=BOX & F('taxonomy', 'primary').isin(LODGE) & (F('confidence') > .6), columns=['names', 'taxonomy', 'confidence', 'operating_status', 'geometry']).to_pylist()
    q = shapely.from_wkb([r['geometry'] for r in t]); ok = inside(q); xy = shapely.get_coordinates(q); near, bed = {}, 0
    for i in sorted(np.flatnonzero(ok), key=lambda i: -t[i]['confidence']):
        r = t[i]; name = cut((r['names'] or {}).get('primary'), 60)
        if not name or 'closed' in (r['operating_status'] or '') or r['taxonomy']['primary'] == 'lodging' and r['confidence'] < .8: continue
        cell = (round(xy[i][0] * 400), round(xy[i][1] * 600)); w = set(re.findall(r'\w{4,}', name.lower())) # one hotel told twice
        if any(w & v or not w for a in (-1, 0, 1) for b in (-1, 0, 1) for v in near.get((cell[0] + a, cell[1] + b), [])): continue
        near.setdefault(cell, []).append(w); hubs.append((round(xy[i][1] * 1e5), round(xy[i][0] * 1e5), 'h', name, '')); bed += 1
    # a station drawn twice (its hall and its platforms) is one
    out = []; hubs.sort()
    for h in hubs:
        if h[2] != 'h' and any(o[2] == h[2] and abs(o[0] - h[0]) < 500 and abs(o[1] - h[1]) < 700 and (o[3][:9] == h[3][:9] or h[2] == 'a') for o in out[-400:]): continue
        out.append(h)
    hubs = out; lots.sort(key=lambda l: l[:2]); y = lambda a: np.diff([0] + [r[0] for r in a]).tolist()
    assert len(lots) > 60000 and bed > 5000 and sum(h[2] == 'a' for h in hubs) > 40, (len(lots), bed, sum(h[2] == 'a' for h in hubs))
    pack = dict(v=1, made=time.strftime('%Y-%m-%d'), data=REL[:10],
        lots=dict(x=[l[1] for l in lots], y=y(lots), k=''.join(l[2] for l in lots), f=''.join(str(l[3]) for l in lots), a=''.join(str(l[4]) for l in lots), c=[l[5] for l in lots], n=[l[6] for l in lots], i={i: l[7] for i, l in enumerate(lots) if l[7]}),
        hubs=dict(x=[h[1] for h in hubs], y=y(hubs), k=''.join(h[2] for h in hubs), n=[h[3] for h in hubs], w={i: h[4] for i, h in enumerate(hubs) if h[4]}))
    z = gzip.compress(json.dumps(pack, ensure_ascii=False, separators=(',', ':')).encode(), 9, mtime=0); os.makedirs(OUT, exist_ok=True); open(f'{OUT}/park-ca.pack', 'wb').write(z)
    from collections import Counter
    print(len(lots), Counter(l[2] for l in lots), 'fee', Counter(l[3] for l in lots), 'customers', sum(l[4] for l in lots), Counter(h[2] for h in hubs), round(len(z) / 1e6, 2), 'MB', round(time.time() - t0), 's')
    print([h[3] for h in hubs if h[2] == 'a'][:80])
