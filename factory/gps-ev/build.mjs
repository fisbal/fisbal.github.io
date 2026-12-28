// Builds gps-os/world/ev-ca.pack and ev-us.pack: every public electric car charging station of Canada and the United States.
// Source: Open Charge Map's own export on GitHub (openchargemap/ocm-export), which holds the official list of the US
// Department of Energy and Natural Resources Canada (free for any use) plus what Open Charge Map members added (CC BY 4.0).
//   node factory/gps-ev/build.mjs <folder of the export> [out folder]
// File: gzip of JSON columns, sorted by latitude. x, y = 1e-5 degrees (y as steps), s = street and town, o = network,
// p = plugs "type:how many:kW" (kW 0 = not known), c = price, h = hours, f = 1 needs a member card, 2 reported not working, t = months since 2000.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const IN = process.argv[2], OUT = process.argv[3] || new URL('../../gps-os/world/', import.meta.url).pathname;
const ref = JSON.parse(fs.readFileSync(path.join(IN, 'data/referencedata.json')));
const NET = { 90: 'Circuit électrique', 89: 'FLO', 23: 'Tesla', 3534: 'Tesla', 1: '', 45: '' };
const ops = Object.fromEntries(ref.Operators.map(o => [o.ID, NET[o.ID] ?? (/unknown|business owner/i.test(o.Title) ? '' : o.Title.replace(/ \((US|CA|Canada|USA)\)$/i, ''))]));
// j = J1772, c = CCS, n = Tesla / NACS, m = CHAdeMO, t = Tesla wall charger of a hotel or shop (slow), w = ordinary outlet (slow)
const KIND = { 1: 'j', 32: 'c', 33: 'c', 27: 'n', 30: 'n', 8: 'n', 2: 'm', 9: 'w', 22: 'w', 11: 'w', 10: 'w', 14: 'w', 15: 'w', 1042: 'w' };
// some French names were saved with broken accents ("H‚àö¬•tel" = "Hôtel"): old Mac letters read as UTF-8, once or twice
const mac = new TextDecoder('macintosh'), back = new Map(Array.from({ length: 256 }, (_, i) => [mac.decode(new Uint8Array([i])), i]));
function mend(s) {
  for (let i = 0; i < 3 && /[√‚]/.test(s); i++) { const b = [...s].map(c => back.get(c)); if (b.includes(undefined)) break; try { s = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(b)); } catch { break; } }
  if (/Ã./.test(s)) { const t = Buffer.from(s, 'latin1').toString(); if (!t.includes('\uFFFD')) s = t; }
  return s;
}
const cut = (s, n) => mend(String(s || '')).replace(/\s+/g, ' ').trim().slice(0, n);
const hav = (a, b) => Math.hypot((b.x - a.x) * Math.cos(a.y * Math.PI / 180) * 111320, (b.y - a.y) * 110540);
const month = d => d ? (+d.slice(0, 4) - 2000) * 12 + +d.slice(5, 7) - 1 : 0;
for (const cc of ['CA', 'US']) {
  const dir = path.join(IN, 'data', cc), all = [], why = {}, no = k => { why[k] = (why[k] || 0) + 1; };
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(dir, f))));
  // the official list is read again and again: a station of it not seen for 2 years before its last full reading is gone
  const last = files.filter(p => p.DataProviderID === 2).map(p => month(p.DateLastVerified)).sort((a, b) => a - b).at(-20) || 0;
  for (const p of files) {
    const a = p.AddressInfo, st = p.StatusTypeID, t = Math.max(month(p.DateLastVerified), month(p.DateLastStatusUpdate));
    if (!a || !(Math.abs(a.Latitude) > 1)) { no('no place'); continue; }
    if (st === 150) { no('planned'); continue; } if (st >= 200) { no('removed'); continue; }
    if (p.SubmissionStatusTypeID >= 250) { no('delisted'); continue; }
    if (p.UsageTypeID === 2 || p.UsageTypeID === 6) { no('private'); continue; }
    if (/fleet use only|employee use only|staff only|private use/i.test(a.AccessComments || '')) { no('private'); continue; }
    if (p.DataProviderID === 2 && t < last - 24) { no('gone from the official list'); continue; }
    const plugs = {};
    for (const c of p.Connections || []) {
      let k = KIND[c.ConnectionTypeID]; if (!k) continue;
      if (k === 'n' && (/destination/i.test(a.Title || '') || (c.PowerKW > 0 && c.PowerKW <= 25))) k = 't';
      const kw = /estimate/i.test(c.Comments || '') || !(c.PowerKW > 0) || c.PowerKW > 1200 ? 0 : Math.round(c.PowerKW);
      const key = k + ':' + kw; plugs[key] = (plugs[key] || 0) + Math.max(1, Math.min(200, c.Quantity || 1));
    }
    if (!Object.keys(plugs).length) { no('no known plug'); continue; }
    let price = cut(p.UsageCost, 90).replace(/^CAD ?/, '$'); if (/^(0|\$?0(\.0+)?|free)$/i.test(price)) price = 'Free';
    let h = cut(a.AccessComments, 110); if (/^(24 hours daily|(available )?24\/7|open 24\/7)\.?$/i.test(h)) h = '24'; if (/^(na|n\/a)$/i.test(h) || /Not Specified/i.test(h)) h = '';
    all.push({ x: +a.Longitude.toFixed(5), y: +a.Latitude.toFixed(5), n: cut(a.Title, 60), s: [cut(a.AddressLine1, 50), cut(a.Town, 30)].filter(Boolean).join(', '),
      o: ops[p.OperatorID] || '', plugs, c: price, h, t, f: (p.UsageTypeID === 4 ? 1 : 0) | (st === 100 || st === 30 ? 2 : 0), own: p.DataProviderID !== 2 });
  }
  // one place told twice (an official entry and a member's, or two entries of one network at one address) becomes one
  all.sort((a, b) => a.y - b.y || a.x - b.x); const out = [];
  for (const s of all) {
    let hit = null; for (let i = out.length - 1; i >= 0 && s.y - out[i].y < 0.0006; i--) if (hav(out[i], s) < 45 && (out[i].o === s.o || !s.o || !out[i].o)) { hit = out[i]; break; }
    if (!hit) { out.push(s); continue; }
    no('told twice');
    if (hit.own === s.own && !s.own) for (const k in s.plugs) hit.plugs[k] = (hit.plugs[k] || 0) + s.plugs[k]; // two official entries: two sets of plugs
    else if (hit.own && !s.own) { const { x, y } = hit; Object.assign(hit, { ...s, x, y, c: s.c || hit.c }); }
    else if (hit.own && s.own && s.t > hit.t) { const { x, y } = hit; Object.assign(hit, { ...s, x, y }); }
    hit.f = (hit.f & 1 & s.f) | (hit.f & 2 & s.f); hit.c = hit.c || s.c; hit.h = hit.h || s.h; hit.t = Math.max(hit.t, s.t);
  }
  const nets = [...new Set(out.map(s => s.o))]; let y0 = 0;
  const pack = { v: 1, cc, made: new Date().toISOString().slice(0, 10), nets, x: out.map(s => Math.round(s.x * 1e5)), y: out.map(s => { const y = Math.round(s.y * 1e5), d = y - y0; y0 = y; return d; }),
    n: out.map(s => s.n), s: out.map(s => s.s), o: out.map(s => nets.indexOf(s.o)), p: out.map(s => Object.entries(s.plugs).map(([k, q]) => { const [a, kw] = k.split(':'); return `${a}:${q}:${kw}`; }).join(' ')),
    c: out.map(s => s.c), h: out.map(s => s.h), f: out.map(s => s.f), t: out.map(s => s.t) };
  if (out.length < (cc === 'CA' ? 9000 : 45000)) throw new Error(`${cc}: only ${out.length} stations, the export looks broken`);
  const z = zlib.gzipSync(JSON.stringify(pack), { level: 9 }); fs.writeFileSync(path.join(OUT, `ev-${cc.toLowerCase()}.pack`), z);
  console.log(cc, files.length, 'read,', out.length, 'kept,', (z.length / 1e6).toFixed(2), 'MB, left out:', why, 'reading of', last);
}
