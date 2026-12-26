// Run by .github/workflows/partners-test.yml after TechFix and VirusFix OS are installed on a real Windows or Mac machine.
// Talks to the two installed apps from outside, through the browser engine's own debugging port: they hold no test code.
import { spawn, execFileSync } from "node:child_process"; import { existsSync } from "node:fs"; import os from "node:os"; import path from "node:path"; import WebSocket from "ws";
const WIN = process.platform === "win32", wait = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = 0;
const exe = (id, name) => (WIN ? path.join(process.env.LOCALAPPDATA, "Programs", id, name + ".exe") : `/Applications/${name}.app/Contents/MacOS/${name}`);
const APP = { techfix: [exe("techfix", "TechFix"), 9331], virusfix: [exe("virusfix", "VirusFix OS"), 9332] };
const kill = (name) => { try { WIN ? execFileSync("taskkill", ["/f", "/t", "/im", name + ".exe"]) : execFileSync("pkill", ["-f", `/Applications/${name}.app`]); } catch {} };
const start = (id) => { const p = spawn(APP[id][0], ["--remote-debugging-port=" + APP[id][1]], { detached: true, stdio: WIN ? "ignore" : ["ignore", "inherit", "inherit"] }), t0 = Date.now(); p.on("exit", (code, sig) => console.log(`${id} ${p.pid} ended after ${Date.now() - t0} ms, code ${code}, signal ${sig}`)); p.unref(); };
const alive = (name) => { try { return execFileSync("pgrep", ["-f", `/Applications/${name}.app/Contents/MacOS`]).toString().trim(); } catch { return ""; } };
async function ask(id, code) {
  const l = await (await fetch(`http://127.0.0.1:${APP[id][1]}/json`)).json(), p = l.find((x) => x.url.startsWith("app://local/")); if (!p) throw new Error("no page");
  const ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  const m = await new Promise((r) => { ws.on("message", (d) => r(JSON.parse(d))); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `(async()=>JSON.stringify(await (${code})))()`, awaitPromise: true, returnByValue: true } })); });
  ws.close(); if (m.result.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 300)); return JSON.parse(m.result.result.value ?? "null");
}
/** Loads the page again and keeps it busy for a while first, like a slow computer at start-up. Returns what lets go of it. */
async function slowPage(id, ms) {
  const p = (await (await fetch(`http://127.0.0.1:${APP[id][1]}/json`)).json()).find((x) => x.url.startsWith("app://local/")), ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  let n = 0; for (const [method, params] of [["Page.enable", {}], ["Page.addScriptToEvaluateOnNewDocument", { source: `{ const t = Date.now(); while (Date.now() - t < ${ms}); }` }], ["Page.reload", {}]]) ws.send(JSON.stringify({ id: ++n, method, params }));
  return () => ws.close();
}
async function until(name, id, code, good, ms) {
  let v; const t0 = Date.now(); while (Date.now() - t0 < ms) { try { v = await ask(id, code); if (good(v)) { console.log(`ok    ${name} | ${Math.round((Date.now() - t0) / 1000)} s | ${JSON.stringify(v).slice(0, 700)}`); return v; } } catch (e) { v = String(e); } await wait(1000); }
  bad++; console.log(`::error title=${name}::${JSON.stringify(v).slice(0, 700)}`); return v;
}
for (const n of ["TechFix", "VirusFix OS"]) kill(n);
await wait(2000); for (const id in APP) console.log(APP[id][0], existsSync(APP[id][0]));
start("techfix");
await until("TechFix sees VirusFix installed, not watching", "techfix", "techfixNative.partner('state')", (v) => v.installed && !v.watch, 60000);
if (WIN) await until("TechFix's own shield is on", "techfix", "techfixNative.shield('get')", (v) => v.on && v.running && v.resting.length === 0, 30000);
start("virusfix");
await until("TechFix sees VirusFix watching", "techfix", "techfixNative.partner('state')", (v) => v.watch && v.watch.layers.includes("downloads"), 60000);
if (WIN) {
  await until("TechFix rests the four parts", "techfix", "techfixNative.shield('get')", (v) => v.resting.length === 4 && v.on, 40000);
  await ask("techfix", "techfixNative.shield('set',{share:false})"); await until("the person can keep both on", "techfix", "techfixNative.shield('get')", (v) => v.resting.length === 0, 15000); await ask("techfix", "techfixNative.shield('set',{share:true})");
  await until("VirusFix reads the antivirus of this PC", "virusfix", "VFNative.call('antivirus',{now:true})", (v) => v && v.known && v.guards.some((g) => g.defender), 90000);
}
await ask("techfix", "techfixNative.partner('open','delete')").then((v) => { if (v !== false) { bad++; console.log("::error::a word outside the list was accepted"); } });
await ask("virusfix", "VFNative.call('set',{schedule:'off'})").catch(() => {});
console.log("scan before asking:", JSON.stringify(await ask("virusfix", "VFNative.call('get')").then((v) => [v.schedule, v.scan && v.scan.kind, v.lastScan]).catch(String)));
console.log("open returned", await ask("techfix", "techfixNative.partner('open','scan')")); await until("VirusFix starts the scan TechFix asked for", "virusfix", "VFNative.call('get')", (v) => (v.scan && (v.scan.running || v.scan.kind === "quick")) || v.lastScan, 60000);
console.log("open returned", await ask("virusfix", "VFNative.partner('open','security')")); await until("TechFix opens its Security tab for VirusFix", "techfix", "state.view", (v) => v === "security", 30000);
if (!WIN) for (let i = 1; i <= 10; i++) { // a word got lost once on Mac: ten more openings, the running copy must get each one
  await ask("techfix", "(setView('scan'), 1)"); await ask("virusfix", "VFNative.partner('open','security')"); await until("opening " + i, "techfix", "state.view", (v) => v === "security", 15000);
}
if (!WIN) for (let i = 1; i <= 12; i++) { // the word can come at any moment of VirusFix's own start
  kill("VirusFix OS"); await until("stopped " + i, "techfix", "techfixNative.partner('state')", (v) => !v.watch, 30000);
  for (let n = 0; alive("VirusFix OS") && n < 100; n++) await wait(200); // a copy still closing holds the single-copy lock: a new one would leave at once
  await wait(500);
  start("virusfix"); await until("watching " + i, "techfix", "techfixNative.partner('state')", (v) => v.watch, 30000);
  const done = i % 3 ? null : await slowPage("virusfix", 4000); if (done) await wait(700); // one time in three the page is still loading
  await ask("techfix", "techfixNative.partner('open','scan')"); await until((done ? "scan asked while the page loads " : "scan asked at start ") + i, "virusfix", "VFNative.call('get')", (v) => v.scan && v.scan.kind === "quick", 25000).then(async (v) => { if (!v || !v.scan) console.log("still waiting in the app:", await ask("virusfix", "VFNative.partner('pending')").catch(String)); });
  if (done) done();
}
kill("VirusFix OS"); // a crash: nothing is tidied up
await until("TechFix takes over when VirusFix stops", "techfix", WIN ? "techfixNative.shield('get')" : "techfixNative.partner('state')", (v) => (WIN ? v.resting.length === 0 && v.running : !v.watch), 60000);
kill("TechFix"); process.exit(bad ? 1 : 0);
