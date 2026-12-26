"use strict";
// node virusfix/tests/simulations.test.js : what VirusFix sees in the harmless stand-ins of simulations.js, as a file that
// just arrived and as a file found by a scan, then quarantine, "antibiotic" (vaccine) and restore. Prints a table.
const crypto = require("crypto"), fs = require("fs"), os = require("os"), path = require("path");
const { judge } = require("../native/scanner.js"), { Quarantine } = require("../native/quarantine.js"), { TRICKS, CLEAN, changed } = require("./simulations.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vf-sim-")), antibodies = new Set();
const ctx = { sig: null, allow: new Set(), vaccine: (h) => antibodies.has(h) };
const put = (n, d) => { const p = path.join(dir, n); fs.writeFileSync(p, d); return p; };
const why = (v) => v.findings.filter((f) => f.level !== "info").map((f) => f.code).join(",") || "-";
(async () => {
  const n = { danger: 0, warn: 0, ok: 0 }, s = { danger: 0, warn: 0, ok: 0 }; let bad = 0; const fail = (m) => { bad++; console.log("FAIL  " + m); };
  for (const t of TRICKS) { const p = put(t.name, t.data), a = await judge(p, ctx, "new"), b = await judge(p, ctx, "scan"); n[a.level] = (n[a.level] || 0) + 1; s[b.level] = (s[b.level] || 0) + 1; console.log(`${t.name.padEnd(24)} arriving: ${a.level.padEnd(7)} scan: ${b.level.padEnd(7)} ${why(a)}`); }
  console.log("tricks:", TRICKS.length, "| arriving:", JSON.stringify(n), "| scan:", JSON.stringify(s));
  for (const t of CLEAN) { const p = put(t.name, t.data), a = await judge(p, ctx, "new"), b = await judge(p, ctx, "scan"); console.log(`clean ${t.name.padEnd(18)} arriving: ${a.level.padEnd(7)} scan: ${b.level.padEnd(7)} ${why(a)}`); }
  let list = []; const Q = new Quarantine(path.join(dir, "q"), { get: () => list, set: (v) => { list = v; } }), t = TRICKS[2], p = put(t.name, t.data);
  const e = Q.put(p, {}); if (!e || fs.existsSync(p) || fs.readFileSync(Q.file(e.id)).includes("example.invalid")) fail("quarantine"); antibodies.add(e.hash);
  if (!why(await judge(put("back again.txt.bat", t.data), ctx, "new")).includes("vaccine")) fail("same file under a new name is not recognised");
  // The antibiotic: a script caught once is recognised after small changes, and other scripts are not.
  const E = require("../engine/engine.js");
  for (const t of TRICKS.filter((x) => /\.(ps1|bat|vbs|js)$/.test(x.name))) {
    const print = E.scriptPrint(t.data), c = { ...ctx, vaccine: () => false, family: (x) => E.sameCode(print, x) >= 0.6 && E.sameCode(print, x) }; if (!print) { console.log("too short for a print:", t.name); continue; }
    for (const [how, d] of [["a line added", changed(t.data)], ["another address", Buffer.from(t.data.toString().replace(/example\.invalid\/a/g, "other.invalid/b/c"))], ["words in capitals", Buffer.from(t.data.toString().toUpperCase())]]) if (/blob|enc /i.test(t.data.toString()) && how === "words in capitals") continue; else if (!why(await judge(put("again" + path.extname(t.name), d), c, "scan")).includes("variant")) fail(`${t.name}, ${how}: not recognised`);
    for (const o of CLEAN) if (why(await judge(put(o.name, o.data), c, "scan")).includes("variant")) fail(`${o.name} mistaken for ${t.name}`);
  }
  for (const t of TRICKS) if ((await judge(put(t.name, t.data), ctx, "new")).level === "info") fail("not flagged on arrival: " + t.name);
  for (const t of CLEAN) if (t.name !== "document.pdf.lnk" && (await judge(put(t.name, t.data), ctx, "scan")).level !== "ok") fail("false alarm: " + t.name);
  const r = Q.restore(e.id); if (!r.ok || !fs.readFileSync(r.path).equals(t.data)) fail("restore");
  fs.rmSync(dir, { recursive: true }); console.log(bad ? bad + " failed" : "quarantine, vaccine and restore work"); process.exit(bad ? 1 : 0);
})();
