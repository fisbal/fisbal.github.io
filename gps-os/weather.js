/* GPS OS · Live weather, animated like SkyControl 3D
   - Live conditions, next hours and 5 days from Open-Meteo (free, no key), near you or at the map centre.
   - The map turns into the real weather by itself: rain streaks slanted by the real wind, snow drifting, hail,
     fog closing in, cloud shadows sliding over the ground, darker sky, lightning flashes and thunder.
   - Automatic day / night: the Night map comes on after sunset and your day map comes back at sunrise
     (the sun's position is computed on the phone, so it works offline too).
   - Animated rain radar: Environment Canada 1 km radar over North America (6-minute steps),
     RainViewer elsewhere.
   - Weather along your route at the time you will be there: snow, freezing rain, black ice risk, fog, storms, wind.
   Free sources only: Open-Meteo, MSC GeoMet (Environment and Climate Change Canada), RainViewer. */
(() => {
const map = window.gpsMap, S = window.gpsS; if (!map || !S) return;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('gpsos.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} }
};
const fr = () => /^fr/.test(window.gpsI18n?.lang || document.documentElement.lang || '');
const L = (en, f) => (fr() && f ? f : en);
const toast = (m, ms) => window.gpsToast?.(m, ms);
const say = (t, how) => { if (S.voice) window.gpsSay?.(t, false, how); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const hav = (a, b) => { const R = 6371e3, r = Math.PI / 180, dl = (b[1] - a[1]) * r, dn = (b[0] - a[0]) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const here = () => S.pos ? [S.pos.lng, S.pos.lat] : (c => [c.lng, c.lat])(map.getCenter());
const hhmm = d => d.toLocaleTimeString(fr() ? 'fr-CA' : 'en-CA', { hour: '2-digit', minute: '2-digit' });
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const OM = 'https://api.open-meteo.com/v1/forecast';

/* ---------------- weather codes (WMO) → what the map shows ---------------- */
// fx: rain / snow / hail intensity (0..1.4), cloud cover look (0..1), fog (0..1), dark (0..1), storm (lightning)
const KINDS = {
  clear:  { ic: '☀️', icN: '🌙', en: 'Clear', fr: 'Dégagé', fx: { cloud: 0 } },
  partly: { ic: '⛅', icN: '☁️', en: 'Partly cloudy', fr: 'Partiellement nuageux', fx: { cloud: .45 } },
  cloudy: { ic: '☁️', en: 'Overcast', fr: 'Couvert', fx: { cloud: 1, dark: .22 } },
  fog:    { ic: '🌫️', en: 'Fog', fr: 'Brouillard', fx: { cloud: .8, fog: 1, dark: .1 } },
  drizzle:{ ic: '🌦️', en: 'Drizzle', fr: 'Bruine', fx: { cloud: 1, rain: .35, dark: .28, fog: .2 } },
  rain:   { ic: '🌧️', en: 'Rain', fr: 'Pluie', fx: { cloud: 1, rain: .85, dark: .38, fog: .15 } },
  heavy:  { ic: '🌧️', en: 'Heavy rain', fr: 'Forte pluie', fx: { cloud: 1, rain: 1.35, dark: .5, fog: .3 } },
  freezing:{ ic: '🧊', en: 'Freezing rain', fr: 'Pluie verglaçante', fx: { cloud: 1, rain: .8, dark: .4, fog: .2, ice: 1 } },
  snow:   { ic: '🌨️', en: 'Snow', fr: 'Neige', fx: { cloud: 1, snow: .85, dark: .2, fog: .3 } },
  heavysnow:{ ic: '❄️', en: 'Heavy snow', fr: 'Forte neige', fx: { cloud: 1, snow: 1.35, dark: .3, fog: .6 } },
  storm:  { ic: '⛈️', en: 'Thunderstorm', fr: 'Orage', fx: { cloud: 1, rain: 1.2, dark: .62, fog: .2, storm: 1 } },
  hail:   { ic: '⛈️', en: 'Thunderstorm with hail', fr: 'Orage avec grêle', fx: { cloud: 1, rain: .9, hail: 1, dark: .66, storm: 1 } }
};
function kindOf(code) {
  if (code == null) return 'clear';
  if (code <= 1) return 'clear'; if (code === 2) return 'partly'; if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 55) return 'drizzle'; if (code === 56 || code === 57 || code === 66 || code === 67) return 'freezing';
  if (code === 61 || code === 63 || code === 80 || code === 81) return 'rain'; if (code === 65 || code === 82) return 'heavy';
  if (code === 71 || code === 73 || code === 77 || code === 85) return 'snow'; if (code === 75 || code === 86) return 'heavysnow';
  if (code === 95) return 'storm'; if (code === 96 || code === 99) return 'hail';
  return 'cloudy';
}
const icon = (k, day = true) => (!day && KINDS[k].icN) || KINDS[k].ic;
const label = k => L(KINDS[k].en, KINDS[k].fr);

/* ---------------- state ---------------- */
const W = {
  data: store.get('wx.last', null), busy: false, at: null, t: 0,
  fxOn: store.get('wx.fx', true), sound: store.get('wx.sound', false), radar: false, auto: store.get('wx.auto', true),
  preview: null, previewT: 0, open: false, route: null, routeKey: '', warned: {},
  dayStyle: store.get('wx.dayStyle', S.style === 'neon' ? 'streets' : S.style), phase: null
};

/* ---------------- sun position (NOAA formulas, no network) ---------------- */
function sunElev(lng, lat, date = new Date()) {
  const r = Math.PI / 180, d = date / 864e5 + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * d) * r, q = 280.459 + 0.98564736 * d;
  const Lm = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * r, e = (23.439 - 0.00000036 * d) * r;
  const ra = Math.atan2(Math.cos(e) * Math.sin(Lm), Math.cos(Lm)), dec = Math.asin(Math.sin(e) * Math.sin(Lm));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24, ha = ((gmst * 15 + lng) * r) - ra;
  return Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(ha)) / r;
}
const isDay = () => { const p = here(); return sunElev(p[0], p[1]) > -4; };

/* ---------------- live data ---------------- */
async function load(force) {
  const p = here();
  if (W.busy || !navigator.onLine) return;
  if (!force && W.data && W.at && hav(p, W.at) < 8000 && Date.now() - W.t < 10 * 60e3) return;
  W.busy = true;
  try {
    const u = `${OM}?latitude=${p[1].toFixed(3)}&longitude=${p[0].toFixed(3)}&timezone=auto&forecast_days=6&forecast_hours=24&forecast_minutely_15=12`
      + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility'
      + '&minutely_15=precipitation,weather_code'
      + '&hourly=temperature_2m,precipitation_probability,precipitation,weather_code,is_day'
      + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset';
    const r = await fetch(u); if (!r.ok) throw new Error('weather ' + r.status);
    const j = await r.json();
    W.data = { ...j, got: Date.now(), at: p }; W.at = p; W.t = Date.now();
    store.set('wx.last', W.data);
    applyLive(); renderFab(); if (W.open) render();
  } catch { /* keep the last weather we had */ }
  finally { W.busy = false; }
}

/* ---------------- what the effects should show now ---------------- */
const FX = { rain: 0, snow: 0, hail: 0, cloud: 0, fog: 0, dark: 0, storm: 0, wind: 0, windTo: 0, night: false, sun: 0, ice: 0 };
let target = { ...FX };
function applyLive() {
  const c = W.data?.current, k = W.preview || kindOf(c?.weather_code), f = KINDS[k].fx;
  const t = { rain: f.rain || 0, snow: f.snow || 0, hail: f.hail || 0, cloud: f.cloud || 0, fog: f.fog || 0, dark: f.dark || 0, storm: f.storm || 0, ice: f.ice || 0 };
  if (c && !W.preview) {
    // real amounts: mm/h of rain, cm/h of snow, the real cloud cover and visibility
    const rain = (c.rain || 0) + (c.showers || 0), snow = c.snowfall || 0;
    if (t.rain && rain > 0) t.rain = clamp(0.3 + rain / 4, 0.3, 1.4);
    if (t.snow && snow > 0) t.snow = clamp(0.35 + snow / 1.5, 0.35, 1.4);
    if (c.cloud_cover != null) t.cloud = Math.max(t.cloud * 0.6, c.cloud_cover / 100);
    if (c.visibility != null && c.visibility < 5000) t.fog = Math.max(t.fog, clamp(1 - c.visibility / 5000, 0, 1));
    t.wind = c.wind_speed_10m || 0; t.windTo = ((c.wind_direction_10m || 0) + 180) % 360;
  } else { t.wind = k === 'storm' || k === 'hail' ? 35 : k.includes('snow') ? 22 : 14; t.windTo = 70; }
  t.night = !isDay();
  t.sun = !t.night && t.cloud < 0.5 && !t.rain && !t.snow ? 1 - t.cloud * 2 : 0;
  if (!W.fxOn && !W.preview) for (const key of ['rain', 'snow', 'hail', 'fog', 'dark', 'storm', 'sun']) t[key] = 0;
  target = t; FX.windTo = t.windTo; FX.night = t.night;
  skyTint(); wake();
}

/* ---------------- sky colour follows the weather ---------------- */
function mix(a, b, k) { const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), x = p(a), y = p(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join(''); }
let skyKey = '';
function skyTint() {
  const night = S.style === 'neon', g = clamp(target.cloud * 0.55 + target.dark * 0.9 + target.fog * 0.5, 0, 1);
  const key = night + ':' + g.toFixed(2); if (key === skyKey) return; skyKey = key;
  const base = night ? ['#03060f', '#1b2f66', '#0a1124'] : ['#5fa3ff', '#cfe6ff', '#d9ecff'];
  const grey = night ? ['#07090d', '#20242c', '#14171c'] : (target.snow > 0.2 || target.fog > 0.5 ? ['#c9ced6', '#e4e8ec', '#e9ecef'] : ['#6c7580', '#a7aeb6', '#b6bcc3']);
  try { map.setSky({ 'sky-color': mix(base[0], grey[0], g), 'horizon-color': mix(base[1], grey[1], g), 'fog-color': mix(base[2], grey[2], g),
    'sky-horizon-blend': 0.6 + g * 0.3, 'horizon-fog-blend': 0.6 + target.fog * 0.35, 'fog-ground-blend': clamp(0.6 - target.fog * 0.45, 0.1, 0.9),
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0] }); } catch {}
}
map.on('style.load', () => { skyKey = ''; setTimeout(() => { skyTint(); radarAttach(); routeLayer(); }, 120); });

/* ---------------- automatic day / night map ---------------- */
let autoClick = false;
$('styleSeg')?.addEventListener('click', e => {
  const b = e.target.closest('button[data-style]'); if (!b || autoClick) return;
  if (b.dataset.style !== 'neon') { W.dayStyle = b.dataset.style; store.set('wx.dayStyle', W.dayStyle); }
}, true);
function autoDayNight() {
  if (!W.auto) return;
  const phase = isDay() ? 'day' : 'night';
  if (phase === W.phase) return; // a manual choice stays until the next sunrise or sunset
  const first = W.phase == null; W.phase = phase;
  const want = phase === 'night' ? 'neon' : (W.dayStyle || 'streets');
  if (S.style === want) return;
  const b = document.querySelector(`#styleSeg button[data-style="${want}"]`); if (!b) return;
  autoClick = true; b.click(); autoClick = false;
  if (!first) toast(phase === 'night' ? L('Sunset · night map on', 'Coucher du soleil · carte de nuit') : L('Sunrise · day map on', 'Lever du soleil · carte de jour'));
}
setInterval(() => { autoDayNight(); if (target.night !== !isDay()) applyLive(); }, 60e3);

/* ---------------- effect layers: canvas + veil + flash ---------------- */
const cv = document.createElement('canvas'); cv.id = 'wxFx'; cv.setAttribute('aria-hidden', 'true');
const veil = document.createElement('div'); veil.id = 'wxVeil'; veil.setAttribute('aria-hidden', 'true');
const flash = document.createElement('div'); flash.id = 'wxFlash'; flash.setAttribute('aria-hidden', 'true');
for (const el of [cv, veil, flash]) el.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:1;opacity:' + (el === cv ? 1 : 0);
const mapEl = $('map'); mapEl.after(cv, veil, flash);
const g = cv.getContext('2d');
let Wpx = 0, Hpx = 0, dpr = 1;
function size() { dpr = Math.min(1.5, devicePixelRatio || 1); Wpx = innerWidth; Hpx = innerHeight; cv.width = Wpx * dpr; cv.height = Hpx * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); }
addEventListener('resize', size); size();

// particles: rain drops, snowflakes, hail, splashes
const MAXP = 1400, P = { x: new Float32Array(MAXP), y: new Float32Array(MAXP), z: new Float32Array(MAXP), s: new Float32Array(MAXP), n: 0 };
for (let i = 0; i < MAXP; i++) { P.x[i] = Math.random(); P.y[i] = Math.random(); P.z[i] = Math.random(); P.s[i] = Math.random(); }
const splash = [];
// world-anchored cloud shadows that slide with the real wind
let clouds = [];
function seedClouds(force) {
  const want = Math.round(target.cloud * 14); if (!force && clouds.length === want) return;
  const c = map.getCenter(), span = 0.06 * Math.pow(2, 14 - clamp(map.getZoom(), 9, 18));
  clouds = Array.from({ length: want }, () => ({ lng: c.lng + rand(-span, span) * 1.6, lat: c.lat + rand(-span, span), r: rand(250, 900) * Math.pow(2, 15 - clamp(map.getZoom(), 10, 18)) * 0.5, a: rand(0.5, 1) }));
}
// soft cloud sprite for the sky band
const puff = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  for (let i = 0; i < 9; i++) { const px = rand(30, 98), py = rand(44, 84), r = rand(22, 40), gr = x.createRadialGradient(px, py, 0, px, py, r);
    gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128); }
  return c; })();
const flake = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  // white flake with a faint cool shadow rim, so it still reads over a pale snowy map
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.42, 'rgba(255,255,255,.95)'); gr.addColorStop(0.58, 'rgba(70,84,110,.22)'); gr.addColorStop(1, 'rgba(70,84,110,0)'); x.fillStyle = gr; x.fillRect(0, 0, 32, 32); return c; })();
const sky = Array.from({ length: 7 }, () => ({ x: Math.random(), y: rand(0.02, 0.2), s: rand(0.6, 1.3), v: rand(0.6, 1.4) }));

addEventListener('gps-perf', () => { if (!(window.gpsPerf?.level > 1)) wake(); });
// a soft round shadow, made once: a new gradient for every cloud in every picture was the dearest part of a cloudy sky
const shade = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgb(18,26,38)'); gr.addColorStop(1, 'rgba(18,26,38,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128); return c; })();
let running = false, last = 0, bolt = null, nextBolt = 3;
/* Battery and smoothness rule: this picture covers the whole screen, so every redraw costs, also when nothing moves.
   Rain, snow and storms: 30 pictures a second. Clouds, sun and fog only: while the map moves, slowly for 20 s after a
   touch, then the sky rests. During a trip a sky without rain or snow only follows the map. */
const FALL = ['rain', 'snow', 'hail', 'storm'], SEEN = [...FALL, 'fog', 'dark', 'sun', 'cloud'];
let touched = performance.now(), moved = 0;
function pace() { // ms until the next picture, 0 = rest
  const now = performance.now(), lv = window.gpsPerf?.level || 0;
  if (now - moved < 250 || FALL.some(k => FX[k] > 0.02 || target[k] > 0.02) || SEEN.some(k => Math.abs(FX[k] - target[k]) > 0.02)) return lv ? 60 : 33;
  if (W.preview) return 100;
  return !lv && !S.nav && now - touched < 20000 ? 100 : 0;
}
map.on('move', () => { moved = performance.now(); wake(); });
addEventListener('pointerdown', () => { touched = performance.now(); wake(); }, { capture: true, passive: true });
addEventListener('resize', () => wake()); // a new size wipes the canvas
function wake() { if (!running && !reduced && !(window.gpsPerf?.level > 1) && SEEN.some(k => FX[k] > 0.02 || target[k] > 0.02)) { running = true; last = performance.now(); requestAnimationFrame(frame); } }
function frame(ts) {
  const real = clamp((ts - last) / 1000, 0, 1), dt = Math.min(0.05, real); last = ts;
  if (document.hidden) { running = false; return; }
  // ease toward the target weather (a few seconds), like the sky changing for real
  const k = 1 - Math.exp(-real * 0.8); // by real time, so slow devices change weather as fast as quick ones
  for (const key of ['rain', 'snow', 'hail', 'cloud', 'fog', 'dark', 'storm', 'wind', 'sun', 'ice']) FX[key] += (target[key] - FX[key]) * k;
  if (W.preview && Date.now() > W.previewT) { W.preview = null; applyLive(); renderPreview(); }
  const nav = S.nav ? 0.6 : 1; // keep the road readable while driving
  draw(dt, nav);
  const busy = SEEN.some(k => FX[k] > 0.02 || target[k] > 0.02);
  const lv = window.gpsPerf?.level || 0; // slower devices: a calmer sky, then none (the forecast and road warnings stay)
  const next = pace();
  if (busy && lv < 2) next ? setTimeout(() => requestAnimationFrame(frame), next - 8) : running = false; // at rest the last picture stays
  else { running = false; g.clearRect(0, 0, Wpx, Hpx); veil.style.opacity = '0'; }
}

function draw(dt, nav) {
  g.clearRect(0, 0, Wpx, Hpx);
  const pitch = map.getPitch(), pk = clamp(pitch / 75, 0, 1), brg = map.getBearing();
  // wind across the screen: the real wind direction turned into the map's current bearing
  const rel = (FX.windTo - brg) * Math.PI / 180, wx = Math.sin(rel) * FX.wind, wy = -Math.cos(rel) * FX.wind * (1 - pk);
  const night = S.style === 'neon' || FX.night;

  // 1. cloud shadows on the ground
  if (FX.cloud > 0.05 && map.getZoom() > 9) {
    seedClouds();
    const z = map.getZoom(), mpp = 40075016 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** z);
    const ms = FX.wind / 3.6, dLng = ms * dt * Math.sin(FX.windTo * Math.PI / 180) / (111320 * Math.cos(map.getCenter().lat * Math.PI / 180)), dLat = ms * dt * Math.cos(FX.windTo * Math.PI / 180) / 110540;
    const b = map.getBounds(), padLng = (b.getEast() - b.getWest()) * 0.6, padLat = (b.getNorth() - b.getSouth()) * 0.6;
    for (const c of clouds) {
      c.lng += dLng * 6; c.lat += dLat * 6; // a bit faster than real so the motion reads on screen
      if (c.lng < b.getWest() - padLng || c.lng > b.getEast() + padLng || c.lat < b.getSouth() - padLat || c.lat > b.getNorth() + padLat) {
        // re-enter upwind
        const up = (FX.windTo + 180) * Math.PI / 180, cc = map.getCenter();
        c.lng = cc.lng + Math.sin(up) * padLng * 1.2 + rand(-padLng, padLng) * Math.abs(Math.cos(up));
        c.lat = cc.lat + Math.cos(up) * padLat * 1.2 + rand(-padLat, padLat) * Math.abs(Math.sin(up));
      }
      const p = map.project([c.lng, c.lat]); if (p.y < Hpx * 0.18 * pk) continue;
      const rpx = c.r / mpp * (0.5 + p.y / Hpx); if (rpx < 8) continue;
      const a = (night ? 0.1 : 0.2) * c.a * clamp(FX.cloud, 0, 1) * (1 - FX.fog * 0.5) * nav;
      const rx = rpx * 1.6, ry = rpx * (0.6 + 0.4 * (1 - pk)); if (p.x + rx < 0 || p.x - rx > Wpx || p.y + ry < 0 || p.y - ry > Hpx) continue; // off the screen
      g.globalAlpha = a; g.drawImage(shade, p.x - rx, p.y - ry, rx * 2, ry * 2);
    }
    g.globalAlpha = 1;
  } else if (clouds.length && FX.cloud < 0.05) clouds = [];

  // 2. clouds drifting in the sky band when the view is tilted toward the horizon
  if (pk > 0.6 && FX.cloud > 0.1) {
    const a = clamp((pk - 0.6) * 2.5, 0, 1) * clamp(FX.cloud, 0, 1);
    for (const s of sky) {
      s.x += (wx >= 0 ? 1 : -1) * dt * 0.004 * s.v * (0.5 + FX.wind / 20); if (s.x > 1.3) s.x = -0.3; if (s.x < -0.3) s.x = 1.3;
      const w = 260 * s.s * (Wpx / 900 + 0.4);
      g.globalAlpha = a * (night ? 0.18 : 0.55) * (FX.dark > 0.3 ? 0.7 : 1);
      g.drawImage(puff, s.x * Wpx - w / 2, s.y * Hpx - w * 0.3, w, w * 0.6);
    }
    g.globalAlpha = 1;
  }

  // 3. sun: warm glow and a soft lens flare in the sky when it's sunny
  if (FX.sun > 0.05 && pk > 0.45) {
    const a = FX.sun * clamp((pk - 0.45) * 2, 0, 1) * 0.55 * nav, sx = Wpx * 0.78, sy = Hpx * 0.06;
    let gr = g.createRadialGradient(sx, sy, 0, sx, sy, Math.max(Wpx, Hpx) * 0.55);
    gr.addColorStop(0, `rgba(255,236,190,${a})`); gr.addColorStop(0.25, `rgba(255,214,150,${a * 0.35})`); gr.addColorStop(1, 'rgba(255,214,150,0)');
    g.fillStyle = gr; g.fillRect(0, 0, Wpx, Hpx);
    for (const [f, r, al] of [[0.35, 26, 0.12], [0.6, 14, 0.16], [0.85, 40, 0.07]]) {
      const fx = sx + (Wpx / 2 - sx) * f * 2, fy = sy + (Hpx / 2 - sy) * f * 2;
      gr = g.createRadialGradient(fx, fy, 0, fx, fy, r); gr.addColorStop(0, `rgba(255,240,210,${al * FX.sun})`); gr.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = gr; g.fillRect(fx - r, fy - r, r * 2, r * 2);
    }
  }

  // 4. precipitation
  const area = Wpx * Hpx / (390 * 844);
  const nRain = Math.min(MAXP, Math.round(FX.rain * 520 * area * nav)), nSnow = Math.min(MAXP, Math.round(FX.snow * 380 * area * nav)), nHail = Math.min(300, Math.round(FX.hail * 120 * area * nav));
  if (nRain > 0) {
    const len = 9 + 24 * pk, fall = (900 + 500 * pk) * dt, slant = wx * 6, tilt = slant / (900 + 500 * pk);
    g.strokeStyle = night ? 'rgba(170,205,255,.55)' : 'rgba(225,235,248,.6)'; g.lineWidth = 1.1; g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < nRain; i++) {
      const z = 0.5 + P.z[i];
      P.y[i] += fall * z / Hpx; P.x[i] += slant * dt * z / Wpx + wy * 0;
      if (P.y[i] > 1) { P.y[i] -= 1.05; P.x[i] = Math.random();
        // tiny splash rings where drops hit the ground (most visible from above)
        if (splash.length < 90 && Math.random() < 0.25 * (1.2 - pk)) splash.push({ x: Math.random() * Wpx, y: Hpx * (pk * 0.35 + Math.random() * (1 - pk * 0.35)), t: 0 }); }
      if (P.x[i] > 1.05) P.x[i] -= 1.1; if (P.x[i] < -0.05) P.x[i] += 1.1;
      const x = P.x[i] * Wpx, y = P.y[i] * Hpx, l = len * z;
      g.moveTo(x, y); g.lineTo(x - tilt * l, y - l);
    }
    g.stroke();
    g.strokeStyle = night ? 'rgba(170,205,255,.5)' : 'rgba(235,242,250,.55)'; g.lineWidth = 1;
    for (let i = splash.length - 1; i >= 0; i--) { const s = splash[i]; s.t += dt; if (s.t > 0.35) { splash.splice(i, 1); continue; }
      const r = 2 + s.t * 18, k = 1 - s.t / 0.35; g.globalAlpha = k; g.beginPath(); g.ellipse(s.x, s.y, r, r * (0.35 + 0.65 * (1 - pk)), 0, 0, Math.PI * 2); g.stroke(); }
    g.globalAlpha = 1;
  } else splash.length = 0;
  if (nSnow > 0) {
    const t = performance.now() / 1000;
    for (let i = 0; i < nSnow; i++) {
      const z = 0.4 + P.z[i] * 0.9, j = MAXP - 1 - i;
      P.y[j] += (40 + 60 * pk) * z * dt / Hpx * (1 + FX.snow * 0.3); P.x[j] += (wx * 2.2 * z + Math.sin(t * 1.3 + i) * 14) * dt / Wpx;
      if (P.y[j] > 1) { P.y[j] -= 1.02; P.x[j] = Math.random(); } if (P.x[j] > 1.03) P.x[j] -= 1.06; if (P.x[j] < -0.03) P.x[j] += 1.06;
      const r = (2.4 + 4.2 * z) * (0.8 + 0.3 * pk); g.globalAlpha = 0.5 + 0.5 * P.s[j]; g.drawImage(flake, P.x[j] * Wpx - r, P.y[j] * Hpx - r, r * 2, r * 2);
    }
    g.globalAlpha = 1;
  }
  if (nHail > 0) {
    g.fillStyle = 'rgba(240,248,255,.95)';
    for (let i = 0; i < nHail; i++) { const j = 400 + i;
      P.y[j] += 1500 * dt * (0.6 + P.z[j]) / Hpx; P.x[j] += wx * 4 * dt / Wpx;
      if (P.y[j] > 1) { P.y[j] -= 1.05; P.x[j] = Math.random(); } if (P.x[j] > 1.02) P.x[j] -= 1.04; if (P.x[j] < -0.02) P.x[j] += 1.04;
      g.beginPath(); g.arc(P.x[j] * Wpx, P.y[j] * Hpx, 1.6 + 2.2 * P.s[j], 0, Math.PI * 2); g.fill(); }
  }

  // 5. lightning: jagged bolt in the sky + a white flash, thunder a moment later
  if (FX.storm > 0.4) {
    nextBolt -= dt;
    if (nextBolt <= 0) { nextBolt = rand(4, 12); strike(); }
    if (bolt) { bolt.t += dt; const a = bolt.t < 0.08 ? 1 : bolt.t < 0.16 ? 0.3 : bolt.t < 0.24 ? 0.9 : Math.max(0, 1 - (bolt.t - 0.24) * 5);
      if (a <= 0) bolt = null; else { g.save(); g.shadowColor = 'rgba(190,210,255,.95)'; g.shadowBlur = 18; g.strokeStyle = `rgba(245,248,255,${a})`;
        for (const br of bolt.paths) { g.lineWidth = br.w; g.beginPath(); br.p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); } g.restore(); } }
  }

  // 6. veil: fog closing in (pale), dark storm light, or a slight dim under clouds
  const pale = FX.fog > 0.35 || FX.snow > 0.5;
  const op = clamp(pale ? FX.fog * 0.85 + FX.snow * 0.12 : FX.dark * 0.85 + FX.rain * 0.08, 0, 0.85) * nav;
  veil.style.opacity = op.toFixed(3);
  veil.className = pale ? 'pale' : night ? 'night' : '';
  if (pale) veil.style.setProperty('--fogTop', String(0.35 + 0.65 * pk));
  sound(dt);
}
function strike() {
  const x0 = rand(0.15, 0.85) * Wpx, y1 = Hpx * rand(0.25, 0.55), paths = [];
  const branch = (x, y, yEnd, w, depth) => { const p = [[x, y]]; while (y < yEnd) { y += rand(10, 26); x += rand(-16, 16); p.push([x, y]);
    if (depth < 2 && Math.random() < 0.12) branch(x, y, y + rand(30, 90), w * 0.5, depth + 1); } paths.push({ p, w }); };
  branch(x0, -10, y1, 2.6, 0); bolt = { t: 0, paths };
  flash.style.transition = 'none'; flash.style.opacity = String(S.nav ? 0.22 : 0.42);
  requestAnimationFrame(() => { flash.style.transition = 'opacity .7s ease-out'; flash.style.opacity = '0'; });
  if (W.sound) setTimeout(thunder, rand(400, 2600));
}

/* ---------------- sound: rain hiss and thunder (off by default, it would cover the voice) ---------------- */
let AC = null, rainGain = null;
function audio() {
  if (AC) return AC; try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  const len = AC.sampleRate * 2, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
  let b = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = (b + 0.02 * w) / 1.02; d[i] = w * 0.5 + b * 3; }
  AC.noise = buf;
  const src = AC.createBufferSource(); src.buffer = buf; src.loop = true;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.4;
  rainGain = AC.createGain(); rainGain.gain.value = 0; src.connect(f).connect(rainGain).connect(AC.destination); src.start();
  return AC;
}
function sound() {
  if (!W.sound) { if (rainGain) rainGain.gain.value = 0; return; }
  if (!audio()) return;
  rainGain.gain.value = clamp((FX.rain + FX.hail * 0.8) * 0.12 * (S.nav ? 0.5 : 1), 0, 0.18);
}
function thunder() {
  if (!audio()) return; const t = AC.currentTime;
  const src = AC.createBufferSource(); src.buffer = AC.noise; const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 160;
  const gn = AC.createGain(); gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(0.9, t + 0.08); gn.gain.exponentialRampToValueAtTime(0.25, t + 0.9); gn.gain.exponentialRampToValueAtTime(0.001, t + 3.2);
  src.connect(f).connect(gn).connect(AC.destination); src.start(t); src.stop(t + 3.3);
}

/* ---------------- animated rain radar ---------------- */
const R = { frames: [], i: 0, timer: null, provider: '', at: 0 };
const GEOMET = 'https://geo.weather.gc.ca/geomet';
const inNA = ([lng, lat]) => lat > 18 && lat < 75 && lng > -170 && lng < -50;
async function radarFrames() {
  const p = here(), cold = (W.data?.current?.temperature_2m ?? 5) <= 0.5;
  if (inNA(p)) {
    try {
      const layer = cold ? 'RADAR_1KM_RSNO' : 'RADAR_1KM_RRAI';
      const x = await (await fetch(`${GEOMET}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${layer}`)).text();
      const m = x.match(/<Dimension[^>]*name="time"[^>]*>([^<]+)</); if (!m) throw 0;
      const [a, b, step] = m[1].trim().split('/'), stepMin = +(step.match(/(\d+)M/) || [0, 6])[1], end = Date.parse(b), start = Date.parse(a);
      const frames = []; for (let t = end; t >= start && frames.length < 12; t -= stepMin * 60e3) frames.unshift(new Date(t).toISOString().replace('.000', ''));
      R.provider = 'eccc';
      return frames.map(t => ({ id: 'wxr-' + t.replace(/\W/g, ''), time: Date.parse(t), maxzoom: 12, tiles: [`${GEOMET}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${layer}&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=TRUE&TIME=${t}`] }));
    } catch { /* fall through to RainViewer */ }
  }
  const j = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
  R.provider = 'rv';
  return (j.radar?.past || []).slice(-8).map(f => ({ id: 'wxr-' + f.time, time: f.time * 1000, maxzoom: 7, tiles: [`${j.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`] }));
}
function radarAttach() {
  if (!W.radar || !R.frames.length || !map.getStyle?.()) return;
  const before = map.getStyle().layers.find(l => l.type === 'symbol' || l.id.startsWith('route'))?.id;
  R.frames.forEach((f, i) => {
    try {
      if (!map.getSource(f.id)) map.addSource(f.id, { type: 'raster', tiles: f.tiles, tileSize: 256, maxzoom: f.maxzoom,
        attribution: R.provider === 'eccc' ? 'Radar: Environment and Climate Change Canada' : 'Radar: RainViewer' });
      if (!map.getLayer(f.id)) map.addLayer({ id: f.id, type: 'raster', source: f.id, paint: { 'raster-opacity': i === R.i ? 0.72 : 0, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, before);
    } catch {}
  });
}
function radarDetach() { for (const f of R.frames) { try { if (map.getLayer(f.id)) map.removeLayer(f.id); if (map.getSource(f.id)) map.removeSource(f.id); } catch {} } }
async function radarOn(on) {
  W.radar = on; clearInterval(R.timer); chip.hidden = !on;
  if (!on) { radarDetach(); R.frames = []; renderRadarBtn(); return; }
  renderRadarBtn(L('Loading radar…', 'Chargement du radar…'));
  try { radarDetach(); R.frames = await radarFrames(); R.i = R.frames.length - 1; } catch { R.frames = []; }
  if (!R.frames.length) { W.radar = false; chip.hidden = true; toast(L('Radar not available right now', 'Radar indisponible pour le moment')); renderRadarBtn(); return; }
  radarAttach(); R.at = Date.now();
  // loop the last hour, pausing a moment on the newest image
  let hold = 0;
  R.timer = setInterval(() => {
    if (!W.radar) return;
    if (R.i === R.frames.length - 1 && hold++ < 3) { showFrame(); return; } hold = 0;
    R.i = (R.i + 1) % R.frames.length; showFrame();
    if (Date.now() - R.at > 6 * 60e3) radarOn(true); // fresh frames every 6 minutes
  }, 450);
  showFrame(); renderRadarBtn();
}
function showFrame() {
  R.frames.forEach((f, i) => { try { map.setPaintProperty(f.id, 'raster-opacity', i === R.i ? 0.72 : 0); } catch {} });
  const f = R.frames[R.i]; if (f) chip.querySelector('b').textContent = hhmm(new Date(f.time));
  chip.querySelector('i').style.width = ((R.i + 1) / R.frames.length * 100) + '%';
}
const chip = document.createElement('button'); chip.id = 'wxRadarChip'; chip.hidden = true;
chip.innerHTML = `<span>${L('Radar', 'Radar')}</span><b>--:--</b><em><i></i></em><span aria-hidden="true">&times;</span>`;
chip.setAttribute('aria-label', L('Rain radar, tap to hide', 'Radar de pluie, toucher pour cacher'));
chip.addEventListener('click', () => radarOn(false));
document.body.appendChild(chip);

/* ---------------- weather along the route ---------------- */
const RSRC = 'wx-route';
function routeLayer() {
  if (!map.getStyle?.()) return;
  try {
    if (!map.getSource(RSRC)) map.addSource(RSRC, { type: 'geojson', data: routeFC() });
    if (!map.getLayer('wx-route')) map.addLayer({ id: 'wx-route', type: 'symbol', source: RSRC, layout: {
      'text-field': ['get', 't'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-anchor': 'bottom', 'text-offset': [0, -0.6], 'text-allow-overlap': false, 'symbol-sort-key': ['get', 'r'] },
      paint: { 'text-color': '#ffffff', 'text-halo-color': ['get', 'c'], 'text-halo-width': 3.2 } });
  } catch {}
}
function routeFC() {
  const show = W.route && S.route && !S.nav;
  return { type: 'FeatureCollection', features: show ? W.route.pts.filter(p => p.bad || p.i % 2 === 0).map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p.ll },
    properties: { t: `${p.ic} ${Math.round(p.temp)}°`, c: p.bad ? '#d93025' : '#1d4ed8', r: p.bad ? 0 : 1 } })) : [] };
}
function sample(coords, n) {
  let total = 0; const cum = [0]; for (let i = 1; i < coords.length; i++) { total += hav(coords[i - 1], coords[i]); cum.push(total); }
  const out = []; let j = 1;
  for (let k = 0; k <= n; k++) { const d = total * k / n; while (j < coords.length - 1 && cum[j] < d) j++;
    const a = coords[j - 1], b = coords[j], seg = cum[j] - cum[j - 1] || 1, f = clamp((d - cum[j - 1]) / seg, 0, 1);
    out.push({ ll: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], d, frac: d / total }); }
  return { out, total };
}
async function routeWeather() {
  const r = S.route; if (!r?.geometry?.coordinates?.length) { if (W.route) { W.route = null; map.getSource(RSRC)?.setData(routeFC()); if (W.open) render(); } return; }
  const key = r.geometry.coordinates.length + ':' + Math.round(r.distance || 0);
  if (key === W.routeKey && Date.now() - (W.route?.t || 0) < 20 * 60e3) return;
  if (!navigator.onLine || (r.distance || 0) < 3000) return;
  W.routeKey = key;
  const n = clamp(Math.round((r.distance || 0) / 25000), 3, 12), { out, total } = sample(r.geometry.coordinates, n), start = Date.now();
  try {
    const u = `${OM}?latitude=${out.map(p => p.ll[1].toFixed(3)).join(',')}&longitude=${out.map(p => p.ll[0].toFixed(3)).join(',')}&timeformat=unixtime&timezone=GMT&forecast_days=3`
      + '&hourly=temperature_2m,weather_code,precipitation,snowfall,visibility,wind_gusts_10m,is_day';
    let j = await (await fetch(u)).json(); if (!Array.isArray(j)) j = [j];
    const pts = out.map((p, i) => {
      const eta = start + (r.duration || total / 20) * 1000 * p.frac, h = j[i]?.hourly; if (!h) return null;
      let k = h.time.findIndex(t => t * 1000 > eta) - 1; if (k < 0) k = 0;
      const code = h.weather_code[k], kind = kindOf(code), temp = h.temperature_2m[k], vis = h.visibility?.[k], gust = h.wind_gusts_10m?.[k], pr = h.precipitation?.[k] || 0;
      const why = [];
      if (kind === 'freezing') why.push(L('freezing rain', 'pluie verglaçante'));
      else if (temp <= 1 && temp >= -3 && pr > 0.1 && !kind.includes('snow')) why.push(L('black ice risk', 'risque de glace noire'));
      if (kind.includes('snow')) why.push(L('snow on the road', 'neige sur la route'));
      if (kind === 'heavy') why.push(L('heavy rain', 'forte pluie'));
      if (kind === 'storm' || kind === 'hail') why.push(L('thunderstorm', 'orage'));
      if (vis != null && vis < 1000) why.push(L('fog, under 1 km visibility', 'brouillard, visibilité sous 1 km'));
      if (gust != null && gust >= 70) why.push(L(`gusts ${Math.round(gust)} km/h`, `rafales ${Math.round(gust)} km/h`));
      return { i, ll: p.ll, d: p.d, eta, kind, ic: icon(kind, h.is_day?.[k] !== 0), temp, why, bad: why.length > 0 };
    }).filter(Boolean);
    W.route = { pts, t: Date.now() };
    map.getSource(RSRC)?.setData(routeFC()); routeLayer();
    const bad = pts.filter(p => p.bad);
    if (bad.length && !S.nav) toast(L(`Weather on your route: ${bad[0].why[0]} around ${hhmm(new Date(bad[0].eta))}`, `Météo sur votre trajet : ${bad[0].why[0]} vers ${hhmm(new Date(bad[0].eta))}`), 5200);
    renderFab(); if (W.open) render();
  } catch { W.routeKey = ''; }
}
// while driving: warn once, about 15 km before bad weather on the road ahead
function routeWarn() {
  if (!S.nav || !W.route || !S.pos) return;
  const me = [S.pos.lng, S.pos.lat];
  for (const p of W.route.pts) {
    if (!p.bad || W.warned[p.i + ':' + W.routeKey]) continue;
    const d = hav(me, p.ll); if (d > 16000 || d < 1500) continue;
    W.warned[p.i + ':' + W.routeKey] = 1;
    const km = Math.round(d / 1000), what = p.why[0];
    const msg = L(`Weather ahead: ${what} in ${km} kilometres`, `Météo devant : ${what} dans ${km} kilomètres`);
    toast(`${p.ic} ${msg}`, 6000); say(msg); break;
  }
}
let wxSent = {};
setInterval(() => { routeWeather(); routeWarn(); if (W.route && !S.route) W.route = null;
  const src = map.getSource(RSRC), d = src && routeFC(), k = d && JSON.stringify(d); if (src && (k !== wxSent.k || src !== wxSent.src)) { src.setData(d); wxSent = { k, src }; } }, 4000); // only when it changed: each update redraws the map

/* ---------------- button + panel ---------------- */
const fab = document.createElement('button'); fab.id = 'btnWx'; fab.className = 'fab'; fab.title = L('Weather', 'Météo');
fab.setAttribute('aria-label', L('Weather', 'Météo'));
fab.innerHTML = '<span class="wxIc">⛅</span><small class="wxT">--°</small>';
$('tools').insertBefore(fab, $('btnLocate'));
function renderFab() {
  const c = W.data?.current; if (!c) return;
  const k = kindOf(c.weather_code);
  fab.querySelector('.wxIc').textContent = icon(k, c.is_day !== 0);
  fab.querySelector('.wxT').textContent = Math.round(c.temperature_2m) + '°';
  fab.classList.toggle('alert', !!W.route?.pts.some(p => p.bad));
}

const panel = document.createElement('section'); panel.id = 'wxPanel'; panel.className = 'card'; panel.hidden = true; panel.setAttribute('aria-label', L('Weather', 'Météo'));
document.body.appendChild(panel);
fab.addEventListener('click', () => (W.open ? close() : open()));
function open() {
  loadRoads();
  W.open = true; panel.hidden = false; fab.classList.add('active'); document.body.classList.add('wxOn');
  $('layerMenu').hidden = true; for (const id of ['npClose', 'spClose']) { const b = $(id); if (b && !b.closest('[hidden]')) b.click(); }
  render(); load();
}
function close() { W.open = false; panel.hidden = true; fab.classList.remove('active'); document.body.classList.remove('wxOn'); }

function nowcast() {
  const m = W.data?.minutely_15; if (!m?.time) return '';
  // Open-Meteo gives local times: shift by the place's UTC offset
  const now = Date.now();
  const off = (W.data.utc_offset_seconds || 0) * 1000, local = t => Date.parse(t + 'Z') - off;
  const fut = m.time.map((t, i) => ({ t: local(t), p: m.precipitation[i] || 0 })).filter(r => r.t > now - 15 * 60e3);
  if (!fut.length) return '';
  const wet = fut[0].p > 0.05, flip = fut.findIndex(r => (r.p > 0.05) !== wet), snow = (W.data.current?.temperature_2m ?? 5) <= 0.5;
  const what = snow ? L('Snow', 'Neige') : L('Rain', 'Pluie');
  if (flip < 0) return wet ? L(`${what} for the next ${Math.round(fut.length / 4)} hours`, `${what} pour les ${Math.round(fut.length / 4)} prochaines heures`) : L('No rain or snow in the next 3 hours', 'Pas de pluie ni de neige d\u2019ici 3 heures');
  const min = Math.max(5, Math.round((fut[flip].t - now) / 60e3 / 5) * 5);
  return wet ? L(`${what} stopping in about ${min} min`, `${what} qui cesse dans environ ${min} min`) : L(`${what} starting in about ${min} min`, `${what} qui commence dans environ ${min} min`);
}
const dirs = () => fr() ? ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function render() {
  const d = W.data, c = d?.current;
  if (!c) { panel.innerHTML = `<div class="npHead"><b>${L('Weather', 'Météo')}</b><button class="npIcon" id="wxClose" aria-label="${L('Close', 'Fermer')}">&times;</button></div><p class="muted">${navigator.onLine ? L('Loading the weather…', 'Chargement de la météo…') : L('Weather needs a connection the first time.', 'La météo a besoin d\u2019une connexion la première fois.')}</p>`; wire(); return; }
  const k = kindOf(c.weather_code), day = c.is_day !== 0, off = (d.utc_offset_seconds || 0) * 1000, local = t => new Date(Date.parse(t + 'Z') - off);
  const age = Math.round((Date.now() - d.got) / 60e3);
  const hours = (d.hourly?.time || []).map((t, i) => ({ t: local(t), k: kindOf(d.hourly.weather_code[i]), temp: d.hourly.temperature_2m[i], pp: d.hourly.precipitation_probability?.[i], day: d.hourly.is_day?.[i] !== 0 }))
    .filter(h => h.t > Date.now() - 3600e3).slice(0, 12);
  const days = (d.daily?.time || []).map((t, i) => ({ t: new Date(t + 'T12:00'), k: kindOf(d.daily.weather_code[i]), hi: d.daily.temperature_2m_max[i], lo: d.daily.temperature_2m_min[i], pp: d.daily.precipitation_probability_max?.[i] }));
  const sr = d.daily?.sunrise?.[0] && local(d.daily.sunrise[0]), ss = d.daily?.sunset?.[0] && local(d.daily.sunset[0]);
  const wdir = dirs()[Math.round((c.wind_direction_10m || 0) / 45) % 8];
  const ice = c.temperature_2m <= 1 && c.temperature_2m >= -4 && ((c.precipitation || 0) > 0 || (c.relative_humidity_2m || 0) > 92);
  const nc = nowcast();
  const rt = W.route?.pts || [];
  panel.innerHTML = `
  <div class="npHead"><b>${L('Weather', 'Météo')}</b><button class="npIcon" id="wxRefresh" aria-label="${L('Refresh', 'Actualiser')}" title="${L('Refresh', 'Actualiser')}">&#8635;</button><button class="npIcon" id="wxClose" aria-label="${L('Close', 'Fermer')}">&times;</button></div>
  <div class="wxNow k-${k}${day ? '' : ' night'}">
    <div class="wxBig">${icon(k, day)}</div>
    <div class="wxMain"><b>${Math.round(c.temperature_2m)}°</b><span>${esc(label(k))}</span><small>${L('Feels like', 'Ressenti')} ${Math.round(c.apparent_temperature)}° · ${L('Humidity', 'Humidité')} ${c.relative_humidity_2m}%</small></div>
  </div>
  ${ice ? `<p class="wxWarn">🧊 ${L('Roads may be icy: near freezing with moisture. Drive gently.', 'Routes possiblement glacées : près du point de congélation avec humidité. Conduisez doucement.')}</p>` : ''}
  ${nc ? `<p class="wxCast">${esc(nc)}</p>` : ''}
  <div class="wxFacts">
    <div><span class="wxArrow" style="transform:rotate(${((c.wind_direction_10m || 0) + 180) % 360}deg)">↑</span><b>${Math.round(c.wind_speed_10m)} km/h</b><small>${L('Wind', 'Vent')} ${wdir}${c.wind_gusts_10m ? ` · ${L('gusts', 'rafales')} ${Math.round(c.wind_gusts_10m)}` : ''}</small></div>
    <div><span>👁️</span><b>${c.visibility != null ? (c.visibility >= 10000 ? '10+ km' : c.visibility >= 1000 ? gpsDec((c.visibility / 1000).toFixed(1)) + ' km' : Math.round(c.visibility) + ' m') : '–'}</b><small>${L('Visibility', 'Visibilité')}</small></div>
    <div><span>🌅</span><b>${sr ? hhmm(sr) : '–'}</b><small>${L('Sunset', 'Coucher')} ${ss ? hhmm(ss) : '–'}</small></div>
  </div>
  <div class="wxHours">${hours.map(h => `<div><small>${h.t.getHours()}h</small><span>${icon(h.k, h.day)}</span><b>${Math.round(h.temp)}°</b><small class="pp">${h.pp ? h.pp + '%' : ''}</small></div>`).join('')}</div>
  <ul class="wxDays">${days.map((x, i) => `<li><span class="dn">${i === 0 ? L('Today', 'Auj.') : x.t.toLocaleDateString(fr() ? 'fr-CA' : 'en-CA', { weekday: 'short' })}</span><span>${icon(x.k)}</span><span class="pp">${x.pp ? x.pp + '%' : ''}</span><span class="lo">${Math.round(x.lo)}°</span><i style="--a:${clamp((x.lo + 30) / 70, 0, 1)};--b:${clamp((x.hi + 30) / 70, 0, 1)}"></i><span class="hi">${Math.round(x.hi)}°</span></li>`).join('')}</ul>
  ${S.route ? `<h3>${L('Along your route', 'Sur votre trajet')}</h3>${rt.length ? `<ul class="wxRoute">${rt.map(p => `<li class="${p.bad ? 'bad' : ''}"><span>${p.ic}</span><div><b>${Math.round(p.temp)}° · ${esc(label(p.kind))}</b><small>${(p.d / 1000).toFixed(0)} km · ${L('around', 'vers')} ${hhmm(new Date(p.eta))}${p.why.length ? ' · <em>' + esc(p.why.join(', ')) + '</em>' : ''}</small></div></li>`).join('')}</ul>` : `<p class="muted small">${L('Checking the weather along the way…', 'Vérification de la météo sur le trajet…')}</p>`}` : ''}
  <h3>${L('On the map', 'Sur la carte')}</h3>
  <button id="wxRadar" class="wide${W.radar ? '' : ' ghost'}"></button>
  <label class="row"><input type="checkbox" id="wxFxOn" ${W.fxOn ? 'checked' : ''}> ${L('Show the live weather on the map (rain, snow, fog, storms)', 'Montrer la météo en direct sur la carte (pluie, neige, brouillard, orages)')}</label>
  <label class="row"><input type="checkbox" id="wxRoads" ${RC.show ? 'checked' : ''}> ${L('Icy and snowy roads on the map (Québec 511)', 'Routes glacées et enneigées sur la carte (Québec 511)')}</label>
  <div class="wxLegend">${[['#c026d3', L('Ice', 'Glace')], ['#2563eb', L('Snow', 'Neige')], ['#60a5fa', L('Partly snowy', 'Partiellement enneigée')], ['#06b6d4', L('Wet', 'Mouillée')]].map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</div>
  <label class="row"><input type="checkbox" id="wxAuto" ${W.auto ? 'checked' : ''}> ${L('Night map after sunset, day map at sunrise', 'Carte de nuit au coucher du soleil, de jour au lever')}</label>
  <label class="row"><input type="checkbox" id="wxSound" ${W.sound ? 'checked' : ''}> ${L('Rain and thunder sounds', 'Sons de pluie et de tonnerre')}</label>
  <h3>${L('Preview the effects', 'Aperçu des effets')}</h3>
  <div id="wxPrev" class="wxPrev"></div>
  <p class="muted small">${L(`Updated ${age < 1 ? 'just now' : age + ' min ago'}`, `Mis à jour ${age < 1 ? 'à l\u2019instant' : 'il y a ' + age + ' min'}`)} · ${L('Weather', 'Météo')}: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · Radar: ${R.provider === 'rv' ? 'RainViewer' : L('Environment Canada', 'Environnement Canada')}</p>`;
  wire(); renderRadarBtn(); renderPreview();
}
function wire() {
  $('wxClose')?.addEventListener('click', close);
  $('wxRefresh')?.addEventListener('click', () => { load(true); W.routeKey = ''; routeWeather(); });
  $('wxRadar')?.addEventListener('click', () => radarOn(!W.radar));
  $('wxFxOn')?.addEventListener('change', e => { W.fxOn = e.target.checked; store.set('wx.fx', W.fxOn); applyLive(); });
  $('wxRoads')?.addEventListener('change', e => { RC.show = e.target.checked; store.set('wx.roads', RC.show); if (RC.show) loadRoads(true); map.getSource('wx-roads')?.setData(RC.show && RC.fc ? RC.fc : { type: 'FeatureCollection', features: [] }); });
  $('wxAuto')?.addEventListener('change', e => { W.auto = e.target.checked; store.set('wx.auto', W.auto); W.phase = null; autoDayNight(); });
  $('wxSound')?.addEventListener('change', e => { W.sound = e.target.checked; store.set('wx.sound', W.sound); if (W.sound) audio()?.resume?.(); });
}
function renderRadarBtn(txt) {
  const b = $('wxRadar'); if (!b) return;
  b.textContent = txt || (W.radar ? L('Hide rain radar', 'Cacher le radar') : L('Show animated rain radar', 'Voir le radar animé'));
  b.classList.toggle('ghost', !W.radar);
}
const PREV = ['clear', 'partly', 'rain', 'heavy', 'snow', 'heavysnow', 'freezing', 'fog', 'storm', 'hail'];
function renderPreview() {
  const box = $('wxPrev'); if (!box) return;
  box.innerHTML = PREV.map(k => `<button data-k="${k}" aria-pressed="${W.preview === k}">${KINDS[k].ic}<small>${esc(label(k))}</small></button>`).join('');
  box.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.k; W.preview = W.preview === k ? null : k; W.previewT = Date.now() + 25e3;
    clouds = []; applyLive(); seedClouds(true); renderPreview();
    if (W.preview && window.innerWidth < 760) close(); // see it full screen on a phone
    if (W.preview) toast(L(`Preview: ${label(k)} for 25 s`, `Aperçu : ${label(k)} pendant 25 s`));
  }));
}

/* ---------------- road conditions + "be prudent, slow down" while driving ----------------
   Québec: the MTQ's official winter road conditions, live (Québec 511 open data, CC BY 4.0: icy, snow covered,
   snow packed, wet, poor visibility), drawn on the map. Everywhere: the live weather where you are (freezing rain,
   black ice risk, snow, heavy rain, fog, storms, strong gusts). When the road is bad, a card and the voice ask you to
   slow down, with a safe speed; it repeats only if you are still too fast. */
const MTQ_COND = 'https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wfs&version=2.0.0&request=GetFeature&typeNames=ms:conditions_routieres&outputFormat=geojson&srsName=EPSG:4326';
const QC = [-79.9, 44.9, -56.9, 62.7];
const inQC = ([x, y]) => x > QC[0] && x < QC[2] && y > QC[1] && y < QC[3];
// MTQ surface codes → how bad it is, safe-speed factor, colour on the map
const SURF = {
  G:   { lvl: 3, k: 0.55, c: '#c026d3', en: 'Icy road', fr: 'Chaussée glacée', ic: '🧊' },
  PG:  { lvl: 2, k: 0.7,  c: '#e879f9', en: 'Patches of ice', fr: 'Chaussée partiellement glacée', ic: '🧊' },
  E:   { lvl: 3, k: 0.6,  c: '#2563eb', en: 'Snow covered road', fr: 'Chaussée enneigée', ic: '❄️' },
  CND: { lvl: 3, k: 0.6,  c: '#1e3a8a', en: 'Packed snow on the road', fr: 'Neige durcie sur la chaussée', ic: '❄️' },
  PE:  { lvl: 2, k: 0.75, c: '#60a5fa', en: 'Partly snow covered road', fr: 'Chaussée partiellement enneigée', ic: '❄️' },
  PCND:{ lvl: 2, k: 0.75, c: '#3b82f6', en: 'Patches of packed snow', fr: 'Neige durcie par endroits', ic: '❄️' },
  Dm:  { lvl: 1, k: 0.9,  c: '#06b6d4', en: 'Wet road', fr: 'Chaussée mouillée', ic: '💧' }
};
const RC = { fc: null, t: 0, busy: false, cur: null, said: {}, lastSlow: 0, show: store.get('wx.roads', true) };
async function loadRoads(force) {
  if (RC.busy || !navigator.onLine || !inQC(here())) return;
  if (!force && RC.fc && Date.now() - RC.t < 15 * 60e3) return;
  RC.busy = true;
  try {
    const j = await (await fetch(MTQ_COND)).json();
    const feats = (j.features || []).filter(f => f.geometry).map(f => {
      const p = f.properties || {}, code = p.CodeEtatChaussee || p.CodeEtatCh, vis = p.CodeVisibilite || p.CodeVisibi, s = SURF[code];
      const lvl = Math.max(s?.lvl || 0, vis === 'N' ? 3 : vis === 'R' ? 2 : 0);
      if (!lvl) return null;
      return { type: 'Feature', geometry: f.geometry, properties: { code: code || '', vis: vis || '', lvl, c: s?.c || '#f59e0b',
        road: p.NomRoute || (p.NumeroRoute ? 'Route ' + p.NumeroRoute : '') } };
    }).filter(Boolean);
    RC.fc = { type: 'FeatureCollection', features: feats }; RC.t = Date.now();
    roadsLayer(); map.getSource('wx-roads')?.setData(RC.show ? RC.fc : { type: 'FeatureCollection', features: [] });
  } catch {} finally { RC.busy = false; }
}
function roadsLayer() {
  if (!map.getStyle?.() || !RC.fc) return;
  try {
    if (!map.getSource('wx-roads')) map.addSource('wx-roads', { type: 'geojson', data: RC.show ? RC.fc : { type: 'FeatureCollection', features: [] }, attribution: 'Road conditions: Québec 511 (MTQ)' });
    const before = map.getStyle().layers.find(l => l.id.startsWith('route'))?.id;
    if (!map.getLayer('wx-roads-case')) map.addLayer({ id: 'wx-roads-case', type: 'line', source: 'wx-roads', minzoom: 6, layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 3.2, 12, 6, 16, 9], 'line-opacity': 0.85 } }, before);
    if (!map.getLayer('wx-roads-glow')) map.addLayer({ id: 'wx-roads-glow', type: 'line', source: 'wx-roads', minzoom: 6,
      paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 3, 12, 8, 16, 16], 'line-opacity': 0.28, 'line-blur': 4 } }, before);
    if (!map.getLayer('wx-roads')) map.addLayer({ id: 'wx-roads', type: 'line', source: 'wx-roads', minzoom: 6, layout: { 'line-cap': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.8, 12, 3.6, 16, 6], 'line-opacity': 0.95, 'line-dasharray': ['case', ['==', ['get', 'lvl'], 3], ['literal', [1, 0]], ['literal', [2, 1.5]]] } }, before);
  } catch {}
}
map.on('style.load', () => setTimeout(roadsLayer, 200));
// distance from a point to the nearest bad segment (metres), simple flat-earth maths over ~100 m is plenty
function nearSeg(me) {
  if (!RC.fc) return null;
  const kx = 111320 * Math.cos(me[1] * Math.PI / 180), ky = 110540; let best = null, bd = 70;
  for (const f of RC.fc.features) {
    const lines = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const ln of lines) for (let i = 1; i < ln.length; i++) {
      const ax = (ln[i - 1][0] - me[0]) * kx, ay = (ln[i - 1][1] - me[1]) * ky, bx = (ln[i][0] - me[0]) * kx, by = (ln[i][1] - me[1]) * ky;
      if (Math.min(Math.abs(ax), Math.abs(bx)) > 2000 && ax * bx > 0) continue;
      const dx = bx - ax, dy = by - ay, t = clamp(-(ax * dx + ay * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(ax + dx * t, ay + dy * t);
      if (d < bd) { bd = d; best = f.properties; }
    }
  }
  return best;
}
function hazard() {
  const me = S.pos ? [S.pos.lng, S.pos.lat] : null; if (!me) return null;
  const seg = nearSeg(me);
  if (seg) {
    const s = SURF[seg.code], vis = seg.vis === 'N' ? L('visibility nil', 'visibilité nulle') : seg.vis === 'R' ? L('reduced visibility', 'visibilité réduite') : '';
    const k = Math.min(s?.k || 1, seg.vis === 'N' ? 0.5 : seg.vis === 'R' ? 0.7 : 1);
    const what = [s ? L(s.en, s.fr) : '', vis].filter(Boolean).join(' · ');
    return { id: 'mtq-' + seg.code + seg.vis, lvl: seg.lvl, k, ic: s?.ic || '🌫️', what, src: L('Québec 511', 'Québec 511') };
  }
  const c = W.data?.current; if (!c || hav(me, W.data.at || me) > 30000) return null;
  const kind = kindOf(c.weather_code), t = c.temperature_2m, wet = (c.precipitation || 0) > 0 || (c.relative_humidity_2m || 0) > 93;
  if (kind === 'freezing') return { id: 'frz', lvl: 3, k: 0.55, ic: '🧊', what: L('Freezing rain: roads turn to ice', 'Pluie verglaçante : routes glacées') };
  if (t <= 1 && t >= -6 && wet) return { id: 'blackice', lvl: 2, k: 0.75, ic: '🧊', what: L('Black ice possible', 'Glace noire possible') };
  if (kind === 'heavysnow') return { id: 'hsnow', lvl: 3, k: 0.6, ic: '❄️', what: L('Heavy snow', 'Forte neige') };
  if (kind === 'snow') return { id: 'snow', lvl: 2, k: 0.75, ic: '🌨️', what: L('Snow on the road', 'Neige sur la route') };
  if (c.visibility != null && c.visibility < 400) return { id: 'fog', lvl: 3, k: 0.55, ic: '🌫️', what: L(`Thick fog: about ${Math.round(c.visibility / 10) * 10} m visibility`, `Brouillard épais : visibilité d\u2019environ ${Math.round(c.visibility / 10) * 10} m`) };
  if (c.visibility != null && c.visibility < 1000 || kind === 'fog') return { id: 'fog1', lvl: 2, k: 0.75, ic: '🌫️', what: L('Fog: low visibility', 'Brouillard : faible visibilité') };
  if (kind === 'storm' || kind === 'hail') return { id: 'storm', lvl: 2, k: 0.75, ic: '⛈️', what: L('Thunderstorm', 'Orage') };
  if (kind === 'heavy') return { id: 'heavy', lvl: 2, k: 0.8, ic: '🌧️', what: L('Heavy rain: risk of hydroplaning', 'Forte pluie : risque d\u2019aquaplanage') };
  if ((c.wind_gusts_10m || 0) >= 70) return { id: 'wind', lvl: 2, k: 0.85, ic: '💨', what: L(`Strong gusts ${Math.round(c.wind_gusts_10m)} km/h`, `Fortes rafales ${Math.round(c.wind_gusts_10m)} km/h`) };
  return null;
}
const card = document.createElement('div'); card.id = 'wxRoadAlert'; card.hidden = true; card.setAttribute('role', 'alert');
card.innerHTML = `<span class="ra-ic"></span><div><b class="ra-what"></b><small class="ra-do"></small></div><span class="ra-spd"></span><button class="ra-x" aria-label="${L('Close', 'Fermer')}">&times;</button>`;
document.body.appendChild(card);
card.querySelector('.ra-x').addEventListener('click', () => { card.hidden = true; RC.dismissed = RC.cur?.id; document.body.classList.remove('wxAlertOn'); });
function roadWatch() {
  const driving = S.mode === 'car' && S.pos && (S.nav || (S.pos.spd || 0) > 8);
  if (!driving) { card.hidden = true; RC.cur = null; document.body.classList.remove('wxAlertOn'); return; }
  loadRoads();
  const h = hazard(); RC.cur = h;
  if (!h) { card.hidden = true; RC.dismissed = null; document.body.classList.remove('wxAlertOn'); return; }
  const limEl = $('hudLimit'), lim = limEl && !limEl.hidden ? parseInt($('hudLimitV')?.textContent, 10) : NaN;
  const v = (S.pos.spd || 0) * 3.6, mph = /mph/i.test($('hudSpdU')?.textContent || '');
  const base = Number.isFinite(lim) ? (mph ? lim * 1.609 : lim) : Math.max(v, 50);
  const safe = Math.max(30, Math.round(base * h.k / 10) * 10), safeShow = mph ? Math.round(safe / 1.609 / 5) * 5 : safe;
  const fast = v > safe + 8;
  card.className = 'lvl' + h.lvl + (fast ? ' fast' : '');
  card.querySelector('.ra-ic').textContent = h.ic;
  card.querySelector('.ra-what').textContent = h.what;
  card.querySelector('.ra-do').textContent = fast ? L('Slow down. Leave more space and brake gently.', 'Ralentissez. Gardez plus de distance et freinez doucement.') : L('Be prudent: leave more space and brake gently.', 'Soyez prudent : gardez plus de distance et freinez doucement.');
  card.querySelector('.ra-spd').innerHTML = `<b>${safeShow}</b><small>${mph ? 'mph' : 'km/h'}<br>${L('max', 'max')}</small>`;
  card.hidden = RC.dismissed === h.id && !fast;
  document.body.classList.toggle('wxAlertOn', !card.hidden);
  const now = Date.now();
  if (!RC.said[h.id] || now - RC.said[h.id] > 45 * 60e3) {
    RC.said[h.id] = now; RC.lastSlow = now;
    say(L(`${h.what}. Be prudent and slow down to about ${safeShow} ${mph ? 'miles' : 'kilometres'} an hour.`, `${h.what}. Soyez prudent et ralentissez à environ ${safeShow} kilomètres à l\u2019heure.`), { far: 2000 }); // not again while stuck in the same place
  } else if (fast && now - RC.lastSlow > 10 * 60e3) {
    RC.lastSlow = now; say(L(`Slow down, ${h.what.toLowerCase()}.`, `Ralentissez, ${h.what.toLowerCase()}.`));
  }
}
setInterval(roadWatch, 4000);
map.on('moveend', () => { if (RC.show && inQC(here()) && map.getZoom() > 7) loadRoads(); });

/* ---------------- start ---------------- */
document.addEventListener('visibilitychange', () => { if (!document.hidden) { wake(); load(); } });
map.on('moveend', () => { if (!S.pos) load(); if (clouds.length && map.getZoom() > 9) { const c = map.getCenter(), far = clouds.every(k => hav([k.lng, k.lat], [c.lng, c.lat]) > 80000); if (far) seedClouds(true); } });
setInterval(() => load(), 10 * 60e3);
if (W.data) { applyLive(); renderFab(); }
map.once('load', () => { autoDayNight(); setTimeout(() => load(true), 800); });
if (map.loaded()) { autoDayNight(); load(true); }
window.gpsWeather = { load, isDay, preview: k => { W.preview = k; W.previewT = Date.now() + 60e3; clouds = []; applyLive(); seedClouds(true); }, radar: radarOn, state: W, fx: FX };
})();
