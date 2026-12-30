// A link opens the app (link-test.yml): Table Games OS on an emulated phone, and a table hosted by a Chrome on this computer.
// REAL=1: the published app with the published website, as on a real phone. Android must then trust the link by itself.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';

const PKG = process.env.PKG, REAL = process.env.REAL === '1', CHROME = 'com.android.chrome';
const SITE = 'https://fisbal.github.io/TableGamesOS/', PLAY = SITE + 'play/?t=';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 }).replace(/\r/g, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => (console.log(s), fs.appendFileSync('link-result.txt', s + '\n'));
let shots = 0;
const photo = (n) => fs.writeFileSync(`link-${++shots}-${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));
async function until(what, fn, s = 60) {
  const end = Date.now() + s * 1000;
  let last;
  while (Date.now() < end) {
    try {
      if ((last = await fn())) return last;
    } catch (e) {
      last = e.message;
    }
    await wait(700);
  }
  throw new Error(`${what}: not after ${s} s (${last})`);
}
/** runs code in the page of a debugging port */
async function run(port, find, code) {
  const p = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page' && find(x.url));
  if (!p) throw new Error('no such page');
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  try {
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('no line')))));
    return await new Promise((ok, no) => {
      setTimeout(() => no(new Error('no answer')), 15000).unref();
      ws.onmessage = (e) => { const r = JSON.parse(e.data).result; r?.exceptionDetails ? no(new Error(r.exceptionDetails.exception?.description)) : ok(r?.result?.value); };
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true, awaitPromise: true } }));
    });
  } finally {
    ws.close();
  }
}
const type = (id, v) => `{const i=document.querySelector('[data-testid=${id}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'${v}');i.dispatchEvent(new Event('input',{bubbles:true}));true}`;
const click = (id) => `document.querySelector('[data-testid=${id}]').click(),true`;
const has = (id) => `!!document.querySelector('[data-testid=${id}]')`;
const host = (code) => run(9555, (u) => u.startsWith(SITE), code);
// only a trial copy lets a computer look into its page; the published app is seen from the host's side
const app = (code) => {
  adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + adb('shell', 'pidof', PKG).trim().split(' ')[0]);
  return run(9222, (u) => u.includes('/www/'), code);
};
const front = () => adb('shell', 'dumpsys', 'activity', 'activities').match(/(topResumedActivity|mResumedActivity).*/)?.[0] ?? '';
const inFront = () => front().includes(PKG + '/');
const home = async () => (adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'), wait(1500));
/** a link tapped in another app, such as a message. `to` = only this app */
const tapLink = (url, ...to) => adb('shell', `am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '${url}' ${to.join(' ')}`);
const answers = (url) => adb('shell', `cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d '${url}'`).includes(PKG + '/');

const kids = [];
try {
  await until('the emulator listens', () => (adb('root'), true));
  await wait(3000);
  adb('wait-for-device');
  // On a fresh emulated phone Google's own services renew themselves in the middle of the test, and Android then ends every app that used one of
  // them (exit reason "DEPENDENCY DIED"). The trial copy does not need them; the published app does, for Android's own check of the link.
  if (!REAL) adb('shell', 'pm', 'disable-user', '--user', '0', 'com.google.android.gms');
  // half as many dots: a whole table at full size can stop the emulator itself (its software graphics)
  adb('shell', 'wm', 'size', '540x1200');
  adb('shell', 'wm', 'density', '210');
  await wait(2000);
  adb('install', '-r', 'app.apk');

  // the filter: this address, and no other of the website
  if (!answers(PLAY + 'ABCDE')) throw new Error('the app does not answer to its link');
  for (const other of [SITE, SITE + 'remote/', 'https://fisbal.github.io/', 'https://example.com/TableGamesOS/play/?t=ABCDE'])
    if (answers(other)) throw new Error('the app answers to ' + other);
  say('Only the link of a table belongs to the app');

  kids.push(spawn('google-chrome', ['--headless=new', '--no-sandbox', '--remote-debugging-port=9555', '--user-data-dir=/tmp/link-host', SITE]));
  await until('the host', () => host(has('name')), 60);
  await host(type('name', 'Martin'));
  await host(click('create-finalo'));
  const code = await until('the code', () => host(`(document.querySelector('[data-testid=room-code]')?.innerText??'').replace(/\\W/g,'')`), 60);
  const seated = () => host(`[...document.querySelectorAll('.seat:not(.seat-empty)')].map(e=>e.innerText).join('|')`);
  say('Table ' + code);

  if (REAL) {
    // nobody chooses anything on this phone: Android asks the website itself
    const state = await until('Android trusts the link', () => {
      const s = adb('shell', 'pm', 'get-app-links', PKG).match(/fisbal\.github\.io: (\S+)/)?.[1];
      if (s !== 'verified') adb('shell', 'pm', 'verify-app-links', '--re-verify', PKG), execFileSync('sleep', ['8']);
      return s === 'verified' && s;
    }, 180);
    say('Android and the website: ' + state);
    tapLink(PLAY + code);
    await until('the app in front', inFront, 60);
    await wait(15000);
    photo('real-opened');
    say('A tapped link opens the app, with nothing to choose');
  } else {
    // first time: no name yet
    tapLink(PLAY + code, PKG);
    await until('the app with the code', async () => (await app(`document.querySelector('[data-testid=code]')?.value`)) === code, 120);
    photo('first-time');
    await app(type('name', 'Aline'));
    await app(click('join'));
    await until('Aline at the table', async () => (await seated()).includes('Aline'), 90);
    await until('the table on her phone', () => app(has('seats')), 60);
    await wait(1500);
    photo('seated');
    say('First time: the code is filled in, a name, and Aline sits down');

    // Android gives the link to the app (what the website and assetlinks.json do for the published app)
    adb('shell', 'pm', 'set-app-links', '--package', PKG, '2', 'fisbal.github.io');
    await home();
    tapLink(PLAY + code);
    await until('the app in front', inFront, 30);
    await wait(1500);
    if (!(await app(has('seats'))) || (await app(has('move-go')))) throw new Error('the link of the same table disturbed it');
    say('The link of the table where she sits: the app comes back as it was');

    await home();
    tapLink(PLAY + 'ZZZZZ');
    await until('the question', () => app(has('move-go')), 30);
    photo('another-table');
    await app(click('move-stay'));
    if (!(await app(has('seats')))) throw new Error('staying lost the table');
    say('The link of another table: the app asks first');

    adb('shell', 'am', 'force-stop', PKG);
    await wait(3000);
    tapLink(PLAY + code);
    await until('seated at once', () => app(has('seats')), 90);
    say('Closed app: one tap and she sits at the table');

    // away and back within a moment, again and again: this once ended the whole app (KeepAliveService.java)
    const pid = adb('shell', 'pidof', PKG).trim();
    for (let i = 0; i < 12; i++) adb('shell', `am start -n ${PKG}/com.martinb.shell.MainActivity >/dev/null; input keyevent KEYCODE_HOME; am start -n ${PKG}/com.martinb.shell.MainActivity >/dev/null`), tapLink(PLAY + code, PKG);
    await wait(12000); // Android gives a service ten seconds to show itself
    if (adb('shell', 'pidof', PKG).trim() !== pid) throw new Error('the app ended when she left and came back quickly');
    if (/KeepAliveService/.test(adb('shell', 'dumpsys', 'activity', 'services', PKG))) throw new Error('the notification of the table stays while the app is in front');
    say('Away and back twelve times, quickly: the app is still there');

    // a stranger's links change nothing
    for (const bad of [SITE + 'play/?t=%3Cb%3E', SITE + 'play/', SITE + 'play/?t=ABCDEFGHIJ']) {
      tapLink(bad, PKG);
      await wait(1200);
      if (!(await app(has('seats'))) || (await app(has('move-go')))) throw new Error('moved by ' + bad);
    }
    say('Links with something else than a code change nothing');
  }

  // the button of the page, in the real Chrome: our app by its package, and back to the page when it is not there
  const button = (pkg) => `intent://fisbal.github.io/TableGamesOS/play/?t=${code}#Intent;scheme=https;action=android.intent.action.VIEW;package=${pkg};S.browser_fallback_url=${encodeURIComponent('http://127.0.0.1:8123/back')};end`;
  let back = 0; // the page's own server sees Chrome come back: more certain than asking a tab that has just changed
  http.createServer((q, r) => {
    if (q.url === '/back') back++;
    r.writeHead(200, { 'content-type': 'text/html' });
    const pkg = q.url === '/yes' ? PKG : 'com.martinb.notthere';
    r.end(q.url === '/back' ? '<title>back</title><h1>back' : `<title>${q.url}</title><meta name=viewport content="width=device-width"><a href="${button(pkg)}" style="position:fixed;inset:0;background:#246;color:#fff;font:40px sans-serif">open the app`);
  }).listen(8123, '127.0.0.1');
  adb('reverse', 'tcp:8123', 'tcp:8123');
  adb('shell', 'echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line');
  adb('shell', 'am', 'set-debug-app', '--persistent', CHROME);
  adb('shell', 'pm', 'grant', CHROME, 'android.permission.POST_NOTIFICATIONS');
  const [w, h] = adb('shell', 'wm', 'size').match(/(\d+)x(\d+)\s*$/).slice(1).map(Number);
  const inChrome = async (page) => {
    adb('shell', 'am', 'start', '-n', CHROME + '/com.google.android.apps.chrome.Main', '-a', 'android.intent.action.VIEW', '-d', 'http://127.0.0.1:8123' + page);
    adb('forward', 'tcp:9333', 'localabstract:chrome_devtools_remote');
    await until(page, async () => (await run(9333, (u) => u.endsWith(page), 'document.readyState')) === 'complete', 60);
    await wait(2500);
    adb('shell', 'input', 'tap', String(w >> 1), String(h >> 1));
  };
  await inChrome('/yes');
  await until('the app opened by the button', inFront, 30);
  if (back) throw new Error('Chrome went back to the page although the app is there');
  say('The button on the page opens the app');
  await inChrome('/no');
  await until('back on the page', async () => back > 0 && front().includes(CHROME), 30);
  await wait(1500);
  photo('no-app');
  say('Without the app, the browser stays on the page');
  say('LINK TEST PASSED');
} catch (e) {
  say('FAIL ' + e.message + ' · ' + (() => { try { return front(); } catch { return ''; } })());
  try {
    photo('fail');
    say('How the app ended before: ' + adb('shell', 'dumpsys', 'activity', 'exit-info', PKG).split('\n').filter((l) => /timestamp|reason|description/.test(l)).slice(0, 12).join(' ').slice(0, 1500));
    say(adb('logcat', '-b', 'crash', '-d').slice(-2500));
    fs.writeFileSync('link-log.txt', adb('logcat', '-d', '-t', '6000'));
    say(fs.readFileSync('link-log.txt', 'utf8').split('\n').filter((l) => /AndroidRuntime|DEBUG  |MBShell|martinb|has died|Killing/.test(l)).slice(-45).join('\n').slice(-6000));
  } catch {}
  process.exitCode = 1;
}
kids.forEach((k) => k.kill());
process.exit();
