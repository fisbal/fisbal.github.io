"use strict";
// On-demand and scheduled scans: quick (where malware lives), full (every disk), or one chosen folder.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const E = require("../engine/engine.js");
const R = require("../engine/rules.js");
const { Model } = require("../engine/model.js");
const U = require("./util.js");

const MB = 1048576;
// The trees that know how viruses are built (engine/model.js). Without the file, everything else still works.
let model = null; try { model = new Model(fs.readFileSync(path.join(__dirname, "..", "engine", "model.bin"))); } catch (_) {}
const DEEP = new Set(["exe", "scr", "com", "pif", "cpl", "dll", "ps1", "psm1", "bat", "cmd", "vbs", "vbe", "js", "jse", "wsf", "hta", "lnk", "docm", "dotm", "xlsm", "xltm", "xlsb", "pptm", "docx", "xlsx", "pptx", "doc", "xls", "ppt", "rtf", "pdf", "zip", "apk", "jar", "msi", "iso", "img"]);
const DOCS = new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "rtf", "txt", "jpg", "jpeg", "png", "gif", "mp3", "mp4", "csv", "zip"]);
const SCRIPTS = new Set(["ps1", "psm1", "bat", "cmd", "vbs", "js", "wsf", "hta"]);
// A download deserves suspicion that a file already living on the disk does not: a shortcut, a script or a
// macro is normal there. A scan reports only what is known malware or strongly looks like it.
const KEEP = new Set(["eicar", "signature", "vaccine", "variant", "insideZip", "doubleExt", "fakeShortcut", "rtlo", "remote", "dde", "pdfLaunch", "rtfObject", "traits", "built", "ransom", "sMalicious", "aBanker", "aControl", "aSpy"]);
function forScan(v, ext) {
  if (v.certain) return v;
  const f = v.findings.filter((x) => KEEP.has(x.code) || (x.code === "disguised" && DOCS.has(ext)) || (x.code === "sRisky" && ext !== "js"));
  const level = R.worst(f), strong = level === "danger" || level === "warn";
  // Keep the small signs next to a real one, so the person sees why.
  return Object.assign({}, v, { level: strong ? level : "ok", findings: strong ? [...f, ...v.findings.filter((x) => x.level === "info" && !f.includes(x))].slice(0, 12) : [] });
}

const TRUSTED = /^(microsoft( windows| corporation| 3rd party.*)?|google( llc| inc)?|mozilla corporation|apple( inc\.?)?|software signing|adobe( inc\.?)?|nvidia corporation|intel( corporation)?|valve( corp\.?)?)$/i;

/** Reads and judges one file. ctx: { sig, allow:Set, vaccine:(hash)=>bool }. mode "scan" or "new" (just arrived). */
async function judge(p, ctx, mode, st) {
  st = st || fs.statSync(p);
  const name = path.basename(p), ext = R.ext(name);
  let v, like;
  if (st.size > 100 * MB) {
    const hash = await U.sha256File(p), hit = !!(hash && ctx.sig && ctx.sig.has(hash));
    v = { level: hit ? "danger" : "ok", certain: hit, findings: hit ? [{ level: "danger", code: "signature" }] : [], kind: "large", hash, program: R.PROGRAM_EXT.includes(ext), signedPE: true };
  } else {
    const buf = await fs.promises.readFile(p);
    v = await E.inspect(name, buf, { sha256: async (b) => crypto.createHash("sha256").update(b).digest("hex"), sig: ctx.sig, model });
    const code = v.program ? E.codeOf(buf) : null; if (code) v.code = crypto.createHash("sha256").update(code).digest("hex");
    else if (SCRIPTS.has(ext)) v.code = E.scriptPrint(buf) || undefined;
  }
  if (v.hash && ctx.good && ctx.good(v.hash)) return Object.assign(v, { level: "ok", certain: false, findings: [], allowed: true });
  if (v.hash && ctx.allow.has(v.hash)) return Object.assign(v, { level: "ok", certain: false, findings: [], allowed: true });
  if (v.hash && !v.certain && ctx.ours && ctx.ours(v.hash)) return Object.assign(v, { level: "ok", findings: [], allowed: true, ours: true });
  if (v.hash && ctx.vaccine(v.hash) && !v.certain) { v.findings.unshift({ level: "danger", code: "vaccine" }); v.level = "danger"; }
  else if (v.code && !v.certain && ctx.family && (like = ctx.family(v.code))) { const l = like !== true && v.code.startsWith("s:") && like >= 0.8 ? "danger" : "warn"; v.findings.unshift({ level: l, code: "variant" }); if (v.level !== "danger") v.level = l; }
  if (mode === "scan") v = forScan(v, ext);
  v.signer = "";
  // Windows' own programs are signed in a catalog, not in the file, so a program suspected for its build is always asked about.
  // A valid publisher signature settles a suspicion about how a program is built, and stops a mistake in the list.
  if (v.program && v.kind !== "apk" && (v.level === "danger" || v.level === "warn") && (v.certain || v.signedPE || U.MAC || v.findings.some((x) => x.code === "built"))) {
    const s = await U.signer(p); v.signer = s.who;
    if (s.valid) {
      if (v.certain && TRUSTED.test(s.who)) { v.certain = false; v.level = "warn"; v.findings = [{ level: "warn", code: "listedButSigned", detail: s.who }]; }
      else if (!v.certain) { v.findings = v.findings.filter((x) => !["variant", "traits", "built", "packed", "selfModify", "hiddenImports", "injection", "keylogger", "dropper"].includes(x.code)); v.level = R.worst(v.findings); }
    }
  }
  return v;
}

const fixedDrives = async () => {
  if (!U.WIN) return U.MAC ? ["/Applications", "/Library", "/Users", "/private/tmp"] : [os.homedir()];
  const r = await U.ps("(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 3 }).DeviceID -join '|'", 30000);
  const d = r.out.trim().split("|").filter((x) => /^[A-Z]:$/.test(x)).map((x) => x + "\\");
  return d.length ? d : ["C:\\"];
};
async function runningPrograms() {
  if (U.WIN) { const r = await U.ps("(Get-Process | Where-Object Path | Select-Object -ExpandProperty Path -Unique) -join \"`n\"", 40000); return r.out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean); }
  const r = await U.run("/bin/ps", ["-axo", "comm="], 20000); return [...new Set(r.out.split("\n").map((x) => x.trim()).filter((x) => x.startsWith("/")))];
}
// The program inside a start-up command: "C:\a b\c.exe" /x   or   C:\a\c.exe /x
function commandPath(cmd) {
  const s = String(cmd || "").replace(/%([^%]+)%/g, (m, k) => process.env[k] || process.env[k.toUpperCase()] || m).trim();
  const m = /^"([^"]+)"/.exec(s) || /^(.+?\.(?:exe|com|scr|bat|cmd|ps1|vbs|js|dll))(?=\s|,|$)/i.exec(s); return m ? m[1] : null;
}
async function quickTargets(startup) {
  const h = os.homedir(), a = process.env.APPDATA, l = process.env.LOCALAPPDATA;
  const files = [...await runningPrograms(), ...startup.map(commandPath).filter(Boolean)];
  const dirs = [[path.join(h, "Downloads"), 6], [path.join(h, "Desktop"), 4], [path.join(h, "OneDrive", "Desktop"), 4], [os.tmpdir(), 4]];
  if (U.WIN) dirs.push([a, 3], [l, 2], [l && path.join(l, "Programs"), 3], [process.env.ProgramData, 2], [process.env.PUBLIC, 3]);
  if (U.MAC) dirs.push([path.join(h, "Library", "LaunchAgents"), 1], ["/Library/LaunchAgents", 1], ["/Library/LaunchDaemons", 1], ["/Applications", 4]);
  return { files, dirs: dirs.filter(([d]) => d && fs.existsSync(d)) };
}
const SKIP_DIR = /^(system volume information|winsxs|\$windows\.~bt|\.git)$/i;
async function* walk(dir, depth, skip) {
  let d; try { d = await fs.promises.opendir(dir); } catch (_) { return; }
  const subs = [];
  try {
    for await (const e of d) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue; // links and junctions: the target is scanned where it really is
      if (e.isDirectory()) { if (depth > 0 && !SKIP_DIR.test(e.name) && !skip(p)) subs.push(p); }
      else if (e.isFile()) yield p;
    }
  } catch (_) {}
  for (const s of subs) yield* walk(s, depth - 1, skip);
}

class Scanner {
  /** o: { ctx(), skip(path), isolate(path, verdict), startup(), cacheFile, onProgress(state), onDone(state) } */
  constructor(o) { this.o = o; this.s = null; this.cancelled = false; this.paused = false; this.child = null; }
  get busy() { return !!(this.s && this.s.running); }
  state() { return this.s ? Object.assign({}, this.s, { paused: this.paused, total: this.s.threats.length, threats: this._shown() }) : null; }
  // What still waits for an answer comes first, so a long list never hides it. During a scan the page gets less, more often.
  _shown() { const a = this.s.threats, max = this.s.running ? 200 : 2000; if (a.length <= max) return a.slice(); const done = (x) => ["quarantined", "gone"].includes(x.action); return [...a.filter((x) => !done(x)), ...a.filter(done)].slice(0, max); }
  pause(on) { if (this.busy) { this.paused = !!on; this._tick(true); } }
  cancel() { this.cancelled = true; this.paused = false; if (this.child) { try { this.child.kill(); } catch (_) {} const x = U.defenderExe(); if (x) U.run(x, ["-Scan", "-Cancel"], 20000); } }
  _tick(now) { const t = Date.now(); if (now || t - (this.last || 0) > 300) { this.last = t; this.o.onProgress(this.state()); } }
  _cache(ctx) {
    const key = (ctx.sig ? ctx.sig.date + ":" + ctx.sig.count : "0") + ":" + (this.o.version || ""); // a new version may know more: files are read again
    try { const c = JSON.parse(fs.readFileSync(this.o.cacheFile, "utf8")); if (c.key === key) return { key, m: new Map(c.items) }; } catch (_) {}
    return { key, m: new Map() };
  }
  /** kind: quick | full | folder. opts: { folder, defender } */
  async start(kind, opts) {
    if (this.busy) return this.state();
    opts = opts || {}; this.cancelled = false; this.paused = false;
    const s = this.s = { kind, running: true, stage: "prepare", started: Date.now(), ended: 0, files: 0, skipped: 0, current: "", threats: [], cancelled: false, defender: null, target: opts.folder || "" };
    this._tick(true);
    const ctx = this.o.ctx(), cache = this._cache(ctx), seen = new Set();
    const one = async (p, explicit) => {
      const k = U.WIN || U.MAC ? p.toLowerCase() : p; if (seen.has(k)) return; seen.add(k);
      let st; try { st = await fs.promises.stat(p); } catch (_) { return; }
      if (!st.isFile() || !st.size || this.o.skip(p)) return;
      if (U.WIN && st.blocks === 0 && st.size > 4096) { s.skipped++; return; } // OneDrive file that is only online: reading it would download it
      s.files++; s.current = p; this._tick();
      const id = `${st.size}:${Math.round(st.mtimeMs)}:${Math.round(st.ctimeMs)}`; if (cache.m.get(k) === id) return;
      const ext = R.ext(p); let deep = explicit || DEEP.has(ext);
      try {
        if (!deep || DOCS.has(ext)) { const fd = await fs.promises.open(p, "r"), b = Buffer.alloc(4); try { await fd.read(b, 0, 4, 0); } finally { await fd.close(); } const kind = R.sniff(b); deep = deep || kind === "exe" || kind === "elf"; }
        if (deep) {
          const v = await judge(p, ctx, "scan", st);
          if (v.level === "danger" || v.level === "warn") {
            const action = v.certain ? await this.o.isolate(p, v) : "review";
            s.threats.push({ path: p, name: path.basename(p), level: v.level, certain: v.certain, findings: v.findings, hash: v.hash, code: v.code, signer: v.signer, action }); this._tick(true); return;
          }
        }
        cache.m.set(k, id);
      } catch (_) { s.skipped++; }
    };
    const pool = async (iter, explicit) => { // three files at a time: quick, and the computer stays usable
      const it = iter[Symbol.asyncIterator] ? iter[Symbol.asyncIterator]() : iter[Symbol.iterator]();
      await Promise.all([0, 1, 2].map(async () => { for (;;) { while (this.paused && !this.cancelled) await new Promise((r) => setTimeout(r, 250)); if (this.cancelled) return; const n = await it.next(); if (n.done) return; await one(n.value, explicit); } }));
    };
    try {
      if (kind === "quick") {
        const q = await quickTargets(await this.o.startup());
        s.stage = "programs"; await pool(q.files, true);
        s.stage = "files"; for (const [d, depth] of q.dirs) await pool(walk(d, depth, this.o.skip));
      } else {
        s.stage = "files"; for (const d of kind === "full" ? await fixedDrives() : [opts.folder]) await pool(walk(d, 60, this.o.skip));
      }
      if (!this.cancelled && opts.defender !== false && U.defenderExe()) {
        s.stage = "defender"; s.current = ""; this._tick(true);
        const c = (x) => { this.child = x; };
        s.defender = await (kind === "folder" ? U.defenderScan(opts.folder, 0, c) : U.defenderScan(null, 1, c)) || "unavailable"; this.child = null;
      }
    } catch (e) { s.error = String((e && e.message) || e).slice(0, 160); }
    s.running = false; s.ended = Date.now(); s.cancelled = this.cancelled; s.current = ""; s.stage = "done";
    try { U.writeAtomic(this.o.cacheFile, JSON.stringify({ key: cache.key, items: [...cache.m].slice(-250000) })); } catch (_) {}
    this._tick(true); this.o.onDone(this.state());
    return this.state();
  }
}
module.exports = { Scanner, judge, forScan, commandPath, walk, hasModel: () => !!model };
