"use strict";
// ============================================================================================
// TechFix shield — always-on protection while TechFix is installed (Windows).
//
// In 1 Suite's shield guards what happens inside In 1 Suite. TechFix runs in the background with
// the whole PC in view, so its shield guards the places attacks actually come in:
//   1. Downloads & Desktop — every new file is inspected the moment it lands: In 1 Suite's file rules
//      (macros, remote templates, DDE, PDF launch, disguised programs, double extensions…), WHERE it
//      came from (the browser's Mark-of-the-Web, checked against the world list of dangerous sites),
//      the vaccine memory (SHA-256), the program's digital signature, and a scan by the real antivirus
//      engine of Windows (Microsoft Defender, MpCmdRun). Dangerous files go to TechFix quarantine
//      (restorable); Defender removes the malware it recognises.
//   2. Clipboard — a copied link is checked (rules + world list), a copied text for scams, and a copied
//      crypto wallet address is protected against "clipper" malware that swaps it (the original is put
//      back and you are warned).
//   3. USB keys — checked when plugged in: autorun, the "shortcut virus", programs at the root, and a
//      Defender scan of the key.
//   4. Start-up & tampering — every 3 minutes: new programs set to start with Windows (Run keys,
//      Startup folder, scheduled tasks, services), Defender real-time protection switched off, the
//      hosts file or the proxy changed. These are how malware stays on a PC and hides.
//   5. Hardening (one administrator approval) — Defender's own extra layers: unwanted-app blocking,
//      network protection (blocks dangerous sites for every app), cloud blocking level, and optionally
//      ransomware protection of your folders (Controlled Folder Access).
// World list: the same daily list as In 1 Suite (https://fisbal.github.io/oi1/shield/ — HaGeZi Threat
// Intelligence Feeds, Phishing.Database, Block List Project): TechFix downloads only the small file for
// the first two letters of a site's SHA-256, so the sites you check are never sent anywhere.
// Nothing you copy, download or open leaves the PC.
// ============================================================================================
const { app, clipboard, Notification, net } = require("electron");
const { execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const R = require("./shield-rules");

const WIN = process.platform === "win32";
const FEED = "https://fisbal.github.io/oi1/shield/";
const DAY = 86400000;
let D = null, S = null, timers = [], watchers = [], started = false;
const dir = () => path.join(app.getPath("userData"), "shield");
const sfile = () => path.join(dir(), "shield.json");
const DEFAULTS = {
  on: true, lang: "en", announced: false,
  layers: { downloads: true, clipboard: true, usb: true, startup: true },
  share: true, // VirusFix OS keeps watch when it is there (partner.js)
  stats: { files: 0, links: 0, blocked: 0 },
  events: [], quarantine: [], antibodies: [], allow: [], baseline: null
};
function load() {
  try { fs.mkdirSync(dir(), { recursive: true }); } catch (_) {}
  try { const d = JSON.parse(fs.readFileSync(sfile(), "utf8")); S = Object.assign({}, DEFAULTS, d); S.layers = Object.assign({}, DEFAULTS.layers, d.layers); S.stats = Object.assign({}, DEFAULTS.stats, d.stats); }
  catch (_) { S = JSON.parse(JSON.stringify(DEFAULTS)); }
}
let saveT = null;
function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(sfile(), JSON.stringify(S)); } catch (_) {} }, 400); }
const push = () => { if (D && D.send) D.send("techfix:shield-state", publicState()); };

/* ---------------------------------- texts ---------------------------------- */
// The main process has no page translator: notification texts in the 5 languages.
const TXT = {
  en: { qTitle: "TechFix put a dangerous file in quarantine", defTitle: "Microsoft Defender removed a threat", warnTitle: "Careful with this file", linkTitle: "Dangerous link copied — don't open it", scamTitle: "This text looks like a scam",
    clipTitle: "Your copied wallet address was swapped", clipBody: "A program replaced the address you copied with another one. TechFix put yours back. Run a full scan before sending anything.",
    usbTitle: "USB key: something to check", startTitle: "A new program will start with Windows", rtTitle: "Real-time antivirus protection was turned off", hostsTitle: "The hosts file was changed", proxyTitle: "A proxy now intercepts your connection",
    onTitle: "TechFix shield is on", onBody: "It now watches downloads, copied links, USB keys and start-up programs, and starts with Windows. You can change this in Security.", click: "Click to see what TechFix found." },
  fr: { qTitle: "TechFix a mis un fichier dangereux en quarantaine", defTitle: "Microsoft Defender a supprimé une menace", warnTitle: "Prudence avec ce fichier", linkTitle: "Lien dangereux copié — ne l'ouvre pas", scamTitle: "Ce texte ressemble à une arnaque",
    clipTitle: "L'adresse de portefeuille copiée a été remplacée", clipBody: "Un programme a remplacé l'adresse que tu as copiée par une autre. TechFix a remis la tienne. Lance une analyse complète avant d'envoyer quoi que ce soit.",
    usbTitle: "Clé USB : quelque chose à vérifier", startTitle: "Un nouveau programme va démarrer avec Windows", rtTitle: "La protection antivirus en temps réel a été désactivée", hostsTitle: "Le fichier hosts a été modifié", proxyTitle: "Un proxy intercepte maintenant ta connexion",
    onTitle: "Le bouclier TechFix est actif", onBody: "Il surveille les téléchargements, les liens copiés, les clés USB et les programmes au démarrage, et démarre avec Windows. Réglable dans Sécurité.", click: "Clique pour voir ce que TechFix a trouvé." },
  es: { qTitle: "TechFix puso un archivo peligroso en cuarentena", defTitle: "Microsoft Defender eliminó una amenaza", warnTitle: "Cuidado con este archivo", linkTitle: "Enlace peligroso copiado — no lo abras", scamTitle: "Este texto parece una estafa",
    clipTitle: "La dirección de monedero copiada fue cambiada", clipBody: "Un programa reemplazó la dirección que copiaste por otra. TechFix volvió a poner la tuya. Haz un análisis completo antes de enviar nada.",
    usbTitle: "Memoria USB: algo que revisar", startTitle: "Un programa nuevo se iniciará con Windows", rtTitle: "Se desactivó la protección antivirus en tiempo real", hostsTitle: "Se modificó el archivo hosts", proxyTitle: "Un proxy intercepta ahora tu conexión",
    onTitle: "El escudo de TechFix está activo", onBody: "Vigila las descargas, los enlaces copiados, las memorias USB y los programas de inicio, y se inicia con Windows. Ajustable en Seguridad.", click: "Haz clic para ver lo que encontró TechFix." },
  pt: { qTitle: "O TechFix colocou um arquivo perigoso em quarentena", defTitle: "O Microsoft Defender removeu uma ameaça", warnTitle: "Cuidado com este arquivo", linkTitle: "Link perigoso copiado — não abra", scamTitle: "Este texto parece um golpe",
    clipTitle: "O endereço de carteira copiado foi trocado", clipBody: "Um programa trocou o endereço que você copiou por outro. O TechFix colocou o seu de volta. Faça uma verificação completa antes de enviar qualquer coisa.",
    usbTitle: "Pendrive: algo para verificar", startTitle: "Um novo programa vai iniciar com o Windows", rtTitle: "A proteção antivírus em tempo real foi desligada", hostsTitle: "O arquivo hosts foi alterado", proxyTitle: "Um proxy agora intercepta sua conexão",
    onTitle: "O escudo do TechFix está ativo", onBody: "Ele vigia downloads, links copiados, pendrives e programas de inicialização, e inicia com o Windows. Ajustável em Segurança.", click: "Clique para ver o que o TechFix encontrou." },
  de: { qTitle: "TechFix hat eine gefährliche Datei in Quarantäne verschoben", defTitle: "Microsoft Defender hat eine Bedrohung entfernt", warnTitle: "Vorsicht mit dieser Datei", linkTitle: "Gefährlicher Link kopiert — nicht öffnen", scamTitle: "Dieser Text sieht nach Betrug aus",
    clipTitle: "Die kopierte Wallet-Adresse wurde ausgetauscht", clipBody: "Ein Programm hat die kopierte Adresse durch eine andere ersetzt. TechFix hat deine wiederhergestellt. Führe vor jeder Überweisung einen vollständigen Scan aus.",
    usbTitle: "USB-Stick: etwas zu prüfen", startTitle: "Ein neues Programm startet mit Windows", rtTitle: "Der Echtzeit-Virenschutz wurde ausgeschaltet", hostsTitle: "Die hosts-Datei wurde geändert", proxyTitle: "Ein Proxy fängt jetzt deine Verbindung ab",
    onTitle: "Der TechFix-Schutzschild ist aktiv", onBody: "Er überwacht Downloads, kopierte Links, USB-Sticks und Autostart-Programme und startet mit Windows. Einstellbar unter Sicherheit.", click: "Klicke, um zu sehen, was TechFix gefunden hat." }
};
const tx = (k) => (TXT[S.lang] || TXT.en)[k] || TXT.en[k];
const lastNote = new Map();
function notify(title, body, key) {
  if (key) { const t = lastNote.get(key); if (t && Date.now() - t < 10 * 60000) return; lastNote.set(key, Date.now()); }
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body: body || tx("click"), silent: false });
    n.on("click", () => { if (D && D.showWin) D.showWin(); if (D && D.send) D.send("techfix:shield-open", {}); });
    n.show();
  } catch (_) {}
}
// Every event the shield records: shown in the Security tab (newest first, last 80).
function event(level, kind, data) {
  const e = Object.assign({ id: crypto.randomBytes(5).toString("hex"), t: Date.now(), level, kind }, data);
  S.events.unshift(e); S.events = S.events.slice(0, 80);
  if (level === "danger") S.stats.blocked++;
  save(); push();
  return e;
}

/* ------------------------------- helpers ------------------------------- */
function run(file, args, timeout) {
  return new Promise((resolve) => execFile(file, args, { timeout: timeout || 120000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
    (err, out, e) => resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, out: String(out || ""), err: String(e || "") })));
}
function ps(script, timeout) {
  const enc = Buffer.from("$ProgressPreference='SilentlyContinue';$ErrorActionPreference='SilentlyContinue';" + script, "utf16le").toString("base64");
  return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc], timeout);
}
const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
function sha256File(p) {
  return new Promise((resolve) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(p).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", () => resolve(null));
  });
}
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, ""); } catch (_) { return ""; } };

/* ------------------------------ world list ------------------------------ */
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
/** Full verdict for one link: In 1 Suite's rules + vaccine + world list. */
async function checkUrl(url, shown) {
  const v = R.checkLink(url, shown);
  S.stats.links++;
  const listed = v.host ? await hostListed(v.host) : null;
  if (listed) v.findings.unshift({ level: "danger", code: listed === "vaccine" ? "vaccine" : "listed" });
  v.level = R.worst(v.findings);
  return v;
}

/* ------------------------- 1. downloads & desktop ------------------------- */
const PARTIAL = /\.(crdownload|part|partial|download|tmp|opdownload|!ut)$|^~\$|^\.~lock|desktop\.ini$/i;
const pending = new Map();
function watchFolders() {
  const home = os.homedir();
  for (const d of [path.join(home, "Downloads"), path.join(home, "Desktop"), path.join(home, "OneDrive", "Desktop")]) {
    if (!fs.existsSync(d)) continue;
    try {
      const w = fs.watch(d, { persistent: false }, (type, name) => { if (name && !PARTIAL.test(name)) queueFile(path.join(d, String(name))); });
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
    await new Promise((r) => setTimeout(r, 1500));
    try { b = fs.statSync(p); } catch (_) { return; }
    if (b.size !== a.size) return queueFile(p);
    inspectFile(p).catch(() => {});
  }, 1200));
}
const busy = new Set();
async function inspectFile(p, opts) {
  if (busy.has(p)) return null;
  busy.add(p);
  try {
    const name = path.basename(p);
    const st = fs.statSync(p);
    const hash = await sha256File(p);
    if (hash && S.allow.includes(hash)) return null;
    S.stats.files++;
    const findings = [];
    // What the file is inside (first 100 MB).
    let buf = null;
    try {
      const fd = fs.openSync(p, "r"); const n = Math.min(st.size, 100 * 1048576); buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, 0); fs.closeSync(fd);
    } catch (_) {}
    const v = buf ? R.scanFile(name, buf) : { level: "ok", findings: [], program: false, kind: "other" };
    findings.push(...v.findings);
    // Where it came from (Mark-of-the-Web).
    let motw = null;
    try { motw = R.parseMotw(fs.readFileSync(p + ":Zone.Identifier", "utf8")); } catch (_) {}
    for (const u of [motw && motw.host, motw && motw.referrer].filter(Boolean)) {
      const h = hostOf(u);
      const listed = await hostListed(h);
      if (listed) { findings.push({ level: "danger", code: listed === "vaccine" ? "sourceVaccine" : "sourceListed", detail: h }); break; }
      const lv = R.checkLink(u);
      if (lv.level === "danger") { findings.push({ level: "warn", code: "sourceSuspicious", detail: h }); break; }
    }
    // Vaccine: already caught once on this PC (or shared by In 1 Suite).
    if (hash && S.antibodies.some((a) => a.kind === "file" && a.key === hash)) findings.unshift({ level: "danger", code: "vaccine" });
    // Programs: who signed it.
    let signer = "";
    if (v.program && WIN) {
      const r = await ps(`$s = Get-AuthenticodeSignature -LiteralPath ${psq(p)}; '' + $s.Status + '|' + ($s.SignerCertificate.Subject -replace '^CN=([^,]+).*','$1')`, 30000);
      const [status, who] = r.out.trim().split("|");
      signer = status === "Valid" ? (who || "").trim() : "";
      if (status !== "Valid" && motw && motw.zone >= 3) findings.push({ level: "warn", code: "unsigned" });
    }
    // The real antivirus engine of Windows (Defender removes what it recognises).
    let defender = null;
    if (WIN && !["image"].includes(v.kind)) defender = await defenderScan(p);
    if (defender === "threat") findings.unshift({ level: "danger", code: "defender" });
    const level = R.worst(findings);
    const stillThere = fs.existsSync(p);
    let action = null;
    if (level === "danger") {
      if (hash) addAntibody("file", hash, name);
      const src = motw && hostOf(motw.host);
      if (src && findings.some((f) => /source/.test(f.code) || f.code === "defender")) addAntibody("host", src, src);
      if (stillThere && !(opts && opts.noQuarantine)) { const q = quarantine(p, name, hash, findings); action = q ? "quarantined" : "left"; }
      else action = defender === "threat" ? "defender" : "left";
      notify(action === "defender" ? tx("defTitle") : tx("qTitle"), name, "f:" + hash);
    } else if (level === "warn") notify(tx("warnTitle"), name, "f:" + hash);
    if (level !== "ok" && level !== "info") event(level, "file", { name, path: p, hash, findings: findings.slice(0, 8), signer, source: motw && motw.host ? hostOf(motw.host) : "", action });
    else save();
    push();
    return { level, findings, signer, action };
  } catch (_) { return null; } finally { busy.delete(p); }
}
function defenderExe() {
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const cand = [path.join(pf, "Windows Defender", "MpCmdRun.exe")];
  try { const plat = path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows Defender", "Platform"); for (const v of fs.readdirSync(plat).sort().reverse()) cand.unshift(path.join(plat, v, "MpCmdRun.exe")); } catch (_) {}
  return cand.find((c) => fs.existsSync(c)) || null;
}
// MpCmdRun exit codes: 0 = clean, 2 = threat found (and handled by Defender). Anything else: not scanned.
async function defenderScan(target) {
  const exe = defenderExe(); if (!exe) return null;
  const r = await run(exe, ["-Scan", "-ScanType", "3", "-File", target], 10 * 60000);
  return r.code === 2 ? "threat" : r.code === 0 ? "clean" : null;
}

/* ------------------------------- quarantine ------------------------------- */
function qdir() { const d = path.join(dir(), "quarantine"); try { fs.mkdirSync(d, { recursive: true }); } catch (_) {} return d; }
function quarantine(p, name, hash, findings) {
  const id = crypto.randomBytes(6).toString("hex");
  const dest = path.join(qdir(), id + ".quarantined");
  try { fs.renameSync(p, dest); }
  catch (_) { try { fs.copyFileSync(p, dest); fs.unlinkSync(p); } catch (__) { return null; } }
  S.quarantine.unshift({ id, name, orig: p, hash, at: Date.now(), codes: findings.map((f) => f.code).slice(0, 6) });
  save();
  return id;
}
function restore(id) {
  const q = S.quarantine.find((x) => x.id === id); if (!q) return { ok: false };
  let target = q.orig;
  if (fs.existsSync(target)) { const e = path.extname(target); target = target.slice(0, target.length - e.length) + " (restored)" + e; }
  try { fs.renameSync(path.join(qdir(), id + ".quarantined"), target); } catch (_) { try { fs.copyFileSync(path.join(qdir(), id + ".quarantined"), target); fs.unlinkSync(path.join(qdir(), id + ".quarantined")); } catch (__) { return { ok: false }; } }
  // The person trusts it: never quarantine this exact file again.
  if (q.hash) { S.allow.push(q.hash); S.antibodies = S.antibodies.filter((a) => !(a.kind === "file" && a.key === q.hash)); }
  S.quarantine = S.quarantine.filter((x) => x.id !== id);
  save(); push();
  return { ok: true, path: target };
}
function remove(id) {
  try { fs.unlinkSync(path.join(qdir(), id + ".quarantined")); } catch (_) {}
  S.quarantine = S.quarantine.filter((x) => x.id !== id);
  save(); push();
  return { ok: true };
}

/* -------------------------------- 2. clipboard -------------------------------- */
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

/* ---------------------------------- 3. USB ---------------------------------- */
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
    const level = R.worst(findings);
    if (level !== "ok") { event(level, "usb", { drive: root.slice(0, 2), label: label || "", findings }); notify(tx("usbTitle"), (label || "") + " " + root.slice(0, 2), "u:" + root); }
  }
}

/* --------------------------- 4. start-up & tampering --------------------------- */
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
async function startupTick() {
  const r = await ps(WATCH_PS, 120000);
  const i = r.out.lastIndexOf("@@TF "); if (i < 0) return;
  let d; try { d = JSON.parse(r.out.slice(i + 5)); } catch (_) { return; }
  const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const now = { items: {}, hosts: arr(d.hosts), proxy: d.proxy || {}, defender: d.defender || null };
  for (const kind of ["run", "startup", "tasks", "services"]) for (const x of arr(d[kind])) now.items[itemKey(kind, x)] = { kind, name: x.name, cmd: x.cmd, where: x.key || x.dir || x.path || "" };
  const base = S.baseline;
  if (!base) { S.baseline = now; save(); return; } // first look: what's there now is the normal state
  const fresh = Object.keys(now.items).filter((k) => !base.items[k]);
  for (const k of fresh.slice(0, 10)) {
    const it = now.items[k];
    const friend = !!(D && D.partner && D.partner.isPartnerStartup(it.cmd));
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
// Removes a start-up entry the person doesn't want (user scope only: no administrator rights needed).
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

/* ------------------------------- lifecycle ------------------------------- */
function stop() { for (const t of timers) clearInterval(t); timers = []; for (const w of watchers) { try { w.close(); } catch (_) {} } watchers = []; started = false; }
// VirusFix OS watching the same places: TechFix rests those parts, and takes them back when VirusFix stops.
let resting = [];
const restNow = () => { const w = S.share && D && D.partner ? D.partner.watch() : null; return w ? Object.keys(DEFAULTS.layers).filter((k) => w.layers.includes(k)) : []; };
function duty() { const r = restNow(); if (r.join() === resting.join()) return; start(); push(); }
const mine = (k) => S.layers[k] && !resting.includes(k);
function start() {
  stop();
  resting = restNow();
  if (!S.on || !WIN) return;
  started = true;
  refreshFeed(false);
  timers.push(setInterval(() => refreshFeed(false), 6 * 3600000));
  if (mine("downloads")) watchFolders();
  if (mine("clipboard")) timers.push(setInterval(clipboardTick, 1000));
  if (mine("usb")) timers.push(setInterval(() => usbTick().catch(() => {}), 8000));
  if (mine("startup")) { timers.push(setTimeout(() => startupTick().catch(() => {}), 25000)); timers.push(setInterval(() => startupTick().catch(() => {}), 3 * 60000)); }
}
function publicState() {
  return {
    supported: WIN, on: !!S.on, running: started, layers: S.layers, share: S.share, resting, stats: Object.assign({ vaccines: S.antibodies.filter((a) => !a.shared).length }, S.stats),
    feed: meta ? { count: meta.count, updated: meta.updated, sources: meta.sources } : null,
    events: S.events.slice(0, 40), quarantine: S.quarantine.slice(0, 40), defender: !!defenderExe()
  };
}
async function setSettings(p) {
  if (typeof p.lang === "string" && TXT[p.lang]) S.lang = p.lang;
  if (typeof p.on === "boolean") S.on = p.on;
  if (typeof p.share === "boolean") S.share = p.share;
  if (p.layers && typeof p.layers === "object") for (const k of Object.keys(DEFAULTS.layers)) if (typeof p.layers[k] === "boolean") S.layers[k] = p.layers[k];
  save();
  if (D && D.background) D.background(!!S.on);
  start(); push();
  return publicState();
}
function init(deps) {
  D = deps || {};
  load();
  if (!WIN) return;
  // Always on while TechFix is installed: it keeps running next to the clock and starts with Windows.
  if (D.background) D.background(!!S.on);
  if (S.on && !S.announced) { S.announced = true; save(); setTimeout(() => notify(tx("onTitle"), tx("onBody")), 8000); }
  start();
  if (D.partner) setInterval(duty, D.partner.EVERY);
}
async function handle(op, p) {
  p = p || {};
  if (op === "get") return publicState();
  if (op === "set") return setSettings(p);
  if (op === "restore") return restore(String(p.id || ""));
  if (op === "delete") return remove(String(p.id || ""));
  if (op === "remove-startup") return removeStartup(String(p.id || ""));
  if (op === "dismiss") { S.events = S.events.filter((e) => e.id !== String(p.id || "")); save(); push(); return publicState(); }
  if (op === "check-url") { const v = await checkUrl(String(p.url || "").slice(0, 2000)); save(); return v; }
  if (op === "check-text") return R.checkText(String(p.text || "").slice(0, 200000));
  if (op === "refresh") { await refreshFeed(true); return publicState(); }
  if (op === "scan-folder") { // Defender scan of the Downloads folder on request
    const target = path.join(os.homedir(), "Downloads");
    const r = await defenderScan(target);
    return { result: r };
  }
  return { error: "unknown" };
}
module.exports = { init, handle, publicState, stop, _test: { duty, hostKeys, inspectFile, clipboardTick, WATCH_PS, SUSPECT_CMD, load: () => load(), state: () => S } };
