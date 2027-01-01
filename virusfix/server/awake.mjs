// Is the VirusFix account server awake? Reads one fixed row with the public key from account-config.js: no secret, nobody's data.
// Run several times a day by .github/workflows/virusfix-awake.yml.   --sign-in-only: before vf_awake exists on the server
import { readFile } from "node:fs/promises";
const C = new Function("window", (await readFile(new URL("../account-config.js", import.meta.url), "utf8")) + ";return window.VF_ACCOUNT")({});
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000)), first = Number(process.env.VF_WAIT ?? 15);
async function read(path) {
  for (let i = 0; ; i++) {
    let status = 0, text = "", error = "";
    try { const r = await fetch(C.url + path, { headers: { apikey: C.key }, signal: AbortSignal.timeout(20000) }); status = r.status; text = await r.text(); } catch (e) { error = (e.cause && e.cause.code) || e.name; }
    if (status === 540) throw new Error("The server is PAUSED. Open the project virusfix at supabase.com/dashboard and press Resume project.");
    if ((status && status < 500 && status !== 429) || i === 3) return { status, text, error };
    await wait(first * 2 ** i);
  }
}
const say = (r) => (r.status ? "HTTP " + r.status + " " + r.text.slice(0, 200) : "no answer, " + r.error);
try {
  const a = await read("/auth/v1/settings"); if (a.status !== 200) throw new Error("The sign-in does not answer: " + say(a)); console.log("Sign-in answers.");
  if (!process.argv.includes("--sign-in-only")) for (let i = 0; i < 3; i++) { const d = await read("/rest/v1/vf_awake?select=id"); if (d.status !== 200 || d.text.trim() !== '[{"id":1}]') throw new Error("The database does not answer as expected: " + say(d)); console.log("Database answers."); }
} catch (e) { console.log("::error::" + e.message); process.exitCode = 1; }
