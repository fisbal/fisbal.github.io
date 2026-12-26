"use strict";
// node virusfix/tests/model.test.js : the program reader gives the same numbers as the original (EMBER2024 thrember),
// kept in model-expected.json, on a small harmless program built here. It holds no working code.
//   node model.test.js write <file>  writes that program, to measure it again with the original.
const assert = require("assert"), fs = require("fs"), path = require("path");
const M = require("../engine/model.js"), E = require("../engine/engine.js"), R = require("../engine/rules.js");

function program(plus) {
  const b = Buffer.alloc(0xa00 + 300), nt = 0x80, o = nt + 24, opt = plus ? 240 : 224;
  b.write("MZ"); b.writeUInt16LE(0x90, 2); b.writeUInt32LE(nt, 60); b.write("PE\0\0", nt, "latin1");
  b.writeUInt16LE(plus ? 0x8664 : 0x14c, nt + 4); b.writeUInt16LE(2, nt + 6); b.writeUInt16LE(opt, nt + 20); b.writeUInt16LE(plus ? 0x22 : 0x102, nt + 22);
  b.writeUInt16LE(plus ? 0x20b : 0x10b, o); b[o + 2] = 14; b[o + 3] = 29; b.writeUInt32LE(0x200, o + 4); b.writeUInt32LE(0x600, o + 8); b.writeUInt32LE(0x1010, o + 16); b.writeUInt32LE(0x1000, o + 20);
  if (plus) b.writeUInt32LE(1, o + 28); else b.writeUInt32LE(0x400000, o + 28);
  b.writeUInt32LE(0x1000, o + 32); b.writeUInt32LE(0x200, o + 36); b.writeUInt16LE(6, o + 40); b.writeUInt16LE(6, o + 48); b.writeUInt32LE(0x3000, o + 56); b.writeUInt32LE(0x400, o + 60); b.writeUInt16LE(3, o + 68); b.writeUInt16LE(0x8160, o + 70);
  const w = plus ? 8 : 4; [0x100000, 0x1000, 0x100000, 0x1000].forEach((x, i) => b.writeUInt32LE(x, o + 72 + i * w)); b.writeUInt32LE(16, o + 76 + 4 * w);
  const dirs = o + (plus ? 112 : 96); b.writeUInt32LE(0x2000, dirs + 8); b.writeUInt32LE(60, dirs + 12);
  const sec = (i, name, vs, rva, size, off, fl) => { const q = o + opt + i * 40; b.write(name, q); b.writeUInt32LE(vs, q + 8); b.writeUInt32LE(rva, q + 12); b.writeUInt32LE(size, q + 16); b.writeUInt32LE(off, q + 20); b.writeUInt32LE(fl, q + 36); };
  sec(0, ".text", 0x1f0, 0x1000, 0x200, 0x400, 0x60000020); sec(1, ".Data", 0x900, 0x2000, 0x400, 0x600, 0xc0000040);
  for (let i = 0; i < 0x200; i++) b[0x400 + i] = (i * 37 + (i >> 3)) & 255;
  const at = (rva) => rva - 0x2000 + 0x600, name = (rva, s) => b.write(s + "\0", at(rva), "latin1");
  // two libraries: one by name, one by number (ws2_32 number 23 is "socket", 999 has no name)
  b.writeUInt32LE(0x2100, at(0x2000)); b.writeUInt32LE(0x2200, at(0x200c)); b.writeUInt32LE(0x2140, at(0x2010)); name(0x2200, "KERNEL32.dll");
  b.writeUInt32LE(0x2180, at(0x2014)); b.writeUInt32LE(0x2210, at(0x2020)); b.writeUInt32LE(0x21c0, at(0x2024)); name(0x2210, "WS2_32.dll");
  for (const t of [0x2100, 0x2140]) { b.writeUInt32LE(0x2220, at(t)); b.writeUInt32LE(0x2230, at(t + w)); } name(0x2222, "ReadFile"); name(0x2232, "ExitProcess");
  for (const t of [0x2180, 0x21c0]) [23, 999].forEach((n, i) => { b.writeUInt32LE(plus ? n : (0x80000000 | n) >>> 0, at(t + i * w)); if (plus) b.writeUInt32LE(0x80000000, at(t + i * w) + 4); });
  name(0x2260, "https://example.com/a download"); name(0x2290, "C:/temp/Password.txt"); name(0x22b0, "10.0.0.1 User-Agent"); name(0x22d0, "de:ad:be:ef:00:01");
  for (let i = 0; i < 300; i++) b[0xa00 + i] = (i * i) & 255; // glued behind the program
  return b;
}
if (process.argv[2] === "write") { fs.writeFileSync(process.argv[3] + ".32", program(false)); fs.writeFileSync(process.argv[3] + ".64", program(true)); process.exit(0); }

(async () => {
  let n = 0; const t = async (name, f) => { await f(); n++; console.log("ok  " + name); };
  const want = JSON.parse(fs.readFileSync(path.join(__dirname, "model-expected.json"), "utf8"));
  for (const k of ["32", "64"]) await t(`${k}-bit program: every measurement is the original's`, async () => {
    const x = M.measure(program(k === "64")); assert.strictEqual(x.length, M.DIM); let bad = [];
    for (let i = 0; i < M.DIM; i++) { const w = want[k][i] || 0; if (Math.abs(x[i] - w) > 1e-5 * Math.max(1, Math.abs(w))) bad.push([i, x[i], w]); }
    assert.deepStrictEqual(bad, []); assert.strictEqual(M.kindOf(program(k === "64")), "Win" + k);
  });
  await t("damaged programs never stop the engine", async () => {
    const b = program(false); for (let i = 0; i < 400; i++) { const c = Buffer.from(b.subarray(0, i % 3 ? b.length : 64 + i * 7)); for (let k = 0; k < 6; k++) c[(i * 131 + k * 977) % Math.min(c.length, 0x700)] = (i * 7 + k * 91) & 255; c.write("MZ"); const x = M.measure(c); assert(!x || (x.length === M.DIM && x.every(Number.isFinite))); }
    for (const c of [Buffer.alloc(0), Buffer.from("MZ"), Buffer.from("hello")]) assert.strictEqual(M.measure(c), null);
  });
  const file = path.join(__dirname, "../engine/model.bin");
  if (fs.existsSync(file)) await t("the trained model is only ever a warning, and the reader works on a plain Uint8Array", async () => {
    const model = new M.Model(fs.readFileSync(file)); assert.deepStrictEqual(Object.keys(model.sets).sort(), ["Dot_Net", "Win32", "Win64"]);
    for (const m of Object.values(model.sets)) assert(m.warn > 0.9 && m.warn < 1 && m.danger > 1);
    const b = program(true), a = model.judge(b), c = model.judge(new Uint8Array(b)); assert(a.score >= 0 && a.score <= 1); assert.strictEqual(a.score, c.score);
    const v = await E.inspect("x.exe", b, { model: { judge: () => ({ level: "warn", score: 1 }) } }); assert(v.findings.some((f) => f.code === "built" && f.level === "warn") && !v.certain);
    assert.throws(() => new M.Model(Buffer.from("not a model at all")));
  });
  console.log(n + " tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
