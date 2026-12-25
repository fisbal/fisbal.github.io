"use strict";
// ============================================================================================
// VirusFix VPN on a computer.
//
// Guard (Windows):
//   Spider — once a minute it reads the site names Windows has just looked up and compares them with the world list
//            of dangerous sites (hostListed() of shield.js). When a program is connected to one, it names it.
//   Lion   — one administrator approval sends the PC's site look-ups to Quad9, which refuses malware sites for every
//            program. On Windows 11 they travel encrypted when the network allows it. The old settings are saved
//            and put back with one click. It keeps working when VirusFix is closed.
// Tunnel (Windows): the person's own WireGuard file, run by the official WireGuard for Windows as a system service.
// Mac: the page hands out an Apple profile (encrypted, malware-blocking DNS); WireGuard has its own Mac app.
//
// The state always comes from Windows itself (adapter settings, service, bytes received), never from the button.
// ============================================================================================
const { execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const WIN = process.platform === "win32";
const V4 = ["9.9.9.9", "149.112.112.112"], V6 = ["2620:fe::fe", "2620:fe::9"];
const DOH = "https://dns.quad9.net/dns-query";
const NAME = "VirusFix";
const WG_DIR = path.join(process.env.ProgramFiles || "C:\\Program Files", "WireGuard");
const WG = path.join(WG_DIR, "wireguard.exe");

let D = {}, S = null, timer = null, busy = "", error = "", exit = null, last = null, lastAt = 0;
const seen = new Map(); // name -> last time it was checked, so each name costs one look-up an hour

const file = () => path.join(D.dir, "vpn.json");
const DEFAULTS = { consent: false, watch: false, lang: "en", saved: null, conf: "", filter: true, events: [], allowed: [], blocked: 0 };
function load() {
  try { S = Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync(file(), "utf8"))); } catch (_) { S = JSON.parse(JSON.stringify(DEFAULTS)); }
}
function save() { try { fs.mkdirSync(D.dir, { recursive: true }); fs.writeFileSync(file(), JSON.stringify(S)); } catch (_) {} }

/* ------------------------------- PowerShell ------------------------------- */
// Started from PowerShell 7, its own modules would be offered to Windows' PowerShell, which cannot load them.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "psmodulepath"));
const b64 = (s) => Buffer.from(s, "utf16le").toString("base64");
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
function ps(script, timeout) {
  return new Promise((resolve) => execFile("powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", b64("$ProgressPreference='SilentlyContinue';" + script)],
    { env: ENV, timeout: timeout || 60000, windowsHide: true, maxBuffer: 8 * 1048576 }, (e, out) => resolve(String(out || ""))));
}
function parse(out) {
  const i = out.lastIndexOf("@@VF "); if (i < 0) return null;
  try { return JSON.parse(out.slice(i + 5)); } catch (_) { return null; }
}
const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
/** Runs a script as administrator (Windows asks the person). The script itself travels in the command, so no other
 *  program can swap a file between the question and the run. Resolves to "ok", "cancelled" or "failed". */
async function admin(script) {
  const inner = b64("$ProgressPreference='SilentlyContinue';$ErrorActionPreference='Stop'; try { " + script + "; exit 0 } catch { exit 7 }");
  const out = await ps(`try { $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${inner}'; 'exit:' + $p.ExitCode } catch { 'cancelled' }`, 5 * 60000);
  return /exit:0\b/.test(out) ? "ok" : /cancelled/.test(out) ? "cancelled" : "failed";
}

/* ------------------------------- reading Windows ------------------------------- */
// Connected real adapters (the tunnel's own adapter is left out), their DNS now and the DNS typed in by hand, if any.
const ADAPTERS = `$ErrorActionPreference='SilentlyContinue';
$a = @(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and $_.Name -ne '${NAME}' -and $_.InterfaceDescription -notmatch 'WireGuard' } | ForEach-Object {
  $g = $_.InterfaceGuid; $i = $_.ifIndex
  if (Get-NetIPConfiguration -InterfaceIndex $i | Where-Object { $_.IPv4DefaultGateway -or $_.IPv6DefaultGateway }) {
    @{ i = $i; guid = [string]$g; name = [string]$_.Name
       v4 = @((Get-DnsClientServerAddress -InterfaceIndex $i -AddressFamily IPv4).ServerAddresses)
       v6 = @((Get-DnsClientServerAddress -InterfaceIndex $i -AddressFamily IPv6).ServerAddresses)
       own4 = [string](Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\$g").NameServer
       own6 = [string](Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip6\\Parameters\\Interfaces\\$g").NameServer }
  } })`;
const STATE = ADAPTERS + `
$s = Get-Service -Name 'WireGuardTunnel$${NAME}'
$n = if ($s) { Get-NetAdapterStatistics -Name '${NAME}' }
$doh = @(if (Get-Command Get-DnsClientDohServerAddress) { Get-DnsClientDohServerAddress | Where-Object { $_.ServerAddress -eq '${V4[0]}' -and $_.AutoUpgrade } })
'@@VF ' + (@{ adapters = $a; service = [string]$s.Status; rx = [double]$n.ReceivedBytes; tx = [double]$n.SentBytes; doh = ($doh.Count -gt 0); build = [Environment]::OSVersion.Version.Build } | ConvertTo-Json -Depth 5 -Compress)`;

const ours = (a) => { const four = arr(a.v4), six = arr(a.v6); return four.length > 0 && four.every((x) => V4.includes(x)) && six.every((x) => V6.includes(String(x).toLowerCase())); };

let flow = { rx: 0, tx: 0, rxAt: 0, txAtRx: 0 };
/** off, connecting, on (the server answers) or lost (we send, nothing has come back for 3 minutes). */
function tunnelState(w, now) {
  if (!w || w.service !== "Running") { flow = { rx: 0, tx: 0, rxAt: 0, txAtRx: 0 }; return "off"; }
  if (!flow.rxAt || w.rx !== flow.rx) flow = { rx: w.rx, tx: w.tx, rxAt: now, txAtRx: w.tx };
  if (!w.rx) return now - (S.upAt || 0) < 15000 ? "connecting" : "lost";
  return now - flow.rxAt > 180000 && w.tx > flow.txAtRx ? "lost" : "on";
}

async function read(force) {
  if (!WIN) return null;
  if (!force && last && Date.now() - lastAt < 4000) return last;
  const r = parse(await ps(STATE));
  if (r) { last = r; lastAt = Date.now(); }
  return r;
}

function describe(w) {
  const now = Date.now(), adapters = w ? arr(w.adapters) : [];
  const safe = adapters.filter(ours).length;
  return {
    platform: process.platform, consent: S.consent, busy, error, exit, blocked: S.blocked,
    events: S.events.slice(0, 60), isolated: [],
    guard: {
      on: adapters.length > 0 && safe === adapters.length, part: safe > 0 && safe < adapters.length, readable: !!w,
      watch: S.watch, encrypted: !!(w && w.doh && w.build >= 22000), using: "Quad9", names: true,
      noNetwork: !!w && !adapters.length
    },
    tunnel: { saved: !!S.conf, everything: everything(confText()), filter: S.filter, installed: WIN && fs.existsSync(WG), state: tunnelState(w, now), rx: (w && w.rx) || 0, tx: (w && w.tx) || 0 }
  };
}
async function state(force) { return describe(await read(force)); }

/* ------------------------------- Lion: safe DNS for every program ------------------------------- */
async function guardOn() {
  const w = await read(true), list = w ? arr(w.adapters) : [];
  if (!list.length) { error = "no-network"; return; }
  // Remember what was there before, once: a second click must not save our own servers as "before".
  const before = Object.assign({}, S.saved || {});
  for (const a of list) if (!ours(a) || !before[a.guid]) before[a.guid] = ours(a) ? { own4: "", own6: "" } : { own4: a.own4 || "", own6: a.own6 || "" };
  const all = V4.concat(V6).map(q).join(",");
  const r = await admin(`
if (Get-Command Add-DnsClientDohServerAddress -ErrorAction SilentlyContinue) { foreach ($s in @(${all})) {
  Remove-DnsClientDohServerAddress -ServerAddress $s -ErrorAction SilentlyContinue
  try { Add-DnsClientDohServerAddress -ServerAddress $s -DohTemplate '${DOH}' -AllowFallbackToUdp $true -AutoUpgrade $true | Out-Null } catch {} } }
foreach ($i in @(${list.map((a) => Number(a.i)).join(",")})) { Set-DnsClientServerAddress -InterfaceIndex $i -ServerAddresses @(${all}) }
Clear-DnsClientCache`);
  if (r !== "ok") { error = r; return; }
  S.saved = before; S.watch = true; save(); schedule();
  const after = await read(true);
  if (!after || !arr(after.adapters).every(ours)) error = "failed";
}
const IP = /^[0-9a-f:.]+$/i;
async function guardOff() {
  const w = await read(true), saved = S.saved || {};
  const steps = (w ? arr(w.adapters) : []).filter((a) => ours(a)).map((a) => {
    const b = saved[a.guid] || {}, own = [b.own4, b.own6].join(",").split(/[,\s]+/).filter((x) => x && IP.test(x));
    return own.length ? `Set-DnsClientServerAddress -InterfaceIndex ${Number(a.i)} -ServerAddresses @(${own.map(q).join(",")})`
      : `Set-DnsClientServerAddress -InterfaceIndex ${Number(a.i)} -ResetServerAddresses`;
  });
  // Adapters not connected right now (the other Wi-Fi card, a cable) get theirs back too.
  const here = new Set((w ? arr(w.adapters) : []).map((a) => a.guid));
  for (const [guid, b] of Object.entries(saved)) if (!here.has(guid) && /^\{[0-9a-f-]+\}$/i.test(guid)) {
    const own = [b.own4, b.own6].join(",").split(/[,\s]+/).filter((x) => x && IP.test(x));
    steps.push(`$x = Get-NetAdapter -IncludeHidden -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceGuid -eq '${guid}' }; if ($x) { Set-DnsClientServerAddress -InterfaceIndex $x.ifIndex ${own.length ? "-ServerAddresses @(" + own.map(q).join(",") + ")" : "-ResetServerAddresses"} }`);
  }
  if (steps.length) {
    const r = await admin(steps.join("\n") + "\nClear-DnsClientCache");
    if (r !== "ok") { error = r; return; }
  }
  S.saved = null; S.watch = false; save(); schedule();
  await read(true);
}

/* ------------------------------- Spider: who called a dangerous site ------------------------------- */
const LOOK = `$ErrorActionPreference='SilentlyContinue';
$c = @(Get-DnsClientCache | Where-Object { $_.Entry } | Select-Object -First 3000 | ForEach-Object { @{ n = [string]$_.Entry; r = [string]$_.Name; d = [string]$_.Data } })
$t = @(Get-NetTCPConnection -State Established | Where-Object { $_.RemoteAddress -notmatch '^(127\\.|::1)' } | Select-Object -First 1000 | ForEach-Object { @{ a = [string]$_.RemoteAddress; p = [int]$_.OwningProcess } })
$ids = $t | ForEach-Object { $_.p } | Sort-Object -Unique
$g = @(Get-Process -Id $ids | ForEach-Object { @{ p = $_.Id; n = [string]$_.ProcessName; f = [string]$_.Path } })
'@@VF ' + (@{ cache = $c; tcp = $t; procs = $g } | ConvertTo-Json -Depth 4 -Compress)`;
const BROWSERS = /^(chrome|msedge|msedgewebview2|firefox|opera|brave|vivaldi|iexplore|browser)$/i;

/** Names in the Windows look-up memory that are on the world list, with the program connected to them, if any. */
async function judge(d, listed) {
  const names = new Map(), procs = new Map(arr(d.procs).map((p) => [p.p, p])), out = [];
  for (const e of arr(d.cache)) {
    const n = String(e.n || "").toLowerCase().replace(/\.$/, "");
    if (!n.includes(".") || /\.(arpa|local|lan|home)$/.test(n)) continue;
    if (!names.has(n)) names.set(n, new Set());
    if (IP.test(e.d || "")) names.get(n).add(String(e.d).toLowerCase());
  }
  for (const [n, ips] of names) {
    if (S.allowed.includes(n)) continue;
    const t = seen.get(n);
    if (t && Date.now() - t < 3600000) continue;
    seen.set(n, Date.now());
    if (!(await listed(n))) continue;
    seen.delete(n); // stay on it: a program may connect later
    const hit = arr(d.tcp).find((c) => ips.has(String(c.a).toLowerCase())), p = hit && procs.get(hit.p);
    out.push({ name: n, app: p ? p.n : "", path: p ? p.f : "", connected: !!hit, browser: !!(p && BROWSERS.test(p.n)) });
  }
  if (seen.size > 5000) seen.clear();
  return out;
}
let looking = null;
/** One look at a time: a second caller waits for the one that is running. */
function look() { return looking || (looking = lookOnce().finally(() => { looking = null; })); }
async function lookOnce() {
  if (!WIN || !D.hostListed) return;
  const d = parse(await ps(LOOK));
  if (!d) return;
  for (const h of await judge(d, D.hostListed)) {
    let e = S.events.find((x) => x.name === h.name && x.pkg === h.path);
    const fresh = !e, again = e && Date.now() - e.t < 10 * 60000;
    if (!e) { e = { name: h.name, pkg: h.path, app: h.app, browser: h.browser, first: Date.now(), n: 0, by: "list" }; }
    e.connected = h.connected; if (!again) e.n++; e.t = Date.now();
    S.events = [e].concat(S.events.filter((x) => x !== e)).slice(0, 60);
    if (fresh && D.notify) D.notify(h);
    if (fresh && D.send) D.send({ type: "vpn", events: S.events.slice(0, 60) });
  }
  save();
}
function schedule() {
  clearInterval(timer); timer = null;
  if (WIN && S.watch) { timer = setInterval(() => look().catch(() => {}), 60000); if (timer.unref) timer.unref(); setTimeout(() => look().catch(() => {}), 5000); }
}

/* ------------------------------- the person's own WireGuard tunnel ------------------------------- */
const KEYS = { interface: ["privatekey", "address", "dns", "mtu", "listenport"], peer: ["publickey", "presharedkey", "allowedips", "endpoint", "persistentkeepalive"] };
const KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;
/** Returns the file, cleaned, or null. Only the settings of a normal tunnel pass: PostUp and the like run commands. */
function cleanConf(text) {
  if (typeof text !== "string" || text.length > 20000) return null;
  let part = null, own = false, peer = false, end = false; const out = [];
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const l = raw.replace(/#.*/, "").trim();
    if (!l) continue;
    const h = l.match(/^\[(interface|peer)\]$/i);
    if (h) { part = h[1].toLowerCase(); if (part === "peer") peer = true; out.push(part === "peer" ? "[Peer]" : "[Interface]"); continue; }
    const m = l.match(/^([A-Za-z]+)\s*=\s*(.+)$/);
    if (!m || !part || !KEYS[part].includes(m[1].toLowerCase())) return null;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (/key$/.test(k) && !KEY.test(v)) return null;
    if (k === "privatekey") own = true;
    if (k === "endpoint") end = true;
    out.push(m[1] + " = " + v);
  }
  return own && peer && end ? out.join("\n") + "\n" : null;
}
function everything(c) {
  const nets = [...String(c || "").matchAll(/^AllowedIPs\s*=\s*(.+)$/gim)].flatMap((m) => m[1].split(",").map((x) => x.trim()));
  return nets.includes("0.0.0.0/0") || nets.includes("0.0.0.0/1") && nets.includes("128.0.0.0/1");
}
function withSafeDns(c) {
  return c.split("\n").filter((l) => !/^dns\s*=/i.test(l)).join("\n").replace("[Interface]", "[Interface]\nDNS = " + V4.join(", "));
}
// The file holds a private key: kept encrypted with the Windows account (Electron safeStorage), or not kept at all.
function confText() { try { return S.conf && D.decrypt ? D.decrypt(S.conf) : ""; } catch (_) { return ""; } }
function saveConf(text) {
  const c = cleanConf(text);
  if (!c) { error = "bad-file"; return; }
  let e = null; try { e = D.encrypt && D.encrypt(c); } catch (_) {}
  if (!e) { error = "failed"; return; }
  S.conf = e; exit = null; save();
}
const REMOVE = `if (Get-Service -Name 'WireGuardTunnel$${NAME}' -ErrorAction SilentlyContinue) { Start-Process -FilePath ${q(WG)} -ArgumentList '/uninstalltunnelservice','${NAME}' -Wait; for ($k = 0; $k -lt 40 -and (Get-Service -Name 'WireGuardTunnel$${NAME}' -ErrorAction SilentlyContinue); $k++) { Start-Sleep -Milliseconds 250 } }`;
async function tunnelOn() {
  if (!fs.existsSync(WG)) { error = "no-wireguard"; return; }
  let c = confText(); if (!c) { error = "no-file"; return; }
  if (S.filter) c = withSafeDns(c);
  const tmp = path.join(D.dir, "t-" + crypto.randomBytes(6).toString("hex") + ".conf");
  fs.mkdirSync(D.dir, { recursive: true });
  fs.writeFileSync(tmp, c, { mode: 0o600 });
  const hash = crypto.createHash("sha256").update(c).digest("hex");
  // Copied where only Windows and administrators can read it, checked, then handed to WireGuard.
  const r = await admin(`$d = Join-Path $env:ProgramFiles 'VirusFix Tunnel'; New-Item -ItemType Directory -Force -Path $d | Out-Null
icacls $d /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
${REMOVE}
$f = Join-Path $d '${NAME}.conf'; Copy-Item -LiteralPath ${q(tmp)} -Destination $f -Force
if ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($f))).Replace('-', '') -ne '${hash}') { Remove-Item $f; throw 'changed' }
Start-Process -FilePath ${q(WG)} -ArgumentList '/installtunnelservice',('"' + $f + '"') -Wait
for ($k = 0; $k -lt 120 -and (Get-Service -Name 'WireGuardTunnel$${NAME}' -ErrorAction SilentlyContinue).Status -ne 'Running'; $k++) { Start-Sleep -Milliseconds 250 }
if ((Get-Service -Name 'WireGuardTunnel$${NAME}').Status -ne 'Running') { throw 'service' }`);
  try { fs.unlinkSync(tmp); } catch (_) {}
  exit = null;
  if (r !== "ok") { error = r === "failed" ? "tunnel" : r; return; }
  S.upAt = Date.now(); save();
  await read(true);
}
async function tunnelOff() {
  const w = await read(true);
  if (w && w.service) {
    const r = await admin(`${REMOVE}
Remove-Item -LiteralPath (Join-Path $env:ProgramFiles 'VirusFix Tunnel\\${NAME}.conf') -Force -ErrorAction SilentlyContinue
if (Get-Service -Name 'WireGuardTunnel$${NAME}' -ErrorAction SilentlyContinue) { throw 'still there' }`);
    if (r !== "ok") { error = r; return false; }
  }
  exit = null; await read(true);
  return true;
}
/** The official program, from Microsoft's own package list (winget checks its fingerprint). */
async function installWireGuard() {
  const out = await ps("winget install --id WireGuard.WireGuard -e --silent --accept-source-agreements --accept-package-agreements 2>&1 | Out-Null; 'done'", 6 * 60000);
  if (!/done/.test(out) || !fs.existsSync(WG)) error = "install";
}

/* ------------------------------- what websites see ------------------------------- */
async function checkExit() {
  exit = null;
  try {
    const t = await (await fetch("https://1.1.1.1/cdn-cgi/trace", { signal: AbortSignal.timeout(8000), cache: "no-store" })).text();
    exit = { ip: (t.match(/^ip=(.+)$/m) || [])[1] || "", country: (t.match(/^loc=(.+)$/m) || [])[1] || "" };
  } catch (_) { exit = { error: true }; }
}

/* ------------------------------- the door ------------------------------- */
const SLOW = {
  "vpn-guard-on": guardOn, "vpn-guard-off": guardOff, "vpn-tunnel-on": tunnelOn, "vpn-tunnel-off": tunnelOff, "vpn-install": installWireGuard,
  "vpn-tunnel-delete": async () => { if (await tunnelOff()) { S.conf = ""; save(); } }
};
async function handle(op, p) {
  p = p || {};
  if (!S) return { error: "not ready" };
  if (SLOW[op]) {
    if (!WIN) return Object.assign(await state(), { error: "unsupported" });
    if (busy) return state();
    error = "";
    if (/-on$/.test(op) && !S.consent) { error = "consent"; return state(); }
    busy = op;
    try { await SLOW[op](); } catch (_) { error = "failed"; } finally { busy = ""; }
    return state(true);
  }
  if (op === "vpn-check-exit") { await checkExit(); return state(); }
  if (op === "vpn-lang") S.lang = String(p.lang || "en").slice(0, 5);
  else if (op === "vpn-consent") S.consent = true;
  else if (op === "vpn-tunnel-save") { error = ""; saveConf(p.conf); }
  else if (op === "vpn-tunnel-filter") S.filter = p.on !== false;
  else if (op === "vpn-allow") { const n = String(p.name || "").toLowerCase().slice(0, 253); S.allowed = S.allowed.filter((x) => x !== n); if (p.on && n) { S.allowed.push(n); S.events = S.events.filter((e) => e.name !== n); } }
  else if (op === "vpn-clear") S.events = [];
  else if (op !== "vpn-get") return { error: "unknown" };
  if (op !== "vpn-get") save();
  return state();
}

/** deps: dir (folder for vpn.json), hostListed(name) from shield.js, notify({name, app, connected}), send(event),
 *  encrypt(text) and decrypt(text): Electron's safeStorage as base64. */
function init(deps) { D = deps || {}; load(); schedule(); }
function stop() { clearInterval(timer); timer = null; }

module.exports = { init, stop, handle, _test: { cleanConf, everything, withSafeDns, judge, tunnelState, look, LOOK, ps, admin, setState: (s) => { S = Object.assign({}, DEFAULTS, s); } } };
