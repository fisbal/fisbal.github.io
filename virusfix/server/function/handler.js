// The "account" function of VirusFix OS: switches the email warnings, sends them, deletes the account.
// It writes only to the confirmed address of the person signed in, and only the fixed texts below, so a stolen session
// cannot be used to send someone else's words or to write to anyone else.

export const KINDS = {
  protection_off: ["Protection was turned off or reduced", "La protection a été coupée ou réduite"],
  restored: ["A locked-up threat was let back in", "Une menace enfermée a été remise en place"],
  trusted: ["An app flagged as dangerous was trusted", "Une appli signalée comme dangereuse a été acceptée"],
  quit: ["VirusFix was closed, so protection stopped", "VirusFix a été fermé, donc la protection s'est arrêtée"],
  proof_failed: ["Someone tried to weaken the protection and could not prove they are the owner", "Quelqu'un a essayé d'affaiblir la protection sans pouvoir prouver être le propriétaire"]
};
const OWN = {
  alerts_on: ["Email warnings are on", "Les avertissements par courriel sont activés"],
  alerts_off: ["Email warnings were turned off", "Les avertissements par courriel ont été désactivés"],
  signed_out: ["A device was signed out and will no longer send warnings", "Un appareil a été déconnecté et n'enverra plus d'avertissements"],
  deleted: ["Your VirusFix account was deleted", "Ton compte VirusFix a été supprimé"]
};
const LIMIT = { hour: 10, day: 30, all: 400, spare: 5 }, FRESH = 10 * 60, WEEK = 7 * 86400000;

/** A name for an email: no markup, no line break, and no dot, slash or @ that a mail program would turn into a link. */
export const clean = (s, n) => String(s == null ? "" : s).normalize("NFC").replace(/\./g, "·").replace(/[^\p{L}\p{N} ·_()&'+-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, n);
const zone = (p) => (/^[A-Za-z_]+(\/[A-Za-z_+-]+){0,2}$/.test(p.zone || "") ? p.zone : "");
const esc = (s) => s.replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

export function letter(kind, { lang, item, device, at, zone }) {
  const f = lang === "fr" ? 1 : 0, t = (en, fr) => (f ? fr : en), title = (KINDS[kind] || OWN[kind])[f];
  let when; const o = { dateStyle: "long", timeStyle: "short" };
  try { when = new Date(at).toLocaleString(f ? "fr-CA" : "en-CA", { ...o, timeZone: zone || "UTC" }); } catch { zone = ""; when = new Date(at).toLocaleString(f ? "fr-CA" : "en-CA", { ...o, timeZone: "UTC" }); }
  const rows = [device && [t("Device", "Appareil"), device], item && [t("App or file", "Appli ou fichier"), item], [t("When", "Quand"), `${when} (${zone || "UTC"})`]].filter(Boolean);
  const next = kind === "alerts_on" ? t("You will get an email like this one when someone weakens the protection on a device where you are signed in, or tries to.", "Tu recevras un courriel comme celui-ci quand quelqu'un affaiblit la protection d'un appareil où tu es connecté, ou essaie de le faire.")
    : kind === "deleted" ? t("Your address, password and settings were erased. If it was not you, change the password of your email account.", "Ton adresse, ton mot de passe et tes réglages ont été effacés. Si ce n'était pas toi, change le mot de passe de ton compte courriel.")
      : t("If it was you, there is nothing to do. If not, take the device back, open VirusFix, and change the device's PIN and your VirusFix password.", "Si c'était toi, il n'y a rien à faire. Sinon, reprends l'appareil, ouvre VirusFix, puis change le NIP de l'appareil et ton mot de passe VirusFix.");
  const foot = t("VirusFix never asks for your password by email, and this message has no link to click.", "VirusFix ne demande jamais ton mot de passe par courriel, et ce message n'a aucun lien à cliquer."), by = t("VirusFix OS, by MartinB OS", "VirusFix OS, par MartinB OS");
  return {
    subject: `VirusFix OS: ${title}`,
    text: [title, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", next, "", foot, by].join("\n"),
    html: `<!doctype html><html lang="${f ? "fr" : "en"}"><body style="margin:0;padding:24px;background:#f4f1ea;color:#1b1812;font:16px/1.5 Segoe UI,Roboto,Arial,sans-serif"><div style="max-width:520px;margin:auto;background:#fff;border-top:4px solid #c99a45;padding:24px"><h1 style="font:600 21px/1.3 Georgia,serif;margin:0 0 14px">${esc(title)}</h1>${rows.map(([k, v]) => `<p style="margin:0 0 4px"><b>${k}:</b> ${esc(v)}</p>`).join("")}<p style="margin:16px 0">${next}</p><p style="margin:0;color:#6b6455;font-size:14px">${foot}<br>${by}</p></div></body></html>`
  };
}

const HEAD = { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type", "access-control-allow-methods": "POST, OPTIONS", "cache-control": "no-store" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: HEAD });

/** When this session last typed the password, in seconds. The token was already verified by the sign-in service. */
function passwordAt(token) {
  try { const p = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return Math.max(0, ...(p.amr || []).filter((a) => a && a.method === "password").map((a) => Number(a.timestamp) || 0)); } catch { return 0; }
}

/** deps: url, key (secret key), fetch, sendMail({to, subject, text, html}), now() */
export function makeHandler({ url, key, fetch, sendMail, now = Date.now }) {
  // A new secret key goes in "apikey" alone; an old one (a JWT) goes in both.
  const admin = { apikey: key, "content-type": "application/json", ...(key.startsWith("eyJ") ? { authorization: "Bearer " + key } : {}) };
  const db = async (path, method, body, prefer) => {
    const r = await fetch(url + "/rest/v1/" + path, { method, headers: { ...admin, ...(prefer ? { prefer } : {}) }, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error("db " + r.status); const x = await r.text(); return x ? JSON.parse(x) : null;
  };
  return async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HEAD });
    if (req.method !== "POST") return reply(405, { error: "method" });
    const token = (/^Bearer (.+)$/i.exec(req.headers.get("authorization") || "") || [])[1];
    if (!token) return reply(401, { error: "signin" });
    let p; try { const raw = await req.text(); if (raw.length > 4000) return reply(413, { error: "size" }); p = JSON.parse(raw); } catch { return reply(400, { error: "json" }); }
    if (!p || typeof p !== "object") return reply(400, { error: "json" });
    try {
      const r = await fetch(url + "/auth/v1/user", { headers: { apikey: key, authorization: "Bearer " + token } });
      if (r.status >= 500 || r.status === 429) return reply(503, { error: "later" });
      if (!r.ok) return reply(401, { error: "signin" });
      const user = await r.json();
      if (!user.id || !user.email || !user.email_confirmed_at) return reply(403, { error: "confirm" });
      const row = async () => ((await db(`vf_alerts?user_id=eq.${user.id}&select=enabled`, "GET")) || [])[0] || { enabled: false };
      const set = (enabled) => db("vf_alerts?on_conflict=user_id", "POST", { user_id: user.id, enabled, updated_at: new Date(now()).toISOString() }, "resolution=merge-duplicates,return=minimal");
      const fresh = () => now() / 1000 - passwordAt(token) < FRESH;
      // "ok", "limit" or "mail". What concerns the account itself keeps a few places the ordinary warnings cannot use up.
      const mail = async (kind) => {
        const x = KINDS[kind] ? 0 : LIMIT.spare, id = await db("rpc/vf_take", "POST", { p_user: user.id, p_kind: kind, p_hour: LIMIT.hour + x, p_day: LIMIT.day + x, p_all_day: LIMIT.all + x * 10 });
        if (id == null) return "limit";
        const t = Number(p.at), at = t > now() - WEEK && t < now() + 300000 ? t : now();
        try { await sendMail({ to: user.email, ...letter(kind, { lang: p.lang, item: clean(p.item, 60), device: clean(p.device, 40), at, zone: zone(p) }) }); return "ok"; }
        catch (e) { console.error("mail:", (e && e.code) || "error"); await db("vf_sent?id=eq." + Number(id), "DELETE").catch(() => {}); return "mail"; }
      };
      const answer = (m, body) => (m === "ok" ? reply(200, { ok: true, ...body }) : reply(m === "limit" ? 429 : 502, { error: m }));

      if (p.op === "status") return reply(200, { ok: true, enabled: (await row()).enabled });
      if (p.op === "on") { const m = await mail("alerts_on"); if (m === "ok") await set(true); return answer(m, { enabled: true }); } // on only once an email really left
      if (p.op === "warn") {
        if (!Object.prototype.hasOwnProperty.call(KINDS, p.kind)) return reply(400, { error: "kind" });
        if (!(await row()).enabled) return reply(200, { ok: true, enabled: false });
        return answer(await mail(p.kind), { enabled: true });
      }
      // What would silence the warnings needs the password, typed in the last ten minutes.
      if (["off", "signout", "delete"].includes(p.op)) {
        if (!fresh()) return reply(403, { error: "password" });
        const on = (await row()).enabled;
        if (p.op === "delete") {
          const d = await fetch(url + "/auth/v1/admin/users/" + user.id, { method: "DELETE", headers: admin, body: "{}" }); if (!d.ok) throw new Error("delete " + d.status);
          await sendMail({ to: user.email, ...letter("deleted", { lang: p.lang, at: now(), zone: zone(p) }) }).catch(() => {}); // it happened, whether or not the email leaves
        } else if (on) await mail(p.op === "off" ? "alerts_off" : "signed_out");
        if (p.op === "off") await set(false);
        return reply(200, { ok: true, enabled: p.op === "signout" ? on : false });
      }
      return reply(400, { error: "op" });
    } catch (e) { console.error("account:", (e && e.message) || "error"); return reply(503, { error: "later" }); }
  };
}
