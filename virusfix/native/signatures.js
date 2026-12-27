"use strict";
// The list of known malware: the copy shipped with the app, or the newer one downloaded from the
// virusfix-signatures release (rebuilt every day by .github/workflows/virusfix-signatures.yml).
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { SigDB } = require("../engine/engine.js");
const { writeAtomic } = require("./util.js");
const FEED = process.env.VF_SIG_URL || "https://github.com/fisbal/fisbal.github.io/releases/download/virusfix-signatures/";

class Signatures {
  constructor(dir, fetcher) { this.dir = dir; this.fetch = fetcher; this.db = null; this.checkedAt = 0; this.error = ""; this.ours = new Set(); this.good = new Set(); }
  load() {
    for (const f of [path.join(this.dir, "signatures.bin"), path.join(__dirname, "..", "sig", "signatures.bin")]) {
      try { const db = new SigDB(fs.readFileSync(f)); if (!this.db || db.date > this.db.date) this.db = db; } catch (_) {}
    }
    // MartinB's own published apps (tools/our_apps.py): exact files, never a name.
    for (const f of [path.join(__dirname, "..", "sig", "signatures.json"), path.join(this.dir, "ours.json")]) try { const m = JSON.parse(fs.readFileSync(f, "utf8")); this.trust(m.ours); this.clear(m.good); } catch (_) {}
    return this.db;
  }
  trust(l) { for (const h of Array.isArray(l) ? l : []) if (/^[0-9a-f]{64}$/.test(h)) this.ours.add(h); }
  // Honest files that a public list named by mistake (tools/build_signatures.py): exact files, checked by us. They win over the list.
  clear(l) { for (const h of Array.isArray(l) ? l : []) if (/^[0-9a-f]{64}$/.test(h)) this.good.add(h); }
  async update(force) {
    if (!force && Date.now() - this.checkedAt < 3 * 3600000) return false;
    this.checkedAt = Date.now();
    try {
      const mr = await this.fetch(FEED + "signatures.json", { cache: "no-cache" }); if (!mr.ok) throw new Error("HTTP " + mr.status);
      const m = await mr.json();
      if (m.ours) { this.trust(m.ours); this.clear(m.good); fs.mkdirSync(this.dir, { recursive: true }); writeAtomic(path.join(this.dir, "ours.json"), JSON.stringify({ ours: [...this.ours], good: [...this.good] })); }
      if (this.db && m.date * 1000 <= this.db.date) { this.error = ""; return false; }
      const br = await this.fetch(FEED + "signatures.bin", { cache: "no-cache" }); if (!br.ok) throw new Error("HTTP " + br.status);
      const b = Buffer.from(await br.arrayBuffer());
      if (crypto.createHash("sha256").update(b).digest("hex") !== m.sha256) throw new Error("checksum");
      const db = new SigDB(b);
      if (db.count < 50000) throw new Error("too small");
      fs.mkdirSync(this.dir, { recursive: true }); writeAtomic(path.join(this.dir, "signatures.bin"), b);
      this.db = db; this.error = ""; return true;
    } catch (e) { this.error = String((e && e.message) || e).slice(0, 80); return false; }
  }
  state() { return this.db ? { count: this.db.count, date: this.db.date, ours: this.ours.size, error: this.error } : { count: 0, date: 0, error: this.error || "missing" }; }
}
module.exports = { Signatures };
