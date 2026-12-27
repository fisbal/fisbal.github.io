"use strict";
// node virusfix/tests/startup.test.js : what counts as new at start-up (factory/electron/startup.js), with made-up entries.
const assert = require("assert"), { read, sameAs, proofPs, news } = require("../../factory/electron/startup.js");
const look = (l) => read("@@TF " + JSON.stringify({ tasks: l.filter((x) => x.path), services: l.filter((x) => !x.path && !x.key), run: l.filter((x) => x.key), hosts: [] }));
const G = (n) => `{728dcde9-6fe1-4389-8c2c-dc0d1519c5${n}}`, COM = "COM {AF28889E-B0FD-494C-9FB0-D3B058A96B34}";
const task = (n, cmd = COM) => ({ path: "\\SoftLanding\\", name: "SoftLandingDeferralTask-" + G(n), cmd }), TI = { name: "TrustedInstaller", cmd: "C:\\WINDOWS\\servicing\\TrustedInstaller.exe" };
const no = async () => ({ out: "" }), yes = async () => ({ out: "@@OWN" });
let n = 0; const t = async (name, f) => { await f(); n++; console.log("ok ", name); };
const run = async (states, ps, events = []) => { let base = look(states[0]); const out = []; for (const s of states.slice(1)) { const now = look(s); out.push((await news(base, now, events, ps)).map((x) => x.item.name + (x.suspect ? "!" : ""))); base = now; } return out; };
(async () => {
  await t("a service that comes and goes is announced once, a part of Windows never", async () => {
    assert.deepEqual(await run([[], [TI], [], [TI], [], [TI]], no), [["TrustedInstaller"], [], [], [], []]);
    assert.deepEqual(await run([[], [TI], [], [TI]], yes), [[], [], []]);
    assert.deepEqual(await run([[TI], [], [TI]], no), [[], []], "it was there at the first look");
  });
  await t("the same task under another drawn number is not new; another command, place or word is", async () => {
    assert.deepEqual(await run([[], [task(10)], [task(11)], [task(12)]], no), [[task(10).name], [], []]);
    for (const x of [task(11, "C:\\x\\evil.exe"), Object.assign(task(11), { path: "\\" }), Object.assign(task(11), { name: "SoftLandingOtherTask-" + G(11) }), task(11, "COM {00000000-B0FD-494C-9FB0-D3B058A96B34}"), task(11, COM + " | C:\\x\\evil.exe")]) assert.equal((await run([[task(10)], [x]], no))[0].length, 1, JSON.stringify(x));
    assert.deepEqual(await run([[task(10, "")], [task(11, "")]], no), [[task(11).name]], "without a command only the exact name counts");
  });
  await t("a service with a known name and another file is announced", async () => assert.deepEqual(await run([[TI], [], [{ name: "TrustedInstaller", cmd: "C:\\ProgramData\\a\\TrustedInstaller.exe" }]], no), [[], ["TrustedInstaller"]]));
  await t("a suspicious command is announced each time it comes, also in the place of an honest one, even if Windows vouched", async () => {
    const K = "HKCU:\\Run", bad = { key: K, name: "Tool", cmd: "powershell -w hidden -c iwr x" }, good = { key: K, name: "Tool", cmd: "C:\\Program Files\\Tool\\tool.exe" };
    assert.deepEqual(await run([[], [bad], [bad], [], [bad]], yes), [["Tool!"], [], [], ["Tool!"]]); assert.deepEqual(await run([[good], [bad]], yes), [["Tool!"]]);
    assert.deepEqual(await run([[good], [Object.assign({}, good, { cmd: "C:\\Program Files\\Tool\\2.0\\tool.exe" })]], no), [[]], "an update of the same program is quiet, as before");
  });
  await t("what an earlier version announced is not announced again", async () => assert.deepEqual(await run([[], [TI]], no, [{ kind: "startup", item: { kind: "services", name: TI.name, cmd: TI.cmd, where: "" } }]), [[]]));
  await t("more than ten at once: the rest at the next look", async () => { const many = [...Array(14)].map((_, i) => ({ name: "S" + i, cmd: "C:\\a\\" + i + ".exe" })); assert.deepEqual((await run([[], many, many], no)).map((x) => x.length), [10, 4]); });
  await t("only one exact file, or one class, can be proved to be Windows", async () => {
    const S = (cmd, kind = "services") => proofPs({ kind, cmd });
    for (const c of ["C:\\Windows\\System32\\cmd.exe /c C:\\x.exe", '"C:\\Windows\\System32\\cmd.exe" /c x.exe', "C:\\Windows\\a.exe | C:\\x.exe", "", COM + " | C:\\x.exe", "COM {x'; calc}", 'C:\\Windows\\a" b.exe']) assert.equal(S(c), null, c);
    assert.equal(S("C:\\Windows\\a.exe", "run"), null); assert.match(S(TI.cmd), /Own 'C:\\WINDOWS/); assert.match(S("\"C:\\Windows\\it's.exe\""), /it''s/); assert.match(S(COM, "tasks"), /PackagedCom/);
  });
  assert.equal(read("nothing"), null); assert.notEqual(sameAs(TI), sameAs(Object.assign({}, TI, { cmd: "x" })));
  console.log(n + " tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
