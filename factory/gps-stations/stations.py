"""Builds gps-os/world/stations.pack: the railway stations of the world where people board a train (no metro, tram, funicular or museum line).
Source: Overture Maps, base/infrastructure = OpenStreetMap (ODbL). Needs: pip install pyarrow shapely.
  python3 factory/gps-stations/stations.py 2026-12-16.0 [out folder]      (about 2 minutes)
File (gzip JSON), sorted by latitude (y as steps), 1e-5 degrees: x, y, n = name, e = {row: name in Latin letters},
s = 1 when the map says passenger trains stop there (train=yes, or a network or timetable number), 0 when nobody wrote it down,
t = {IATA code: [x, y] of the airport's most central gate}."""
import gzip, json, math, os, re, sys

BAD = {'subway', 'light_rail', 'monorail', 'funicular', 'miniature', 'tram', 'abandoned', 'disused', 'freight', 'construction', 'junction', 'preserved'}
cut = lambda s, n: re.sub(r'\s+', ' ', s or '').strip()[:n]
def doors(gates, airports): # {IATA: [x, y]}: the middle of the gates of each airport of the app's own list, which is where its terminal is, for the drive there
    grid, out = {}, {}
    for x, y in gates: grid.setdefault((math.floor(x * 10), math.floor(y * 10)), []).append((x, y))
    for iata, name, town, cc, lat, lng, *_ in airports:
        k = math.cos(math.radians(lat)); d = lambda a, b: math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111
        near = [g for i in (-1, 0, 1) for j in (-1, 0, 1) for g in grid.get((math.floor(lng * 10) + i, math.floor(lat * 10) + j), []) if d(g, (lng, lat)) < 4.5]
        if len(near) < 2: continue
        m = min(near, key=lambda g: sum(d(g, h) for h in near)); out[iata] = [round(m[0] * 1e5), round(m[1] * 1e5)] # the most central gate, never a point between two terminals
    return out
def build(rows, out, rel, door): # rows: (name, class, lng, lat, tags, other names)
    l = []
    for name, cls, x, y, g, alt in rows:
        kinds = set(re.split(r'\s*;\s*', g.get('station', ''))) - {''}
        if not name or (kinds and kinds <= BAD) or g.get('train') == 'no' or g.get('usage') in ('tourism', 'industrial', 'military', 'freight') or g.get('disused') == 'yes' or g.get('abandoned') == 'yes' or g.get('subway') == 'yes' and g.get('train') != 'yes' or g.get('historic') and g.get('train') != 'yes' or g.get('access') in ('no', 'private'): continue
        sure = int(g.get('train') == 'yes' and bool(g.get('network') or g.get('operator') or g.get('uic_ref') or g.get('ref')) or bool(g.get('network')) or bool(g.get('uic_ref')))
        n = cut(name, 48); e = ''
        if not re.search(r'[A-Za-z\u00c0-\u024f]', n): e = cut(alt.get('en') or g.get('int_name') or '', 48)
        l.append((round(y * 1e5), round(x * 1e5), n, sure, e))
    l.sort(); keep = []
    for r in l: # a station written twice (its hall and its platforms, or one point per company) is one
        twin = next((i for i in range(len(keep) - 1, max(-1, len(keep) - 200), -1) if r[0] - keep[i][0] < 400 and abs(r[1] - keep[i][1]) < 600 and keep[i][2] == r[2]), None)
        if twin is None: keep.append(r)
        elif r[3] > keep[twin][3]: keep[twin] = keep[twin][:3] + (1, keep[twin][4])
    assert len(keep) > 40000, len(keep)
    py, dy = 0, []
    for r in keep: dy.append(r[0] - py); py = r[0]
    z = gzip.compress(json.dumps(dict(v=1, data=rel[:10], x=[r[1] for r in keep], y=dy, n=[r[2] for r in keep], s=''.join(str(r[3]) for r in keep), e={i: r[4] for i, r in enumerate(keep) if r[4]}, t=door), ensure_ascii=False, separators=(',', ':')).encode(), 9, mtime=0)
    os.makedirs(out, exist_ok=True); open(out + '/stations.pack', 'wb').write(z); print(len(keep), 'stations,', sum(r[3] for r in keep), 'sure,', round(len(z) / 1e6, 2), 'MB'); return keep

if __name__ == '__main__':
    import pyarrow.dataset as ds, pyarrow.fs as fs, shapely
    rel, here, F = sys.argv[1], os.path.dirname(os.path.abspath(__file__)), ds.field
    S3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'), tls_ca_file_path=os.environ.get('SSL_CERT_FILE', ''))
    t = ds.dataset(f'overturemaps-us-west-2/release/{rel}/theme=base/type=infrastructure/', filesystem=S3, format='parquet').to_table(filter=F('class').isin(['railway_station', 'railway_halt', 'airport_gate']), columns=['class', 'names', 'source_tags', 'geometry'])
    rows, gates = [], []
    for r in t.to_pylist():
        p = shapely.from_wkb(r['geometry']).representative_point(); m = r['names'] or {}
        if r['class'] == 'airport_gate': gates.append((p.x, p.y)); continue
        rows.append((m.get('primary'), r['class'], p.x, p.y, dict(r['source_tags'] or []), dict(m.get('common') or [])))
    build(rows, sys.argv[2] if len(sys.argv) > 2 else here + '/../../gps-os/world', rel, doors(gates, json.load(open(here + '/../../gps-os/airports.json'))))
