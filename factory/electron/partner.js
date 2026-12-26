"use strict";
// ============================================================================================
// TechFix and VirusFix OS, hand in hand (Windows and Mac). Loaded by main.js in those two apps only.
//
//   Opening each other   "--mb-open=<word>" with a word from the fixed list below. It carries nothing else: no path, no
//                        command. A word only shows a page or starts a check, so a stranger using it gains nothing.
//   Keeping watch        VirusFix writes a small note every 10 seconds saying what it watches right now. TechFix reads
//                        it and rests the same parts of its own shield (shield.js), so nothing is checked twice or
//                        announced twice. No fresh note, or no running VirusFix: TechFix takes over again.
//                        A program that could fake the note already runs as this person and could just as well stop
//                        TechFix, so the note gives it no new power; TechFix still shows on screen who is watching.
// ============================================================================================
const { app } = require("electron");
const { execFile, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const WIN = process.platform === "win32", MAC = process.platform === "darwin";
const APPS = {
  techfix: { name: "TechFix", hidden: "--tf-background", words: ["home", "security"] },
  virusfix: { name: "VirusFix OS", hidden: "--vf-background", words: ["home", "scan"] }
};
const FRESH = 60000, EVERY = 10000;
const otherOf = (id) => (id === "techfix" ? "virusfix" : "techfix");
let me = null, pending = "";

/** Where the factory's installers put an app (never a path read from a file). null = not installed. */
function find(id) {
  const n = APPS[id].name, home = os.homedir();
  const c = WIN ? [id, n].map((d) => path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs", d, n + ".exe"))
    : MAC ? ["/Applications", path.join(home, "Applications")].map((d) => path.join(d, n + ".app")) : [];
  return c.find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } }) || null;
}
function wordIn(argv, id) {
  const a = (argv || []).map((x) => /^--mb-open=([a-z]{1,12})$/.exec(String(x))).find(Boolean);
  return a && APPS[id].words.includes(a[1]) ? a[1] : "";
}
function open(word) {
  const id = otherOf(me), p = find(id);
  if (!p || !APPS[id].words.includes(word)) return false;
  try {
    if (WIN) { const c = spawn(p, ["--mb-open=" + word], { detached: true, stdio: "ignore" }); c.on("error", () => {}); c.unref(); }
    else { // -n: a running copy gets the word and the new one closes. The system sometimes refuses an opening for a moment: tried again once
      const go = (left) => execFile("/usr/bin/open", ["-n", "-a", p, "--args", "--mb-open=" + word], (e, _o, err) => { if (!e) return; console.error("partner open:", String(err || e.message).trim()); if (left) setTimeout(go, 1500, left - 1); });
      go(1);
    }
    return true;
  } catch (_) { return false; }
}

/* ------------------------------ who keeps watch ------------------------------ */
const noteFile = () => path.join(app.getPath("appData"), "MartinB OS", "virusfix-watch.json");
function writeWatch(w) {
  try {
    const f = noteFile(); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + ".new", JSON.stringify(Object.assign({ v: 1, pid: process.pid, t: Date.now() }, w))); fs.renameSync(f + ".new", f);
  } catch (_) {}
}
function clearWatch() { try { fs.unlinkSync(noteFile()); } catch (_) {} }
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
/** What VirusFix watches at this moment, or null when it is not watching. */
function watch(now) {
  let w; try { w = JSON.parse(fs.readFileSync(noteFile(), "utf8")); } catch (_) { return null; }
  const age = (now || Date.now()) - Number(w && w.t);
  if (!w || w.v !== 1 || !(age > -5000 && age < FRESH) || !Number.isInteger(w.pid) || w.pid <= 0 || !alive(w.pid)) return null;
  const s = w.lastScan;
  return { layers: Array.isArray(w.layers) ? w.layers.map(String) : [], lastScan: s && Number(s.at) ? { at: Number(s.at), threats: Number(s.threats) || 0 } : null };
}

/** The other app's own start-up entry, or TechFix's maintenance task, word for word: noted, but no reason for an alarm. */
function isPartnerStartup(cmd) {
  const same = (a, b) => a.replace(/"/g, "").replace(/\s+/g, " ").trim().toLowerCase() === b.toLowerCase(), c = String(cmd || ""), id = otherOf(me), p = WIN && find(id);
  if (p && same(c, p + " " + APPS[id].hidden)) return true;
  return me === "virusfix" && WIN && same(c, `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${path.join(process.env.ProgramData || "C:\\ProgramData", "TechFix", "auto", "maintenance.ps1")}`);
}

function state() {
  const id = otherOf(me);
  return { id, name: APPS[id].name, installed: !!find(id), watch: id === "virusfix" ? watch() : null, platform: WIN ? "windows" : MAC ? "mac" : "other" };
}
/** deps: { id, ipcMain, fromView, send, showWin, watching } */
function init(deps) {
  me = deps.id; pending = wordIn(process.argv, me);
  deps.ipcMain.handle("mb:partner", (e, op, word) => {
    if (!deps.fromView(e)) return { error: "unauthorized" };
    if (op === "state") return state();
    if (op === "open") return open(String(word || ""));
    if (op === "pending") { const w = pending; pending = ""; return w; } // the page takes the word, once
    return { error: "unknown" };
  });
  // The word waits here until the page takes it: a page still loading, or a window just made again, hears no message.
  app.on("second-instance", (_e, argv) => { const w = wordIn(argv, me); if (w) { pending = w; deps.showWin(); deps.send("mb:partner-open"); } });
  if (deps.watching) {
    let had = false;
    const tick = () => { const w = deps.watching(); if (w && w.layers.length) { had = true; writeWatch(w); } else if (had) { had = false; clearWatch(); } };
    setTimeout(tick, 1500); setInterval(tick, EVERY);
    app.on("before-quit", clearWatch);
  }
}
module.exports = { init, state, watch, isPartnerStartup, wordIn, EVERY, _test: { find, writeWatch, clearWatch, noteFile, open, as: (id) => { me = id; } } };
