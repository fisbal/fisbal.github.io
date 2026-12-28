"""Downloads the stop signs, traffic lights and the roads under the stop signs of Canada
and Costa Rica (LANDS below) from Overture Maps (free, OpenStreetMap
data, ODbL) into a work folder, for signs.mjs. Needs: pip install pyarrow shapely numpy. About 4 minutes.
  python3 factory/gps-world/signs.py 2026-12-16.0 /tmp/signs && node factory/gps-world/signs.mjs /tmp/signs
Releases: https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/?list-type=2&prefix=release/&delimiter=/"""
import json, multiprocessing as mp, os, sys
import numpy as np, pyarrow as pa, pyarrow.dataset as ds, pyarrow.fs as fs, shapely
REL, OUT = sys.argv[1], sys.argv[2]
ROOT = f'overturemaps-us-west-2/release/{REL}/'
F = ds.field
LANDS = {'CA': (-141.1, 41.6, -52.5, 84), 'CR': (-87.2, 5.4, -82.5, 11.3)} # country: west, south, east, north
def box(w, s, e, n): return (F('bbox', 'xmin') < e) & (F('bbox', 'xmax') > w) & (F('bbox', 'ymin') < n) & (F('bbox', 'ymax') > s)
BOX = box(*LANDS['CA']) # lanes.py is Canada only
ALL = BOX | box(*LANDS['CR'])
NOCAR = ['footway', 'cycleway', 'path', 'pedestrian', 'steps', 'track', 'bridleway', 'sidewalk', 'crosswalk']
RULE = (F('subtype') == 'road') & ~F('class').isin(NOCAR)
ROADS = BOX & RULE # used by lanes.py

def s3():
    return fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=os.environ.get('HTTPS_PROXY'), tls_ca_file_path=os.environ.get('SSL_CERT_FILE', ''))
def read(kind):
    return ds.dataset(ROOT + kind, filesystem=s3(), format='parquet')
def key(c):
    return (np.round((c[:, 0] + 180) * 1e7).astype(np.int64) << 32) | np.round((c[:, 1] + 90) * 1e7).astype(np.int64)

def signs():
    t = read('theme=base/type=infrastructure/').to_table(filter=ALL & F('class').isin(['stop', 'traffic_signals']), columns=['class', 'source_tags', 'geometry'])
    a = read('theme=divisions/type=division_area/').to_table(filter=F('country').isin(list(LANDS)) & (F('subtype') == 'country') & (F('class') == 'land'), columns=['geometry'])
    land = [p for w in a['geometry'].to_pylist() for p in shapely.get_parts(shapely.from_wkb(w).simplify(0.0005))]
    g = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)); ok = shapely.get_type_id(g) == 0
    xy = np.zeros((len(g), 2)); xy[ok] = shapely.get_coordinates(g[ok])
    cell = ((xy[:, 0] + 180) / 360 * 1024).astype(int) * 1024 + ((1 - np.arcsinh(np.tan(np.radians(xy[:, 1]))) / np.pi) / 2 * 1024).astype(int)
    hit = np.zeros(len(g), bool); hit[shapely.STRtree(land).query(shapely.points(xy), predicate='within')[0]] = True
    cells = np.unique(cell[hit & ok]); keep = np.where(ok & np.isin(cell, cells))[0] # whole squares, so also a little of the USA
    cls, tags, out = t['class'].to_pylist(), t['source_tags'].to_pylist(), []
    for i in keep:
        g_ = dict(tags[i] or []); out.append([round(xy[i][0], 7), round(xy[i][1], 7), int(cls[i] == 'stop'), g_.get('direction'), g_.get('stop')])
    json.dump(dict(nodes=out, cells=cells.tolist()), open(f'{OUT}/nodes.json', 'w'))
    print(len(out), 'signs in', len(cells), 'squares', flush=True)

def roads(path): # the roads that have a stop sign on them
    keys = np.sort(key(np.array([n[:2] for n in json.load(open(f'{OUT}/nodes.json'))['nodes'] if n[2]]))); out = []
    for b in ds.dataset(path, filesystem=s3(), format='parquet').to_batches(filter=ALL & RULE, columns=['class', 'access_restrictions', 'geometry'], batch_size=65536):
        if not b.num_rows: continue
        g = shapely.from_wkb(b['geometry'].to_numpy(zero_copy_only=False)); c, i = shapely.get_coordinates(g, return_index=True)
        k = key(c); p = np.searchsorted(keys, k); p[p == len(keys)] = 0; h = np.unique(i[keys[p] == k])
        if not len(h): continue
        for q, kind, rules in zip(h, b['class'].take(pa.array(h)).to_pylist(), b['access_restrictions'].take(pa.array(h)).to_pylist()):
            w = [(r, r.get('when') or {}) for r in rules or []]
            oneway = any(r.get('access_type') == 'denied' and x.get('heading') == 'backward' and not x.get('using') and not x.get('mode') for r, x in w)
            out.append((kind or 'service', oneway, np.round(shapely.get_coordinates(g[q]), 7).tolist()))
    json.dump(out, open(f'{OUT}/segs/{os.path.basename(path)}.json', 'w')); return len(out)

if __name__ == '__main__':
    os.makedirs(f'{OUT}/segs', exist_ok=True); signs()
    with mp.Pool(4) as pool: print(sum(pool.imap_unordered(roads, [x.path for x in read('theme=transportation/type=segment/').get_fragments(filter=ALL & RULE)])), 'roads')
