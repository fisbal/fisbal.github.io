"use strict";
// node clean-windows.js <out> <minutes> : measures the honest Windows programs of this computer (Windows itself and
// what is installed), and counts how many VirusFix would wrongly warn about. Meant for GitHub's own Windows machines.
// Only measurements, names and hashes are written: out/clean.f32.gz and out/clean.tsv. No program is copied or run.
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto"), os = require("os");
const { Worker, isMainThread, workerData, parentPort } = require("worker_threads");
const M = require("../engine/model.js");
const MODEL = path.join(__dirname, "../engine/model.bin"), MAX = 40 * 1048576;

if (!isMainThread) {
  const model = fs.existsSync(MODEL) ? new M.Model(fs.readFileSync(MODEL)) : null;
  parentPort.on("message", (p) => {
    let r = null;
    try {
      const b = fs.readFileSync(p), hash = crypto.createHash("sha256").update(b).digest("hex"), t = process.hrtime.bigint(), x = M.measure(b);
      if (x) { const kind = M.kindOf(b); r = { p, hash, kind, size: b.length, score: model ? model.weigh(kind, x) : 0, limit: model ? model.sets[kind].warn : 1, ms: Number(process.hrtime.bigint() - t) / 1e6, x }; }
    } catch (_) {}
    parentPort.postMessage(r);
  });
} else {
  const out = process.argv[2] || ".", until = Date.now() + (+process.argv[3] || 10) * 60000; fs.mkdirSync(out, { recursive: true });
  const files = [], roots = process.platform === "win32" ? ["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)", "C:\\hostedtoolcache", "C:\\tools", "C:\\ProgramData"] : process.argv.slice(4);
  const walk = (d) => { let l; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; } for (const e of l) { const p = path.join(d, e.name); if (e.isSymbolicLink()) continue; if (e.isDirectory()) { if (!/^(winsxs|servicing|softwaredistribution)$/i.test(e.name)) walk(p); } else if (/\.(exe|dll|sys|scr|cpl|ocx|pyd|node)$/i.test(e.name)) files.push(p); } };
  roots.forEach(walk);
  // A repeatable random order, so a run that stops early still saw a bit of everything.
  const key = new Map(files.map((p) => [p, crypto.createHash("md5").update(p).digest("hex")])); files.sort((a, b) => (key.get(a) < key.get(b) ? -1 : 1));
  console.log(files.length, "program files found");
  const gz = zlib.createGzip({ level: 4 }); gz.pipe(fs.createWriteStream(path.join(out, "clean.f32.gz")));
  const rows = [], seen = new Set(), n = Math.max(2, os.cpus().length); let i = 0, alive = n;
  const next = (w) => { while (i < files.length && Date.now() < until) { const p = files[i++]; try { const s = fs.statSync(p).size; if (s > 0 && s <= MAX) return w.postMessage(p); } catch (_) {} } w.terminate(); if (!--alive) end(); };
  for (let k = 0; k < n; k++) { const w = new Worker(__filename); w.on("message", (r) => { if (r && !seen.has(r.hash)) { seen.add(r.hash); rows.push(r); gz.write(Buffer.from(r.x.buffer, r.x.byteOffset, r.x.byteLength)); r.x = null; } next(w); }); next(w); }
  function end() {
    gz.end(() => {
      fs.writeFileSync(path.join(out, "clean.tsv"), rows.map((r) => [r.kind, r.score.toFixed(5), r.size, r.hash, r.p].join("\t")).join("\n"));
      const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
      console.log(rows.length, "different programs measured, middle time", ms[ms.length >> 1].toFixed(0), "ms, 99 of 100 under", ms[Math.floor(ms.length * 0.99)].toFixed(0), "ms");
      for (const k of ["Win64", "Win32", "Dot_Net"]) { const l = rows.filter((r) => r.kind === k), bad = l.filter((r) => r.score > r.limit); const top = l.map((r) => r.score).sort((a, b) => b - a), at = (f) => (top[Math.floor(l.length * f)] || 0).toFixed(5); console.log(`${k}: ${bad.length} of ${l.length} wrongly suspected (${((100 * bad.length) / (l.length || 1)).toFixed(3)}%); limit for 0.1%: ${at(0.001)}, 0.05%: ${at(0.0005)}, 0.01%: ${at(0.0001)}`); }
      const bad = rows.filter((r) => r.score > r.limit); bad.sort((a, b) => b.score - a.score).slice(0, 60).forEach((r) => console.log(r.kind, r.score.toFixed(4), r.p));
      console.log(`::notice title=Clean Windows programs::${bad.length} of ${rows.length} wrongly suspected before the publisher check`);
    });
  }
}
