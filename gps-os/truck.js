/* Truck and Bus mode. It is driving (S.mode stays 'car'), with a vehicle that has a size: a truck, a coach or a school bus.
   - Online the way comes from Valhalla (free, OpenStreetMap), which knows trucks and sizes; then every metre is checked here
     against the rules saved on this device (trucklaw.js, world/truck-ca.pack: signed heights and weights, Québec's official
     truck roads). A way that breaks one is asked again around that place.
   - With no signal the device plans by itself with the same rules (router-worker.js).
   - It never hides what it doesn't know: bridges whose height nobody wrote down are counted and shown, and told while driving. */
(() => {
const map = window.gpsMap, S = window.gpsS, K = window.GPSLAW; if (!map || !S || !K) return;
const $ = id => document.getElementById(id), L = window.gpsL, dec = window.gpsDec || String;
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('gpsos.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('gpsos.' + k, JSON.stringify(v)); } catch {} } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hav = (a, b) => { const kx = Math.cos((a[1] + b[1]) / 2 * Math.PI / 180) * 111320; return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110540); };

/* ---------- the vehicle ---------- */
const KINDS = { truck: [L('Truck', 'Camion'), 4.15, 41.5, 23, 2.6], coach: [L('Coach', 'Autocar'), 3.75, 24, 14, 2.6], school: [L('School bus', 'Bus scolaire'), 3.2, 14, 12, 2.5] }; // usual sizes, only to start from: the driver confirms them
const LIMITS = { h: [1.8, 6, 2], w: [2, 140, 1], l: [4, 40, 1], b: [1.6, 5, 2] }; // smallest, largest, decimals
const R = Object.assign({ on: false, kind: 'truck', size: {} }, store.get('rig', {})), keep = () => store.set('rig', R);
const size = () => R.size[R.kind];
// for the planners: whole numbers, h and b in cm, w in 100 kg, l in 10 cm
const rig = () => { const z = size(); return R.on && S.mode === 'car' && z ? { kind: R.kind, h: Math.round(z.h * 100), w: Math.round(z.w * 10), l: Math.round(z.l * 10), b: Math.round(z.b * 100) } : null; };
function costing() { // what Valhalla is told. A bus is planned as a car with its size: the "bus" kind there may use lanes and streets kept for city buses
  const z = rig() && size(); if (!z) return null; const o = { height: z.h, width: z.b, length: z.l, weight: z.w };
  return R.kind === 'truck' ? { costing: 'truck', options: { ...o, axle_load: Math.min(9, Math.max(2, z.w / 4)), axle_count: z.l > 14 ? 5 : z.w > 16 ? 3 : 2, top_speed: 105, hgv_no_access_penalty: 7200 } } : { costing: 'auto', options: { ...o, top_speed: 100 } };
}

/* ---------- the rules of the roads ---------- */
let raw = null, opening = null, LAW = null;
const bytes = () => raw ||= fetch('world/truck-ca.pack').then(r => { if (!r.ok) throw new Error('truck file missing'); return r.arrayBuffer(); }).catch(e => { raw = null; throw e; });
const law = () => opening ||= bytes().then(b => K.open(b)).then(x => LAW = x).catch(e => { console.warn('truck', e); opening = null; return null; });

/* ---------- planning ---------- */
const line = r => { const c = (r.legs || []).flatMap(l => l.steps.flatMap(s => s.geometry?.coordinates || [])).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]); return c.length > 1 ? c : r.geometry.coordinates; };
function judge(r, x = rig()) { // each part of the trip by itself: a stop on the way is a delivery too
  r.rig = null; if (!LAW || !x) return r; let at = 0, sec = 0; const g = { list: [], total: 0, bad: [], soft: [], ask: [], under: [], tight: [], sig: JSON.stringify(x) };
  for (const leg of r.legs?.length > 1 ? r.legs : [r]) {
    const c = leg === r ? line(r) : line({ legs: [leg], geometry: { coordinates: [] } }); if (!c || c.length < 2) continue;
    const q = K.look(LAW, c, x, Date.now() + sec * 1000, leg.duration || 0); for (const p of q.list) { p.a += at; p.b += at; } for (const k of ['list', 'bad', 'soft', 'ask', 'under', 'tight']) g[k].push(...q[k]); at += q.total; sec += leg.duration || 0;
  }
  g.total = at; r.rig = g; return r;
}
const faults = r => (r.rig?.bad.length || 0) + (r.traffic?.closed ? 1 : 0);
// how bad it is: a bridge too low or too weak first, then streets where trucks may not pass, then the time
const rank = r => (r.rig ? r.rig.bad.reduce((s, x) => s + (x.k === K.BAN ? 4000 + (x.b - x.a) * 10 : 1e6), 0) : 0) + (r.traffic?.closed ? 5e5 : 0) + r.duration;
// a small ring across the road at a place that must not be used again
const ring = (p, m = 3) => { const dx = m / (Math.cos(p[1] * Math.PI / 180) * 111320), dy = m / 110540, q = (x, y) => [+(p[0] + x).toFixed(5), +(p[1] + y).toFixed(5)]; return [q(-dx, -dy), q(dx, -dy), q(0, dy * 1.4)]; }; // the server takes 100 corners in all, so few rings and three each (closing one counts too)
function gates(r, out, feats) {
  const c = line(r), at = new Set(); let d = 0, want = [];
  for (const x of r.rig?.bad || []) { const n = Math.min(12, Math.ceil((x.b - x.a) / 300)) || 1; for (let i = 0; i < n; i++) want.push(x.a + (x.b - x.a) * (i + .5) / n); }
  want.sort((a, b) => a - b); for (let i = 1; i < c.length && want.length; i++) { const l = hav(c[i - 1], c[i]); while (want.length && want[0] <= d + l) { const t = l ? (want.shift() - d) / l : (want.shift(), 0); at.add([c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t]); } d += l; }
  for (const p of at) out.push(ring(p));
  if (r.traffic?.closed) for (const f of window.gpsTraffic._hits(r.geometry.coordinates, feats, r)) if (f.kind === 'closed') for (const t of [.3, .5, .7]) out.push(ring(f.coords[Math.floor((f.coords.length - 1) * t)], 15));
  return out.splice(0, Math.max(0, out.length - 24)), out;
}
const soon = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);
const joined = (a, b) => { const x = a.routes[0], y = b.routes[0]; return { code: 'Ok', offline: true, routes: [{ offline: true, distance: x.distance + y.distance, duration: x.duration + y.duration, geometry: { type: 'LineString', coordinates: x.geometry.coordinates.concat(y.geometry.coordinates) }, legs: [...x.legs, ...y.legs] }] }; };
async function own(a, b, stop, quick) { // this device, on the saved streets
  const o = window.gpsOffline, h = window.gpsStartBrg ?? null, back = window.gpsRefusing?.(null) || null; if (!o) throw new Error('offline');
  const j = stop ? joined(await o.route(a, stop, 'car', h), await o.route(stop, b, 'car', null)) : await o.route(a, b, 'car', h, { quick, back }); return j;
}
async function plan(from, dest, { stop = null, quick = false } = {}) {
  const a = [from.lng, from.lat], b = [dest.lng, dest.lat], c = stop && [stop.lng, stop.lat], x = rig(), T = window.gpsTraffic, t0 = Date.now(), all = [], max = quick ? 7000 : 20000;
  await law();
  const add = j => { for (const r of j?.routes || []) all.push(judge(r, x)); }, good = () => all.some(r => !faults(r));
  const saved = navigator.onLine ? !!(window.gpsWorld?.saved?.(a) && window.gpsWorld.saved(b) && hav(a, b) < 150e3) : true;
  let mine = null, wake, sent = 0; const byMe = () => mine ||= own(a, b, c, quick).then(add, e => e);
  const online = !navigator.onLine ? null : (async () => {
    const area = T.roadBox([a, b]), feats = await T.roadsFor(area, quick ? 1000 : 4000).catch(() => []), g = [];
    for (let n = 0; n < (quick ? 3 : 7) && Date.now() - t0 < max; n++) {
      const w = sent + 1100 - Date.now(); if (n && w > 0) await new Promise(r => setTimeout(r, w)); if (n && good()) return; sent = Date.now(); // the free server asks for one question a second
      const j = T.dress(await window.gpsPlaces.planAvoid(from, dest, stop, 'car', { ...(stop || n ? {} : { alternates: 2 }), ...(g.length ? { exclude_polygons: g } : {}) }));
      T.heard = Date.now(); add(j); if (j.routes.some(r => !faults(r))) return; if (saved) byMe();
      const before = g.length; gates(j.routes.sort((p, q) => rank(p) - rank(q))[0], g, feats); if (g.length === before) return;
    }
  })().catch(e => e);
  if (online) {
    // a silent server, or none of its ways fits: this device looks too when the streets are saved
    const slow = new Promise(r => { wake = setTimeout(r, quick ? 2500 : 6000); });
    await Promise.race([online, slow]); clearTimeout(wake);
    if (!good() && saved) { const both = [online, byMe()]; await Promise.race(both); if (!good()) await Promise.all(both); }
    else if (!good()) await online;
  } else await byMe();
  if (!all.length && !mine) await byMe(); // streets saved some other way
  if (!all.length && navigator.onLine) { // the car's server as a last resort: its ways are checked like the others, and what is wrong is shown
    try { const p = [a, ...(c ? [c] : []), b].map(q => q.map(v => v.toFixed(6)).join(',')).join(';'), j = await (await fetch(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${p}?overview=full&geometries=geojson&steps=true${c ? '' : '&alternatives=3'}`, { signal: AbortSignal.timeout(9000) })).json(); if (j.code === 'Ok') { for (const r of j.routes) { T.openRoad(r); r.duration *= 1.06; r.carOnly = true; } add(T.dress(j)); } } catch {}
  }
  if (!all.length) { const e = await mine; throw e instanceof Error ? e : new Error(L('no way found for this vehicle', 'aucun chemin trouvé pour ce véhicule')); }
  all.sort((p, q) => rank(p) - rank(q)); for (const r of all) r.traffic ||= { delay: 0, live: false, works: 0, features: [] };
  const best = all[0], same = r => Math.abs(r.distance - best.distance) < 200 && Math.abs(r.duration - best.duration) < 30, routes = [best, ...all.slice(1).filter(r => !faults(r) && !same(r)).slice(0, faults(best) ? 0 : 2)]; // never a choice that doesn't fit
  return { code: 'Ok', rig: true, routes, traffic: { live: false } };
}

/* ---------- words ---------- */
const feet = m => { const i = Math.round(m / .0254); return `${Math.floor(i / 12)} ft ${i % 12} in`; };
const metres = cm => dec((cm / 100).toFixed(2)) + ' m', tonnes = v => dec((v / 10).toFixed(v % 10 ? 1 : 0)) + ' t';
const note = x => x.k === K.BAN && x.v > 1 ? LAW?.head.win[x.v - 2]?.[4] || '' : '';
const hours = x => { const w = x.k === K.BAN && x.v > 1 && LAW?.head.win[x.v - 2]; if (!w || (w[0] === 0 && w[1] === 24)) return ''; const f = h => gpsL(`${Math.floor(h)}:${String(Math.round(h % 1 * 60)).padStart(2, '0')}`, `${Math.floor(h)} h${h % 1 ? ' ' + String(Math.round(h % 1 * 60)).padStart(2, '0') : ''}`); return L(` (${f(w[0])} to ${f(w[1])})`, ` (${f(w[0])} à ${f(w[1])})`); };
const what = x => x.k === K.HEIGHT ? L(`Height limit ${metres(x.v)}`, `Hauteur limite ${metres(x.v)}`) : x.k === K.WEIGHT ? L(`Weight limit ${tonnes(x.v)}`, `Poids limite ${tonnes(x.v)}`) : x.k === K.LENGTH ? L(`Length limit ${dec((x.v / 10).toFixed(1))} m`, `Longueur limite ${dec((x.v / 10).toFixed(1))} m`)
  : x.k === K.WIDTH ? L(`Width limit ${metres(x.v)}`, `Largeur limite ${metres(x.v)}`) : x.k === K.BAN ? (x.lvl === 3 && !x.home ? L('Special rule for trucks', 'Règle spéciale pour camions') : L('No trucks', 'Interdit aux camions')) + hours(x) : L('Bridge, height not known', 'Pont, hauteur inconnue');
function street(p, steps) { let d = 60, n = ''; for (const s of steps || []) for (const q of s.geometry?.coordinates || []) { const x = hav(p, q); if (x < d) { d = x; n = s.name || s.ref || ''; } } return n; }

/* ---------- on the route card ---------- */
const css = document.createElement('style');
css.textContent = `.rigBox{margin:4px 0 8px;border-radius:14px;padding:9px 12px;background:light-dark(#eef1f5,#1b2029);font-size:14px;line-height:1.35}
.rigBox .rigTop{display:flex;align-items:center;gap:8px;width:100%;border:0;background:none;color:inherit;font:inherit;text-align:left;padding:0;min-height:40px;cursor:pointer}.rigBox .rigTop b{font-size:15px}.rigBox .rigTop span{flex:1}.rigBox .rigTop em{font-style:normal;color:var(--blue);font-weight:700}
body.neon .rigBox .rigTop em{color:#ff9a4a}.rigBox p{margin:6px 0 0}.rigBox .bad{color:var(--red);font-weight:700}.rigBox .warn{color:light-dark(#9a5b00,#ffb347)}.rigBox .ok{color:var(--green);font-weight:700}.rigBox small{display:block;color:var(--muted);font-size:12.5px;margin-top:5px}
.rigBox ul{margin:4px 0 0;padding-left:18px}.rigBox li{margin:2px 0}
#rigSet{position:fixed;inset:0;z-index:40;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.45)}#rigSet[hidden]{display:none}
#rigSet form{box-sizing:border-box;width:100%;max-width:460px;max-height:100%;overflow:auto;background:var(--panel);color:var(--ink);border-radius:22px 22px 0 0;padding:16px 16px calc(16px + var(--safe-b,0px))}
@media (min-width:760px){#rigSet{align-items:center}#rigSet form{border-radius:22px}}
#rigSet h2{margin:0 0 4px;font-size:20px}#rigSet p{margin:0 0 10px;color:var(--muted);font-size:14px}#rigSet label{display:grid;grid-template-columns:1fr 104px 26px;align-items:center;gap:8px;min-height:52px;font-weight:600}#rigSet label small{display:block;font-weight:400;color:var(--muted)}
#rigSet input{width:100%;box-sizing:border-box;height:46px;border-radius:12px;border:2px solid var(--line);background:none;color:var(--ink);font:inherit;font-size:18px;text-align:right;padding:0 10px}#rigSet input.no{border-color:var(--red)}
#rigSet .btnrow{margin-top:12px}.modeSeg button span{white-space:nowrap}.modeSeg button[data-rig]{flex:1.45}@media (max-width:390px){.modeSeg button[data-rig]{letter-spacing:-.2px}}@media (max-width:350px),(max-height:430px){#sheet .modeSeg button[data-rig]{flex:1.7;font-size:9.5px;letter-spacing:-.3px}}`;
document.head.appendChild(css);
const SVG = '<svg viewBox="0 0 24 24"><path d="M2 6.5A1.5 1.5 0 0 1 3.5 5h10A1.5 1.5 0 0 1 15 6.5V16H2ZM16 8.5h2.8a1.6 1.6 0 0 1 1.4.9L22 12.8V16h-6Z" fill="currentColor"/><circle cx="6.5" cy="17" r="2.4" fill="currentColor" stroke="var(--seg-bg,#fff)" stroke-width="1.4"/><circle cx="17.8" cy="17" r="2.4" fill="currentColor" stroke="var(--seg-bg,#fff)" stroke-width="1.4"/></svg>';
const btns = [], boxes = {};
for (const id of ['modeSeg', 'modeSeg2']) {
  const seg = $(id); if (!seg) continue; const b = document.createElement('button'); b.type = 'button'; b.dataset.rig = '1'; b.innerHTML = SVG + `<span>${L('Truck/Bus', 'Camion/Bus')}</span>`; b.setAttribute('aria-label', L('Truck or bus', 'Camion ou autobus'));
  seg.querySelector('[data-mode="car"]').after(b); btns.push(b); b.addEventListener('click', () => size() ? turnOn() : setup());
  const x = document.createElement('div'); x.className = 'rigBox'; x.hidden = true; (id === 'modeSeg2' && $('routeCard').querySelector('.btnrow') || seg).after(x); boxes[id] = x;
  x.addEventListener('click', e => { if (e.target.closest('.rigTop')) setup(); });
}
function turnOn() { if (S.nav) return; R.on = true; keep(); law(); if (S.mode !== 'car') window.gpsSetMode('car'); changed(); again(); }
function off() { if (!R.on || S.nav) return; R.on = false; keep(); changed(); }
const again = () => { if (S.route?.dest && !S.nav && !$('routeCard').hidden) window.gpsRouteTo(S.route.dest); };
// the picture on the map follows (his own choice comes back with the car)
const looks = () => window.gpsSetVehicle?.(rig() ? { truck: 'bigtruck', coach: 'bus', school: 'school' }[R.kind] : undefined);
let was = false, wasKind = R.kind;
function changed() {
  const on = !!rig(); for (const b of btns) b.setAttribute('aria-pressed', String(on));
  for (const b of document.querySelectorAll('.modeSeg button[data-mode="car"]')) b.setAttribute('aria-pressed', String(S.mode === 'car' && !on));
  if (on !== was || R.kind !== wasKind) { was = on; wasKind = R.kind; looks(); }
  document.body.classList.toggle('rig', on); signs(); card(); try { window.dispatchEvent(new CustomEvent('gps-rig', { detail: on ? R.kind : null })); } catch {}
}
const head = () => { const z = size(); return `<button type="button" class="rigTop"><span><b>${esc(KINDS[R.kind][0])}</b> · ${dec(z.h.toFixed(2))} m · ${dec(String(z.w))} t · ${dec(String(z.l))} m</span><em>${L('Change', 'Modifier')}</em></button>`; };
function card() {
  const on = !!rig(); for (const id in boxes) boxes[id].hidden = !on; if (!on) return;
  if (boxes.modeSeg) boxes.modeSeg.innerHTML = head();
  const b = boxes.modeSeg2, r = S.route; if (!b) return; let h = head();
  if (r && !r.trip) {
    const g = r.rig, st = r.steps, li = l => { const seen = new Set(), o = []; for (const x of l) { const n = street(x.at, st), t = what(x) + (n ? ' · ' + n : '') + (x.lvl === 3 && note(x) ? ` (${note(x)})` : ''); if (!seen.has(t)) { seen.add(t); o.push(`<li>${esc(t)}</li>`); } } return `<ul>${o.slice(0, 5).join('')}${o.length > 5 ? `<li>+ ${o.length - 5}</li>` : ''}</ul>`; };
    if (!g) h += `<p class="warn">⚠️ ${L('This way could not be checked for your size. Follow the signs.', 'Ce trajet n’a pas pu être vérifié pour votre gabarit. Suivez les panneaux.')}</p>`;
    else {
      const top = g.under.filter(x => x.v & 2).length, town = g.under.length - top;
      const hard = g.bad.filter(x => x.k !== K.BAN || x.v === 1), pass = g.bad.filter(x => !hard.includes(x));
      if (hard.length) h += `<p class="bad">⛔ ${L('No way that fits was found. On this one:', 'Aucun trajet adapté trouvé. Sur celui-ci :')}</p><div class="bad">${li(hard)}</div>`;
      else if (!pass.length && !g.ask.length) h += `<p class="ok">✓ ${L('No written limit on this way stops you', 'Aucune limite connue ne vous bloque sur ce trajet')}</p>`;
      if (pass.length) h += `<p class="warn">⚠️ ${L('No way around these streets was found. Trucks may enter only to load, deliver or work there:', 'Aucun détour trouvé pour ces rues. Un camion peut y entrer seulement pour charger, livrer ou travailler :')}</p>${li(pass)}`;
      if (g.tight.length) h += `<p class="warn">⚠️ ${L('Less than 20 cm to spare:', 'Moins de 20 cm de marge :')}</p>${li(g.tight)}`;
      if (g.under.length && rig().h >= 300) h += `<p class="warn">⚠️ ${L(`${g.under.length === 1 ? '1 bridge above' : g.under.length + ' bridges above'} the road with no height on the map`, `${g.under.length === 1 ? '1 pont' : g.under.length + ' ponts'} au-dessus de la route sans hauteur sur la carte`)}${top && town ? L(` (${top} on highways, ${town} on other roads)`, ` (${top} sur autoroute, ${town} sur d’autres routes)`) : ''}. ${L('Watch the signs.', 'Surveillez les panneaux.')}</p>`;
      if (g.ask.length) h += `<p class="warn">⚠️ ${L('Rules to check on the signs:', 'Règles à vérifier sur les panneaux :')}</p>${li(g.ask)}`;
      if (g.soft.length) h += `<p>${L('Deliveries only near the start or the destination. You may go in only to load, deliver or work there.', 'Livraison locale seulement près du départ ou de l’arrivée. Vous pouvez y entrer seulement pour livrer, charger ou travailler.')}</p>`;
      if (r.src?.carOnly) h += `<p class="warn">⚠️ ${L('Made by the car planner, then checked.', 'Fait par le planificateur auto, puis vérifié.')}</p>`;
      if (g.out) h += `<p class="warn">⚠️ ${L('Outside Canada the bridges are not checked on this device.', 'Hors du Canada, les ponts ne sont pas vérifiés sur cet appareil.')}</p>`;
    }
    h += `<small>${L('The signs on the road always come first. Dangerous goods and spring thaw limits are not included.', 'Les panneaux sur la route passent toujours en premier. Matières dangereuses et limites du dégel non incluses.')} ${R.kind === 'truck' ? L('Truck roads: Government of Québec (CC BY 4.0), OpenStreetMap.', 'Camionnage : gouvernement du Québec (CC BY 4.0), OpenStreetMap.') : ''}</small>`;
  }
  if (b._h !== h) { b._h = h; b.innerHTML = h; }
}
// roughly Canada: south of these points the rules saved here say nothing
const EDGE = [[-141, 48.9], [-95.2, 48.9], [-89.5, 47.9], [-84.5, 46.4], [-82.5, 45.2], [-82.5, 41.6], [-79, 42.8], [-79, 43.4], [-76.5, 44.1], [-74.7, 45], [-71.5, 45], [-70.3, 45.9], [-69.2, 47.4], [-67.8, 47.1], [-67.8, 45.7], [-67, 44.5], [-52, 43]];
const abroad = p => { for (let i = 1; i < EDGE.length; i++) { const [a, b] = [EDGE[i - 1], EDGE[i]]; if (p[0] >= a[0] && p[0] <= b[0] && b[0] > a[0]) return p[1] < a[1] + (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]) - .02; } return true; };
function shown(route) { // every way that comes on screen, whoever planned it
  const x = rig(); if (!x || route.trip) return; const src = route.src;
  const set = () => { const c = line(src); route.rig = src.rig?.sig === JSON.stringify(x) ? src.rig : judge(src, x).rig; if (route.rig) route.rig.out = c.some((p, i) => i % 20 === 0 && abroad(p)); place(route); if (S.route === route) card(); };
  if (LAW) set(); else law().then(set);
}
function place(route) { // metres along the line on screen, for the warnings
  const c = route.geometry.coordinates, cum = [0]; for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + hav(c[i - 1], c[i])); route.rigCum = cum; if (!route.rig) return;
  const k = cum[cum.length - 1] / (route.rig.total || 1); let from = 0;
  route.rigList = route.rig.list.map(x => { let bi = from, bd = 1e9; for (let i = from; i < c.length; i++) { const d = hav(c[i], x.at); if (d < bd) { bd = d; bi = i; } if (cum[i] > x.a * k + 800) break; } from = Math.max(0, bi - 1); return { x, m: bd < 40 ? cum[bi] : x.a * k }; });
}

/* ---------- warnings while driving ---------- */
const say = (t, id, at) => window.gpsSay(t, false, { id, loc: at, far: 1500 }), dist = m => m >= 950 ? L(`${dec((m / 1000).toFixed(1))} kilometres`, `${dec((m / 1000).toFixed(1))} kilomètres`) : L(`${Math.round(m / 50) * 50} metres`, `${Math.round(m / 50) * 50} mètres`);
let told = new Set(), last = null;
function warn(x, m) {
  const id = 'rig' + x.k + ':' + x.at.map(v => v.toFixed(4)).join(), z = rig(); if (told.has(id)) return;
  let t = '', hard = false;
  if (x.lvl === 2 || (x.lvl === 1 && !x.near)) { hard = true; t = x.k === K.HEIGHT ? L(`Danger. Bridge too low in ${dist(m)}: ${metres(x.v)}. Do not go under it.`, `Danger. Pont trop bas dans ${dist(m)} : ${metres(x.v)}. Ne passez pas dessous.`) : L(`${what(x)} in ${dist(m)}. Your vehicle is not allowed there.`, `${what(x)} dans ${dist(m)}. Votre véhicule n’y est pas permis.`); }
  else if (x.k === K.HEIGHT && x.v - z.h < 20) t = L(`Low bridge in ${dist(m)}: ${metres(x.v)}. Your height is ${metres(z.h)}.`, `Pont bas dans ${dist(m)} : ${metres(x.v)}. Votre hauteur est de ${metres(z.h)}.`);
  else if (x.k === K.UNDER && !(x.v & 2) && z.h >= 350) t = L(`Bridge in ${dist(m)}, height not known. Check the sign.`, `Pont dans ${dist(m)}, hauteur inconnue. Vérifiez le panneau.`);
  if (!t) return; told.add(id); window.gpsToast((hard ? '⛔ ' : '⚠️ ') + t, hard ? 9000 : 5000); say(t, id, x.at);
}
setInterval(() => {
  const x = rig(); if (!x || !S.pos || !LAW) { if (told.size && !x) told = new Set(); return; }
  const v = S.pos.spd || 0, r = S.route, ahead = Math.max(350, Math.min(900, v * 28)); if (v < 2) return;
  if (S.nav && r?.rigList && S.snapped && S.routeIdx != null) {
    const c = r.geometry.coordinates, me = r.rigCum[S.routeIdx] + hav(c[S.routeIdx], S.snapPt || c[S.routeIdx]);
    for (const q of r.rigList) { const m = q.m - me; if (m > ahead) break; if (m > 30) { const n = told.size; warn(q.x, m); if (told.size > n) break; } }
    return;
  }
  // off the route or without one: a low or weak bridge straight ahead on this road
  const h = S.pos.hdg ?? S.heading; if (h == null || isNaN(h)) return; const p = [S.pos.lng, S.pos.lat], a = h * Math.PI / 180, sx = Math.sin(a), sy = Math.cos(a), kx = Math.cos(p[1] * Math.PI / 180) * 111320, f = ahead / 110540, g = ahead / kx; let best = null;
  if (last && hav(last.p, p) < 800) ; else last = { p, l: LAW.box(p[0] - .02, p[1] - .015, p[0] + .02, p[1] + .015).filter(q => q.k !== K.BAN && q.k !== K.UNDER) };
  for (const q of last.l) { if (K.stops(LAW, q, x, Date.now()) !== 2) continue;
    for (let i = 1; i < q.c.length; i++) { const X = (q.c[i - 1][0] - p[0]) * kx, Y = (q.c[i - 1][1] - p[1]) * 110540, X2 = (q.c[i][0] - p[0]) * kx, Y2 = (q.c[i][1] - p[1]) * 110540, d = Math.hypot(X2 - X, Y2 - Y) || 1, on = X * sx + Y * sy, side = Math.abs(X * sy - Y * sx);
      if (on > 25 && on < ahead && side < 10 + on * .03 && Math.abs(((X2 - X) * sx + (Y2 - Y) * sy) / d) > .9 && (!best || on < best.on)) best = { on, q, at: q.c[i - 1] }; } }
  if (best) warn({ k: best.q.k, v: best.q.v, lvl: 2, at: best.at }, best.on);
}, 1000);

/* ---------- Québec's own signs for weak bridges ----------
   The ministry lets its list be shown but not reworked, so it is drawn as it is and not used to choose the way. */
function signs() {
  const id = 'rig-weak'; if (!map.style?._loaded) return;
  if (!rig()) { if (map.getLayer(id)) map.removeLayer(id); return; } if (map.getLayer(id)) return;
  try { if (!map.getSource(id)) map.addSource(id, { type: 'raster', tileSize: 512, minzoom: 9, bounds: [-79.9, 44.9, -56.9, 62.7], attribution: 'MTMD', tiles: ['https://ws.mapserver.transports.gouv.qc.ca/swtq?service=wms&version=1.3.0&request=GetMap&layers=pes_v_limtn_charg&styles=&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=512&height=512&format=image/png&transparent=true'] }); map.addLayer({ id, type: 'raster', source: id, minzoom: 9, maxzoom: 17 }); } catch (e) { console.warn('truck signs', e); }
}
map.on('style.load', () => setTimeout(signs, 1500));

/* ---------- the size, asked once ---------- */
let sheet = null;
function setup() {
  if (S.nav) return; let kind = R.kind;
  if (!sheet) { sheet = document.createElement('div'); sheet.id = 'rigSet'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); document.body.appendChild(sheet); sheet.addEventListener('click', e => { if (e.target === sheet) sheet.hidden = true; }); }
  const row = (k, n, s, u) => `<label><span>${n}<small id="rigH_${k}">${s}</small></span><input id="rig_${k}" inputmode="decimal" autocomplete="off"><i>${u}</i></label>`;
  sheet.innerHTML = `<form novalidate><h2>${L('Your truck or bus', 'Votre camion ou autobus')}</h2><p>${L('The way is planned around these numbers. Check them on the vehicle, with its trailer and load.', 'Le trajet est planifié selon ces chiffres. Vérifiez-les sur le véhicule, avec sa remorque et sa charge.')}</p>
    <div class="seg" id="rigKind">${Object.entries(KINDS).map(([k, q]) => `<button type="button" data-k="${k}">${esc(q[0])}</button>`).join('')}</div>
    ${row('h', L('Height', 'Hauteur'), '', 'm')}${row('w', L('Weight, loaded', 'Poids, chargé'), '', 't')}${row('l', L('Length, all of it', 'Longueur totale'), '', 'm')}${row('b', L('Width', 'Largeur'), '', 'm')}
    <div class="btnrow"><button type="submit" class="primary">${L('These are right', 'C’est exact')}</button><button type="button" class="ghost" id="rigNo">${L('Cancel', 'Annuler')}</button></div></form>`;
  const val = k => parseFloat(String($('rig_' + k).value).replace(',', '.').replace(/[^\d.]/g, '')), ok = k => { const v = val(k), [a, b] = LIMITS[k], y = v >= a && v <= b; $('rig_' + k).classList.toggle('no', !y); return y; };
  const hint = () => { for (const k of ['h', 'w', 'l', 'b']) { const v = val(k); $('rigH_' + k).textContent = !(v > 0) ? '' : k === 'w' ? `${Math.round(v * 2204.62).toLocaleString(L('en-CA', 'fr-CA'))} lb` : feet(v); } };
  const fill = () => { for (const b of $('rigKind').children) b.setAttribute('aria-pressed', String(b.dataset.k === kind)); const z = R.size[kind], d = KINDS[kind]; ['h', 'w', 'l', 'b'].forEach((k, i) => { $('rig_' + k).value = dec(String(z ? z[k] : d[i + 1])); $('rig_' + k).classList.remove('no'); }); hint(); };
  $('rigKind').addEventListener('click', e => { const k = e.target.closest('[data-k]')?.dataset.k; if (k) { kind = k; fill(); } });
  sheet.querySelector('form').addEventListener('input', hint); $('rigNo').addEventListener('click', () => { sheet.hidden = true; });
  sheet.querySelector('form').addEventListener('submit', e => { e.preventDefault(); if (!['h', 'w', 'l', 'b'].map(ok).every(Boolean)) return window.gpsToast(L('Check the number in red.', 'Vérifiez le chiffre en rouge.')); R.kind = kind; R.size[kind] = { h: val('h'), w: val('w'), l: val('l'), b: val('b') }; sheet.hidden = true; turnOn(); });
  fill(); sheet.hidden = false;
}

window.gpsTruck = { rig, costing, bytes, plan, judge, shown, card, off, changed, setup, law, get kind() { return rig() ? R.kind : null; }, get by() { return rig() ? { truck: L('by truck', 'en camion'), coach: L('by coach', 'en autocar'), school: L('by school bus', 'en bus scolaire') }[R.kind] : null; } };
if (R.on && size()) law(); changed(); if (was) addEventListener('load', () => setTimeout(looks, 500));
})();
