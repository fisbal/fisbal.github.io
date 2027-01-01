"""Where two measured areas meet, a middle strip or a turning circle belongs to one of them only: the one whose own box
(world/city/index.json) holds its middle. Those outside every box stay with the area that found them. Run after the chain of every new area; it may be run again at any time.
  python3 factory/gps-world/borders.py"""
import json, math, os
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../gps-os/world/city'); Z = 16384
def tile(x, y): return (x + 180) / 360 * Z, (1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * Z
def middle(q):
    X, Y = q[1], q[2]; P = [(X, Y)]
    for i in range(3, len(q), 2): X += q[i]; Y += q[i + 1]; P.append((X, Y))
    return (min(p[0] for p in P) + max(p[0] for p in P)) / 2e6, (min(p[1] for p in P) + max(p[1] for p in P)) / 2e6
if __name__ == '__main__':
    I = json.load(open(f'{D}/index.json')); inn = lambda t: next((n for n, (a, b, c, d, *_) in I.items() if a <= t[0] < c and b <= t[1] < d), None)
    NO = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'isles_no.json'))) # strips that were something else, seen from above: a yellow hatched zone, a shoulder, a wall
    for name in I:
        for kind, at in ('isles', middle), ('turns', lambda q: q[:2]):
            f = f'{D}/{name}.{kind}.json'
            if not os.path.exists(f): continue
            L = json.load(open(f)); K = [q for q in L if inn(tile(*at(q))) in (None, name) and not (kind == 'isles' and any(math.hypot((at(q)[0] - z[0]) * 76000, (at(q)[1] - z[1]) * 111000) < 8 for z in NO))]; print(name, kind, len(L), 'kept', len(K))
            if len(K) < len(L): json.dump(K, open(f, 'w'), separators=(',', ':'))
