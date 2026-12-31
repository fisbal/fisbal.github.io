/* GPS OS water: rivers, lakes and the sea look like real water. Waves with sharp crests, the sky mirrored on their
   sides, the real sun (or the moon) glittering on them, teal light through the crests.
   How: the map already has the outline of all water on the graphics chip. This layer draws those same shapes again,
   right above the flat blue ones, with its own shader and one small wave picture (water.png, factory/gps-world/water.py).
   No extra data, works offline. If anything fails, the flat water below stays.
   Battery rule: a parked map must not redraw. The waves move while the map moves, go on for a few seconds after a touch
   on fast devices, then slow down and rest. During a trip they never ask for a picture of their own. */
(() => {
let map = null, S = null;
const ID = 'gpsos-water', SRC_LAYER = 'water', MINZ = 5;
const HOLD = [20, 10, 0, 0], GAP = [40, 50, 0, 0]; // seconds the waves go on after a touch, ms between pictures, per speed level
const COLORS = {
  day: { fill: '#14607c', line: '#3d8dab', text: '#eaf8ff', halo: 'rgba(8,50,72,0.75)', deep: [0.0, 0.205, 0.315], crest: [0.06, 0.56, 0.62], low: [0.80, 0.92, 0.97], high: [0.26, 0.55, 0.78], sun: [1.0, 0.95, 0.84], glint: 1.0 },
  night: { fill: '#0c3f73', line: '#2f86e0', text: '#9ad4ff', halo: 'rgba(3,12,28,0.8)', deep: [0.012, 0.125, 0.265], crest: [0.03, 0.33, 0.55], low: [0.42, 0.62, 0.90], high: [0.08, 0.22, 0.46], sun: [0.75, 0.86, 1.0], glint: 0.35 }
};
const level = () => window.gpsPerf?.level || 0;
const still = matchMedia('(prefers-reduced-motion: reduce)');
const night = () => S.style === 'neon';

/* ---------- where the sun stands: [east, north, up]; never too low, so the light always reaches the screen ---------- */
let sunAt = 0, sunV = [0.4, -0.6, 0.7];
function sun() {
  if (Date.now() - sunAt < 60000) return sunV;
  sunAt = Date.now();
  const c = map.getCenter(), r = Math.PI / 180, d = sunAt / 864e5 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * r, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, e = 23.439 * r;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = (((18.697374558 + 24.06570982441908 * d) % 24) * 15 + c.lng) * r - ra, la = c.lat * r;
  let E = -Math.cos(dec) * Math.sin(ha), N = Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(ha);
  let U = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha);
  if (night()) { E = -E; N = -N; } // the moon: roughly opposite the sun
  const h = Math.hypot(E, N) || 1, up = Math.min(0.85, Math.max(0.42, night() ? 0.42 : U)), k = Math.sqrt(1 - up * up) / h;
  return (sunV = [E * k, N * k, up]);
}

/* ---------- shaders ---------- */
const VERT = (s, terrain) => `#version 300 es
precision highp float;
${s.vertexShaderPrelude}
${s.define}
layout(location=0) in vec2 a_pos;
uniform vec2 u_cam; uniform vec2 u_m;            // camera in tile units; metres per tile unit
uniform vec4 u_rot[4]; uniform vec2 u_off[4];    // wave sizes: turn + scale, start + drift
out vec2 v_rel; out vec2 v_tile; out vec2 v_uv[4];
${terrain ? `uniform sampler2D u_terrain; uniform float u_terrain_dim; uniform mat4 u_terrain_matrix; uniform vec4 u_terrain_unpack; uniform float u_terrain_exaggeration;
float ele(vec2 p) { vec4 c = texture(u_terrain, p) * 255.0 * u_terrain_unpack; return c.r + c.g + c.b - u_terrain_unpack.a; }
float ground(vec2 p) {
  vec2 c = (u_terrain_matrix * vec4(p, 0.0, 1.0)).xy * u_terrain_dim + 1.0, f = fract(c), q = (floor(c) + 0.5) / (u_terrain_dim + 2.0);
  float d = 1.0 / (u_terrain_dim + 2.0);
  return mix(mix(ele(q), ele(q + vec2(d, 0.0)), f.x), mix(ele(q + vec2(0.0, d)), ele(q + vec2(d, d)), f.x), f.y) * u_terrain_exaggeration;
}` : ''}
void main() {
  v_tile = a_pos; v_rel = (a_pos - u_cam) * u_m;
  for (int i = 0; i < 4; i++) v_uv[i] = mat2(u_rot[i].xy, u_rot[i].zw) * a_pos + u_off[i];
  ${terrain ? 'gl_Position = projectTileWithElevation(a_pos, ground(a_pos) + 3.0); gl_Position.z -= 0.0006 * gl_Position.w;' : 'gl_Position = projectTile(a_pos, a_pos);'}
}`;
const FRAG = few => `#version 300 es
precision highp float;
uniform sampler2D u_waves; uniform vec4 u_rot[4]; uniform vec4 u_w;
uniform float u_alt, u_calm, u_alpha, u_glint, u_clip; uniform vec2 u_back;
uniform vec3 u_sun, u_deep, u_crest, u_low, u_high, u_sunc;
in vec2 v_rel; in vec2 v_tile; in vec2 v_uv[4];
out vec4 o;
vec3 wave(int i) { // slope turned back to east/north, and height
  vec3 t = texture(u_waves, v_uv[i]).rgb * 2.0 - 1.004;
  vec2 a = normalize(u_rot[i].xy), b = normalize(u_rot[i].zw);
  return vec3(dot(a, t.xy), -dot(b, t.xy), t.z);
}
void main() {
  if (u_clip > 0.5 && (v_tile.x < 0.0 || v_tile.y < 0.0 || v_tile.x > 8192.0 || v_tile.y > 8192.0)) discard;
  vec3 w = ${few ? 'wave(1) * (u_w.x + u_w.y) + wave(2) * (u_w.z + u_w.w)' : 'wave(0) * u_w.x + wave(1) * u_w.y + wave(2) * u_w.z + wave(3) * u_w.w'};
  vec3 n = normalize(vec3(-w.xy * u_calm, 1.0));
  // seen straight from above water shows no sky at all: look at it a little from the side, like a person on the shore
  vec3 to = normalize(vec3(-v_rel.x, v_rel.y, u_alt));
  vec2 side = normalize(to.xy + u_back * 0.35 + 1e-5);
  float up = min(to.z, 0.62); vec3 v = vec3(side * sqrt(1.0 - up * up), up);
  float nv = max(dot(n, v), 0.0), f = 0.03 + 0.97 * pow(1.0 - nv, 4.0);
  vec3 r = reflect(-v, n); r.z = abs(r.z);
  vec3 sky = mix(u_low, u_high, smoothstep(0.05, 0.85, r.z));
  float h = clamp(0.5 + 0.5 * w.z * u_calm, 0.0, 1.0);
  float lit = max(dot(n, u_sun), 0.0);
  vec3 body = mix(u_deep, u_crest, clamp(h * h * 0.55 + 0.45 * smoothstep(0.55, 1.0, lit) * h + 0.12, 0.0, 1.0));
  vec3 c = mix(body, sky, f);
  vec3 hv = normalize(u_sun + v); float s = max(dot(n, hv), 0.0);
  c += u_sunc * u_glint * (0.9 * pow(s, 420.0) + 0.16 * pow(s, 40.0));
  o = vec4(min(c, 1.0) * u_alpha, u_alpha);
}`;

/* ---------- the layer ---------- */
const UNI = ['u_projection_matrix', 'u_projection_tile_mercator_coords', 'u_projection_clipping_plane', 'u_projection_transition', 'u_projection_fallback_matrix',
  'u_cam', 'u_m', 'u_rot', 'u_off', 'u_waves', 'u_w', 'u_alt', 'u_calm', 'u_alpha', 'u_glint', 'u_clip', 'u_back', 'u_sun', 'u_deep', 'u_crest', 'u_low', 'u_high', 'u_sunc',
  'u_terrain', 'u_terrain_dim', 'u_terrain_matrix', 'u_terrain_unpack', 'u_terrain_exaggeration'];
let picture = null; // the wave picture, read once
const loadPicture = () => picture ||= fetch('water.png').then(r => { if (!r.ok) throw Error('water.png ' + r.status); return r.blob(); })
  .then(b => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })).catch(e => { picture = null; throw e; });
let gl = null, tex = null, progs = {}, broken = false, clock = 0, lastT = 0, until = 0, timer = 0, asked = 0, late = 0;
const layer = {
  id: ID, type: 'custom', renderingMode: '2d', minzoom: MINZ, base: 'water',
  onAdd(m, g) {
    gl = g; tex = null; progs = {};
    loadPicture().then(img => {
      if (gl !== g || tex || !map.getLayer(ID)) return;
      const t = g.createTexture(), c = map.painter.context;
      c.activeTexture.set(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, t);
      c.pixelStoreUnpackFlipY.set(false); c.pixelStoreUnpackPremultiplyAlpha.set(false); c.pixelStoreUnpack.set(4);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, img); g.generateMipmap(g.TEXTURE_2D);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.REPEAT); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.REPEAT);
      const a = level() < 2 && g.getExtension('EXT_texture_filter_anisotropic');
      if (a) g.texParameterf(g.TEXTURE_2D, a.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, g.getParameter(a.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      tex = t; until = performance.now() + HOLD[level()] * 1000; map.triggerRepaint();
    }).catch(e => console.warn('water', e));
  },
  onRemove(m, g) { if (tex) g.deleteTexture(tex); for (const k in progs) g.deleteProgram(progs[k].p); tex = null; progs = {}; gl = null; },
  render(g, args) {
    if (!tex || broken) return;
    try { draw(g, args, layer.base, true); } catch (e) { broken = true; console.warn('water off', e); }
  }
};
function program(g, args, terrain, few) {
  const key = args.shaderData.variantName + terrain + few; if (progs[key]) return progs[key];
  const p = g.createProgram();
  for (const [t, src] of [[g.VERTEX_SHADER, VERT(args.shaderData, terrain)], [g.FRAGMENT_SHADER, FRAG(few)]]) {
    const s = g.createShader(t); g.shaderSource(s, src); g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS) && !g.isContextLost()) throw Error(g.getShaderInfoLog(s));
    g.attachShader(p, s); g.deleteShader(s);
  }
  g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS) && !g.isContextLost()) throw Error(g.getProgramInfoLog(p));
  const u = {}; for (const n of UNI) u[n] = g.getUniformLocation(p, n);
  return (progs[key] = { p, u });
}
const frac = x => x - Math.floor(x);
// the same water where roads3d.js has to cover the flat map's bridge line, under and beside a bridge
const under = { id: 'gpsos-water-under', type: 'custom', renderingMode: '2d', minzoom: 15, render(g, args) { if (!tex || broken) return; try { draw(g, args, 'r3d-shade', false); } catch (e) { broken = true; console.warn('water off', e); } } };
function draw(g, args, baseId, first) {
  const painter = map.painter, tr = painter.transform, base = map.style._layers[baseId]; if (!base) return;
  const tm = map.style.tileManagers[base.source]; if (!tm) return;
  const coords = tm.getVisibleCoordinates(), tiles = [];
  for (const id of coords) { const b = tm.getTile(id)?.getBucket(base); if (b?.layoutVertexBuffer?.buffer && b.indexBuffer?.buffer) tiles.push([id, b]); }
  if (!tiles.length) return; // no water in sight: nothing drawn, nothing moving
  const lv = level(), C = night() ? COLORS.night : COLORS.day, now = performance.now(), z = map.getZoom(), ter = map.terrain || null;

  // the clock of the waves: runs while the map moves or for a while after a touch, then slows down to a stop
  const going = S.nav || map.isMoving() ? 1 : Math.max(0, Math.min(1, (until - now) / 2500));
  if (first && !still.matches) clock += Math.min(0.1, (now - lastT) / 1000) * going;
  lastT = now;
  // this picture is one the waves asked for: if they keep coming late, the device is busy, so the waves rest
  if (first && asked) { late = now - asked > 120 ? late + 1 : 0; asked = 0; if (late > 3) { until = Math.min(until, now); late = 0; } }
  if (!S.nav && !still.matches && until > now && HOLD[lv] && !timer && !document.hidden) timer = setTimeout(() => { timer = 0; asked = performance.now(); map.triggerRepaint(); }, GAP[lv]);

  const { p, u } = program(g, args, !!ter, lv > 1), ctx = painter.context;
  if (ter) { ctx.setDepthMode(painter.getDepthModeFor3D()); ctx.depthMask.set(false); }
  else { painter._renderTileClippingMasks(base, coords, false); ctx.setDepthMode(painter.getDepthModeForSublayer(0, false)); }
  g.useProgram(p); ctx.program.set(p);
  ctx.setColorMode(painter.colorModeForRenderPass());
  ctx.activeTexture.set(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, tex); g.uniform1i(u.u_waves, 0);

  const cl = tr.getCameraLngLat(), cm = maplibregl.MercatorCoordinate.fromLngLat(cl), lat = map.getCenter().lat, earth = 40075016.7 * Math.cos(lat * Math.PI / 180);
  const wind = window.gpsWeather?.fx?.wind || 14, brg = map.getBearing() * Math.PI / 180;
  g.uniform1f(u.u_alt, Math.max(1, Math.cos(map.getPitch() * Math.PI / 180) * tr.cameraToCenterDistance * earth / (512 * 2 ** z)));
  g.uniform1f(u.u_calm, (0.40 + 0.25 * Math.min(1, wind / 45)) * Math.min(1, Math.max(0.15, (z - 6) / 5)));
  g.uniform1f(u.u_alpha, Math.min(1, (z - MINZ) / 1.5));
  g.uniform1f(u.u_glint, C.glint); g.uniform1f(u.u_clip, ter ? 1 : 0);
  g.uniform2f(u.u_back, -Math.sin(brg), -Math.cos(brg));
  g.uniform3fv(u.u_sun, sun()); g.uniform3fv(u.u_deep, C.deep); g.uniform3fv(u.u_crest, C.crest); g.uniform3fv(u.u_low, C.low); g.uniform3fv(u.u_high, C.high); g.uniform3fv(u.u_sunc, C.sun);
  // four wave sizes; zooming in fades the largest one out and a finer one in, so waves never look like blobs or noise
  const zw = z - 0.75, j0 = Math.floor(zw), f = zw - j0, waves = [];
  g.uniform4f(u.u_w, 0.9 * (1 - f), 0.9, 0.42 + 0.48 * f, 0.42 * f);
  for (let i = 0; i < 4; i++) { const j = j0 + i, a = 0.5 + [0, 0.62, -0.38, 0.27, -0.71][j % 5], n = 2 ** j; waves.push({ c: Math.cos(a) * n, s: Math.sin(a) * n, d: clock * (0.022 + 0.006 * (j % 3)) }); }

  const rot = new Float32Array(16), off = new Float32Array(8);
  for (const [id, b] of tiles) {
    const c = id.canonical, n = 2 ** c.z, k = 1 / (n * 8192), pd = tr.getProjectionData({ overscaledTileID: id, applyGlobeMatrix: true });
    if (ter) {
      const td = ter.getTerrainData(id);
      ctx.activeTexture.set(g.TEXTURE3); g.bindTexture(g.TEXTURE_2D, td.texture); g.uniform1i(u.u_terrain, 3);
      g.uniform1f(u.u_terrain_dim, td.u_terrain_dim); g.uniformMatrix4fv(u.u_terrain_matrix, false, new Float32Array(td.u_terrain_matrix));
      g.uniform4fv(u.u_terrain_unpack, td.u_terrain_unpack); g.uniform1f(u.u_terrain_exaggeration, td.u_terrain_exaggeration);
    } else ctx.setStencilMode(painter.stencilModeForClipping(id));
    g.uniformMatrix4fv(u.u_projection_matrix, false, pd.mainMatrix);
    if (u.u_projection_fallback_matrix) {
      g.uniform4fv(u.u_projection_tile_mercator_coords, pd.tileMercatorCoords); g.uniform4fv(u.u_projection_clipping_plane, pd.clippingPlane);
      g.uniform1f(u.u_projection_transition, pd.projectionTransition); g.uniformMatrix4fv(u.u_projection_fallback_matrix, false, pd.fallbackMatrix);
    }
    g.uniform2f(u.u_cam, ((cm.x - id.wrap) * n - c.x) * 8192, (cm.y * n - c.y) * 8192); g.uniform2f(u.u_m, earth * k, earth * k);
    const ox = c.x / n, oy = c.y / n;
    waves.forEach((w, i) => { rot.set([w.c * k, w.s * k, -w.s * k, w.c * k], i * 4); off[i * 2] = frac(w.c * ox - w.s * oy + w.d); off[i * 2 + 1] = frac(w.s * ox + w.c * oy + w.d * 0.3); });
    g.uniform4fv(u.u_rot, rot); g.uniform2fv(u.u_off, off);
    ctx.bindVertexArray.set(null); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, b.indexBuffer.buffer); g.bindBuffer(g.ARRAY_BUFFER, b.layoutVertexBuffer.buffer);
    g.enableVertexAttribArray(0);
    const size = b.layoutVertexBuffer.itemSize;
    for (const s of b.segments.get()) { g.vertexAttribPointer(0, 2, g.SHORT, false, size, s.vertexOffset * size); g.drawElements(g.TRIANGLES, s.primitiveLength * 3, g.UNSIGNED_SHORT, s.primitiveOffset * 6); }
  }
}

/* ---------- colours of the flat water below, and adding the layer: called after every change of map style ---------- */
function dress(m, s) {
  if (!map) {
    map = m; S = s;
    const wake = () => { until = performance.now() + HOLD[level()] * 1000; };
    map.on('move', e => { if (e.originalEvent) wake(); });
    map.on('style.load', wake);
  }
  if (S.style !== 'streets' && S.style !== 'neon') return; // satellite and hybrid show the water of the photo
  const L = map.getStyle().layers, wi = L.findIndex(l => l.type === 'fill' && l['source-layer'] === SRC_LAYER); if (wi < 0) return;
  const C = night() ? COLORS.night : COLORS.day, set = (id, k, v) => { try { map.setPaintProperty(id, k, v); } catch {} };
  sunAt = 0;
  for (const l of L) {
    if (l.type === 'fill' && l['source-layer'] === SRC_LAYER) set(l.id, 'fill-color', C.fill);
    else if (l.type === 'line' && l['source-layer'] === 'waterway') set(l.id, 'line-color', C.line);
    else if (l.type === 'symbol' && (l['source-layer'] === 'water_name' || l['source-layer'] === 'waterway')) { set(l.id, 'text-color', C.text); set(l.id, 'text-halo-color', C.halo); set(l.id, 'text-halo-width', 1.4); }
  }
  if (map.getLayer(ID)) return;
  layer.base = L[wi].id; broken = false;
  try { map.addLayer(layer, L[wi + 1]?.id); } catch (e) { console.warn('water', e); }
}
window.gpsWater = { dress, get fill() { return (night() ? COLORS.night : COLORS.day).fill; },
  under(before) { if (map && map.getLayer(ID) && !map.getLayer(under.id)) try { map.addLayer(under, before); } catch (e) { console.warn('water', e); } }, get info() { return { on: !!tex && !broken, clock, until }; } };
})();
