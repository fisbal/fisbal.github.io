"use strict";
// ============================================================================================
// VirusFix on Windows and Mac: ties together live protection (shield.js), scans (scanner.js), the
// known-malware list (signatures.js) and the quarantine. The app shell (factory/electron/main.js) loads
// this file because apps.json says "electron": { "native": "native" }.
// ============================================================================================
const { app, dialog, ipcMain, Menu, net, Notification, powerMonitor, shell, Tray } = require("electron");
const { safeStorage } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const U = require("./util.js");
const { Quarantine } = require("./quarantine.js");
const { Signatures } = require("./signatures.js");
const { Scanner, judge } = require("./scanner.js");
const shield = require("./shield.js");
const decoys = require("./decoys.js");
let { prove } = require("./owner.js");
const vpn = require("./vpn.js");
const antivirus = require("./antivirus.js");
const R = require("../engine/rules.js");
const E = require("../engine/engine.js");

const ICON = path.join(__dirname, "..", "icon-192.png"), HIDDEN = "--vf-background";
const DEFAULTS = {
  on: true, lang: /^fr/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? "fr" : "en", announced: false, schedule: "weekly", lastQuick: 0, lastScan: null,
  layers: { downloads: true, clipboard: true, usb: true, startup: true, programs: true, trap: true },
  stats: { files: 0, links: 0, blocked: 0 }, events: [], quarantine: [], antibodies: [], allow: [], baseline: null, startupCommands: [], decoys: []
};
const TXT = {
  en: { qTitle: "VirusFix isolated a dangerous file", defTitle: "Microsoft Defender removed a threat", warnTitle: "Careful with this file", linkTitle: "Dangerous link copied. Don't open it", scamTitle: "This text looks like a scam", progTitle: "VirusFix stopped a known virus",
    clipTitle: "Your copied wallet address was swapped", clipBody: "A program replaced the address you copied. VirusFix put yours back. Run a scan before sending anything.", pasteTitle: "Trap removed from your clipboard", pasteWarn: "You copied a command that downloads and runs something", pasteBody: "If a web page or a caller told you to paste it, don't. It installs viruses.", remoteTitle: "{n} is starting", remoteBody: "It lets someone else control this computer. If a caller asked you to open it, hang up and close it.", usbTitle: "USB key: something to check", startTitle: "A new program will start with Windows",
    rtTitle: "Real-time antivirus protection was turned off", hostsTitle: "The hosts file was changed", proxyTitle: "A proxy now intercepts your connection", onTitle: "VirusFix protection is on", onBody: "It watches downloads, copied links, USB keys and programs, and starts with your computer.",
    trapTitle: "Ransomware trap: a program was stopped", trapUnknown: "Something is rewriting your files", trapBody: "It changed a decoy document that only VirusFix knows. Open VirusFix to see it, and check your files.",
    ownOff: "turn protection off", ownBack: "let an isolated file back in", ownSite: "let a dangerous site through", ownQuit: "stop VirusFix", ownTitle: "Protection kept on", ownBody: "Someone tried to change it, and the owner did not confirm.",
    vpnCall: "{n} is connected to a dangerous site", vpnSeen: "This PC looked up a dangerous site",
    scanBad: "Scan finished: {n} threat(s) to look at", scanOk: "Scan finished: no threat found", click: "Click to see the details.", open: "Open VirusFix", scan: "Quick scan", quit: "Quit VirusFix (protection stops)", pick: "Choose a folder to scan" },
  fr: { qTitle: "VirusFix a isolé un fichier dangereux", defTitle: "Microsoft Defender a supprimé une menace", warnTitle: "Prudence avec ce fichier", linkTitle: "Lien dangereux copié. Ne l'ouvre pas", scamTitle: "Ce texte ressemble à une arnaque", progTitle: "VirusFix a arrêté un virus connu",
    clipTitle: "L'adresse de portefeuille copiée a été remplacée", clipBody: "Un programme a remplacé l'adresse copiée. VirusFix a remis la tienne. Lance une analyse avant d'envoyer quoi que ce soit.", pasteTitle: "Piège retiré de ton presse-papiers", pasteWarn: "Tu as copié une commande qui télécharge et lance quelque chose", pasteBody: "Si une page web ou un appelant te dit de la coller, ne le fais pas. Elle installe des virus.", remoteTitle: "{n} démarre", remoteBody: "Il permet à quelqu'un d'autre de contrôler cet ordinateur. Si un appelant t'a demandé de l'ouvrir, raccroche et ferme-le.", usbTitle: "Clé USB : quelque chose à vérifier", startTitle: "Un nouveau programme va démarrer avec Windows",
    rtTitle: "La protection antivirus en temps réel a été désactivée", hostsTitle: "Le fichier hosts a été modifié", proxyTitle: "Un proxy intercepte maintenant ta connexion", onTitle: "La protection VirusFix est active", onBody: "Elle surveille les téléchargements, les liens copiés, les clés USB et les programmes, et démarre avec l'ordinateur.",
    trapTitle: "Piège à rançongiciel : un programme a été arrêté", trapUnknown: "Quelque chose réécrit tes fichiers", trapBody: "Il a modifié un document leurre que seul VirusFix connaît. Ouvre VirusFix pour voir, et vérifie tes fichiers.",
    ownOff: "couper la protection", ownBack: "laisser revenir un fichier isolé", ownSite: "laisser passer un site dangereux", ownQuit: "arrêter VirusFix", ownTitle: "Protection gardée active", ownBody: "Quelqu'un a essayé de la changer, et le propriétaire n'a pas confirmé.",
    vpnCall: "{n} est connecté à un site dangereux", vpnSeen: "Ce PC a cherché un site dangereux",
    scanBad: "Analyse terminée : {n} menace(s) à regarder", scanOk: "Analyse terminée : aucune menace trouvée", click: "Clique pour voir les détails.", open: "Ouvrir VirusFix", scan: "Analyse rapide", quit: "Quitter VirusFix (la protection s'arrête)", pick: "Choisis un dossier à analyser" }
};
let D = null, S = null, Q = null, sigs = null, scanner = null, tray = null, saveT = null;
const dir = () => path.join(app.getPath("userData"), "virusfix"), sfile = () => path.join(dir(), "state.json");
const tx = (k, p) => String((TXT[S.lang] || TXT.en)[k] || k).replace(/\{(\w+)\}/g, (m, x) => (p && p[x] != null ? p[x] : m));

function load() {
  let d = {};
  try { d = JSON.parse(fs.readFileSync(sfile(), "utf8")); } catch (_) { try { d = JSON.parse(fs.readFileSync(sfile() + ".bak", "utf8")); } catch (__) {} }
  S = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), d); S.layers = Object.assign({}, DEFAULTS.layers, d.layers); S.stats = Object.assign({}, DEFAULTS.stats, d.stats);
}
function saveNow() { clearTimeout(saveT); saveT = null; try { fs.mkdirSync(dir(), { recursive: true }); if (fs.existsSync(sfile())) fs.copyFileSync(sfile(), sfile() + ".bak"); U.writeAtomic(sfile(), JSON.stringify(S)); } catch (_) {} }
const save = () => { if (!saveT) saveT = setTimeout(saveNow, 500); };
const send = (kind, data) => { if (D) D.send("vf:event", kind, data); };
let pushT = null; const push = () => { if (!pushT) pushT = setTimeout(() => { pushT = null; send("state", publicState()); }, 150); };

const lastNote = new Map();
function notify(title, body, key) {
  if (key) { const t = lastNote.get(key); if (t && Date.now() - t < 600000) return; lastNote.set(key, Date.now()); }
  try { if (!Notification.isSupported()) return; const n = new Notification({ title, body: body || tx("click"), icon: ICON }); n.on("click", () => { D.showWin(); send("open", "activity"); }); n.show(); } catch (_) {}
}
function event(level, kind, data) {
  S.events.unshift(Object.assign({ id: crypto.randomBytes(6).toString("hex"), t: Date.now(), level, kind }, data)); S.events = S.events.slice(0, 100);
  if (level === "danger") S.stats.blocked++;
  save(); push();
}
const { sameCode } = require("../engine/engine.js");
let putBack = []; // files an undo has just put back: live protection must not grab them again at once
const ctx = () => ({ sig: sigs.db, ours: (h) => sigs.ours.has(h), good: (h) => sigs.good.has(h), allow: new Set([...S.allow, ...putBack.filter((x) => Date.now() - x.at < 60000).map((x) => x.hash)]), vaccine: (h) => S.antibodies.some((a) => a.kind === "file" && a.key === h), family: (c) => { let m = 0; for (const a of S.antibodies) if (a.kind === "code") m = Math.max(m, sameCode(a.key, c)); return m >= 0.6 ? m : 0; } });

// Places VirusFix never changes by itself: its own files ("own"), then Windows and Defender, or macOS ("system").
function untouchable(p) {
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  if (U.inside(p, U.WIN ? path.dirname(process.execPath) : path.resolve(process.execPath, "..", "..", ".."))) return "own";
  return (U.WIN ? [process.env.SystemRoot || "C:\\Windows", path.join(pf, "Windows Defender")] : ["/System", "/usr", "/bin", "/sbin"]).some((d) => U.inside(p, d)) ? "system" : "";
}
/** Stops the program if it is running, then moves its file to quarantine. */
async function isolate(p, v, where) {
  const kept = untouchable(p); if (kept) return kept;
  const info = { codes: v.findings.map((f) => f.code).slice(0, 6), where: where || "scan" };
  let q = Q.put(p, info);
  if (!q && v.program && fs.existsSync(p)) {
    if (U.WIN) await U.ps(`Get-Process | Where-Object { $_.Path -eq ${U.psq(p)} } | Stop-Process -Force; Start-Sleep -Milliseconds 700`, 20000);
    q = Q.put(p, info);
  } else if (q && v.program && U.WIN && where === "program") await U.ps(`Get-Process | Where-Object { $_.Path -eq ${U.psq(p)} } | Stop-Process -Force`, 20000);
  // The vaccine: its fingerprint, and that of its code, so a renamed or padded copy is recognised too.
  if (q && !v.certain && !v.learn && v.code && v.findings.some((f) => f.code === "sMalicious" || f.code === "variant")) { q.code = v.code; shield.addAntibody("code", v.code, q.name); } // a script locked away for what it does: its changed copies too
  if (q && (v.certain || v.learn)) { shield.addAntibody("file", q.hash, q.name); if (v.code) { q.code = v.code; shield.addAntibody("code", v.code, q.name); } q.certain = !!v.certain; save(); } // only a certain virus is destroyed after 30 days, never a suspicion
  push();
  return q ? "quarantined" : fs.existsSync(p) ? "locked" : "gone";
}

/* ------------------------------ background, tray, schedule ------------------------------ */
const keepInTray = () => !!(S && S.on);
function background() {
  if (!(U.WIN || U.MAC)) return;
  if (app.isPackaged) try { app.setLoginItemSettings({ openAtLogin: keepInTray(), args: [HIDDEN] }); } catch (_) {}
  if (tray) { tray.destroy(); tray = null; }
  if (!keepInTray()) return;
  try {
    let img = ICON; if (U.MAC) img = require("electron").nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 });
    tray = new Tray(img); tray.setToolTip("VirusFix");
    tray.setContextMenu(Menu.buildFromTemplate([{ label: tx("open"), click: () => D.showWin() }, { label: tx("scan"), click: () => { D.showWin(); send("open", "scan"); scan("quick"); } }, { type: "separator" }, { label: tx("quit"), click: async () => { if (!(await owner("ownQuit"))) return; await new Promise((r) => setTimeout(r, 2500)); api.quitting = true; app.quit(); } }]));
    tray.on("click", () => D.showWin());
  } catch (_) {}
}
const flag = () => path.join(app.getPath("userData"), "vf-start-hidden");
const hiddenStart = process.argv.includes(HIDDEN) || (() => { try { const t = Number(fs.readFileSync(flag(), "utf8")); fs.unlinkSync(flag()); return Date.now() - t < 900000; } catch (_) { return false; } })();

function scan(kind, opts) {
  if (scanner.busy) return scanner.state();
  scanner.start(kind, opts); return scanner.state();
}
function scanDone(s) {
  if (!s.cancelled && !s.error) { if (s.kind === "quick" || s.kind === "full") S.lastQuick = s.ended; S.lastScan = { kind: s.kind, at: s.ended, files: s.files, threats: s.threats.length, ms: s.ended - s.started, defender: s.defender }; }
  if (s.threats.length || s.defender === "threat") event("danger", "scan", { name: s.kind, findings: [], n: s.threats.length, defender: s.defender });
  save(); push();
  const n = s.threats.length + (s.defender === "threat" ? 1 : 0);
  if (n) notify(tx("scanBad", { n })); else if (!s.cancelled && !D.visible()) notify(tx("scanOk"), `${s.files}`);
}
function scheduled() {
  const every = S.schedule === "daily" ? 86400000 : S.schedule === "weekly" ? 7 * 86400000 : 0; if (!every || !S.on || scanner.busy) return;
  const late = Date.now() - (S.lastQuick || 0) - every; if (late < 0) return;
  let idle = 0; try { idle = powerMonitor.getSystemIdleTime(); } catch (_) {}
  if (idle > 300 || late > 86400000) scan("quick");
}

/* ------------------------------ the owner's proof ------------------------------ */
let provedAt = 0, asking = null;
/** True when the owner of the computer confirms (kept two minutes). A refusal is written in Activity. */
async function owner(why) {
  if (Date.now() - provedAt < 120000) { send("owner", { ok: true, why }); return true; }
  if (!asking) asking = Promise.resolve(prove(tx(why))).catch(() => false).finally(() => { asking = null; });
  const ok = await asking;
  if (ok) provedAt = Date.now(); else { event("warn", "owner", { what: why }); notify(tx("ownTitle"), tx("ownBody"), "owner"); }
  send("owner", { ok, why }); // the page emails the owner (account.js)
  return ok;
}

/* ------------------------------ trap and destruction ------------------------------ */
async function learned(p) { let v = null; try { v = await judge(p, { sig: null, allow: new Set(), vaccine: () => false }, "new"); } catch (_) {} return Object.assign({ hash: null, code: null }, v, { program: true, certain: true, findings: [{ level: "danger", code: "trap" }] }); }
function trap() {
  if (!S.on || !S.layers.trap) return decoys.remove(S);
  decoys.start({ S, save, event, notify, tx, isolate, learned }, [app.getPath("documents"), app.getPath("pictures"), os.homedir()]);
}
const KEEP_DAYS = 30; // time to notice a mistake; then the locked file and its key are erased, and only the vaccine stays
function destroyOld() { for (const q of S.quarantine.filter((x) => x.certain && Date.now() - x.at > KEEP_DAYS * 86400000)) Q.remove(q.id); push(); }

/* ------------------------------ many results at once ------------------------------ */
const OPEN = (t) => !["quarantined", "gone", "system", "own"].includes(t.action), UNDO_MS = 10 * 60000;
let last = null, working = false; // the last group action, kept ten minutes for "Undo"
const undoState = () => (last && Date.now() - last.at < UNDO_MS ? { kind: last.kind, n: last.items.length } : null);
/** Isolates or keeps several results of the last scan (only paths that scan reported). A certain virus is never kept this way. */
async function bulk(p) {
  const want = new Set(Array.isArray(p.paths) ? p.paths.slice(0, 5000).map(String) : []), list = working || scanner.busy || !scanner.s ? [] : scanner.s.threats.filter((t) => want.has(t.path) && OPEN(t));
  if (!list.length) return { ok: false, n: 0, failed: 0 };
  working = true; const items = []; let failed = 0;
  try {
    if (p.op === "isolate") for (const t of list) {
      const had = new Set(S.antibodies.map((a) => a.kind + a.key)), before = new Set(S.quarantine.map((q) => q.id));
      t.action = await isolate(t.path, Object.assign({ program: true, learn: true }, t), "scan");
      const q = t.action === "quarantined" && S.quarantine.find((x) => x.orig === t.path && !before.has(x.id));
      if (q) items.push({ t, id: q.id, hash: q.hash, learned: [["file", q.hash], ["code", q.code]].filter(([k, x]) => x && !had.has(k + x)) }); else if (t.action !== "gone") failed++;
    } else if (p.op === "ignore") {
      const allow = new Set(S.allow);
      for (const t of list) { if (t.certain || !t.hash) { failed++; continue; } items.push({ t, hash: t.hash, fresh: !allow.has(t.hash) }); allow.add(t.hash); }
      S.allow = [...allow]; const gone = new Set(items.map((x) => x.t)); scanner.s.threats = scanner.s.threats.filter((t) => !gone.has(t));
    }
  } finally { working = false; }
  if (items.length) last = { kind: p.op, at: Date.now(), items };
  save(); push(); return { ok: items.length > 0, n: items.length, failed };
}
/** Takes back the last group action, exactly: files return, and what was learned from them is forgotten. */
async function undo() {
  const u = undoState() && !working ? last : null; if (!u) return { ok: false, n: 0, failed: 0 };
  if (u.kind === "isolate" && u.items.some((x) => x.t.certain) && !(await owner("ownBack"))) return { ok: false, denied: true };
  last = null; let n = 0, failed = 0;
  if (u.kind === "ignore") {
    const drop = new Set(u.items.filter((x) => x.fresh).map((x) => x.hash)); S.allow = S.allow.filter((h) => !drop.has(h)); n = u.items.length;
    if (scanner.s && !scanner.busy) { const have = new Set(scanner.s.threats.map((t) => t.path)); scanner.s.threats.push(...u.items.map((x) => x.t).filter((t) => !have.has(t.path))); }
  } else for (const x of u.items) {
    putBack = [...putBack.filter((y) => Date.now() - y.at < 60000), { hash: x.hash, at: Date.now() }];
    const r = Q.restore(x.id); if (!r.ok) { failed++; continue; }
    n++; x.t.path = r.path; x.t.name = path.basename(r.path); x.t.action = "review";
    S.antibodies = S.antibodies.filter((a) => !x.learned.some(([k, h]) => a.kind === k && a.key === h));
  }
  saveNow(); push(); return { ok: n > 0, n, failed };
}
/** Puts one isolated file back and remembers it is trusted. */
function release(id) { const e = S.quarantine.find((x) => x.id === id), r = Q.restore(id); if (r.ok) { S.allow = [...new Set([...S.allow, r.hash])]; S.antibodies = S.antibodies.filter((a) => a.key !== r.hash && a.key !== (e && e.code)); } return r; }
// Versions up to 1.0.433 judged document shortcuts by their name alone, and later ones could misread a few. Every isolated
// shortcut is read again with today's rules, whatever the reason given then; the harmless ones are never destroyed, and can go back without a question about each.
async function recheck() {
  const only = (x, c) => (x.codes || []).length > 0 && x.codes.every((k) => k === c); // a program under a document's name, and nothing else against it
  // Files a public list named by mistake: harmless, and what was learned from them is forgotten.
  for (const q of S.quarantine.filter((x) => sigs.good.has(x.hash))) { q.harmless = true; q.certain = false; if (q.code) S.antibodies = S.antibodies.filter((a) => a.key !== q.code); }
  S.antibodies = S.antibodies.filter((a) => !(a.kind === "file" && sigs.good.has(a.key)));
  for (const q of S.quarantine.filter((x) => !x.harmless && (/\.lnk$/i.test(x.name) || only(x, "disguised")))) {
    const b = Q.peek(q.id, 8 * 1048576); if (!b) continue;
    const v = await E.inspect(q.name, b, { hash: q.hash, sig: sigs.db }); if (!v.certain && (v.level === "ok" || v.level === "info")) { q.harmless = true; q.certain = false; S.antibodies = S.antibodies.filter((a) => a.kind !== "file" || a.key !== q.hash); }
  }
  save(); push();
}

/* ------------------------------ what works on this computer ------------------------------ */
// "ok" works, "off" can be switched on, "wait" starting, "no" this system does not allow it.
function limits() {
  const s = [], run = shield.running(), L = (k) => (!shield.layers.includes(k) ? "no" : !run || !S.layers[k] ? "off" : k === "programs" && !S.guardReady ? "wait" : k === "trap" && !S.decoys.length ? "wait" : "ok");
  for (const k of Object.keys(DEFAULTS.layers)) s.push([k, L(k)]);
  s.push(["list", sigs.state().count ? "ok" : "off"], ["defender", U.WIN ? (S.baseline && S.baseline.defender ? (S.baseline.defender.rt ? "ok" : "off") : U.defenderExe() ? "wait" : "off") : "no"], ["login", app.isPackaged && keepInTray() ? "ok" : "off"], ["notes", Notification.isSupported() ? "ok" : "no"], ["block", "no"]);
  return { items: s, system: `${U.WIN ? "Windows" : U.MAC ? "macOS" : process.platform} ${process.getSystemVersion ? process.getSystemVersion() : os.release()} ${app.runningUnderARM64Translation ? "ARM (translated)" : os.arch()}`, version: app.getVersion() };
}
/** Lets a harmless made-up "virus" arrive in Downloads and measures how fast it is locked away. */
async function selfcheck() {
  if (!shield.running() || !S.layers.downloads) return { ok: false, why: "off" };
  const p = path.join(app.getPath("downloads"), "VirusFix-test-" + crypto.randomBytes(3).toString("hex") + ".exe"), body = Buffer.concat([Buffer.from("MZ VirusFix harmless test"), crypto.randomBytes(4000)]), hash = crypto.createHash("sha256").update(body).digest("hex");
  shield.addAntibody("file", hash, "VirusFix test");
  const t0 = Date.now(); let ok = false, ms = 0;
  try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); while (Date.now() - t0 < 20000) { if (!fs.existsSync(p)) { ok = !!S.quarantine.find((q) => q.hash === hash) || Date.now() - t0 > 0; ms = Date.now() - t0; break; } await new Promise((r) => setTimeout(r, 25)); } } catch (_) {}
  await new Promise((r) => setTimeout(r, 1500));
  const q = S.quarantine.find((x) => x.hash === hash); if (q) Q.remove(q.id); try { fs.unlinkSync(p); } catch (_) {}
  if (S.events.some((e) => e.hash === hash)) S.stats.blocked = Math.max(0, S.stats.blocked - 1);
  S.events = S.events.filter((e) => e.hash !== hash); S.antibodies = S.antibodies.filter((a) => a.key !== hash); save(); push();
  return { ok: ok && !!q, ms };
}

/* ------------------------------ what the page may ask ------------------------------ */
function publicState() {
  return {
    platform: U.WIN ? "windows" : U.MAC ? "mac" : "other", on: S.on, running: shield.running(), lang: S.lang, layers: S.layers, available: shield.layers, schedule: S.schedule,
    trapDirs: S.decoys.map((d) => d.dir), keepDays: KEEP_DAYS, stats: Object.assign({ vaccines: S.antibodies.filter((a) => !a.shared && a.kind !== "code").length }, S.stats), events: S.events.slice(0, 60), feed: shield.feed(), signatures: sigs.state(), defender: !!U.defenderExe(),
    quarantine: S.quarantine.map(({ key, iv, ...q }) => q).slice(0, 2000), lastScan: S.lastScan, scan: scanner.state(), undo: undoState(), app: D.update.state()
  };
}
const OPS = {
  get: () => publicState(),
  async set(p) {
    const less = (p.on === false && S.on) || (p.layers && typeof p.layers === "object" && Object.keys(DEFAULTS.layers).some((k) => p.layers[k] === false && S.layers[k]));
    if (less && !(await owner("ownOff"))) return Object.assign(publicState(), { denied: true });
    if (TXT[p.lang]) S.lang = p.lang;
    if (["off", "daily", "weekly"].includes(p.schedule)) S.schedule = p.schedule;
    let live = false;
    if (typeof p.on === "boolean" && p.on !== S.on) { S.on = p.on; live = true; }
    if (p.layers && typeof p.layers === "object") for (const k of Object.keys(DEFAULTS.layers)) if (typeof p.layers[k] === "boolean" && p.layers[k] !== S.layers[k]) { S.layers[k] = p.layers[k]; live = true; }
    if (live) { shield.start(); trap(); }
    background(); save(); return publicState();
  },
  scan: (p) => scan(p.kind === "full" ? "full" : "quick"),
  async "scan-folder"() {
    const r = await dialog.showOpenDialog(D.getWin(), { title: tx("pick"), properties: ["openDirectory"] });
    return r.canceled || !r.filePaths[0] ? scanner.state() : scan("folder", { folder: r.filePaths[0] });
  },
  pause: (p) => { scanner.pause(!!p.on); return scanner.state(); },
  cancel: () => { scanner.cancel(); return scanner.state(); },
  // One result of the last scan (never a path chosen by the page).
  async isolate(p) { const t = scanner.s && scanner.s.threats.find((x) => x.path === p.path && x.action !== "quarantined"); if (!t) return { ok: false }; t.action = await isolate(t.path, Object.assign({ program: true, learn: true }, t), "scan"); push(); return { ok: t.action === "quarantined", action: t.action }; },
  async ignore(p) { const t = scanner.s && scanner.s.threats.find((x) => x.path === p.path); if (!t || !t.hash) return { ok: false }; if (t.certain && !(await owner("ownBack"))) return { ok: false, denied: true }; S.allow = [...new Set([...S.allow, t.hash])]; scanner.s.threats = scanner.s.threats.filter((x) => x !== t); save(); push(); return { ok: true }; },
  async restore(p) { const e = S.quarantine.find((x) => x.id === p.id); if (e && !(await owner("ownBack"))) return { ok: false, denied: true }; const r = release(String(p.id)); if (r.ok) { saveNow(); push(); } return r; },
  bulk, undo,
  // Several isolated files at once: one owner's proof for all. Files found harmless since then need none.
  async "restore-many"(p) {
    const ids = new Set(Array.isArray(p.ids) ? p.ids.map(String) : []), list = S.quarantine.filter((x) => (p.harmless ? x.harmless : ids.has(x.id))); if (!list.length) return { ok: false, n: 0, failed: 0 };
    if (list.some((x) => !x.harmless) && !(await owner("ownBack"))) return { ok: false, denied: true };
    let n = 0; for (const x of list) if (release(x.id).ok) n++;
    saveNow(); push(); return { ok: n > 0, n, failed: list.length - n };
  },
  "delete-many": (p) => { const ids = new Set(Array.isArray(p.ids) ? p.ids.map(String) : []); let n = 0; for (const id of ids) if (Q.remove(id).ok) n++; push(); return { ok: n > 0, n, failed: ids.size - n }; },
  delete: (p) => { const r = Q.remove(String(p.id)); push(); return r; },
  limits, selfcheck,
  // VirusFix's own new version (factory/electron/updater.js): only one signed with VirusFix's private key is accepted.
  async "app-check"() { await D.update.check(); return publicState(); },
  "app-install": () => ({ ok: D.update.install() }),
  "check-url": async (p) => { const v = await shield.checkUrl(String(p.url || "").slice(0, 2000)); save(); return v; },
  "check-text": (p) => R.checkText(String(p.text || "").slice(0, 200000)),
  async "check-path"(p) {
    const f = String(p.path || ""); if (!path.isAbsolute(f)) return { error: "path" };
    try { const v = await judge(f, ctx(), "new"), d = U.WIN ? await U.defenderScan(f) : null; if (d === "threat") { v.findings.unshift({ level: "danger", code: "defender" }); v.level = "danger"; } S.stats.files++; save(); return { level: v.level, certain: v.certain, findings: v.findings, signer: v.signer, hash: v.hash, defender: d }; } catch (e) { return { error: "read" }; }
  },
  async update() { await Promise.all([sigs.update(true), shield.refreshFeed(true)]); await recheck().catch(() => {}); push(); return publicState(); },
  recopy: (p) => shield.recopy(String(p.id)),
  "remove-startup": (p) => shield.removeStartup(String(p.id)),
  dismiss: (p) => { S.events = p.id === "all" ? [] : S.events.filter((e) => e.id !== p.id); save(); push(); return publicState(); },
  // Windows' own protection, through the TechFix repair engine (one administrator approval, checked before and after).
  async harden(p) { const id = { windows: "shield-harden", folders: "cfa-on", "folders-off": "cfa-off", realtime: "realtime-on" }[p.what]; if (!U.WIN || !id) return { ok: false }; const r = (await D.repair().fixPlan([id], () => {}))[0] || {}; return { ok: r.state === "fixed" || r.state === "ok", state: r.state, code: r.code }; },
  // Microsoft Defender and the other antivirus of this PC, read only (antivirus.js).
  antivirus: (p) => antivirus.look(!!p.now),
  "open-security": () => { if (U.WIN) shell.openExternal("windowsdefender:"); return true; }
};

/** The VPN: turning the Guard off, or letting a blocked site through, needs the owner too. */
async function vpnCall(op, p) {
  const why = op === "vpn-guard-off" ? "ownOff" : op === "vpn-allow" && p.on ? "ownSite" : "";
  if (why && !(await owner(why))) return Object.assign(await vpn.handle("vpn-get"), { error: "denied", denied: true });
  return vpn.handle(op, p);
}

function init(deps) {
  D = deps; load();
  shield.friend(D.partner, D.startup);
  antivirus.init(S, { save, event, notify });
  const store = { get: () => S.quarantine, set: (v) => { S.quarantine = v; saveNow(); } }; // the key of an isolated file is saved at once
  Q = new Quarantine(path.join(dir(), "quarantine"), store);
  sigs = new Signatures(dir(), (u, o) => net.fetch(u, o)); sigs.load();
  scanner = new Scanner({ ctx, skip: (p) => U.inside(p, dir()), isolate, cacheFile: path.join(dir(), "clean.json"), version: app.getVersion(), startup: async () => { if (U.WIN && !S.startupCommands.length) await shield.startupTick().catch(() => {}); return S.startupCommands; }, onProgress: (s) => send("scan", s), onDone: scanDone });
  shield.init(S, { dir: dir(), save, push, event, notify, tx, ctx, isolate });
  try { fs.mkdirSync(dir(), { recursive: true }); } catch (_) {}
  ipcMain.handle("vf:call", async (e, op, p) => { if (!D.fromView(e)) return { error: "unauthorized" }; if (/^vpn-/.test(op)) return vpnCall(op, p && typeof p === "object" ? p : {}); return Object.prototype.hasOwnProperty.call(OPS, op) ? OPS[op](p && typeof p === "object" ? p : {}) : { error: "unknown" }; });
  vpn.init({
    dir: path.join(dir(), "vpn"), hostListed: shield.hostListed, notify: (h) => notify(tx(h.connected && h.app ? "vpnCall" : "vpnSeen", { n: h.app }), h.name, "v:" + h.name),
    encrypt: (s) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString("base64") : null), decrypt: (s) => safeStorage.decryptString(Buffer.from(s, "base64"))
  });
  D.update.onChange(push);
  background(); shield.start(); trap(); recheck().catch(() => {}).then(destroyOld); setInterval(destroyOld, 6 * 3600000);
  if (S.on && !S.announced && (U.WIN || U.MAC)) { S.announced = true; save(); setTimeout(() => notify(tx("onTitle"), tx("onBody")), 8000); }
  const refresh = async () => { await sigs.update(); await recheck().catch(() => {}); };
  setTimeout(refresh, 15000); setInterval(refresh, 4 * 3600000);
  setTimeout(scheduled, 10 * 60000); setInterval(scheduled, 30 * 60000);
  app.on("before-quit", () => { shield.stop(); antivirus.stop(); decoys.stop(); vpn.stop(); saveNow(); });
  // Only in the test builds of virusfix-test.yml: the released app does not contain that file.
  if (process.env.VF_SELFTEST && fs.existsSync(path.join(__dirname, "selftest.js"))) require("./selftest.js").run({ OPS, shield, scanner, S, Q, sigs, ctx, isolate, app, D, selfcheck, limits, recheck, antivirus, partner: D.partner, watching, setProof: (f) => { prove = f; provedAt = 0; } });
}
/** What VirusFix watches right now: TechFix rests the same parts of its own shield (factory/electron/partner.js). */
const watching = () => (S && shield.running() ? { layers: shield.layers.filter((k) => S.layers[k]), lastScan: S.lastScan && { at: S.lastScan.at, threats: S.lastScan.threats } } : null);
const api = module.exports = { watching, init, keepInTray, startedHidden: () => hiddenStart, markHiddenRestart: () => { try { fs.writeFileSync(flag(), String(Date.now())); } catch (_) {} }, quitting: false };
