"""Makes the demo walk of the map test from real map pieces (OpenStreetMap through OpenFreeMap): the shapes as numbers and the ground as a picture."""
import gzip, json, math, sys
import mapbox_vector_tile as mvt
from PIL import Image, ImageDraw, ImageFont
SRC, OUT = sys.argv[1:3]
LINE = json.loads('"' + open(SRC + '/../../java/com/martinb/gpsos/watch/Scenes.java').read().split('LINE = "')[1].split('";')[0] + '"')
Z = 16384
def poly(g):
    i = la = lo = 0; out = []
    while i < len(g):
        d = []
        for _ in 'ab':
            s = v = 0
            while True:
                b = ord(g[i]) - 63; i += 1; v |= (b & 31) << s; s += 5
                if b < 32: break
            d.append(~(v >> 1) if v & 1 else v >> 1)
        la += d[0]; lo += d[1]; out.append((lo / 1e5, la / 1e5))
    return out
mx = lambda lng: (lng + 180) / 360 * Z
my = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * Z
route = [(mx(a), my(b)) for a, b in poly(LINE)]
lat = poly(LINE)[0][1]; M = 40075016.686 * math.cos(math.radians(lat)) / Z  # metres in one tile
# the middle of the picture: 170 m along the way
def along(p, want):
    for a, b in zip(p, p[1:]):
        d = math.dist(a, b) * M
        if d >= want: t = want / d; return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        want -= d
C = along(route, 170)
loc = lambda p: (round((p[0] - C[0]) * M * 10), round((p[1] - C[1]) * M * 10))  # decimetres
WIDE = {'motorway': 12, 'trunk': 11, 'primary': 10, 'secondary': 9, 'tertiary': 8, 'minor': 7, 'service': 4}
roads, houses, green, water, paths = [], [], [], [], []
for f in ('4949_5775', '4950_5774', '4950_5775'):
    x, y = map(int, f.split('_')); b = open(f'{SRC}/{f}', 'rb').read()
    if b[:2] == b'\x1f\x8b': b = gzip.decompress(b)
    t = mvt.decode(b, default_options={'y_coord_down': True})
    for n, l in t.items():
        e = l['extent']
        for q in l['features']:
            g = q['geometry']; k, c = g['type'], g['coordinates']
            ps = {'LineString': lambda: [c], 'MultiLineString': lambda: c, 'Polygon': lambda: c[:1], 'MultiPolygon': lambda: [r[0] for r in c]}.get(k, lambda: [])()
            for p in ps:
                p = [loc((x + u / e, y + v / e)) for u, v in p]
                if all(math.hypot(*w) > 5200 for w in p): continue
                cl = q['properties'].get('class')
                if n == 'transportation' and cl in WIDE: roads.append([WIDE[cl], p])
                elif n == 'transportation' and cl in ('path', 'track'): paths.append(p)
                elif n == 'building': houses.append(p[:-1])
                elif n == 'park' or n == 'landcover' and cl in ('grass', 'wood'): green.append(p[:-1])
                elif n == 'water': water.append(p[:-1])
way = [loc(p) for p in route]
way = [p for p in way if math.hypot(*p) < 9000]
flat = lambda p: [v for w in p for v in w]
open(OUT + '/page/demo.js', 'w').write('// made by tools/testmap.py from OpenStreetMap data; decimetres from the middle\nexport const DEMO = ' + json.dumps({'roads': [[w] + flat(p) for w, p in roads], 'houses': [flat(p) for p in houses], 'green': [flat(p) for p in green], 'way': flat(way)}, separators=(',', ':')) + '\n')
def picture(side, name):
    K = 3; S = side * K; s = .15 * K  # 1.5 px a metre
    im = Image.new('RGB', (S, S), '#0d1426'); d = ImageDraw.Draw(im); P = lambda p: [(S / 2 + a * s, S / 2 + b * s) for a, b in p]
    def line(p, c, w):
        p = P(p); w *= K; d.line(p, c, round(w), 'curve')
        for a, b in (p[0], p[-1]): d.ellipse((a - w / 2, b - w / 2, a + w / 2, b + w / 2), c)
    for p in green: d.polygon(P(p), '#15382a')
    for p in water: d.polygon(P(p), '#0f4a8a')
    for p in houses: d.polygon(P(p), '#22305a'); d.line(P(p + p[:1]), '#3a4c80', K)
    for w, p in roads: line(p, '#5f7fd0', (w + 2.4) * 1.5)
    for w, p in roads: line(p, '#323c56', w * 1.5)
    for c, w in (('#3f1f4c', 24), ('#0a0d18', 13), ('#ff4fd8', 8)): line(way, c, w)
    im.resize((side, side), Image.LANCZOS).convert('P', palette=Image.ADAPTIVE, colors=64).save(name, optimize=True)
picture(900, OUT + '/assets/bip-6/ground.png'); picture(720, OUT + '/tools/ground720.png')
print(len(roads), len(houses), len(way))
# the writing of Kelali OS, one weight and only the letters in use
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset
for n, w in (('b', 800), ('m', 700)):
    f = instancer.instantiateVariableFont(TTFont(sys.argv[3]), {'wght': w})
    o = subset.Options(); o.layout_features = ['kern']; s = subset.Subsetter(o); s.populate(unicodes=list(range(32, 127)) + list(range(160, 384)) + [0x2019, 0x2013, 0x2026, 0xb7]); s.subset(f); f.save(f'{OUT}/assets/bip-6/fonts/{n}.ttf')
# tile icon
K = 4; im = Image.new('RGBA', (248 * K, 248 * K)); d = ImageDraw.Draw(im); q = lambda *a: [v * K for v in a]
d.ellipse(q(4, 4, 244, 244), '#0a1020'); d.ellipse(q(16, 16, 232, 232), None, '#ff4fd8', 10 * K)
d.polygon([(124 * K, 46 * K), (180 * K, 184 * K), (124 * K, 152 * K), (68 * K, 184 * K)], '#ffffff')
im.resize((248, 248), Image.LANCZOS).save(OUT + '/assets/bip-6/icon.png')
