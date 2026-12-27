"use strict";
// VirusFix quarantine. A file that goes in is encrypted (AES-256-CTR, one key per file), so it cannot run,
// be opened by mistake, or be found again by another antivirus. Restoring checks that the file is intact.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const CHUNK = 1 << 20;

class Quarantine {
  constructor(dir, store) { this.dir = dir; this.store = store; } // store: { get(): array, set(array) }
  file(id) { return path.join(this.dir, id + ".vfq"); }
  _copy(from, to, key, iv, mode) {
    const c = mode === "in" ? crypto.createCipheriv("aes-256-ctr", key, iv) : crypto.createDecipheriv("aes-256-ctr", key, iv);
    const h = crypto.createHash("sha256"), a = fs.openSync(from, "r"); let b = null;
    try {
      b = fs.openSync(to, "wx"); const buf = Buffer.alloc(CHUNK); let n;
      while ((n = fs.readSync(a, buf, 0, CHUNK, null)) > 0) { const plain = buf.subarray(0, n), out = c.update(plain); h.update(mode === "in" ? plain : out); let w = 0; while (w < out.length) w += fs.writeSync(b, out, w); }
      fs.fsyncSync(b);
    } finally { fs.closeSync(a); if (b != null) fs.closeSync(b); }
    return h.digest("hex");
  }
  /** Moves a file into quarantine. Returns its entry, or null when the original could not be removed. */
  put(p, info) {
    fs.mkdirSync(this.dir, { recursive: true });
    const id = crypto.randomBytes(8).toString("hex"), key = crypto.randomBytes(32), iv = crypto.randomBytes(16), dest = this.file(id);
    try {
      const st = fs.lstatSync(p); if (!st.isFile()) return null;
      const hash = this._copy(p, dest, key, iv, "in");
      fs.unlinkSync(p); // fails while the program is running: then nothing is kept and the caller says so
      const e = Object.assign({}, info, { id, name: path.basename(p), orig: p, size: st.size, hash, at: Date.now(), key: key.toString("hex"), iv: iv.toString("hex") });
      this.store.set([e, ...this.store.get()]);
      return e;
    } catch (_) { try { fs.unlinkSync(dest); } catch (__) {} return null; }
  }
  restore(id) {
    const q = this.store.get().find((x) => x.id === id); if (!q) return { ok: false };
    const ext = path.extname(q.orig), stem = q.orig.slice(0, q.orig.length - ext.length); let to = q.orig;
    // An update may have put the same file there again: then there is nothing to write.
    try { if (crypto.createHash("sha256").update(fs.readFileSync(to)).digest("hex") === q.hash) { this._drop(id); return { ok: true, path: to, hash: q.hash }; } } catch (_) {}
    for (let i = 1; fs.existsSync(to); i++) to = `${stem} (${i})${ext}`;
    let made = false;
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      made = true; const hash = this._copy(this.file(id), to, Buffer.from(q.key, "hex"), Buffer.from(q.iv, "hex"), "out");
      if (hash !== q.hash) throw new Error("damaged");
    } catch (_) { if (made) { try { fs.unlinkSync(to); } catch (__) {} } return { ok: false }; }
    this._drop(id);
    return { ok: true, path: to, hash: q.hash };
  }
  /** The content of a small isolated file, in memory only (to judge it again), or null. */
  peek(id, max) {
    try { const q = this.store.get().find((x) => x.id === id); if (!q || q.size > max) return null; const c = crypto.createDecipheriv("aes-256-ctr", Buffer.from(q.key, "hex"), Buffer.from(q.iv, "hex")), b = Buffer.concat([c.update(fs.readFileSync(this.file(id))), c.final()]); return crypto.createHash("sha256").update(b).digest("hex") === q.hash ? b : null; } catch (_) { return null; }
  }
  remove(id) { if (!this.store.get().some((x) => x.id === id)) return { ok: false }; this._drop(id); return { ok: true }; }
  _drop(id) { try { fs.unlinkSync(this.file(id)); } catch (_) {} this.store.set(this.store.get().filter((x) => x.id !== id)); }
}
module.exports = { Quarantine };
