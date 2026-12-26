// Keeps an installed MartinB app up to date by itself (Windows and Mac).
// At start-up, every hour and whenever the window is opened again it reads update.json from the app's rolling release. When a newer build exists it
// downloads it in the background; the gold bar then shows "Redémarrer pour mettre à jour". The update installs
// when you click that button, or by itself when you close the app. Your data is kept.
//   Windows: the -Setup.exe runs silently (/S) into the same folder, then reopens the app if asked.
//   Mac: the new app from the .dmg replaces this one in place, then reopens if asked.
const { app, net } = require("electron");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { spawn } = require("child_process");

const SIX_HOURS = 60 * 60 * 1000; // every hour (name kept)

class Updater {
  constructor(cfg, onState) {
    this.cfg = cfg;
    this.onState = onState;        // (state) => void, state: { status: "ready", version } | { status: "none" }
    this.feed = process.env.MB_UPDATE_URL || cfg.update || "";
    this.auto = process.env.MB_UPDATE_AUTO === "1";   // test mode: apply as soon as downloaded
    this.dir = path.join(app.getPath("userData"), "updates");
    this.logFile = path.join(app.getPath("userData"), "update.log");
    this.ready = null;             // { file, build, version }
    this.busy = false;
    this.applying = false;
    this.phase = "idle";           // for the app's own screen: idle, checking, current, downloading, ready, installing, failed, readonly
    this.info = {};                // { next, pct, at, why }
    this.onChange = null;          // () => void
  }

  set(phase, more) {
    this.phase = phase; Object.assign(this.info, more);
    if (this.onChange) try { this.onChange(); } catch (e) { }
  }

  state() { return Object.assign({ phase: this.phase, version: app.getVersion() }, this.info); }

  // An app that carries a public key (cfg.updateKey) accepts only an update.json signed with its private key
  // (factory/sign_update.py). The signature covers the version and the fingerprint of every file.
  signed(info) {
    if (!this.cfg.updateKey) return true;
    try {
      const text = ["martinb-update-1", info.id, String(info.build), info.version, info.apkSha256, info.exeSha256, info.dmgSha256].join("\n");
      return info.id === this.cfg.id && crypto.verify("sha256", Buffer.from(text), this.cfg.updateKey, Buffer.from(String(info.sig || ""), "base64"));
    } catch (e) { return false; }
  }

  log(msg) {
    try { fs.appendFileSync(this.logFile, `${new Date().toISOString()} ${msg}\n`); } catch (e) { }
  }

  build() {
    const m = /^\d+\.\d+\.(\d+)/.exec(app.getVersion());
    return m ? parseInt(m[1], 10) : 0;
  }

  start() {
    this.log(`started version ${app.getVersion()} (build ${this.build()}) ${process.platform}`);
    if (!this.feed || !app.isPackaged) return;
    this.cleanup();
    setTimeout(() => this.check(), 8000);
    setInterval(() => this.check(), SIX_HOURS);
  }

  cleanup() {
    // Report the result of the last update (Windows), then remove old downloads.
    try {
      const pending = JSON.parse(fs.readFileSync(path.join(this.dir, "pending.json"), "utf8"));
      this.log(`previous update to build ${pending.build} ran, now running build ${this.build()}`);
    } catch (e) { }
    try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (e) { }
  }

  bundlePath() {
    return path.resolve(process.execPath, "..", "..", "..");
  }

  // Mac: the app can only replace itself where it may write (Applications, not the read-only .dmg).
  canInstall() {
    if (process.platform !== "darwin") return true;
    try { fs.accessSync(path.dirname(this.bundlePath()), fs.constants.W_OK); return this.bundlePath().endsWith(".app"); }
    catch (e) { return false; }
  }

  // Checks again when the person comes back to the app (window shown or focused), at most every 10 minutes —
  // an app left open in the tray for days would otherwise wait hours to see a new build.
  checkSoon() {
    if (Date.now() - (this.lastCheck || 0) < 10 * 60 * 1000) return;
    this.check();
  }

  // asked: the person pressed the button. Then a newer version also replaces one already waiting.
  async check(asked) {
    if (this.busy || (this.ready && !asked) || this.applying || !this.feed) return;
    this.lastCheck = Date.now();
    if (!this.canInstall()) { this.log("cannot update here (read-only location): " + this.bundlePath()); this.set("readonly"); return; }
    this.busy = true;
    const had = this.ready;
    let why = "offline";
    try {
      if (!had) this.set("checking", { why: "" });
      const res = await net.fetch(this.feed + (this.feed.includes("?") ? "&" : "?") + "t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("feed " + res.status);
      const info = await res.json();
      const mine = this.build();
      if (!(info.build > mine)) { this.log(`up to date (build ${mine}, latest ${info.build})`); this.set("current", { at: Date.now(), next: "" }); return; }
      if (had && !(info.build > had.build)) { this.set("ready", { at: Date.now() }); return; }
      if (!this.signed(info)) { why = "unverified"; throw new Error("update.json is not signed with this app's key"); }
      const url = process.platform === "darwin" ? info.dmg : info.exe;
      if (!url) throw new Error("no file for " + process.platform);
      this.log(`new build ${info.build} found, downloading ${url}`);
      this.ready = null;
      this.set("downloading", { next: info.version || "1.0." + info.build, pct: 0, at: Date.now() });
      fs.mkdirSync(this.dir, { recursive: true });
      const file = path.join(this.dir, `${info.build}-` + path.basename(new URL(url).pathname));
      const data = await this.download(url, process.platform === "darwin" ? info.dmgSize : info.exeSize);
      if (info.size && data.length !== info.size) throw new Error(`size ${data.length} != ${info.size}`);
      if (data.length < 1024 * 1024) throw new Error("file too small");
      const sha = crypto.createHash("sha256").update(data).digest("hex");
      if (this.cfg.updateKey && sha !== (process.platform === "darwin" ? info.dmgSha256 : info.exeSha256)) { why = "unverified"; throw new Error("the downloaded file is not the signed one"); }
      why = "disk";
      fs.writeFileSync(file, data);
      this.ready = { file, sha, build: info.build, version: info.version || "1.0." + info.build };
      this.log(`downloaded build ${info.build} (${data.length} bytes)`);
      this.set("ready", { next: this.ready.version, pct: 100 });
      this.onState({ status: "ready", version: this.ready.version });
      if (this.auto) {
        // Test mode applies once; the reopened app must not loop on the test feed.
        const done = path.join(app.getPath("userData"), "update-test-done");
        if (!fs.existsSync(done)) { fs.writeFileSync(done, String(info.build)); if (this.apply(true)) app.quit(); }
      }
    } catch (e) {
      this.log("check failed: " + e.message);
      if (had && fs.existsSync(had.file)) { this.ready = had; this.set("ready", { next: had.version }); } else this.set("failed", { why, at: Date.now() });
    } finally {
      this.busy = false;
    }
  }

  // In pieces, to show how far it is; given up after a minute without a single byte.
  async download(url, size) {
    const stop = new AbortController(); let timer = null;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), 60000); };
    alive();
    try {
      const dl = await net.fetch(url, { cache: "no-store", signal: stop.signal });
      if (!dl.ok) throw new Error("download " + dl.status);
      const total = Number(size) || Number(dl.headers.get("content-length")) || 0, parts = []; let got = 0, shown = 0;
      for (const r = dl.body.getReader(); ;) {
        const { done, value } = await r.read(); if (done) break;
        alive(); parts.push(Buffer.from(value)); got += value.length;
        const pct = total ? Math.min(99, Math.floor(got / total * 100)) : 0; if (pct >= shown + 5) { shown = pct; this.set("downloading", { pct }); }
      }
      return Buffer.concat(parts);
    } finally { clearTimeout(timer); }
  }

  // Installs the downloaded update. relaunch: reopen the app afterwards. Returns true if the app should now quit.
  apply(relaunch) {
    if (!this.ready || this.applying) return false;
    this.applying = true;
    const { file, build } = this.ready;
    this.log(`applying build ${build} (relaunch=${relaunch})`);
    try {
      // It may have waited for days on the disk: it must still be the file that was checked.
      if (crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== this.ready.sha) { this.ready = null; throw new Error("the waiting file was changed"); }
      this.set("installing");
      if (process.platform === "win32") {
        const args = ["/S"];
        if (relaunch) args.push("--force-run");
        // Like electron-updater: start the installer itself, detached. It survives this app closing (a helper
        // script would be closed with the app), waits for the app to be gone and installs silently.
        fs.writeFileSync(path.join(this.dir, "pending.json"), JSON.stringify({ build, at: Date.now() }));
        const child = spawn(file, ["--updated", ...args], { detached: true, stdio: "ignore", windowsHide: true });
        child.on("error", (e) => this.log("installer did not start: " + e.message));
        child.unref();
      } else if (process.platform === "darwin") {
        const bundle = this.bundlePath();
        if (!bundle.endsWith(".app")) throw new Error("not inside an .app: " + bundle);
        fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
        const script = path.join(os.tmpdir(), `mb-update-${process.pid}.sh`);
        const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
        fs.writeFileSync(script, [
          "#!/bin/bash",
          `LOG=${q(this.logFile)}`,
          `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done`,
          `MNT=$(mktemp -d /tmp/mbupd.XXXXXX)`,
          `hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" ${q(file)} >/dev/null || { echo "$(date -u +%FT%TZ) mount failed" >>"$LOG"; exit 1; }`,
          `NEW=$(ls -d "$MNT"/*.app | head -1)`,
          `if [ -z "$NEW" ]; then hdiutil detach "$MNT" -quiet; echo "$(date -u +%FT%TZ) no app in dmg" >>"$LOG"; exit 1; fi`,
          `rm -rf ${q(bundle + ".new")}`,
          `ditto "$NEW" ${q(bundle + ".new")} && rm -rf ${q(bundle)} && mv ${q(bundle + ".new")} ${q(bundle)}`,
          `RC=$?`,
          `hdiutil detach "$MNT" -quiet || hdiutil detach "$MNT" -force -quiet`,
          `xattr -dr com.apple.quarantine ${q(bundle)} 2>/dev/null`,
          `echo "$(date -u +%FT%TZ) mac replace finished rc=$RC" >>"$LOG"`,
          relaunch ? `open ${q(bundle)}` : "true",
          `rm -f "$0"`
        ].join("\n") + "\n", { mode: 0o755 });
        spawn("/bin/bash", [script], { detached: true, stdio: "ignore" }).unref();
      } else {
        throw new Error("unsupported platform");
      }
      return true;
    } catch (e) {
      this.log("apply failed: " + e.message);
      this.applying = false;
      this.set("failed", { why: "install", at: Date.now() });
      if (!this.ready) this.onState({ status: "none" });
      return false;
    }
  }
}

module.exports = { Updater };
