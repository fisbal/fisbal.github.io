"use strict";
// ============================================================================================
// An eye on the other guards of this PC: Microsoft Defender and any antivirus registered in Windows.
// Read only. VirusFix never switches one off, never adds an exclusion and never takes its place.
//
//   Windows Security Center   which antivirus are registered, on or off, up to date or not (the same facts as the
//                             Windows Security screen; the bits of productState are those of wscapi.h)
//   Microsoft Defender        its mode, the age of its list, and what it caught in the last 30 days
// Windows has no common place where the other brands say what they caught, so VirusFix does not guess it.
// ============================================================================================
const path = require("path");
const U = require("./util.js");

const LOOK_PS = String.raw`
$o = @{ products = @(); wsc = $false; caught = @() }
try { $o.products = @(Get-CimInstance -Namespace root\SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction Stop | ForEach-Object { @{ name = [string]$_.displayName; state = [int]$_.productState } }); $o.wsc = $true } catch { }
try { $m = Get-MpComputerStatus -ErrorAction Stop; $o.defender = @{ mode = [string]$m.AMRunningMode; av = [bool]$m.AntivirusEnabled; rt = [bool]$m.RealTimeProtectionEnabled; tamper = [bool]$m.IsTamperProtected; age = [long]$m.AntivirusSignatureAge } } catch { }
try {
  $n = @{}; Get-MpThreat -ErrorAction Stop | ForEach-Object { $n[[string]$_.ThreatID] = [string]$_.ThreatName }
  $o.caught = @(Get-MpThreatDetection -ErrorAction Stop | Where-Object { $_.InitialDetectionTime -gt (Get-Date).AddDays(-30) } | Sort-Object InitialDetectionTime -Descending | Select-Object -First 50 | ForEach-Object {
    @{ id = [string]$_.DetectionID; name = $n[[string]$_.ThreatID]; t = ([DateTimeOffset]$_.InitialDetectionTime).ToUnixTimeMilliseconds(); ok = [bool]$_.ActionSuccess; res = @($_.Resources | Select-Object -First 3 | ForEach-Object { ([string]$_) -replace '^[a-z]+:_', '' }) } })
} catch { }
'@@AV ' + ($o | ConvertTo-Json -Depth 5 -Compress)`;

const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
const isDefender = (n) => /defender/i.test(n);
/** productState: 0x1000 on, 0x2000 paused, 0x3000 expired, 0x0000 off; 0x10 = list out of date. */
const stateOf = (n) => ({ on: (n & 0xf000) === 0x1000, state: { 0x1000: "on", 0x2000: "paused", 0x3000: "expired" }[n & 0xf000] || "off", old: (n & 0xf0) !== 0 });

/** Raw read-out to what the screen shows. guards: the antivirus of this PC, Defender first. */
function read(d) {
  const guards = [], seen = new Set(), md = d.defender || null;
  const others = arr(d.products).filter((p) => p.name && !isDefender(p.name) && !seen.has(p.name) && seen.add(p.name)).map((p) => Object.assign({ name: p.name }, stateOf(Number(p.state) || 0)));
  const w = arr(d.products).find((p) => isDefender(p.name || ""));
  if (md || w) {
    // Defender's own answer is the more exact one. "Not running" or passive beside another antivirus is how Windows wants it.
    const s = w ? stateOf(Number(w.state) || 0) : {}, passive = !!md && /passive|edr|not running/i.test(md.mode) && others.some((o) => o.on);
    const on = md ? md.av && md.rt && !passive : s.on;
    guards.push({ name: "Microsoft Defender", defender: true, on, state: passive || (!on && others.some((o) => o.on)) ? "resting" : on ? "on" : "off", old: on && (md ? md.age > 3 : s.old), days: md && md.age < 60000 ? md.age : null, tamper: md ? md.tamper : null });
  }
  guards.push(...others);
  const on = guards.filter((g) => g.on);
  return { known: !!d.wsc || !!md, guards, none: (!!d.wsc || !!md) && !on.length, two: others.filter((o) => o.on).length > 1, caught: arr(d.caught).map((c) => ({ id: String(c.id || ""), name: c.name || "", t: Number(c.t) || 0, ok: !!c.ok, res: arr(c.res).map(String) })) };
}

const TXT = {
  en: { off: "No antivirus is on", offB: "{n} was on and is now off. If it was not you, turn it back on: viruses often do this first.", old: "{n} is out of date", oldB: "It misses the newest viruses. Open it and update it.", two: "Two antivirus are on at the same time", twoB: "{n}. They can block each other and slow the PC. Keep one of them.", self: "{n} stopped a VirusFix file", selfB: "Open VirusFix to see it." },
  fr: { off: "Aucun antivirus n'est actif", offB: "{n} était actif et ne l'est plus. Si ce n'est pas toi, réactive-le : les virus commencent souvent par là.", old: "{n} n'est pas à jour", oldB: "Il manque les virus les plus récents. Ouvre-le et mets-le à jour.", two: "Deux antivirus sont actifs en même temps", twoB: "{n}. Ils peuvent se bloquer l'un l'autre et ralentir le PC. Gardes-en un.", self: "{n} a arrêté un fichier de VirusFix", selfB: "Ouvre VirusFix pour voir." }
};
let H = null, S = null, last = null, at = 0, asking = null, timers = [];
const tx = (k, n) => (TXT[S.lang] || TXT.en)[k].replace("{n}", n || "");

/** What changed since the last look, told once. m: small memory kept in the state (S.guards). */
function compare(v, m, now, home) {
  const out = [], names = v.guards.filter((g) => g.on).map((g) => g.name);
  if (v.known && v.none && (m.on || []).some((n) => !isDefender(n))) // Defender alone switched off: shield.js already says it (start-up and tampering)
    out.push(["danger", "avOff", { name: m.on.join(", ") }, "off", m.on.join(", ")]);
  for (const g of v.guards.filter((x) => x.on && x.old)) if (now - ((m.oldAt || {})[g.name] || 0) > 3 * 86400000) { out.push(["warn", "avOld", { name: g.name }, "old", g.name]); m.oldAt = Object.assign({}, m.oldAt, { [g.name]: now }); }
  if (v.two && !m.two) out.push(["warn", "avTwo", { name: names.join(", ") }, "two", names.join(", ")]);
  // Another guard acting on VirusFix's own files: a mistake of theirs, or someone changed VirusFix. The person must know.
  const known = new Set(m.caught || []);
  if (m.caught) for (const c of v.caught.filter((x) => !known.has(x.id) && x.res.some((r) => home.some((h) => U.inside(r, h))))) out.push(["danger", "avSelf", { name: "Microsoft Defender", what: c.name }, "self", "Microsoft Defender"]);
  if (v.known) { m.on = names; m.two = v.two; m.caught = v.caught.map((c) => c.id); }
  return out;
}
async function look(force) {
  if (!U.WIN) return null;
  if (last && !force && Date.now() - at < 60000) return last;
  if (asking) return asking;
  asking = (async () => {
    const r = await U.ps(LOOK_PS, 60000), i = r.out.lastIndexOf("@@AV "); if (i < 0) return last;
    let d; try { d = JSON.parse(r.out.slice(i + 5)); } catch (_) { return last; }
    last = read(d); at = Date.now(); S.guards = S.guards || {};
    for (const [level, kind, data, key, n] of compare(last, S.guards, at, H.home)) { H.event(level, kind, Object.assign({ findings: [] }, data)); H.notify(tx(key, n), tx(key + "B", n), "av:" + key + n); }
    H.save(); return last;
  })().finally(() => { asking = null; });
  return asking;
}
function init(state, helpers) {
  S = state; H = Object.assign({ home: [path.dirname(process.execPath)] }, helpers); if (!U.WIN) return;
  const tick = () => { if (S.on) look(true).catch(() => {}); };
  timers = [setTimeout(tick, 60000), setInterval(tick, 10 * 60000)];
}
module.exports = { init, look, stop: () => { for (const t of timers) clearInterval(t); timers = []; }, _test: { read, compare, stateOf, LOOK_PS } };
