// A stand-in for the VirusFix account server, for tests: the real function and SQL, a pretend sign-in service.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { makeHandler } from "../server/function/handler.js";

export async function fakeServer() {
  const { PGlite } = await import(process.env.PGLITE || "@electric-sql/pglite"), db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users (id uuid primary key); grant usage on schema public to anon, authenticated, service_role;");
  const sql = readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8"); await db.exec(sql); await db.exec(sql); // twice: safe to run again
  const URL_ = "https://fake.supabase.co", users = new Map(), tokens = new Map(), refresh = new Map(), mails = [], codes = [];
  const s = { users, mails, codes, mailDown: false, sql: async (q, p) => (await db.query(q, p)).rows };
  const as = (role, f) => db.transaction(async (tx) => { await tx.exec("set local role " + role); return f(tx); });
  s.as = (role, q) => as(role, (tx) => tx.query(q));
  s.addUser = (email, password, o) => { const u = { id: randomUUID(), email, password, email_confirmed_at: o && o.confirmed ? new Date().toISOString() : null }; users.set(email, u); u.ready = db.query("insert into auth.users values ($1)", [u.id]); return u; };
  s.token = (u, o = {}) => { const amr = [{ method: o.method || "password", timestamp: Math.floor(Date.now() / 1000) - (o.age || 0) }], k = `h.${Buffer.from(JSON.stringify({ sub: u.id, amr })).toString("base64url")}.${randomUUID()}`; tokens.set(k, u.email); return k; };
  s.session = (u, o) => { const access_token = s.token(u, o), refresh_token = randomUUID(); refresh.set(refresh_token, u.email); return { access_token, refresh_token, expires_in: s.life || 3600, user: { id: u.id, email: u.email } }; };
  s.revoke = () => { tokens.clear(); refresh.clear(); };
  const J = (status, b) => new Response(b === null ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  /** What the function sees behind it: the sign-in service and the database. */
  const inner = async (url, o = {}) => {
    const p = url.slice(URL_.length), H = o.headers || {};
    if (p === "/auth/v1/user") { const u = users.get(tokens.get(String(H.authorization).slice(7))); return u ? J(200, { id: u.id, email: u.email, email_confirmed_at: u.email_confirmed_at }) : J(401, {}); }
    if (H.apikey !== "sb_secret_test") return J(401, {});
    let m; if ((m = /^\/auth\/v1\/admin\/users\/(.+)$/.exec(p))) { await db.query("delete from auth.users where id=$1", [m[1]]); for (const [k, u] of users) if (u.id === m[1]) users.delete(k); return J(200, {}); }
    const b = o.body ? JSON.parse(o.body) : null;
    try {
      return await as("service_role", async (tx) => {
        if (p === "/rest/v1/rpc/vf_take") { const r = await tx.query("select public.vf_take($1,$2,$3,$4,$5) as n", [b.p_user, b.p_kind, b.p_hour, b.p_day, b.p_all_day]); return J(200, r.rows[0].n); }
        if ((m = /^\/rest\/v1\/vf_alerts\?user_id=eq\.(.+)&select=enabled$/.exec(p))) return J(200, (await tx.query("select enabled from vf_alerts where user_id=$1", [m[1]])).rows);
        if (p === "/rest/v1/vf_alerts?on_conflict=user_id") { await tx.query("insert into vf_alerts values ($1,$2,$3) on conflict (user_id) do update set enabled=excluded.enabled, updated_at=excluded.updated_at", [b.user_id, b.enabled, b.updated_at]); return new Response(null, { status: 201 }); }
        if ((m = /^\/rest\/v1\/vf_sent\?id=eq\.(\d+)$/.exec(p))) { await tx.query("delete from vf_sent where id=$1", [m[1]]); return new Response(null, { status: 204 }); }
        return J(404, {});
      });
    } catch (e) { console.error(e.message); return J(500, {}); }
  };
  s.handler = makeHandler({ url: URL_, key: "sb_secret_test", fetch: inner, sendMail: async (m) => { if (s.mailDown) throw Object.assign(new Error("down"), { code: "EDOWN" }); mails.push(m); } });
  /** What the app sees: used by the browser test. */
  s.front = async (req) => {
    const u = new URL(req.url), p = u.pathname; if (req.method === "OPTIONS") return J(200, {});
    if (p === "/functions/v1/account") return s.handler(req);
    const b = JSON.parse((await req.text()) || "{}"), who = users.get(b.email), code = () => { const c = String(Math.floor(100000 + Math.random() * 900000)); codes.push(c); return c; };
    if (p === "/auth/v1/signup") { if (String(b.password).length < 12) return J(422, { error_code: "weak_password" }); if (!who) s.addUser(b.email, b.password).code = code(); return J(200, {}); }
    if (p === "/auth/v1/resend" || p === "/auth/v1/recover") { if (who) who.code = code(); return J(200, {}); }
    if (p === "/auth/v1/verify") { if (!who || !who.code || who.code !== b.token) return J(403, { error_code: "otp_expired" }); who.code = null; who.email_confirmed_at = new Date().toISOString(); return J(200, s.session(who, { method: "otp" })); }
    if (p === "/auth/v1/token" && u.searchParams.get("grant_type") === "password") { if (!who || who.password !== b.password) return J(400, { error_code: "invalid_credentials" }); if (!who.email_confirmed_at) return J(400, { error_code: "email_not_confirmed" }); return J(200, s.session(who)); }
    if (p === "/auth/v1/token") { const e = refresh.get(b.refresh_token); refresh.delete(b.refresh_token); return e && users.has(e) ? J(200, s.session(users.get(e), { age: 9999 })) : J(400, { error_code: "refresh_token_not_found" }); }
    const me = users.get(tokens.get((req.headers.get("authorization") || "").slice(7))); if (!me) return J(401, {});
    if (p === "/auth/v1/user" && req.method === "PUT") { me.password = b.password; return J(200, {}); }
    if (p === "/auth/v1/logout") { tokens.delete(req.headers.get("authorization").slice(7)); return J(200, {}); }
    return J(404, {});
  };
  return s;
}
