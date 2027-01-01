/* GPS OS nature: trees and grass that look real.
   Trees: only where the map data has a real tree. All of Canada and Costa Rica ship inside the app (world/trees.pack, made
   by factory/gps-world/trees.py); elsewhere navui.js asks for them along the trip. Each one is a small picture of a
   real-looking 3D tree, seen from the right height for the camera, so a whole street of trees costs less than one car.
   Grass: the parks, lawns and woods the map already draws in flat green are drawn again right above, with blades of
   grass or tree tops (same way as water.js). Works offline, no extra data.
   The pictures (nature/*.webp) are made by factory/gps-world/nature/ with EZ-Tree by Daniel Greenheck (MIT licence).
   Battery rule: nothing here moves, and nothing here ever asks for a redraw except once when new trees or pictures arrive. */
(() => {
let map = null, S = null;
const level = () => window.gpsPerf?.level || 0, night = () => S.style === 'neon';
const EARTH = 40075016.686, RAD = Math.PI / 180;

/* ---------- small WebGL helpers ---------- */
function compile(g, vs, fs) {
  const p = g.createProgram();
  for (const [t, src] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]]) {
    const s = g.createShader(t); g.shaderSource(s, src); g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS) && !g.isContextLost()) throw Error(g.getShaderInfoLog(s));
    g.attachShader(p, s); g.deleteShader(s);
  }
  g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS) && !g.isContextLost()) throw Error(g.getProgramInfoLog(p));
  const u = {}, n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS) || 0;
  for (let i = 0; i < n; i++) { const name = g.getActiveUniform(p, i).name.replace(/\[0\]$/, ''); u[name] = g.getUniformLocation(p, name); }
  return { p, u };
}
const pics = {};
const picture = (name, alpha) => pics[name] ||= fetch(`nature/${name}.webp`).then(r => { if (!r.ok) throw Error(name + ' ' + r.status); return r.blob(); })
  .then(b => createImageBitmap(b, { premultiplyAlpha: alpha ? 'premultiply' : 'none' })).catch(e => { delete pics[name]; throw e; });
function texture(g, img, repeat) {
  const t = g.createTexture(), c = map.painter.context, wrap = repeat ? g.REPEAT : g.CLAMP_TO_EDGE;
  c.activeTexture.set(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, t);
  c.pixelStoreUnpackFlipY.set(false); c.pixelStoreUnpackPremultiplyAlpha.set(false); c.pixelStoreUnpack.set(4);
  g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, img); g.generateMipmap(g.TEXTURE_2D);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
  g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, wrap); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, wrap);
  if (repeat && !level()) { const a = g.getExtension('EXT_texture_filter_anisotropic'); if (a) g.texParameterf(g.TEXTURE_2D, a.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(2, g.getParameter(a.MAX_TEXTURE_MAX_ANISOTROPY_EXT))); }
  else if (!repeat) g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAX_LEVEL, 4); // smaller copies would mix neighbouring trees
  return t;
}

/* ==================== trees ==================== */
// one row each in trees.webp; half = half the picture's side for a tree 1 m tall, h = usual height in metres, r = crown radius for the shadow
const KIND = [
  { n: 'maple', half: 0.565, h: [6.5, 9], r: 0.5 }, { n: 'round', half: 0.525, h: [7, 9.5], r: 0.4 }, { n: 'ash', half: 0.525, h: [8, 11], r: 0.31 },
  { n: 'birch', half: 0.525, h: [7.5, 10.5], r: 0.22 }, { n: 'spruce', half: 0.58, h: [8, 12], r: 0.3 }];
const SHOW = [2200, 1100, 350, 250, 0], REACH = [1500, 1000, 500, 400, 0]; // most trees drawn and how far (m), per speed level
const CONE = /picea|abies|pinus|thuja|tsuga|larix|juniperus|cedrus|cupressus|pseudotsuga|spruce|[ée]pinette|sapin|\bfir\b|\bpine\b|\bpin\b|c[èe]dre|cedar/i;
const SLIM = /betula|populus|birch|bouleau|aspen|peuplier|poplar/i, OVAL = /fraxinus|ulmus|tilia|gleditsia|\bash\b|fr[êe]ne|\belm\b|\borme\b|linden|tilleul/i;
function kindOf(t = {}, row) { // same rule as trees.py: 0 any, 1 needles, 2 slim, 3 oval
  const w = [t.genus, t.species, t.taxon, t['species:en'], t['species:fr'], t['genus:en'], t['genus:fr']].filter(Boolean).join(' ');
  return t.leaf_type === 'needleleaved' || CONE.test(w) ? 1 : SLIM.test(w) ? 2 : row || OVAL.test(w) ? 3 : 0;
}
/* the trees in the app: [x, y] in metres on the flat world map, and their kind, one zoom-14 square at a time */
let P = null, opening = null; const CELLS = new Map(), Z = 16384;
addEventListener('gps-city', () => { CELLS.clear(); if (T) T.key = null; if (map?.getZoom() > ZMIN) map.triggerRepaint(); });
const open = () => opening ||= fetch('world/trees.pack').then(r => { if (!r.ok) throw Error('trees missing'); return r.arrayBuffer(); }).then(buf => {
  const b = new Uint8Array(buf), v = new DataView(buf); if (String.fromCharCode(...b.subarray(0, 4)) !== 'GTR1') throw Error('trees damaged');
  const c = v.getUint32(4, true), n = v.getUint32(8, true), full = new Set(), at = new Map(); let o = 12;
  for (let i = 0; i < c; i++, o += 4) full.add(v.getUint32(o, true));
  let p = o + n * 8; for (let i = 0; i < n; i++, o += 8) { const len = v.getUint32(o + 4, true); at.set(v.getUint32(o, true), [p, len]); p += len; }
  P = { b, full, at }; if (T) T.key = null; if (map?.getZoom() > ZMIN) map.triggerRepaint();
}).catch(e => { console.warn('trees', e); setTimeout(() => { opening = null; }, 60000); });
const even = v => { v &= 0x55555555; v = (v | v >> 1) & 0x33333333; v = (v | v >> 2) & 0x0F0F0F0F; v = (v | v >> 4) & 0x00FF00FF; return (v | v >> 8) & 0xFFFF; };
function cell(k) {
  let c = CELLS.get(k); if (c) return c;
  // a city measured from the air has more trees, each with its own height; until its file is there, the usual ones
  const X = Math.floor(k / Z), Y = k % Z, city = window.gpsCity?.trees(X, Y), a = city ? [0, city.length] : P?.at.get(k), b = city || P?.b, pos = [], kind = [], h = [];
  if (a) { let o = a[0], z = 0; const end = o + a[1];
    while (o < end) { let r = 0, s = 0, y; do { y = b[o++]; r |= (y & 127) << s; s += 7; } while (y & 128); z += r >>> 2; kind.push(r & 3); if (city) h.push(b[o++]);
      pos.push((X + (even(z) + 0.5) / 2048) / Z * EARTH, (Y + (even(z >> 1) + 0.5) / 2048) / Z * EARTH); } }
  c = { pos: Float64Array.from(pos), kind: Uint8Array.from(kind), h: city ? Uint8Array.from(h) : null };
  CELLS.set(k, c); if (CELLS.size > 30) CELLS.delete(CELLS.keys().next().value); return c;
}
const covered = (lng, lat) => { const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat]); if (window.gpsCity?.has(Math.floor(m.x * Z), Math.floor(m.y * Z))) return true; if (!P) return false; return P.full.has(Math.floor(m.x * 1024) * 1024 + Math.floor(m.y * 1024)); };
// the same tree always gets the same looks: they come from its place
const dice = (x, y, n) => { const v = Math.sin((x % 9973) * 12.9898 + (y % 9967) * 4.1414 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
let extra = null, drawn = 0; // extra: trees along the trip, outside the area of the file
const ZMIN = 15.2;
const TVERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_q; layout(location=1) in vec4 a_p; layout(location=2) in vec4 a_l; layout(location=3) in vec2 a_s;
uniform mat4 u_m; uniform vec3 u_cam; uniform vec2 u_right; uniform float u_ground, u_far;
out vec2 v_uv0; out vec2 v_uv1; out float v_mix; out vec3 v_tint; out vec2 v_q; out float v_near;
void main() {
  float s = a_s.x, h = a_p.w * s;              // s: ground metres to mercator metres
  vec3 c = vec3(a_p.xy, a_p.z * s + h * 0.5), to = u_cam - c; float far = length(to); vec3 d = to / far;
  v_q = a_q; v_near = smoothstep(10.0, 26.0, far / s) * (1.0 - smoothstep(0.78, 1.0, length(to.xy) / u_far));
  v_tint = a_l.z * mix(vec3(0.95, 1.0, 0.92), vec3(1.04, 1.0, 0.90), a_l.w);
  if (u_ground > 0.5) {                        // the soft shadow on the ground
    gl_Position = u_m * vec4(a_p.xy + (a_q * a_s.y * 1.3 + vec2(0.12, -0.08)) * h, (a_p.z + 0.05) * s, 1.0); return;
  }
  vec3 right = vec3(normalize(vec2(-d.y, d.x) + u_right * 0.12), 0.0), up = normalize(cross(d, right));
  right = cross(up, d);
  float f = clamp(asin(clamp(d.z, 0.0, 1.0)) / 0.314159, 0.0, 4.999), i = floor(f);
  v_mix = smoothstep(0.25, 0.75, f - i);
  vec2 q = vec2(a_q.x * sign(a_l.y), -a_q.y) * 0.488 + 0.5;
  float row = a_l.x;
  v_uv0 = vec2((i + q.x) / 6.0, (row + q.y) / 5.0); v_uv1 = vec2((i + 1.0 + q.x) / 6.0, (row + q.y) / 5.0);
  gl_Position = u_m * vec4(c + (right * a_q.x + up * a_q.y) * abs(a_l.y) * h * 0.976, 1.0);
}`;
const TFRAG = `#version 300 es
precision mediump float;
uniform sampler2D u_pic; uniform vec3 u_light; uniform float u_alpha; uniform highp float u_ground;
in vec2 v_uv0; in vec2 v_uv1; in float v_mix; in vec3 v_tint; in vec2 v_q; in float v_near;
out vec4 o;
void main() {
  if (u_ground > 0.5) { float a = 1.0 - smoothstep(0.25, 1.0, length(v_q)); o = vec4(0.0, 0.0, 0.0, a * 0.42 * u_alpha * v_near); return; }
  vec4 c = mix(texture(u_pic, v_uv0, -0.6), texture(u_pic, v_uv1, -0.6), v_mix) * u_alpha * v_near;
  if (c.a < 0.35) discard;
  o = vec4(min(c.rgb * v_tint * u_light, c.a), c.a);
}`;
const TREES = 'trees';
let T = null; // what the layer keeps on the graphics chip
const treeLayer = {
  id: TREES, type: 'custom', renderingMode: '3d', minzoom: ZMIN,
  onAdd(m, g) {
    const me = T = { g, tex: null, key: null, n: 0 };
    picture('trees', true).then(img => { if (T !== me) return; me.tex = texture(g, img, false); map.triggerRepaint(); }).catch(e => console.warn('trees', e));
  },
  onRemove(m, g) { if (!T) return; if (T.tex) g.deleteTexture(T.tex); if (T.prog) g.deleteProgram(T.prog.p); if (T.vao) { g.deleteVertexArray(T.vao); g.deleteBuffer(T.quad); g.deleteBuffer(T.buf); } T = null; },
  render(g, args) { if (!T?.tex || T.off || (!P && !extra) || !SHOW[level()] || (!S.nav && S.style !== 'streets' && S.style !== 'neon')) return; try { drawTrees(g, args); } catch (e) { T.off = true; console.warn('trees off', e); } }
};
// the trees in sight of the camera, nearest ones if there are too many; far ones first, so leaves blend cleanly over what is behind them
function pick(g, cam) { // cam: metres on the flat world map, height
  const lv = level(), brg = map.getBearing(), pitch = map.getPitch(), key = [lv, Math.round(cam[0] / 40), Math.round(cam[1] / 40), Math.round(cam[2] / 40), Math.round(brg / 8), Math.round(pitch / 10), !!map.terrain].join();
  if (key === T.key) return; T.key = key;
  const c = map.getCenter(), s = 1 / Math.cos(c.lat * RAD), m = maplibregl.MercatorCoordinate.fromLngLat(c), tx = Math.floor(m.x * Z), ty = Math.floor(m.y * Z);
  const reach = (REACH[lv] + cam[2]) * s, dx = Math.sin(brg * RAD), dy = -Math.cos(brg * RAD), ahead = pitch > 40, near = [];
  const scan = c => { for (let i = 0; i < c.kind.length; i++) { const x = c.pos[2 * i] - cam[0], y = c.pos[2 * i + 1] - cam[1], d = Math.hypot(x, y); if (d < reach && (!ahead || d < 40 || x * dx + y * dy > d * 0.3)) near.push([d, c, i]); } };
  const fx = m.x * Z - tx, fy = m.y * Z - ty, gap = (reach + 40) / EARTH * Z; // only the squares in reach
  if (P || window.gpsCity) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if ((i < 0 ? fx < gap : i > 0 ? 1 - fx < gap : true) && (j < 0 ? fy < gap : j > 0 ? 1 - fy < gap : true)) scan(cell((tx + i) * Z + ty + j));
  if (extra) scan(extra);
  near.sort((a, b) => a[0] - b[0]); T.far = reach;
  if (near.length > SHOW[lv]) { near.length = SHOW[lv]; T.far = near.at(-1)[0]; }
  near.reverse(); T.org = [cam[0], cam[1]];
  const a = new Float32Array(near.length * 10);
  near.forEach(([, c, i], n) => {
    const X = c.pos[2 * i], Y = c.pos[2 * i + 1], r = q => dice(X, Y, q), w = c.kind[i], mix = r(1), e = c.h?.[i], cr = e >> 6, k = w === 1 ? 4 : w === 2 ? 3 : w === 3 ? 2 : cr ? cr - 1 : mix < 0.42 ? 0 : mix < 0.76 ? 1 : 2, K = KIND[k];
    let z = 0; if (map.terrain) try { z = map.queryTerrainElevation(new maplibregl.MercatorCoordinate(X / EARTH, Y / EARTH).toLngLat()) || 0; } catch {}
    a.set([X - cam[0], cam[1] - Y, z, c.h ? 2 + (e & 63) / 2 : K.h[0] + (K.h[1] - K.h[0]) * r(2), k, K.half * (r(3) < 0.5 ? -1 : 1), 0.86 + 0.26 * r(4), r(5), s, K.r], n * 10); });
  g.bindBuffer(g.ARRAY_BUFFER, T.buf); g.bufferData(g.ARRAY_BUFFER, a, g.DYNAMIC_DRAW); T.n = near.length;
}
function drawTrees(g, args) {
  T.prog ||= compile(g, TVERT, TFRAG);
  if (!T.vao) {
    T.vao = g.createVertexArray(); T.quad = g.createBuffer(); T.buf = g.createBuffer(); g.bindVertexArray(T.vao);
    g.bindBuffer(g.ARRAY_BUFFER, T.quad); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    g.bindBuffer(g.ARRAY_BUFFER, T.buf);
    [[1, 4, 0], [2, 4, 16], [3, 2, 32]].forEach(([i, n, o]) => { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, g.FLOAT, false, 40, o); g.vertexAttribDivisor(i, 1); });
  } else g.bindVertexArray(T.vao);
  const tr = map.painter.transform, cl = tr.getCameraLngLat(), cm = maplibregl.MercatorCoordinate.fromLngLat(cl), z = map.getZoom();
  const at = [cm.x * EARTH, cm.y * EARTH, Math.cos(map.getPitch() * RAD) * tr.cameraToCenterDistance * EARTH * Math.cos(cl.lat * RAD) / (512 * 2 ** z)];
  pick(g, at); drawn = T.n; if (!T.n) { g.bindVertexArray(null); return; }
  const ox = T.org[0] / EARTH, oy = T.org[1] / EARTH, cam = [at[0] - T.org[0], T.org[1] - at[1], at[2] / Math.cos(cl.lat * RAD)];
  // map matrix moved near the camera, in metres: kept in full precision until the very end, or trees would shake
  const m = args.defaultProjectionData.mainMatrix, k = 1 / EARTH, M = new Float32Array(16);
  for (let i = 0; i < 4; i++) { M[i] = m[i] * k; M[4 + i] = -m[4 + i] * k; M[8 + i] = m[8 + i] * k; M[12 + i] = m[i] * ox + m[4 + i] * oy + m[12 + i]; }
  const { p, u } = T.prog, b = map.getBearing() * RAD;
  g.useProgram(p); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, T.tex);
  g.uniform1f(u.u_far, T.far); g.uniform1i(u.u_pic, 0); g.uniformMatrix4fv(u.u_m, false, M); g.uniform3fv(u.u_cam, cam); g.uniform2f(u.u_right, Math.cos(b), -Math.sin(b));
  g.uniform3fv(u.u_light, night() ? [0.5, 0.6, 0.66] : [1, 1, 1]); g.uniform1f(u.u_alpha, Math.min(1, (z - ZMIN) / 0.6));
  g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.disable(g.CULL_FACE); g.disable(g.STENCIL_TEST);
  g.depthMask(false); g.uniform1f(u.u_ground, 1); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, T.n);
  g.depthMask(true); g.uniform1f(u.u_ground, 0); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, T.n);
  g.bindVertexArray(null);
}
function addTrees() {
  if (!map || map.getLayer(TREES)) return;
  // above the roads: the first symbol layer of the map style (one-way arrows) sits UNDER the road layers, and trees put
  // there had the flat road painted across them
  const L0 = map.getStyle().layers;
  const before = (L0.find(l => l.type === 'fill-extrusion' && l['source-layer'] === 'building') || L0.find((l, i) => l.type === 'symbol' && !L0.slice(i).some(m => m['source-layer'] === 'transportation' && m.type === 'line')))?.id;
  try { map.addLayer(treeLayer, before); } catch (e) { console.warn('trees', e); }
}
function trees(items) { // the trees along the trip, instead of the ones before; the ones the file already has are left out
  const l = items.filter(e => !covered(e.lng, e.lat)), had = extra; extra = null;
  if (l.length) { const c = l.map(e => maplibregl.MercatorCoordinate.fromLngLat([e.lng, e.lat])); extra = { pos: Float64Array.from(c.flatMap(m => [m.x * EARTH, m.y * EARTH])), kind: Uint8Array.from(l, e => kindOf(e.tags, e.row != null)) }; }
  if (T) T.key = null; if (had || extra) window.gpsMap?.triggerRepaint();
}

/* ==================== grass and woods ==================== */
const GRASS = 'gpsos-grass', MINZ = 13.6;
const GVERT = (s, terrain) => `#version 300 es
precision highp float;
${s.vertexShaderPrelude}
${s.define}
layout(location=0) in vec2 a_pos;
uniform vec4 u_t[3];                           // three sizes of the picture: start in this tile, repeats per tile unit
out vec2 v_tile; out vec2 v_uv[3];
${terrain ? `uniform sampler2D u_terrain; uniform float u_terrain_dim; uniform mat4 u_terrain_matrix; uniform vec4 u_terrain_unpack; uniform float u_terrain_exaggeration;
float ele(vec2 p) { vec4 c = texture(u_terrain, p) * 255.0 * u_terrain_unpack; return c.r + c.g + c.b - u_terrain_unpack.a; }
float ground(vec2 p) {
  vec2 c = (u_terrain_matrix * vec4(p, 0.0, 1.0)).xy * u_terrain_dim + 1.0, f = fract(c), q = (floor(c) + 0.5) / (u_terrain_dim + 2.0);
  float d = 1.0 / (u_terrain_dim + 2.0);
  return mix(mix(ele(q), ele(q + vec2(d, 0.0)), f.x), mix(ele(q + vec2(0.0, d)), ele(q + vec2(d, d)), f.x), f.y) * u_terrain_exaggeration;
}` : ''}
void main() {
  v_tile = a_pos;
  for (int i = 0; i < 3; i++) v_uv[i] = u_t[i].xy + a_pos * u_t[i].z;
  ${terrain ? 'gl_Position = projectTileWithElevation(a_pos, ground(a_pos) + 2.0); gl_Position.z -= 0.0004 * gl_Position.w;' : 'gl_Position = projectTile(a_pos, a_pos);'}
}`;
// few: light phones read the picture once instead of three times
const GFRAG = few => `#version 300 es
precision mediump float;
uniform sampler2D u_pic; uniform float u_mix, u_alpha, u_clip, u_wood, u_marsh; uniform vec3 u_light;
in highp vec2 v_tile; in highp vec2 v_uv[3];
out vec4 o;
void main() {
  if (u_clip > 0.5 && (v_tile.x < 0.0 || v_tile.y < 0.0 || v_tile.x > 8192.0 || v_tile.y > 8192.0)) discard;
  vec3 c = ${few ? 'texture(u_pic, v_uv[0]).rgb' : 'mix(texture(u_pic, v_uv[0]).rgb, texture(u_pic, v_uv[1]).rgb, u_mix)'};
  // large soft light and dark patches: no lawn is one even green, and the repeating picture does not show
  ${few ? '' : 'c *= mix(0.72 + texture(u_pic, v_uv[2], 3.5).g * 0.55, 1.0, u_wood);'}
  // a marsh: paler reeds with dark wet hollows between them
  if (u_marsh > 0.5) { c = c * vec3(1.02, 0.94, 0.86) + vec3(0.05, 0.05, 0.03);${few ? '' : ' c = mix(c, vec3(0.29, 0.38, 0.36), 0.75 * smoothstep(0.40, 0.33, texture(u_pic, v_uv[2] * 2.7, 2.5).g));'} }
  o = vec4(c * u_light * u_alpha, u_alpha);
}`;
let G = null;
const grassLayer = {
  id: GRASS, type: 'custom', renderingMode: '2d', minzoom: MINZ, bases: [],
  onAdd(m, g) {
    const me = G = { g, tex: {}, progs: {} };
    for (const n of ['grass', 'forest']) picture(n, false).then(img => { if (G !== me) return; me.tex[n] = texture(g, img, true); map.triggerRepaint(); }).catch(e => console.warn('grass', e));
  },
  onRemove(m, g) { if (!G) return; for (const n in G.tex) g.deleteTexture(G.tex[n]); for (const n in G.progs) g.deleteProgram(G.progs[n].p); G = null; },
  render(g, args) { if (!G || G.off || level() > 3) return; try { drawGrass(g, args, this.bases); } catch (e) { G.off = true; console.warn('grass off', e); } }
};
// the same grass on the road sides that roads3d.js makes
const vergeLayer = { id: 'gpsos-verge', type: 'custom', renderingMode: '2d', minzoom: 15, bases: ['r3d-verge'], render: grassLayer.render };
const frac = x => x - Math.floor(x);
function drawGrass(g, args, bases) {
  const painter = map.painter, tr = painter.transform, ctx = painter.context, z = map.getZoom(), ter = map.terrain || null;
  let ready = null;
  for (const id of bases) {
    const base = map.style._layers[id], wood = /wood/.test(id), marsh = /wetland/.test(id), tex = G.tex[wood ? 'forest' : 'grass'], tm = base && map.style.tileManagers[base.source];
    if (!tex || !tm) continue;
    const fade = Math.min(1, (z - (wood ? 14.2 : MINZ)) / 1.1); if (fade <= 0) continue;
    const coords = tm.getVisibleCoordinates(), tiles = [];
    for (const t of coords) { const b = tm.getTile(t)?.getBucket(base); if (b?.layoutVertexBuffer?.buffer && b.indexBuffer?.buffer) tiles.push([t, b]); }
    if (!tiles.length) continue;
    const few = level() > 1, key = args.shaderData.variantName + !!ter + few, P = G.progs[key] ||= compile(g, GVERT(args.shaderData, !!ter), GFRAG(few)), u = P.u;
    if (ter) { ctx.setDepthMode(painter.getDepthModeFor3D()); ctx.depthMask.set(false); }
    else { painter._renderTileClippingMasks(base, coords, false); ctx.setDepthMode(painter.getDepthModeForSublayer(0, false)); }
    if (ready !== P) { g.useProgram(P.p); ctx.program.set(P.p); ctx.setColorMode(painter.colorModeForRenderPass()); ready = P; }
    ctx.activeTexture.set(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, tex); g.uniform1i(u.u_pic, 0);
    // the blades keep the same size on the screen at every zoom; tree tops stop growing at their real size (a 52 m picture)
    const top = Math.log2(EARTH * Math.cos(map.getCenter().lat * RAD) / 52), zz = Math.min(z + (wood ? 1.6 : 1.15), wood ? top : 99), j = Math.floor(zz), sizes = [j, j + 1, j - 3];
    if (u.u_mix) g.uniform1f(u.u_mix, zz - j); g.uniform1f(u.u_alpha, 0.94 * fade); g.uniform1f(u.u_clip, ter ? 1 : 0); g.uniform1f(u.u_wood, wood ? 1 : 0); g.uniform1f(u.u_marsh, marsh ? 1 : 0);
    g.uniform3fv(u.u_light, night() ? (wood ? [0.34, 0.45, 0.44] : [0.34, 0.47, 0.42]) : [1, 1, 1]);
    const t3 = new Float32Array(12);
    for (const [t, b] of tiles) {
      const c = t.canonical, pd = tr.getProjectionData({ overscaledTileID: t, applyGlobeMatrix: true });
      if (ter) {
        const td = ter.getTerrainData(t);
        ctx.activeTexture.set(g.TEXTURE3); g.bindTexture(g.TEXTURE_2D, td.texture); g.uniform1i(u.u_terrain, 3);
        g.uniform1f(u.u_terrain_dim, td.u_terrain_dim); g.uniformMatrix4fv(u.u_terrain_matrix, false, new Float32Array(td.u_terrain_matrix));
        g.uniform4fv(u.u_terrain_unpack, td.u_terrain_unpack); g.uniform1f(u.u_terrain_exaggeration, td.u_terrain_exaggeration);
      } else ctx.setStencilMode(painter.stencilModeForClipping(t));
      g.uniformMatrix4fv(u.u_projection_matrix, false, pd.mainMatrix);
      if (u.u_projection_fallback_matrix) {
        g.uniform4fv(u.u_projection_tile_mercator_coords, pd.tileMercatorCoords); g.uniform4fv(u.u_projection_clipping_plane, pd.clippingPlane);
        g.uniform1f(u.u_projection_transition, pd.projectionTransition); g.uniformMatrix4fv(u.u_projection_fallback_matrix, false, pd.fallbackMatrix);
      }
      sizes.forEach((s, i) => { const n = 2 ** (s - c.z); t3.set([frac(c.x * n), frac(c.y * n), n / 8192, 0], i * 4); });
      g.uniform4fv(u.u_t, t3);
      ctx.bindVertexArray.set(null); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, b.indexBuffer.buffer); g.bindBuffer(g.ARRAY_BUFFER, b.layoutVertexBuffer.buffer);
      g.enableVertexAttribArray(0);
      const size = b.layoutVertexBuffer.itemSize;
      for (const s of b.segments.get()) { g.vertexAttribPointer(0, 2, g.SHORT, false, size, s.vertexOffset * size); g.drawElements(g.TRIANGLES, s.primitiveLength * 3, g.UNSIGNED_SHORT, s.primitiveOffset * 6); }
    }
  }
}

/* ---------- called after every change of map style ---------- */
function dress(m, s) {
  if (!map) setTimeout(open, 2500); // after the map itself is up
  map = m; S = s; addTrees();
  if ((S.style !== 'streets' && S.style !== 'neon') || map.getLayer(GRASS)) return; // satellite and hybrid show the photo
  const L = map.getStyle().layers;
  // sports pitches stay plain: the map does not say which ones are grass and which are asphalt
  const own = L.filter(l => l.type === 'fill' && (l['source-layer'] === 'park' || /^landcover_(wood|grass|wetland)$|cemetery/.test(l.id)));
  if (own.some(l => l.id === 'landcover_wetland')) try { map.setPaintProperty('landcover_wetland', 'fill-pattern', null); map.setPaintProperty('landcover_wetland', 'fill-color', night() ? '#0c2024' : '#b3c295'); } catch (e) { console.warn(e); } // the drawn pattern of little tufts looked like an old paper map
  if (!own.length) return;
  grassLayer.bases = own.map(l => l.id);
  // under streams, water, paths and roads
  const next = L.slice(L.indexOf(own.at(-1)) + 1).find(l => l['source-layer'] === 'waterway' || l['source-layer'] === 'water' || l['source-layer'] === 'transportation');
  try { map.addLayer(grassLayer, next?.id); } catch (e) { console.warn('grass', e); }
}
const verge = before => { if (map && map.getLayer(GRASS) && !map.getLayer('gpsos-verge')) try { map.addLayer(vergeLayer, before); } catch (e) { console.warn('grass', e); } };
window.gpsNature = { dress, verge, trees, covered, get info() { return { file: P?.at.size || 0, extra: extra?.kind.length || 0, drawn, pictures: Object.keys(pics), off: [!!T?.off, !!G?.off] }; } };
})();
