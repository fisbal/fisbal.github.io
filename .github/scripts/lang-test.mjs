// The words around the page (update bar, gold bar buttons) speak the page's language, or the phone's when the page names none.
// Martin, 2026-12-31: phone and GPS OS in English, update bar in French. Runs on GPS OS's trial copy (update-test.yml, job "language").
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';

const PKG = process.env.PKG, ACT = `${PKG}/com.martinb.shell.MainActivity`;
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 }).replace(/\r/g, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => (console.log(s), fs.appendFileSync('lang-result.txt', s + '\n'));
const photo = (n) => fs.writeFileSync(`lang-${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));
async function until(what, fn, s = 60) {
  const end = Date.now() + s * 1000; let last;
  while (Date.now() < end) { try { if ((last = await fn())) return last; } catch (e) { last = e.message; } await wait(700); }
  throw new Error(`${what}: not after ${s} s (${last})`);
}
async function page() {
  return until('the app page', async () => {
    const pid = adb('shell', 'pidof', PKG).trim().split(' ')[0]; if (!pid) return;
    adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid);
    const p = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((x) => x.type === 'page' && x.url.includes('/www/')); if (!p) return;
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('no line')))));
    let n = 0; const open = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); open.get(m.id)?.(m); open.delete(m.id); };
    const run = (code) => new Promise((ok, no) => {
      const id = ++n, t = setTimeout(() => no(new Error('no answer')), 30000);
      open.set(id, (m) => { clearTimeout(t); const r = m.result; if (m.error || r.exceptionDetails) no(new Error(m.error?.message || r.exceptionDetails.exception?.description)); else ok(r.result.value); });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true } }));
    });
    return (await run(`document.readyState==='complete'&&!!window.gpsI18n`)) && { run };
  }, 180);
}
const screen = () => { adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml'); return adb('shell', 'cat', '/sdcard/ui.xml'); };
const WORDS = {
  en: ['Version test is ready', 'text="Update"', 'content-desc="Minimize"', 'content-desc="Full screen"', 'content-desc="Close"'],
  fr: ['Version test prête', 'text="Mettre à jour"', 'content-desc="Réduire"', 'content-desc="Plein écran"', 'content-desc="Fermer"'],
};
async function shows(lang, when) {
  const other = lang === 'en' ? 'fr' : 'en';
  await until(when, () => { const x = screen(); return WORDS[lang].every((w) => x.includes(w)) && !WORDS[other].some((w) => x.includes(w)); }, 60);
  photo(when.replace(/\W+/g, '-')); say(`ok: ${when}: ${lang}`);
}
const open = () => { adb('shell', 'am', 'force-stop', PKG); adb('shell', 'am', 'start', '-n', ACT, '--es', 'mbUpdateUrl', 'http://10.0.2.2:8000/update.json', '--ez', 'mbUpdateAsk', 'true'); };

const feed = spawn('python3', ['-m', 'http.server', '8000', '--directory', 'feed'], { stdio: 'ignore' });
let code = 0;
try {
  adb('install', '-r', 'app.apk');
  for (const x of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) try { adb('shell', 'pm', 'grant', PKG, 'android.permission.' + x); } catch {}
  await until('the network', () => adb('shell', `printf 'GET /update.json HTTP/1.0\\r\\n\\r\\n' | nc -w 3 10.0.2.2 8000`).includes('"build"'), 90);
  open(); let p = await page();
  await shows('en', 'phone English, app English');
  await p.run(`document.documentElement.lang='fr';0`);
  await shows('fr', 'the app changes to French');
  await p.run(`document.documentElement.lang='en';0`);
  await shows('en', 'the app changes back to English');
  await p.run(`gpsI18n.lang='en';0`); // chosen in the app, so it stays
  await wait(2000);
  adb('shell', 'cmd', 'locale', 'set-app-locales', PKG, '--user', '0', '--locales', 'fr-CA');
  open(); p = await page();
  await shows('en', 'phone French, app English');
  await p.run(`document.documentElement.removeAttribute('lang');0`);
  await shows('fr', 'phone French, app without a language');
} catch (e) { say('FAIL: ' + e.message); try { photo('fail'); say((screen().match(/(text|content-desc)="[^"]+"/g) || []).slice(0, 25).join(' ')); } catch {} code = 1; }
feed.kill();
process.exit(code);
