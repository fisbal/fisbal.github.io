"use strict";
// node virusfix/tests/team.test.js : TechFix, VirusFix OS and the other antivirus together (the decisions, without Windows).
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const root = path.join(__dirname, "..", ".."), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "team-"));
const APP = {}, load = Module._load; Module._load = function (r, ...a) { return r === "electron" ? { app: { getPath: () => tmp, on(k, f) { APP[k] = f; } } } : load.call(this, r, ...a); };
const P = require(path.join(root, "factory/electron/partner.js")), { read, compare, stateOf } = require(path.join(root, "virusfix/native/antivirus.js"))._test;
let n = 0; const t = (name, f) => { f(); n++; console.log("ok  " + name); };
const ON = 397568, OFF = 393472, ONOLD = 397584, EXPIRED = 0x63000; // real productState values: 0x61100, 0x60100, 0x61110

t("only words from the list open anything", () => {
  assert.equal(P.wordIn(["x.exe", "--mb-open=scan"], "virusfix"), "scan"); assert.equal(P.wordIn(["--mb-open=security"], "techfix"), "security");
  for (const bad of ["--mb-open=delete", "--mb-open=scan;calc", "--mb-open=../x", "--mb-open=", "scan"]) assert.equal(P.wordIn([bad], "virusfix"), "");
  assert.equal(P.wordIn(["--mb-open=scan"], "techfix"), "");
});
t("a word waits until the page takes it, and is given once", () => {
  let h, told = 0; P.init({ id: "virusfix", ipcMain: { handle: (_c, f) => { h = f; } }, fromView: (e) => e === "page", showWin() {}, send: () => { told++; } });
  APP["second-instance"]({}, ["app", "--mb-open=scan"]); assert.equal(told, 1); // nobody listened yet
  assert.deepEqual(h("stranger", "pending"), { error: "unauthorized" });
  assert.equal(h("page", "pending"), "scan"); assert.equal(h("page", "pending"), "");
  APP["second-instance"]({}, ["app", "--mb-open=delete"]); assert.equal(told, 1); assert.equal(h("page", "pending"), "");
});
t("the watch note counts only while it is fresh and its program runs", () => {
  const T = P._test; T.clearWatch(); assert.equal(P.watch(), null);
  T.writeWatch({ layers: ["downloads", "usb"], lastScan: { at: 5, threats: 2 } }); assert.deepEqual(P.watch(), { layers: ["downloads", "usb"], lastScan: { at: 5, threats: 2 } });
  assert.equal(P.watch(Date.now() + 61000), null); assert.equal(P.watch(Date.now() - 60000), null);
  T.writeWatch({ layers: ["usb"], pid: 4194304 + 7 }); assert.equal(P.watch(), null); // no such program
  fs.writeFileSync(T.noteFile(), "{broken"); assert.equal(P.watch(), null); T.clearWatch();
});
t("an unknown command is never taken for the partner's start-up entry", () => {
  P._test.as("virusfix"); for (const c of ["", "C:\\Temp\\TechFix.exe --tf-background", "powershell -enc AAAA"]) assert.equal(P.isPartnerStartup(c), false);
});
t("Windows' antivirus states", () => {
  assert.deepEqual(stateOf(ON), { on: true, state: "on", old: false }); assert.equal(stateOf(OFF).on, false); assert.equal(stateOf(ONOLD).old, true); assert.equal(stateOf(EXPIRED).state, "expired");
});
const md = (o) => Object.assign({ mode: "Normal", av: true, rt: true, tamper: true, age: 0 }, o);
const DEF = { name: "Windows Defender", state: ON };
t("Defender alone", () => { const v = read({ wsc: true, products: DEF, defender: md() }); assert.equal(v.guards.length, 1); assert.ok(v.guards[0].on && !v.none && !v.two); });
t("another antivirus on: Defender rests, no alarm", () => {
  const v = read({ wsc: true, products: [{ name: "Windows Defender", state: OFF }, { name: "Norton 360", state: ON }], defender: md({ mode: "Not running", av: false, rt: false, age: 65535 }) });
  assert.equal(v.guards[0].state, "resting"); assert.equal(v.none, false); assert.deepEqual(compare(v, {}, 1e12, []), []);
});
t("nothing on; and nothing known is not called nothing", () => { assert.ok(read({ wsc: true, products: [{ name: "Windows Defender", state: OFF }], defender: md({ rt: false }) }).none); assert.equal(read({ wsc: false }).none, false); assert.equal(read({ wsc: false }).known, false); });
t("the other antivirus going off is told once, out of date once every 3 days, two at once is told", () => {
  const a = read({ wsc: true, products: [{ name: "Norton 360", state: ON }] }), b = read({ wsc: true, products: [{ name: "Norton 360", state: EXPIRED }] }), m = {};
  compare(a, m, 1, []); assert.equal(compare(b, m, 2, [])[0][1], "avOff"); assert.equal(compare(b, m, 3, []).length, 0);
  const old = read({ wsc: true, products: [{ name: "Norton 360", state: ONOLD }] }), k = {}; assert.equal(compare(old, k, 1e12, [])[0][1], "avOld"); assert.equal(compare(old, k, 1e12 + 1, []).length, 0); assert.equal(compare(old, k, 1e12 + 4 * 86400000, []).length, 1);
  const two = read({ wsc: true, products: [{ name: "A", state: ON }, { name: "B", state: ON }] }); assert.ok(two.two); assert.equal(compare(two, {}, 1, [])[0][1], "avTwo");
});
t("an antivirus acting on VirusFix's own files is told, old history is not", () => {
  const home = path.join(tmp, "vf"), c = (id, f) => ({ id, name: "X", t: 1, ok: true, res: [f] }), v = (...l) => read({ wsc: true, products: DEF, defender: md(), caught: l }), m = {};
  assert.equal(compare(v(c("1", path.join(home, "a.exe"))), m, 1, [home]).length, 0);
  assert.equal(compare(v(c("1", path.join(home, "a.exe")), c("2", path.join(tmp, "else.exe"))), m, 2, [home]).length, 0);
  assert.equal(compare(v(c("3", path.join(home, "b.dll"))), m, 3, [home])[0][1], "avSelf");
});
fs.rmSync(tmp, { recursive: true, force: true }); console.log(n + " tests");
