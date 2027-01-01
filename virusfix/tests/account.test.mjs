// The account server, with the real function and the real SQL on a small Postgres (PGlite); only the sign-in service
// and the mail service are stand-ins.   npm i --no-save @electric-sql/pglite && node virusfix/tests/account.test.mjs
import assert from "node:assert/strict";
import { fakeServer } from "./account-server.mjs";
const s = await fakeServer(); let n = 0;
const test = async (name, f) => { await f(); n++; console.log("ok    " + name); };
const call = async (token, body, method = "POST") => { const r = await s.handler(new Request("https://x/functions/v1/account", { method, headers: token ? { authorization: "Bearer " + token } : {}, body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined })); return { status: r.status, d: await r.json().catch(() => null) }; };
const user = (email, o) => s.addUser(email, "correct horse battery", { confirmed: true, ...o });

await test("refuses without a session, with a false one, and other methods", async () => {
  assert.equal((await call(null, { op: "status" })).status, 401); assert.equal((await call("nope", { op: "status" })).status, 401);
  assert.equal((await call("x", null, "GET")).status, 405); assert.equal((await s.handler(new Request("https://x", { method: "OPTIONS" }))).status, 204);
});
await test("an unconfirmed address gets nothing", async () => { const u = user("new@example.com", { confirmed: false }); assert.equal((await call(s.token(u), { op: "on" })).d.error, "confirm"); assert.equal(s.mails.length, 0); });
await test("off until switched on; switching on sends the first email", async () => {
  const u = user("a@example.com"), k = s.token(u); assert.deepEqual((await call(k, { op: "status" })).d, { ok: true, enabled: false });
  assert.equal((await call(k, { op: "warn", kind: "quit" })).d.enabled, false); assert.equal(s.mails.length, 0);
  assert.equal((await call(k, { op: "on", lang: "fr", device: "S25 Ultra" })).d.enabled, true);
  assert.equal(s.mails.length, 1); assert.equal(s.mails[0].to, "a@example.com"); assert.match(s.mails[0].subject, /activés/); assert.match(s.mails[0].text, /S25 Ultra/);
});
await test("a warning goes to the owner only, without links or markup from the device", async () => {
  s.mails.length = 0; const k = s.token(s.users.get("a@example.com"));
  const r = await call(k, { op: "warn", kind: "trusted", to: "victim@example.com", item: "<b>Win</b> https://evil.com/x\r\nBcc: z@z.com", device: "P\"c", zone: "America/Toronto", at: Date.parse("2026-12-25T16:00:00Z") });
  s.now = null; assert.equal(r.status, 200); const m = s.mails[0]; assert.equal(m.to, "a@example.com");
  assert.ok(!/https?:|evil\.com|<b>Win|z@z/.test(m.html + m.text + m.subject)); assert.ok(!/[\r\n]/.test(m.subject));
});
await test("only the known kinds, sizes and operations", async () => {
  const k = s.token(s.users.get("a@example.com")); assert.equal((await call(k, { op: "warn", kind: "constructor" })).status, 400); assert.equal((await call(k, { op: "warn", kind: "alerts_off" })).status, 400);
  assert.equal((await call(k, { op: "x" })).status, 400); assert.equal((await call(k, "{")).status, 400); assert.equal((await call(k, "null")).status, 400); assert.equal((await call(k, JSON.stringify({ op: "warn", item: "a".repeat(9000) }))).status, 413);
});
await test("ten warnings an hour, and still room for the email that says they were turned off", async () => {
  const u = user("b@example.com"), k = s.token(u); await call(k, { op: "on" }); let last;
  const all = await Promise.all(Array.from({ length: 14 }, () => call(k, { op: "warn", kind: "proof_failed" }))); last = all.filter((r) => r.status === 200).length; assert.equal(last, 9); assert.equal(all.filter((r) => r.status === 429).length, 5);
  s.mails.length = 0; assert.equal((await call(k, { op: "off" })).status, 200); assert.match(s.mails[0].subject, /turned off/); assert.equal((await call(k, { op: "status" })).d.enabled, false);
});
await test("a failed email is not counted, and the warnings do not claim to be on", async () => {
  const u = user("c@example.com"), k = s.token(u); s.mailDown = true; assert.equal((await call(k, { op: "on" })).status, 502); s.mailDown = false;
  assert.equal((await call(k, { op: "status" })).d.enabled, false); assert.equal((await s.sql("select count(*)::int as n from vf_sent where user_id=$1", [u.id]))[0].n, 0);
});
await test("turning off, signing out and deleting need a password typed just now", async () => {
  const u = user("d@example.com"); await call(s.token(u), { op: "on" }); s.mails.length = 0;
  for (const op of ["off", "signout", "delete"]) { assert.equal((await call(s.token(u, { method: "password", age: 3600 }), { op })).d.error, "password"); assert.equal((await call(s.token(u, { method: "otp", age: 0 }), { op })).d.error, "password"); }
  assert.equal(s.mails.length, 0); assert.equal((await call(s.token(u), { op: "signout", device: "Surface" })).d.enabled, true); assert.match(s.mails[0].text, /Surface/);
});
await test("deleting erases the person and everything about them", async () => {
  const u = s.users.get("d@example.com"); assert.equal((await call(s.token(u), { op: "delete" })).status, 200); assert.ok(!s.users.has("d@example.com")); assert.match(s.mails.at(-1).subject, /deleted/);
  for (const q of ["vf_alerts", "vf_sent"]) assert.equal((await s.sql(`select count(*)::int as n from ${q} where user_id=$1`, [u.id]))[0].n, 0);
});
await test("a signed-in person's own key cannot read or write the tables", async () => {
  for (const role of ["anon", "authenticated"]) for (const q of ["select * from vf_alerts", "insert into vf_sent (user_id, kind) values (gen_random_uuid(), 'x')", "select vf_take(gen_random_uuid(), 'x', 1, 1, 1)"]) await assert.rejects(s.as(role, q), /permission denied/);
});
await test("the public key reads the one fixed row of vf_awake, and can change nothing there", async () => {
  assert.deepEqual((await s.as("anon", "select * from vf_awake")).rows, [{ id: 1 }]);
  for (const q of ["insert into vf_awake values (1)", "update vf_awake set id = 1", "delete from vf_awake"]) await assert.rejects(s.as("anon", q), /permission denied/);
});
console.log(`${n} tests passed`); process.exit(0);
