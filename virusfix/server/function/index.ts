// Runs on Supabase (Deno). Everything that decides anything is in handler.js, tested by tests/account.test.mjs.
import nodemailer from "npm:nodemailer@10.6.7";
import { makeHandler } from "./handler.js";

const env = (k: string) => Deno.env.get(k) ?? "";
let key = env("SUPABASE_SERVICE_ROLE_KEY");
try { key = JSON.parse(env("SUPABASE_SECRET_KEYS")).default || key; } catch { /* an older project has only the first one */ }

// Port 465 (encrypted from the first byte): Supabase blocks 25 and 587.
const post = nodemailer.createTransport({ host: env("VF_SMTP_HOST"), port: 465, secure: true, auth: { user: env("VF_SMTP_USER"), pass: env("VF_SMTP_PASS") }, connectionTimeout: 10000, socketTimeout: 15000 });
const from = { name: "VirusFix OS", address: env("VF_SMTP_FROM") };

Deno.serve(makeHandler({ url: env("SUPABASE_URL"), key, fetch, sendMail: (m: Record<string, string>) => post.sendMail({ from, ...m }) }));
