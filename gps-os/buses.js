/* GPS OS usual speeds of the Montréal streets, learned from the city buses (STM open data, CC BY 4.0; factory/gps-bus makes the file).
   Not live: for each piece of street, direction and hour, how much of its quiet speed is usually left. A car is not a bus, so only this part
   is used, on the car's own time. Your own drives (speeds.js) always count more. Asked only for a trip or a map in Montréal, twice a day. */
(() => {
'use strict';
const FILE = 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/bus-speeds/bus.json', BOX = [-74.05, 45.35, -73.40, 45.75], EVERY = 12 * 36e5, OLD = 45 * 864e5;
const KY = 110540, KX = Math.cos(45.53 * Math.PI / 180) * 111320, rad = Math.PI / 180, S = 150;
let grid = null, city = [], t = 0, tried = 0, busy = null;
const apart = (a, b) => Math.abs((a - b + 540) % 360 - 180), meets = b => b[0] <= BOX[2] && b[2] >= BOX[0] && b[1] <= BOX[3] && b[3] >= BOX[1];
let fmt; try { fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', weekday: 'short', month: 'numeric', day: 'numeric', hour: '2-digit', hourCycle: 'h23' }); } catch {}
function slot(ms) { // the same hours as factory/gps-bus/collect.mjs
  const p = {}; if (fmt) for (const x of fmt.formatToParts(ms)) p[x.type] = x.value; else return null;
  const h = +p.hour, m = +p.month, d = +p.day, off = /Sat|Sun/.test(p.weekday) || (m === 12 && d >= 24) || (m === 1 && d <= 2) || (m === 6 && d === 24) || (m === 7 && d === 1);
  return off ? 20 + Math.floor(h / 3) : h >= 5 ? h - 5 : 19;
}
function take(j) {
  const g = new Map(); for (const r of j.roads) { const k = Math.floor(r[0] * KX / S) + ':' + Math.floor(r[1] * KY / S); (g.get(k) || g.set(k, []).get(k)).push(r); }
  grid = g; city = j.city || []; t = Date.now();
}
function load(box) {
  if (box && !meets(box) || !navigator.onLine || grid && Date.now() - t < EVERY || Date.now() - tried < 60e3) return busy || Promise.resolve();
  tried = Date.now();
  return busy = (async () => {
    const r = await fetch(FILE, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error('' + r.status);
    const j = await r.json(); if (Array.isArray(j.roads) && Date.now() - j.t < OLD) take(j);
  })().catch(e => console.warn('bus speeds:', e.message)).finally(() => { busy = null; });
}
let lastMs = 0, lastSlot = null;
/* the part of the quiet speed that is usually left here at this hour, 0.3 to 1. null = not known */
function at(lng, lat, brg, ms = Date.now()) {
  if (!grid || lng < BOX[0] || lng > BOX[2] || lat < BOX[1] || lat > BOX[3]) return null;
  if (Math.abs(ms - lastMs) > 30e3 || !lastMs) { lastMs = ms; lastSlot = slot(ms); } if (lastSlot == null) return null;
  const gx = Math.floor(lng * KX / S), gy = Math.floor(lat * KY / S), s = Math.sin(brg * rad), c = Math.cos(brg * rad); let best = null, bd = 1e9;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const r of grid.get((gx + i) + ':' + (gy + j)) || []) {
    if (r[3][lastSlot] === '.' || apart(r[2], brg) > 25) continue; const dx = (lng - r[0]) * KX, dy = (lat - r[1]) * KY, along = Math.abs(dx * s + dy * c), side = Math.abs(dx * c - dy * s);
    if (along <= 90 && side <= 20 && along + side * 2 < bd) { bd = along + side * 2; best = r; }
  }
  return best ? Math.min(1, .3 + (best[3].charCodeAt(lastSlot) - 97) * .03) : null;
}
window.gpsBuses = { load, at, slot, _t: { take, get n() { return grid ? [...grid.values()].reduce((n, l) => n + l.length, 0) : 0; } } };
})();
