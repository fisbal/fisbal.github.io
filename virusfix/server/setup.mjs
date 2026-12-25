// Creates or updates the VirusFix account server at Supabase. Run by .github/workflows/virusfix-server.yml, started by
// hand. It needs four repository secrets (see README.md here) and prints none of them. Safe to run again.
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const E = process.env, API = "https://api.supabase.com/v1", NAME = "virusfix", REGION = "ca-central-1";
const need = (k) => { const v = (E[k] || "").trim(); if (!v) { console.error(`The repository secret ${k} is missing.`); process.exit(1); } return v; };
const TOKEN = need("SUPABASE_ACCESS_TOKEN"), HOST = (E.VF_SMTP_HOST || "").trim() || "smtp.gmail.com", USER = need("VF_SMTP_USER"), PASS = need("VF_SMTP_PASS").replace(HOST === "smtp.gmail.com" ? /\s/g : /$^/, ""), FROM = (E.VF_SMTP_FROM || "").trim() || USER;
const here = (f) => new URL(f, import.meta.url), wait = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function api(method, path, body) {
  const form = body instanceof FormData;
  const r = await fetch(API + path, { method, headers: { authorization: "Bearer " + TOKEN, ...(body && !form ? { "content-type": "application/json" } : {}) }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
  const x = await r.text();
  if (!r.ok) { let m = ""; try { m = JSON.parse(x).message || ""; } catch {} throw new Error(`${method} ${path.replace(/\/projects\/\w+/, "/projects/…")}: ${r.status} ${String(m).slice(0, 300)}`); }
  return x ? JSON.parse(x) : null;
}

const orgs = await api("GET", "/organizations");
if (orgs.length !== 1) throw new Error(`Expected one Supabase organization (its name does not matter), found ${orgs.length}. Give the token access to one organization only.`);
const org = orgs[0].slug || orgs[0].id;
let project = (await api("GET", `/organizations/${org}/projects`)).projects.find((p) => p.name === NAME && !p.is_branch);
if (!project) {
  // The database password is used by nobody: it can be reset in the Supabase dashboard if it is ever needed.
  project = await api("POST", "/projects", { name: NAME, organization_slug: org, db_pass: randomBytes(30).toString("base64url"), region_selection: { type: "specific", code: REGION } });
  console.log("Project created in Canada (Central).");
}
const ref = project.ref || project.id, at = `/projects/${ref}`;
if (project.region && project.region !== REGION) throw new Error(`The project "${NAME}" is in ${project.region}, not in Canada. Nothing was changed.`);
if (project.status === "INACTIVE") throw new Error("The project is paused. Press Restore in the Supabase dashboard, then run this again.");
for (let i = 0; (project = await api("GET", at)).status !== "ACTIVE_HEALTHY"; i++) { if (i > 40) throw new Error("The project did not become ready: " + project.status); await wait(10); }

await api("POST", at + "/database/query", { query: await readFile(here("schema.sql"), "utf8") });
console.log("Tables ready.");

// Codes, never links: nothing to click, so a fake "VirusFix" email has nothing to imitate.
const box = (en, fr, code) => `<div style="max-width:520px;margin:auto;font:16px/1.5 Segoe UI,Roboto,Arial,sans-serif;color:#1b1812;border-top:4px solid #c99a45;padding:24px"><p>${en}</p><p>${fr}</p>${code ? '<p style="font:700 30px/1.2 Consolas,monospace;letter-spacing:.2em">{{ .Token }}</p><p style="color:#6b6455;font-size:14px">Valid 15 minutes. If you did not ask for it, ignore this email. Never give this code to anyone.<br>Valide 15 minutes. Si tu n\'as rien demandé, ignore ce courriel. Ne donne jamais ce code à personne.</p>' : ""}<p style="color:#6b6455;font-size:14px">VirusFix OS, by / par MartinB OS</p></div>`;
await api("PATCH", at + "/config/auth", {
  site_url: "https://fisbal.github.io/virusfix/", external_email_enabled: true, disable_signup: false, mailer_autoconfirm: false,
  password_min_length: 12, mailer_otp_length: 6, mailer_otp_exp: 900, security_update_password_require_reauthentication: true,
  smtp_host: HOST, smtp_port: "465", smtp_user: USER, smtp_pass: PASS, smtp_admin_email: FROM, smtp_sender_name: "VirusFix OS", smtp_max_frequency: 60, rate_limit_email_sent: 30,
  mailer_subjects_confirmation: "VirusFix OS: your code / ton code", mailer_templates_confirmation_content: box("Type this code in VirusFix to confirm your address.", "Tape ce code dans VirusFix pour confirmer ton adresse.", true),
  mailer_subjects_recovery: "VirusFix OS: new password / nouveau mot de passe", mailer_templates_recovery_content: box("Type this code in VirusFix to choose a new password.", "Tape ce code dans VirusFix pour choisir un nouveau mot de passe.", true),
  mailer_notifications_password_changed_enabled: true, mailer_subjects_password_changed_notification: "VirusFix OS: password changed / mot de passe changé", mailer_templates_password_changed_notification_content: box("The password of your VirusFix account was just changed. If it was not you, choose a new one from the VirusFix sign-in screen.", "Le mot de passe de ton compte VirusFix vient d'être changé. Si ce n'était pas toi, choisis-en un nouveau depuis l'écran de connexion de VirusFix.")
});
console.log("Sign-in ready.");

await api("POST", at + "/secrets", [["VF_SMTP_HOST", HOST], ["VF_SMTP_USER", USER], ["VF_SMTP_PASS", PASS], ["VF_SMTP_FROM", FROM]].map(([name, value]) => ({ name, value })));
const form = new FormData();
form.append("metadata", JSON.stringify({ name: "account", entrypoint_path: "index.ts", verify_jwt: false })); // handler.js checks the person itself
for (const f of ["index.ts", "handler.js"]) form.append("file", new Blob([await readFile(here("function/" + f))]), f);
await api("POST", at + "/functions/deploy?slug=account", form);
console.log("Email warnings ready.");

const keys = await api("GET", at + "/api-keys"), pub = (keys.find((k) => k.type === "publishable") || keys.find((k) => k.name === "anon") || {}).api_key;
const probe = await fetch(`https://${ref}.supabase.co/functions/v1/account`, { method: "POST", headers: { apikey: pub, "content-type": "application/json" }, body: "{}" });
if (probe.status !== 401) throw new Error("The function does not answer as expected: " + probe.status);
console.log(`\nPublic values for virusfix/account-config.js (safe to show):\n  url: "https://${ref}.supabase.co"\n  key: "${pub}"`);
