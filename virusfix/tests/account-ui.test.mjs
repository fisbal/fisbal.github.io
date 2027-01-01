// The account screens in a real browser, against the stand-in server.   Needs playwright and PGlite.
//   node virusfix/tests/account-ui.test.mjs [folder for screenshots]
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import { fakeServer } from "./account-server.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const s = await fakeServer(), root = new URL("..", import.meta.url).pathname, shots = process.argv[2], pass = "four quiet green lions";
const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".bin": "application/octet-stream", ".json": "application/json" };
const web = http.createServer((q, r) => { const p = join(root, q.url.split("?")[0].replace(/\/$/, "/index.html")); if (!existsSync(p)) { r.writeHead(404); return r.end(); }
  let b = readFileSync(p); if (p.endsWith("account-config.js")) b = 'window.VF_ACCOUNT={url:"https://fake.supabase.co",key:"sb_publishable_test",officer:"Test Person",contact:"privacy@example.com"};'; r.writeHead(200, { "content-type": type[extname(p)] || "text/plain" }); r.end(b); });
await new Promise((r) => web.listen(0, r)); const home = `http://localhost:${web.address().port}/`;
const browser = await chromium.launch(); let offline = false, paused = false, n = 0; const errors = [];
async function open(kind, size, lang) {
  const c = await browser.newContext({ viewport: size, deviceScaleFactor: 2, locale: lang || "en-CA" }), page = await c.newPage();
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (/Content Security/.test(m.text())) errors.push(m.text()); });
  await page.route("https://fake.supabase.co/**", async (route) => { if (offline) return route.abort(); if (paused) return route.fulfill({ status: 540, headers: { "access-control-allow-origin": "*" }, body: "project paused" }); const q = route.request(), r = await s.front(new Request(q.url(), { method: q.method(), headers: q.headers(), body: ["GET", "OPTIONS"].includes(q.method()) ? undefined : q.postData() || "{}" })); await route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() }); });
  await page.addInitScript((k) => {
    if (k === "android") { window.ownerAnswer = { ok: true }; window.TechFixAndroid = {}; window.VirusFixAndroid = { state: () => JSON.stringify({ count: 700000, date: 1766600000000, background: true, notifications: true }), limits: () => JSON.stringify({ model: "SM-S938W", android: "16" }), language() {}, background() {}, owner() { setTimeout(() => window.VFAndroidEvent("owner", window.ownerAnswer), 10); } }; }
    else { const cbs = []; window.fire = (a, b) => cbs.forEach((f) => f(a, b)); const st = { platform: "windows", on: true, running: true, lang: "en", layers: { downloads: true }, available: ["downloads"], schedule: "weekly", trapDirs: [], stats: { files: 5, links: 1, blocked: 0, vaccines: 0 }, events: [], signatures: { count: 700000, date: 1766600000000 }, quarantine: [], lastScan: { at: Date.now(), files: 9 } }; window.VFNative = { call: async () => st, on: (f) => cbs.push(f) }; window.pcState = st; }
  }, kind);
  await page.goto(home); return page;
}
const test = async (name, f) => { await f(); n++; console.log("ok    " + name); };
const mails = async (k) => { for (let i = 0; i < 80 && s.mails.length < k; i++) await new Promise((r) => setTimeout(r, 50)); assert.equal(s.mails.length, k); return s.mails.at(-1); };
const shot = (p, name) => shots && p.screenshot({ path: join(shots, name + ".png") });
const a = await open("android", { width: 412, height: 915 });

await test("sign up, wrong code, right code, signed in with warnings off", async () => {
  await a.getByText("Basic protection").waitFor(); await shot(a, "1-home-basic"); await a.locator(".acc-card button").click();
  await a.getByRole("button", { name: "Create an account" }).click(); await a.fill("#va-email", "Owner@Example.com"); await a.fill("#va-new", pass); await shot(a, "2-create");
  await a.getByRole("button", { name: "Create my account" }).click(); assert.equal(s.users.size, 0); // the box is not ticked
  await a.check("#va-agree"); await a.getByRole("button", { name: "Create my account" }).click();
  await a.fill("#va-code", "000000"); await a.getByRole("button", { name: "Confirm" }).click(); await a.getByText("wrong or too old").waitFor();
  await a.fill("#va-code", s.codes.at(-1)); await shot(a, "3-code"); await a.getByRole("button", { name: "Confirm" }).click();
  await a.getByText("One step left").waitFor(); assert.equal(s.mails.length, 0);
});
await test("warnings on, with a first email", async () => { await a.locator("[data-acc=on]").click(); await a.getByText("Full protection is on").waitFor(); assert.match((await mails(1)).text, /SM-S938W/); await shot(a, "4-on"); });
await test("a protected action and a failed proof each send an email; repeats do not", async () => {
  await a.locator("[data-go=home]").click(); await a.getByText("Full protection", { exact: true }).waitFor(); await shot(a, "5-home-full");
  await a.locator("[data-do=bg]").click(); assert.match((await mails(2)).subject, /turned off or reduced/);
  await a.evaluate(() => { window.ownerAnswer = { ok: false }; }); await a.locator("[data-do=bg]").evaluate((e) => { e.checked = false; e.dispatchEvent(new Event("change", { bubbles: true })); }); assert.match((await mails(3)).subject, /could not prove/);
  await a.locator("[data-do=bg]").evaluate((e) => { e.checked = false; e.dispatchEvent(new Event("change", { bubbles: true })); }); await a.waitForTimeout(300); assert.equal(s.mails.length, 3);
});
await test("offline: the warning waits, survives a restart, and leaves with its real time", async () => {
  offline = true; await a.evaluate(() => VFAccount.warn("trusted", "Free Game")); await a.reload(); await a.waitForTimeout(200); assert.equal(s.mails.length, 3);
  offline = false; await a.evaluate(() => dispatchEvent(new Event("online"))); assert.match((await mails(4)).text, /Free Game/);
});
await test("server paused: said plainly, the warning waits, and all comes back by itself", async () => {
  const k = s.mails.length; paused = true; await a.reload(); await a.getByText("server is not answering").waitFor(); assert.ok(!(await a.evaluate(() => VFAccount.full()))); await shot(a, "5b-paused");
  await a.evaluate(() => VFAccount.warn("restored", "b.exe")); assert.equal(s.mails.length, k); await a.locator(".acc-card button").click(); await a.getByText("Email warnings are waiting").waitFor(); await a.locator("[data-go=home]").click();
  paused = false; await a.evaluate(() => dispatchEvent(new Event("online"))); await mails(k + 1); await a.getByText("Full protection", { exact: true }).waitFor(); s.mails.pop(); await s.sql("delete from vf_sent"); // the hourly limit is for the tests below
});
await test("an expired session renews itself, once, even with several requests at a time", async () => {
  await a.evaluate(() => { const x = JSON.parse(localStorage.getItem("vf:account")); x.until = 0; localStorage.setItem("vf:account", JSON.stringify(x)); }); await a.reload();
  await a.evaluate(() => Promise.all([VFAccount.warn("restored", "a.exe"), VFAccount.warn("quit")])); await mails(6); assert.ok(await a.evaluate(() => VFAccount.full()));
});
await test("wrong password cannot turn warnings off, and warns; the right one does, with a last email", async () => {
  await a.locator(".acc-card button").click(); await a.locator("[data-acc=on]").click(); await a.fill("#va-pass", "not the password"); await a.locator("form .pri").click(); await a.getByText("Wrong email or password").waitFor(); assert.match((await mails(7)).subject, /could not prove/); await shot(a, "6-off");
  await a.fill("#va-pass", pass); await a.locator("form .pri").click(); await a.getByText("One step left").waitFor(); assert.match((await mails(8)).subject, /were turned off/);
});
await test("forgotten password", async () => {
  await a.locator("[data-to=out]").click(); await a.fill("#va-pass", pass); await a.locator("form .pri").click(); await a.locator("[data-to=forgot]").click(); await a.fill("#va-email", "owner@example.com"); await a.getByRole("button", { name: "Send me a code" }).click();
  await a.fill("#va-code", s.codes.at(-1)); await a.fill("#va-new", pass + " two"); await a.getByRole("button", { name: "Change my password" }).click(); await a.getByText("One step left").waitFor();
});
const c = await open("pc", { width: 1180, height: 820 }, "fr-CA");
await test("computer, in French: sign in, then native/main.js reports a refused proof", async () => {
  await c.locator(".acc-card button").click(); await c.fill("#va-email", "owner@example.com"); await c.fill("#va-pass", pass + " two"); await shot(c, "7-pc-signin"); await c.locator("form .pri").click(); await c.locator("[data-acc=on]").click(); await c.getByText("La protection complète est active").waitFor(); const k = s.mails.length; await shot(c, "8-pc-on");
  await c.evaluate(() => fire("state", pcState)); assert.ok(await c.locator("#va-device").isVisible()); // a state update does not wipe the form
  await c.evaluate(() => fire("owner", { ok: false, why: "ownOff" })); assert.match((await mails(k + 1)).subject, /sans pouvoir prouver/); if (shots) { const m = await c.context().newPage(); await m.setViewportSize({ width: 620, height: 420 }); await m.setContent(s.mails.at(-1).html); await shot(m, "9-email"); }
});
await test("a session ended elsewhere is said plainly, then the account can be deleted", async () => {
  s.revoke(); await c.evaluate(() => VFAccount.warn("quit")); await c.getByText("Cet appareil a été déconnecté").waitFor();
  await c.fill("#va-email", "owner@example.com"); await c.fill("#va-pass", pass + " two"); await c.locator("form .pri").click(); await c.locator("[data-to=delete]").click(); await c.fill("#va-pass", pass + " two"); await c.locator("form .pri").click(); await c.locator("[data-to=up]").waitFor(); assert.equal(s.users.size, 0); assert.equal(await c.evaluate(() => localStorage.getItem("vf:account")), null);
});
await test("privacy page names the person in charge; no script error", async () => { const p = await browser.newPage(); await p.goto(home + "privacy.html"); assert.match(await p.locator("#fr [data-officer]").innerText(), /Test Person, privacy@example.com/); assert.deepEqual(errors, []); });
console.log(`${n} tests passed`); await browser.close(); web.close(); process.exit(0);
