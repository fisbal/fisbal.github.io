"use strict";
// ============================================================================================
// VirusFix live protection (Windows; downloads and copied links also on Mac).
//
// Base: the TechFix shield (factory/electron/shield.js): downloads and desktop, copied links, scam texts and
// wallet addresses, USB keys, start-up programs and tampering, the world list of dangerous sites, the
// "vaccine" memory. Added for VirusFix:
//   - its own engine on every new file (known-malware list, program / script / Android traits), so it still
//     protects when Microsoft Defender is off or absent;
//   - the program guard: each program that starts is compared with the known-malware list, and stopped and
//     isolated when it is on it. (Windows tells VirusFix just after the start, not before: only a signed
//     kernel driver can block first. That is why Defender stays on underneath.);
//   - every program on a USB key is checked, not only its root folder;
//   - encrypted quarantine (quarantine.js).
// Corrected from the base: a file recognised as malware on a large shared site (GitHub, Google Drive,
// Dropbox...) no longer marks that whole site as dangerous.
// Martin's concept: the Spider is every sensor below (a web that feels a threat the moment it touches the
// computer), the Lion is isolate() in main.js (stops it and locks it away). Each reaction is timed.
// Nothing you copy, download or open leaves the computer.
// ============================================================================================
const { app, clipboard, net } = require("electron");
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const R = require("../engine/rules.js");
const U = require("./util.js");
const { judge, walk } = require("./scanner.js");
const { WIN, MAC, ps, psq, sha256File, defenderScan } = U;

const FEED = "https://fisbal.github.io/oi1/shield/", DAY = 86400000;
let S = null, H = null, timers = [], watchers = [], guard = null, running = false;
// H (from main.js): { dir, save, push, event, notify, tx, ctx, isolate }
const dir = () => H.dir, save = () => H.save(), push = () => H.push(), tx = (k, p) => H.tx(k, p), ctx = () => H.ctx();
const event = (l, k, d) => H.event(l, k, d), notify = (t, b, k) => H.notify(t, b, k), isolate = (p, v, w) => H.isolate(p, v, w);
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, ""); } catch (_) { return ""; } };
// Sites where anyone can put a file: one bad file says nothing about the site.
const SHARED_HOST = /(^|\.)(github\.com|githubusercontent\.com|gitlab\.com|bitbucket\.org|sourceforge\.net|google\.com|googleusercontent\.com|googleapis\.com|dropbox\.com|dropboxusercontent\.com|live\.com|1drv\.com|onedrive\.com|sharepoint\.com|mediafire\.com|mega\.nz|discordapp\.com|discordapp\.net|discord\.com|amazonaws\.com|windows\.net|azureedge\.net|cloudfront\.net|r2\.dev|archive\.org|wetransfer\.com|telegram\.org|whatsapp\.net|icloud\.com|github\.io)$/i;

/* ------------------------------ world list of dangerous sites (from the base) ------------------------------ */
let meta = null;
const shards = new Map();
function metaFile() { return path.join(dir(), "meta.json"); }
async function fetchText(url) {
  const f = net && net.fetch ? net.fetch : fetch;
  const r = await f(url, { cache: "no-cache" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}
async function refreshFeed(force) {
  try { if (!meta) meta = JSON.parse(fs.readFileSync(metaFile(), "utf8")); } catch (_) {}
  if (!force && meta && Date.now() - (meta.checkedAt || 0) < DAY) return meta;
  try {
    const m = JSON.parse(await fetchText(FEED + "meta.json"));
    if (m && m.count) {
      if (!meta || meta.updated !== m.updated) { shards.clear(); try { for (const f of fs.readdirSync(dir())) if (/^h-[0-9a-f]{2}\.txt$/.test(f)) fs.unlinkSync(path.join(dir(), f)); } catch (_) {} }
      meta = Object.assign(m, { checkedAt: Date.now() });
      fs.writeFileSync(metaFile(), JSON.stringify(meta));
      for (const h of (m.antidotes && m.antidotes.files) || []) addAntibody("file", h, "In 1 Suite", true);
      for (const h of (m.antidotes && m.antidotes.hosts) || []) addAntibody("host", h, h, true);
      push();
    }
  } catch (_) { /* offline: yesterday's list is better than none */ }
  return meta;
}
async function shard(prefix) {
  if (shards.has(prefix)) return shards.get(prefix);
  const f = path.join(dir(), "h-" + prefix + ".txt");
  let text = null;
  try { const st = fs.statSync(f); if (Date.now() - st.mtimeMs < DAY) text = fs.readFileSync(f, "utf8"); } catch (_) {}
  if (text == null) {
    try { text = await fetchText(FEED + "h/" + prefix + ".txt"); fs.writeFileSync(f, text); }
    catch (_) { try { text = fs.readFileSync(f, "utf8"); } catch (__) { return null; } }
  }
  const s = new Set(text.split("\n").filter(Boolean));
  shards.set(prefix, s);
  return s;
}
function hostKeys(host) {
  const h = host.replace(/^www\./, "").replace(/\.$/, ""), site = R.siteOf(h), out = [h];
  let cur = h;
  while (cur !== site && cur.includes(".") && out.length < 8) { cur = cur.slice(cur.indexOf(".") + 1); out.push(cur); }
  if (!out.includes(site)) out.push(site);
  return [...new Set(out)];
}
async function hostListed(host) {
  if (!host) return null;
  const keys = hostKeys(host.toLowerCase());
  if (keys.some((k) => S.antibodies.some((a) => a.kind === "host" && a.key === k))) return "vaccine";
  for (const k of keys) {
    const h = crypto.createHash("sha256").update(k).digest("hex");
    const s = await shard(h.slice(0, 2));
    if (s && s.has(h.slice(2, 16))) return "list";
  }
  return null;
}
function addAntibody(kind, key, label, shared) {
  if (S.antibodies.some((a) => a.kind === kind && a.key === key)) return;
  S.antibodies.unshift({ kind, key, label: String(label || "").slice(0, 120), at: Date.now(), shared: !!shared });
  S.antibodies = S.antibodies.slice(0, 3000);
  save();
}
/** Full verdict for one link: rules + vaccine + world list. */
async function checkUrl(url, shown) {
  const v = R.checkLink(url, shown);
  S.stats.links++;
  const listed = v.host ? await hostListed(v.host) : null;
  if (listed) v.findings.unshift({ level: "danger", code: listed === "vaccine" ? "vaccine" : "listed" });
  v.level = R.worst(v.findings);
  return v;
}

/* ------------------------------ 1. downloads and desktop ------------------------------ */
const PARTIAL = /\.(crdownload|part|partial|download|tmp|opdownload|!ut)$|^~\$|^\.~lock|desktop\.ini$|\.DS_Store$/i;
const pending = new Map();
function watchFolders() {
  const home = os.homedir();
  for (const d of [path.join(home, "Downloads"), path.join(home, "Desktop"), path.join(home, "OneDrive", "Desktop")]) {
    if (!fs.existsSync(d)) continue;
    try {
      const w = fs.watch(d, { persistent: false }, (type, name) => { if (name && !PARTIAL.test(name)) queueFile(path.join(d, String(name))); });
      w.on("error", () => {});
      watchers.push(w);
    } catch (_) {}
  }
}
// Wait until the file has stopped growing (browser done writing) before looking at it.
function queueFile(p) {
  clearTimeout(pending.get(p));
  pending.set(p, setTimeout(async () => {
    pending.delete(p);
    let a, b;
    try { a = fs.statSync(p); } catch (_) { return; }
    if (!a.isFile() || a.size === 0) return;
    if (Date.now() - a.birthtimeMs > 10 * 60000 && Date.now() - a.mtimeMs > 10 * 60000) return; // an old file renamed or touched
    await new Promise((r) => setTimeout(r, 700));
    try { b = fs.statSync(p); } catch (_) { return; }
    if (b.size !== a.size) return queueFile(p);
    inspectFile(p).catch(() => {});
  }, 500));
}
const busy = new Set();
/** A file that just arrived: engine, where it came from, who signed it, then Microsoft Defender. */
async function inspectFile(p) {
  if (busy.has(p)) return null;
  busy.add(p);
  try {
    const t0 = Date.now(), name = path.basename(p), v = await judge(p, ctx(), "new");
    S.stats.files++;
    if (v.allowed) { save(); return v; }
    const f = v.findings;
    let motw = null, action = null, ms = 0;
    if (WIN) try { motw = R.parseMotw(fs.readFileSync(p + ":Zone.Identifier", "utf8")); } catch (_) {}
    if (v.certain) { action = await isolate(p, v, "download"); ms = Date.now() - t0; } // known malware does not wait for the slower checks
    if (motw) for (const u of [motw.host, motw.referrer].filter(Boolean)) {
      const h = hostOf(u), listed = await hostListed(h);
      if (listed) { f.push({ level: "danger", code: listed === "vaccine" ? "sourceVaccine" : "sourceListed", detail: h }); break; }
      if (R.checkLink(u).level === "danger") { f.push({ level: "warn", code: "sourceSuspicious", detail: h }); break; }
    }
    if (!action && v.program && v.kind !== "apk" && WIN && !v.signer && motw && motw.zone >= 3) {
      const s = await U.signer(p); v.signer = s.who;
      if (s.known && !s.valid) f.push({ level: "warn", code: "unsigned" });
    }
    if (!action && WIN && v.kind !== "image" && (await defenderScan(p)) === "threat") { f.unshift({ level: "danger", code: "defender" }); v.certain = true; }
    v.level = R.worst(f);
    if (v.level === "danger") {
      const src = motw && hostOf(motw.host);
      if (src && v.certain && !R.isKnownSite(src) && !SHARED_HOST.test(src)) addAntibody("host", src, src);
      if (!action) { action = fs.existsSync(p) ? await isolate(p, v, "download") : "defender"; ms = Date.now() - t0; }
      notify(tx(action === "defender" ? "defTitle" : action === "quarantined" ? "qTitle" : "warnTitle"), name, "f:" + v.hash);
    } else if (v.level === "warn") notify(tx("warnTitle"), name, "f:" + v.hash);
    if (v.level === "danger" || v.level === "warn") event(v.level, "file", { name, path: p, hash: v.hash, findings: f.slice(0, 8), signer: v.signer, source: motw && motw.host ? hostOf(motw.host) : "", action, ms });
    save(); push();
    return Object.assign(v, { action });
  } catch (_) { return null; } finally { busy.delete(p); }
}

/* ------------------------------ 2. clipboard (from the base) ------------------------------ */
let clip = { text: "", t: 0, wallet: null };
function clipboardTick() {
  let text = "";
  try { text = clipboard.readText(); } catch (_) { return; }
  if (!text || text === clip.text) return;
  const now = Date.now(), kind = R.walletKind(text);
  // A wallet address replaced by ANOTHER address of the same kind right after you copied it.
  if (kind && clip.wallet && clip.wallet.kind === kind && clip.wallet.text !== text.trim() && now - clip.t < 2500) {
    const mine = clip.wallet.text;
    try { clipboard.writeText(mine); } catch (_) {}
    event("danger", "clipper", { coin: kind, theirs: text.trim().slice(0, 100), mine });
    notify(tx("clipTitle"), tx("clipBody"), "clip");
    clip = { text: mine, t: now, wallet: { kind, text: mine } };
    return;
  }
  clip = { text, t: now, wallet: kind ? { kind, text: text.trim() } : null };
  if (kind || text.length > 20000) return;
  const trap = R.pasteTrap(text);
  if (trap) {
    if (trap.level === "danger") { try { clipboard.writeText(""); } catch (_) {} clip = { text: "", t: now, wallet: null }; }
    event(trap.level, "paste", { sample: text.slice(0, 2000), cleared: trap.level === "danger", findings: [] });
    notify(tx(trap.level === "danger" ? "pasteTitle" : "pasteWarn"), tx("pasteBody"), "paste:" + text.slice(0, 80));
    return;
  }
  (async () => {
    const links = R.linksIn(text).slice(0, 5);
    if (!links.length && /^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(text.trim())) links.push(text.trim());
    for (const u of links) {
      const v = await checkUrl(u);
      if (v.level === "danger") {
        event("danger", "link", { url: v.url.slice(0, 300), host: v.host, findings: v.findings.slice(0, 6) });
        notify(tx("linkTitle"), v.host, "l:" + v.host);
        return;
      }
    }
    if (text.length >= 40) {
      const s = R.checkText(text);
      if (s.level === "danger") { event("warn", "scam", { sample: text.slice(0, 160), findings: s.findings.slice(0, 6) }); notify(tx("scamTitle"), text.slice(0, 90), "s:" + text.slice(0, 60)); }
    }
    save();
  })().catch(() => {});
}

/** Gives back a command the paste guard removed, when the person says it is theirs. */
function recopy(id) {
  const e = S.events.find((x) => x.id === id && x.kind === "paste"); if (!e) return { ok: false };
  clip = { text: e.sample, t: Date.now(), wallet: null }; clipboard.writeText(e.sample); e.cleared = false; save(); push(); return { ok: true };
}
/* ------------------------------ 3. USB keys ------------------------------ */
let drives = null;
function letters() { const out = []; for (let c = 68; c <= 90; c++) { const l = String.fromCharCode(c) + ":\\"; try { if (fs.existsSync(l)) out.push(l); } catch (_) {} } return out; }
async function usbTick() {
  const now = letters();
  if (drives === null) { drives = now; return; }
  const added = now.filter((l) => !drives.includes(l));
  drives = now;
  for (const root of added) {
    const r = await ps(`$d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${root.slice(0, 2)}'"; '' + $d.DriveType + '|' + $d.VolumeName`, 20000);
    const [type, label] = r.out.trim().split("|");
    if (type !== "2") continue; // removable only
    const findings = [];
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (_) {}
    const names = entries.map((e) => e.name);
    if (names.some((n) => n.toLowerCase() === "autorun.inf")) findings.push({ level: "warn", code: "autorun" });
    // "Shortcut virus": your folders hidden, replaced by shortcuts with the same names.
    const lnks = names.filter((n) => /\.lnk$/i.test(n));
    if (lnks.length && lnks.some((l) => names.includes(l.replace(/\.lnk$/i, "")))) findings.push({ level: "danger", code: "shortcutVirus" });
    const progs = names.filter((n) => /\.(exe|scr|vbs|vbe|js|jse|bat|cmd|wsf|hta|pif|com)$/i.test(n));
    if (progs.length) findings.push({ level: "warn", code: "rootPrograms", detail: progs.slice(0, 4).join(", ") });
    const def = await defenderScan(root);
    if (def === "threat") findings.unshift({ level: "danger", code: "defender" });
    // Every program and script on the key, checked by the VirusFix engine.
    let left = 3000;
    for await (const p of walk(root, 8, () => false)) {
      if (left-- <= 0 || !S.layers.usb) break;
      if (!R.RUNNABLE_EXT.includes(R.ext(p))) continue;
      try { const v = await judge(p, ctx(), "scan"); if (v.certain) { await isolate(p, v, "usb"); findings.unshift({ level: "danger", code: "keyInfected", detail: path.basename(p) }); } else if (v.level !== "ok") findings.push({ level: "warn", code: "keySuspicious", detail: path.basename(p) }); } catch (_) {}
    }
    const level = R.worst(findings);
    if (level !== "ok") { event(level, "usb", { drive: root.slice(0, 2), label: label || "", findings }); notify(tx("usbTitle"), (label || "") + " " + root.slice(0, 2), "u:" + root); }
  }
}

/* ------------------------------ 4. start-up and tampering (from the base) ------------------------------ */
const WATCH_PS = String.raw`
$o = @{ run = @(); startup = @(); tasks = @(); services = @() }
foreach ($k in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Run','HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce','HKLM:\Software\Microsoft\Windows\CurrentVersion\Run','HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run')) {
  $p = Get-ItemProperty -Path $k
  if ($p) { foreach ($n in $p.PSObject.Properties) { if ($n.Name -notmatch '^PS') { $o.run += @{ key = $k; name = [string]$n.Name; cmd = [string]$n.Value } } } }
}
foreach ($d in @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup'))) {
  Get-ChildItem -LiteralPath $d -File | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object { $o.startup += @{ dir = $d; name = $_.Name; cmd = $_.FullName } }
}
Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' -and $_.State -ne 'Disabled' } | Select-Object -First 200 | ForEach-Object {
  $a = $_.Actions | Select-Object -First 1
  $o.tasks += @{ name = [string]$_.TaskName; path = [string]$_.TaskPath; cmd = ([string]$a.Execute + ' ' + [string]$a.Arguments).Trim() }
}
Get-CimInstance Win32_Service | Where-Object { $_.StartMode -eq 'Auto' -and $_.PathName -and $_.PathName -notmatch '\\Windows\\(system32|SysWOW64)\\(svchost|lsass|services)' } | Select-Object -First 300 | ForEach-Object {
  $o.services += @{ name = [string]$_.Name; cmd = [string]$_.PathName }
}
$h = "$env:SystemRoot\System32\drivers\etc\hosts"
$o.hosts = @(Get-Content -LiteralPath $h | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^#' })
$is = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$o.proxy = @{ on = [int]$is.ProxyEnable; server = [string]$is.ProxyServer; pac = [string]$is.AutoConfigURL }
$m = Get-MpComputerStatus
if ($m) { $o.defender = @{ rt = [bool]$m.RealTimeProtectionEnabled; mode = [string]$m.AMRunningMode; tamper = [bool]$m.IsTamperProtected } }
'@@TF ' + ($o | ConvertTo-Json -Depth 4 -Compress)`;
const SUSPECT_CMD = /\\(appdata\\local\\temp|temp|downloads|users\\public|programdata\\[^\\]+\.exe)\\|-enc(odedcommand)?\s|frombase64string|mshta(\.exe)?\s|wscript|cscript|rundll32(\.exe)?\s+[^,]*\\(appdata|temp|users\\public)|regsvr32.*\/i:http|bitsadmin|certutil.*-urlcache|powershell.*(iwr|invoke-webrequest|downloadstring|-w(indowstyle)?\s+hidden)/i;
const itemKey = (kind, x) => kind + "|" + (x.key || x.dir || x.path || "") + "|" + x.name;
let partner = null; // factory/electron/partner.js
async function startupTick() {
  const r = await ps(WATCH_PS, 120000);
  const i = r.out.lastIndexOf("@@TF "); if (i < 0) return;
  let d; try { d = JSON.parse(r.out.slice(i + 5)); } catch (_) { return; }
  const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  S.startupCommands = ["run", "startup", "tasks", "services"].flatMap((k) => arr(d[k]).map((x) => x.cmd)).filter(Boolean).slice(0, 600);
  const now = { items: {}, hosts: arr(d.hosts), proxy: d.proxy || {}, defender: d.defender || null };
  for (const kind of ["run", "startup", "tasks", "services"]) for (const x of arr(d[kind])) now.items[itemKey(kind, x)] = { kind, name: x.name, cmd: x.cmd, where: x.key || x.dir || x.path || "" };
  const base = S.baseline;
  if (!base) { S.baseline = now; save(); return; } // first look: what's there now is the normal state
  const fresh = Object.keys(now.items).filter((k) => !base.items[k]);
  for (const k of fresh.slice(0, 10)) {
    const it = now.items[k];
    const friend = !!(partner && partner.isPartnerStartup(it.cmd)); // TechFix, word for word: noted, no alarm
    const level = friend ? "info" : SUSPECT_CMD.test(it.cmd || "") ? "danger" : "warn";
    event(level, "startup", { item: it, key: k, removable: it.kind === "run" && /^HKCU/.test(it.where) || it.kind === "startup" && !/ProgramData/i.test(it.where) });
    if (!friend) notify(tx("startTitle"), it.name, "st:" + k);
  }
  if (base.defender && base.defender.rt && now.defender && now.defender.rt === false && now.defender.mode === "Normal") { event("danger", "realtime", {}); notify(tx("rtTitle"), "", "rt"); }
  const added = now.hosts.filter((l) => !base.hosts.includes(l));
  if (added.length) { event(added.some((l) => /\b(google|microsoft|windowsupdate|apple|bank|paypal|facebook|defender|avast|norton|kaspersky|bitdefender|malwarebytes)\b/i.test(l)) ? "danger" : "warn", "hosts", { lines: added.slice(0, 10) }); notify(tx("hostsTitle"), added[0], "hosts:" + added[0]); }
  if (now.proxy.on && (now.proxy.server !== base.proxy.server || !base.proxy.on) || (now.proxy.pac && now.proxy.pac !== base.proxy.pac)) { event("warn", "proxy", { server: now.proxy.server, pac: now.proxy.pac }); notify(tx("proxyTitle"), now.proxy.server || now.proxy.pac, "proxy"); }
  S.baseline = now; save();
}
// Removes a start-up entry the person does not want (their own entries only: no administrator rights needed).
async function removeStartup(eventId) {
  const e = S.events.find((x) => x.id === eventId && x.kind === "startup"); if (!e || !e.removable) return { ok: false };
  const it = e.item;
  let r;
  if (it.kind === "run") r = await ps(`Remove-ItemProperty -LiteralPath ${psq(it.where)} -Name ${psq(it.name)} -ErrorAction Stop; 'ok'`, 30000);
  else if (it.kind === "startup") { try { fs.unlinkSync(path.join(it.where, it.name)); r = { out: "ok" }; } catch (_) { r = { out: "" }; } }
  const ok = /ok/.test((r && r.out) || "");
  if (ok) { e.removed = true; if (S.baseline) delete S.baseline.items[e.key]; save(); push(); }
  return { ok };
}

/* ------------------------------ 5. program guard ------------------------------ */
const GUARD_PS = String.raw`
Register-CimIndicationEvent -Query "SELECT * FROM __InstanceCreationEvent WITHIN 1 WHERE TargetInstance ISA 'Win32_Process'" -SourceIdentifier vfguard
[Console]::Out.WriteLine('@@READY')
while (Get-Process -Id @@PARENT@@) {
  Wait-Event -SourceIdentifier vfguard -Timeout 20 | ForEach-Object {
    $t = $_.SourceEventArgs.NewEvent.TargetInstance
    Remove-Event -EventIdentifier $_.EventIdentifier
    if ($t.ExecutablePath) { [Console]::Out.WriteLine('@@P ' + $t.ProcessId + '|' + $t.ExecutablePath) }
  }
}`;
const known = new Map(); // path -> "size:mtime:list date" already found clean
// Remote-control programs are legitimate, and also the favourite tool of fake support calls.
const REMOTE = /^(anydesk|teamviewer(_service|_desktop)?|ultraviewer(_desktop)?|rustdesk|supremo|aeroadmin|ammyy.*|quickassist|showmypc.*|screenconnect\.windowsclient|lmi_rescue|iperius.*remote|getscreen|alpemix|dwagent|hoptodesk)(-[\w.]+| ?\(\d+\))?\.exe$/i;
let remoteAt = 0;
async function guardCheck(pid, p) {
  const t0 = Date.now();
  try {
    if (REMOTE.test(path.basename(p)) && !/_service/i.test(p) && t0 - remoteAt > 6 * 3600000) { remoteAt = t0; event("warn", "remote", { name: path.basename(p), path: p }); notify(tx("remoteTitle", { n: path.basename(p, ".exe") }), tx("remoteBody"), "remote"); }
    const st = fs.statSync(p), c = ctx(), id = `${st.size}:${st.mtimeMs}:${c.sig ? c.sig.date : 0}`;
    if (known.get(p) === id) return "known";
    const hash = await sha256File(p);
    if (!hash || c.allow.has(hash) || !((c.sig && c.sig.has(hash)) || c.vaccine(hash))) { known.set(p, id); if (known.size > 5000) known.delete(known.keys().next().value); return "clean"; }
    const v = await judge(p, c, "scan"); // the full verdict also looks at the publisher's signature
    if (v.level !== "danger") { known.set(p, id); return "clean"; }
    const action = await isolate(p, v, "program");
    event("danger", "program", { name: path.basename(p), path: p, pid, hash, findings: v.findings.slice(0, 8), action, ms: Date.now() - t0 });
    notify(tx("progTitle"), path.basename(p), "p:" + hash);
    return action;
  } catch (_) { return null; }
}
function startGuard() {
  if (!WIN || guard) return;
  const c = guard = spawn("powershell.exe", U.psArgs(GUARD_PS.replace("@@PARENT@@", String(process.pid))), { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  let rest = "";
  c.stdout.setEncoding("utf8");
  c.stdout.on("data", (d) => { const l = (rest + d).split(/\r?\n/); rest = l.pop(); for (const x of l) { if (x === "@@READY") S.guardReady = true; const m = /^@@P (\d+)\|(.+)$/.exec(x); if (m) guardCheck(Number(m[1]), m[2]); } });
  c.on("error", () => {});
  c.on("exit", () => { if (guard === c) { guard = null; S.guardReady = false; if (running && S.on && S.layers.programs) timers.push(setTimeout(startGuard, 60000)); } });
}
function stopGuard() { const c = guard; guard = null; S.guardReady = false; if (c) try { c.kill(); } catch (_) {} }

/* ------------------------------ lifecycle ------------------------------ */
function stop() { running = false; for (const t of timers) clearTimeout(t); timers = []; for (const w of watchers) { try { w.close(); } catch (_) {} } watchers = []; stopGuard(); }
function start() {
  stop();
  if (!S.on || !(WIN || MAC)) return;
  running = true;
  refreshFeed(false);
  timers.push(setInterval(() => refreshFeed(false), 6 * 3600000));
  if (S.layers.downloads) watchFolders();
  if (S.layers.clipboard) timers.push(setInterval(clipboardTick, 1000));
  if (!WIN) return;
  if (S.layers.usb) { let on = false; timers.push(setInterval(() => { if (on) return; on = true; usbTick().catch(() => {}).finally(() => { on = false; }); }, 8000)); }
  if (S.layers.startup) { timers.push(setTimeout(() => startupTick().catch(() => {}), 25000)); timers.push(setInterval(() => startupTick().catch(() => {}), 3 * 60000)); }
  if (S.layers.programs) startGuard();
}
module.exports = {
  init(state, helpers) { S = state; H = helpers; }, friend(p) { partner = p || null; },
  start, stop, checkUrl, hostListed, refreshFeed, addAntibody, removeStartup, recopy, inspectFile, guardCheck, startupTick,
  running: () => running, feed: () => (meta ? { count: meta.count, updated: meta.updated, sources: meta.sources } : null),
  layers: WIN ? ["downloads", "clipboard", "usb", "startup", "programs", "trap"] : MAC ? ["downloads", "clipboard"] : [],
  _test: { hostKeys, clipboardTick, usbTick, WATCH_PS, SUSPECT_CMD, SHARED_HOST, REMOTE }
};
