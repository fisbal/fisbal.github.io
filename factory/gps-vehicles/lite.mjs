/* Light copies of the three heaviest 3D cars, for slower phones (perf.js levels 2 and up): same shape, same paint, same
   part names, far fewer triangles. On a phone the car is about 2 cm long, so the difference cannot be seen there.
   The full models stay in use on fast devices.
     npm i @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer draco3dgltf
     node lite.mjs <gps-os/models> */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, draco, prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

const dir = process.argv[2], CARS = { ferrari: [0.09, 0.006], jeep: [0.17, 0.012], concept: [0.13, 0.012] }; // part of the triangles to keep, and how far a surface may move (part of the piece's size; the sport car is made of thin sheets that would cut through each other)
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule() });
const count = d => { let n = 0; for (const s of d.getRoot().listScenes()) s.traverse(o => { for (const p of o.getMesh()?.listPrimitives() || []) n += (p.getIndices() || p.getAttribute('POSITION')).getCount() / 3; }); return Math.round(n); };
await MeshoptSimplifier.ready;
const CREASE = Math.cos(38 * Math.PI / 180), textured = m => m && (m.getBaseColorTexture() || m.getNormalTexture() || m.getMetallicRoughnessTexture() || m.getEmissiveTexture() || m.getOcclusionTexture() || m.listExtensions().some(e => /Texture/.test(Object.getOwnPropertyNames(Object.getPrototypeOf(e)).filter(k => /^get.*Texture$/.test(k)).filter(k => e[k]()).join())));
function slim(d, p, ratio, most) {
  const full = p.getAttribute('POSITION'), n0 = full.getCount(), uvA = textured(p.getMaterial()) ? p.getAttribute('TEXCOORD_0') : null, ix0 = p.getIndices()?.getArray(), N = ix0 ? ix0.length : n0;
  // corners that sit on the same point become one: the original splits them at every change of light, and split corners cannot be merged away
  const lo = full.getMin([]), hi = full.getMax([]), size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), step = size / 20000 || 1, seen = new Map(), P = [], U = [], map = new Uint32Array(n0), v = [], t = [];
  for (let i = 0; i < n0; i++) { full.getElement(i, v); if (uvA) uvA.getElement(i, t); const k = v.map(x => Math.round(x / step)).join() + (uvA ? '|' + t.map(x => Math.round(x * 2048)).join() : ''); let q = seen.get(k); if (q == null) { q = P.length / 3; seen.set(k, q); P.push(...v); if (uvA) U.push(...t); } map[i] = q; }
  // thin sheets are drawn twice, once for each side: one side is made lighter, then turned over for the other, so that they still match
  const one = [], two = [], tri = new Map();
  for (let i = 0; i + 2 < N; i += 3) { const f = [0, 1, 2].map(j => map[ix0 ? ix0[i + j] : i + j]), [a, b, c] = f; if (a === b || b === c || a === c) continue; const k = [a, b, c].sort((x, y) => x - y).join(); const had = tri.get(k); if (had) had.n++; else tri.set(k, { f, n: 1 }); }
  for (const { f, n } of tri.values()) (n > 1 ? two : one).push(...f);
  const all = one.length + two.length, pos = Float32Array.from(P), few = l => { const I = Uint32Array.from(l); return all > 1800 && I.length > 300 ? MeshoptSimplifier.simplify(I, pos, 3, Math.min(I.length, Math.max(1800 * I.length / all, I.length * ratio) / 3 | 0) * 3, most, ['Prune'])[0] : I; };
  const A1 = few(one), A2 = few(two), out = [...A1, ...A2]; for (let i = 0; i < A2.length; i += 3) out.push(A2[i], A2[i + 2], A2[i + 1]);
  // light: smooth over bodywork, a clear edge where the metal really bends
  const F = [], at = new Map(); for (let i = 0; i < out.length; i += 3) { const [a, b, c] = [out[i], out[i + 1], out[i + 2]].map(q => [P[q * 3], P[q * 3 + 1], P[q * 3 + 2]]), e = [0, 1, 2].map(j => b[j] - a[j]), f = [0, 1, 2].map(j => c[j] - a[j]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...n) || 1e-20; F.push([n, n.map(x => x / l)]);
    for (let j = 0; j < 3; j++) { const q = out[i + j], k = [0, 1, 2].map(m => Math.round(P[q * 3 + m] / step)).join(); (at.get(k) || at.set(k, []).get(k)).push(i / 3); } }
  const V = new Map(), rp = [], rn = [], ru = [], ri = [];
  for (let i = 0; i < out.length; i++) { const q = out[i], me = F[i / 3 | 0][1], k = [0, 1, 2].map(m => Math.round(P[q * 3 + m] / step)).join(), s = [0, 0, 0]; for (const g of at.get(k)) { const [w, u] = F[g]; if (u[0] * me[0] + u[1] * me[1] + u[2] * me[2] >= CREASE) for (let j = 0; j < 3; j++) s[j] += w[j]; }
    const l = Math.hypot(...s) || 1, n = s.map(x => x / l), key = q + '|' + n.map(x => Math.round(x * 200)).join(); let w = V.get(key); if (w == null) { w = rp.length / 3; V.set(key, w); rp.push(P[q * 3], P[q * 3 + 1], P[q * 3 + 2]); rn.push(...n); if (uvA) ru.push(U[q * 2], U[q * 2 + 1]); } ri.push(w); }
  const buf = d.getRoot().listBuffers()[0], A = (type, a) => d.createAccessor().setType(type).setArray(a).setBuffer(buf);
  for (const s of p.listSemantics()) p.setAttribute(s, null);
  p.setAttribute('POSITION', A('VEC3', Float32Array.from(rp))).setAttribute('NORMAL', A('VEC3', Float32Array.from(rn))).setIndices(A('SCALAR', Uint32Array.from(ri))); if (uvA) p.setAttribute('TEXCOORD_0', A('VEC2', Float32Array.from(ru)));
}
for (const [name, [ratio, most]] of Object.entries(CARS)) {
  const d = await io.read(`${dir}/${name}.glb`), before = count(d);
  for (const e of d.getRoot().listExtensionsUsed()) if (e.extensionName === 'KHR_draco_mesh_compression') e.dispose();
  await d.transform(dequantize());
  for (const m of d.getRoot().listMeshes()) for (const p of m.listPrimitives()) if (p.getMode() === 4) slim(d, p, /glass/i.test(p.getMaterial()?.getName() + m.getName()) ? Math.max(ratio, 0.5) : ratio, most); // windows are seen through: every fold in them shows
  await d.transform(prune({ keepLeaves: true }), draco({ quantizePosition: 13 }));
  await io.write(`${dir}/${name}-lite.glb`, d); console.log(name, before, '→', count(d));
}
