/**
 * The real thing, in real browsers: several people, WebRTC between them, a real film with sound, and people who leave,
 * reload, crash and come back. Needs `playwright` and `peer` (npm), and ffmpeg for the test film.
 *   node tests/live.mjs            all parts side by side; screenshots in $SHOTS (default ./screens)
 *   PART=back node tests/live.mjs  one part: back | keeper | crash | remote | youtube | files | faces
 * YouTube itself is replaced by a stand-in with the same functions, so that the check does not depend on it.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { PeerServer } from 'peer';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = process.env.SHOTS || 'screens';
const FILM = path.resolve(OUT, 'film.webm');
fs.mkdirSync(OUT, { recursive: true });
if (!fs.existsSync(FILM))
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=400', '-f', 'lavfi', '-i', 'sine=f=330:d=400', '-c:v', 'libvpx', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', '8', '-g', '50', '-c:a', 'libopus', FILM]);

const PARTS = ['back', 'keeper', 'crash', 'remote', 'youtube', 'files', 'faces'];
const PART = process.env.PART;
if (!PART) {
  const runs = PARTS.map((part) => new Promise((done) => {
    const c = spawn(process.execPath, [import.meta.filename], { env: { ...process.env, PART: part } });
    let out = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (out += d));
    c.on('close', (code) => { console.log(`== ${part}\n${out}`); done(code); });
  }));
  process.exit((await Promise.all(runs)).some(Boolean) ? 1 : 0);
}
const PORT = 4180 + PARTS.indexOf(PART);
const PEER_PORT = 9000 + PARTS.indexOf(PART);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.webm': 'video/webm', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  const file = u.pathname === '/film.webm' ? FILM : path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
  if (!fs.existsSync(file)) return r.writeHead(404).end();
  const size = fs.statSync(file).size;
  const head = { 'content-type': TYPES[path.extname(file)] ?? 'text/plain', 'accept-ranges': 'bytes' };
  const m = q.headers.range?.match(/bytes=(\d+)-(\d*)/);
  const from = m ? Number(m[1]) : 0;
  const to = m?.[2] ? Number(m[2]) : size - 1;
  r.writeHead(m ? 206 : 200, { ...head, 'content-length': to - from + 1, ...(m && { 'content-range': `bytes ${from}-${to}/${size}` }) });
  fs.createReadStream(file, { start: from, end: to }).pipe(r);
});
await new Promise((ok) => server.listen(PORT, '127.0.0.1', ok));
await new Promise((ok) => PeerServer({ port: PEER_PORT, host: '127.0.0.1', path: '/stv' }, ok));
const URL_ = `http://127.0.0.1:${PORT}/`;

/** Same functions as YouTube's player, with its delays: the picture is a counter. */
const FAKE_YT = `(() => {
  class Player {
    constructor(el, o) {
      this.d = document.createElement('iframe'); el.replaceWith(this.d);
      this.o = o; this.st = -1; this.pos = o.playerVars.start || 0; this.at = performance.now(); this.r = 1; this.m = !!o.playerVars.mute; this.calls = [];
      window.fake = this;
      setTimeout(() => { o.events.onReady({ target: this }); this.playVideo(); }, 300);
    }
    now() { return this.st === 1 ? this.pos + (performance.now() - this.at) / 1000 * this.r : this.pos; }
    to(st, ms) { this.pos = this.now(); this.at = performance.now(); clearTimeout(this.k); if (!ms) { this.st = st; return; } this.st = 3; this.k = setTimeout(() => { this.at = performance.now(); this.st = st; }, ms); }
    playVideo() { if (this.st !== 1 && this.st !== 3) this.to(1, 120); }
    pauseVideo() { this.to(2); }
    seekTo(s) { const on = this.st === 1 || this.st === 3; this.calls.push('seek ' + s); this.pos = s; this.at = performance.now(); clearTimeout(this.k); if (on) { this.st = 3; this.k = setTimeout(() => { this.at = performance.now(); this.st = 1; }, 700); } }
    setPlaybackRate(r) { this.pos = this.now(); this.at = performance.now(); this.r = r; }
    getCurrentTime() { return this.now(); } getDuration() { return 1752; } getPlayerState() { return this.st; }
    getVideoData() { return { title: 'Stand-in film', isLive: false }; }
    mute() { this.m = true; } unMute() { this.m = false; } setVolume() {} destroy() { this.d.remove(); }
  }
  window.YT = { Player }; window.onYouTubeIframeAPIReady();
})();`;

const FAKE = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
let launch = { args: FAKE };
if (fs.existsSync('/opt/pw-browsers/chromium')) launch = { executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', ...FAKE] };
const browser = await chromium.launch(launch);
let failed = 0;
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) failed++; };
const errors = [];
process.on('uncaughtException', async (e) => { console.error(e.message, errors); process.exit(1); });

async function person(name, { size = [1280, 760], phone = false, watch = 0, locale = 'en-CA' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, isMobile: phone, hasTouch: phone, locale });
  await ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('http://127.0.0.1:')) return r.continue();
    if (u.includes('youtube.com/iframe_api')) return r.fulfill({ contentType: 'text/javascript', body: FAKE_YT });
    return r.abort();
  });
  // Another country, and a watch that is wrong: only the page's Date is changed.
  await ctx.addInitScript(([ms, port]) => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + ms;
    if (location.protocol === 'http:') localStorage.setItem('stv.peer', JSON.stringify({ host: '127.0.0.1', port, path: '/stv', secure: false }));
  }, [watch, PEER_PORT]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(25_000);
  if (process.env.DEBUG) page.on('console', (m) => console.log(name, m.text()));
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(URL_);
  return { name, ctx, page };
}
const join = async (p, code) => {
  await p.page.fill('#name', p.name);
  await p.page.fill('#code', code);
  await p.page.click('#join');
  await p.page.waitForSelector(`[data-person="${p.name}"]`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** What each person sees, as if photographed at the same instant. */
const look = (ps) => Promise.all(ps.map((p) => p.page.evaluate(() => {
  const v = document.querySelector('video');
  const wall = performance.timeOrigin + performance.now();
  if (window.fake && !v) return { line: window.fake.now() - wall / 1000, on: window.fake.st === 1, muted: window.fake.m, pos: window.fake.now() };
  return { line: v.currentTime - wall / 1000, on: !v.paused && v.readyState > 2, muted: v.muted, heard: v.webkitAudioDecodedByteCount, pos: v.currentTime };
})));
async function together(ps, what, max = 0.2) {
  const seen = [];
  for (let i = 0; i < 5; i++) { seen.push(await look(ps)); await wait(250); }
  // The middle of five looks: this machine plays every film at once and can hiccup.
  const spread = seen.map((l) => Math.max(...l.map((x) => x.line)) - Math.min(...l.map((x) => x.line))).sort((a, b) => a - b)[2];
  const last = seen.at(-1);
  ok(spread < max && last.every((x) => x.on), `${what}: ${ps.length} people within ${Math.round(spread * 1000)} ms, all playing (at ${last[0].pos.toFixed(1)} s)`);
  return last;
}
const shot = (p, n) => p.page.screenshot({ path: `${OUT}/${n}.png` });
const add = async (p, link) => {
  await p.page.click('#add');
  await p.page.fill('#link', link);
  await p.page.click('#addGo');
};


/** A film and photos from Martin's own computer. Zoe comes when Martin has left: she gets everything from the others. */
async function filesPart() {
  const awa = await person('Awa', { size: [390, 844], phone: true });
  const zoe = await person('Zoe');
  for (const p of [luke, awa]) await join(p, code);
  await martin.page.click('#add');
  await martin.page.setInputFiles('#pick', FILM);
  await martin.page.waitForSelector('#cover .load');
  await shot(martin, 'film-comes');
  await wait(16_000);
  const l = await together([martin, luke, awa], 'a film from Martin\'s computer');
  ok(l.every((x) => !x.muted && x.heard > 0), 'with sound');
  const pieces = (p) => p.page.evaluate(() => { const f = window.stv.files; const v = f.list[0]; return { got: f.f.get(v.src).got / v.size, sent: f.sent ?? 0, came: f.came ?? 0, links: [...f.links.values()].filter((x) => x.up).length }; });
  for (const p of [luke, awa]) await p.page.waitForFunction(() => { const f = window.stv.files; const v = f.list[0]; return f.f.get(v.src).got === v.size; }, null, { timeout: 30_000 });
  const s = await Promise.all([martin, luke, awa].map(pieces));
  console.log('  ' + JSON.stringify(s));
  ok(s[1].sent + s[2].sent > 0, `the guests passed on ${Math.round((s[1].sent + s[2].sent) / 1e6)} MB between them`);
  // Martin goes home. Zoe arrives afterwards and has only the others to get the film from.
  await martin.page.click('#leave');
  await martin.page.evaluate(() => window.stv.files.on.change()); // a last piece that lands after leaving
  await join(zoe, code);
  await zoe.page.waitForSelector('video');
  await wait(14_000);
  if (await zoe.page.locator('#tap').isVisible()) await zoe.page.click('#tap');
  await together([luke, awa, zoe], 'the owner left, Zoe came later: the film from the others');
  await luke.page.click('#tab-people');
  await wait(300);
  const pc = await luke.page.screenshot({ path: OUT + '/film.png' });
  await luke.page.click('#add');
  await luke.page.setInputFiles('#pick', [{ name: 'a.png', mimeType: 'image/png', buffer: pc }, { name: 'b.png', mimeType: 'image/png', buffer: pc }]);
  await luke.page.click('#tab-playlist');
  const b = (await luke.page.locator('.pick').nth(1).isEnabled()) ? luke : (await awa.page.click('#tab-playlist'), await awa.page.locator('.pick').nth(1).isEnabled()) ? awa : zoe;
  await b.page.click('#tab-playlist');
  await b.page.locator('.pick').nth(1).click();
  for (const p of [luke, awa, zoe]) await p.page.waitForFunction(() => document.querySelector('#player img')?.naturalWidth > 500 && document.querySelector('#cover').hidden);
  ok(true, 'everybody sees the photo');
  await shot(zoe, 'photo');
  await luke.page.click('#add');
  await luke.page.setInputFiles('#pick', { name: 'x.mkv', mimeType: 'video/x-matroska', buffer: Buffer.from('nonsense') });
  await luke.page.locator('dialog .err', { hasText: 'MP4' }).waitFor();
  ok(true, 'a file no browser can play is refused with the reason');
  await shot(luke, 'add');
  ok(!errors.length, 'no error in any page ' + errors.join(' | '));
  await browser.close();
  console.log(failed ? `${failed} FAILED` : 'ALL GOOD');
  process.exit(failed ? 1 : 0);
}

const martin = await person('Martin');
if (PART === 'back') await shot(martin, 'home');
await martin.page.fill('#name', 'Martin');
await martin.page.click('#create');
await martin.page.waitForSelector('[data-person=Martin]');
const code = (await martin.page.locator('#roomCode b').innerText()).trim();
ok(/^[A-Z2-9]{6}$/.test(code), 'the room has a code: ' + code);
if (PART === 'back') await shot(martin, 'empty');

const luke = await person('Luke', { watch: 7_200_000 + 3456 });
if (PART === 'files') await filesPart();
const awa = await person('Awa', { size: [390, 844], phone: true, watch: -3_600_000 - 789, locale: 'fr-CA' });
await join(luke, code);
await join(awa, code);
await add(martin, URL_ + 'film.webm');
await wait(9000);
let l = await together([martin, luke, awa], 'start, with watches hours apart');
ok(l.every((x) => !x.muted && x.heard > 0), 'everybody has sound');
ok(await luke.page.locator('#play').isDisabled(), 'a guest without the remote cannot stop the room');


if (PART === 'back') {
  await luke.page.click('#leave');
  await luke.page.waitForSelector('#again');
  await wait(9000);
  await luke.page.click('#again');
  await luke.page.waitForSelector('video');
  await wait(12_000);
  l = await together([martin, luke, awa], 'Luke is back');
  ok(!l[1].muted && l[1].heard > 0, 'Luke has picture and sound without doing anything more');

  await awa.page.reload();
  await awa.page.waitForSelector('video');
  await wait(13_000);
  l = await together([martin, luke, awa], 'Awa reloaded');
  const needTap = await awa.page.locator('#tap').isVisible();
  ok(needTap === l[2].muted, `picture at once${needTap ? ', and one button for the sound' : ' and sound'}`);
  if (needTap) {
    await shot(awa, 'phone-tap');
    await awa.page.click('#tap');
    await wait(6000);
    l = await together([martin, luke, awa], 'Awa tapped for sound');
    ok(!l[2].muted && l[2].heard > 0, 'Awa has sound');
  }
}

if (PART === 'keeper') {
  const before = await look([luke, awa]);
  await martin.ctx.storageState(); // Martin's device keeps its memory
  await martin.page.goto('about:blank');
  let stopped = false;
  for (let i = 0; i < 40; i++) { if ((await look([luke, awa])).some((x) => !x.on)) stopped = true; await wait(150); }
  ok(!stopped, 'the video never stopped for the others');
  await luke.page.waitForSelector('#net', { state: 'hidden' });
  await awa.page.waitForSelector('#net', { state: 'hidden' });
  l = await together([luke, awa], 'without Martin');
  ok(Math.abs(l[0].line - before[0].line) < 0.3, 'and it is the same line of time as before');
  await awa.page.click('#tab-chat');
  await awa.page.fill('#text', 'on continue 😂');
  await awa.page.click('#send');
  await luke.page.click('#tab-chat');
  await luke.page.getByText('on continue 😂').waitFor();
  ok(true, 'the chat goes on');
  const zoe = await person('Zoe');
  await join(zoe, code);
  ok(true, 'somebody new comes in with the same code');
  await martin.page.goto(URL_ + '?r=' + code);
  if (await martin.page.locator('#join').isVisible().catch(() => false)) await martin.page.click('#join');
  await martin.page.waitForSelector('video');
  await wait(13_000);
  if (await martin.page.locator('#tap').isVisible()) await martin.page.click('#tap');
  await wait(4000);
  await together([martin, luke, awa, zoe], 'Martin is back too');
}

if (PART === 'crash') {
  const cdp = await martin.ctx.newCDPSession(martin.page);
  cdp.send('Page.crash').catch(() => {});
  await wait(1000);
  await martin.page.close().catch(() => {});
  const t0 = Date.now();
  const survivors = [luke, awa];
  await awa.page.waitForFunction(() => document.querySelector('#net')?.hidden === false, null, { timeout: 15_000 });
  for (const p of survivors) await p.page.waitForFunction(() => document.querySelector('#net')?.hidden, null, { timeout: 60_000 });
  console.log(`  room found again after ${Math.round((Date.now() - t0) / 1000)} s`);
  await together(survivors, 'after the crash');
  await luke.page.click('#tab-chat');
  await awa.page.click('#tab-chat');
  await luke.page.fill('#text', 'still here');
  await luke.page.click('#send');
  await awa.page.getByText('still here').waitFor();
  ok(true, 'the chat works again');
}

if (PART === 'remote') {
  const trio = [martin, luke, awa];
  const boss = (await Promise.all(trio.map(async (p) => [p, await p.page.locator('#play').isEnabled()]))).filter((x) => x[1]).map((x) => x[0]);
  console.log('  can control:', boss.map((p) => p.name).join(', '));
  const b = boss[0];
  await b.page.click('#play');
  await wait(2500);
  let pos = (await look(trio)).map((x) => x.pos);
  ok(Math.max(...pos) - Math.min(...pos) < 0.4 && (await look(trio)).every((x) => !x.on), `pause: same picture (${pos.map((x) => x.toFixed(2))})`);
  await b.page.click('#play');
  await wait(5000);
  await together(trio, 'play again');
  await b.page.locator('#seek').evaluate((e) => { e.value = 700; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); });
  await wait(9000);
  l = await together(trio, 'jump');
  ok(l[0].pos > 280 && l[0].pos < 300, 'at the chosen place');
  const other = trio.find((p) => p !== b);
  const third = trio.find((p) => p !== b && p !== other);
  await b.page.click('#tab-people');
  await b.page.locator(`[data-person="${other.name}"] .msg`).click();
  await b.page.fill('#text', 'just for you');
  await b.page.click('#send');
  await other.page.click('#tab-people');
  await other.page.locator(`[data-person="${b.name}"] .msg`).click();
  await other.page.locator('.line', { hasText: 'just for you' }).waitFor();
  ok(!(await third.page.content()).includes('just for you'), 'the third person does not see the private message');
}

if (PART === 'youtube') {
  const b = martin;
  const more = [];
  for (const n of ['Ines', 'Omar', 'Lea', 'Kofi', 'Mei', 'Raul', 'Nora']) more.push(await person(n, { size: [900, 600] }));
  await Promise.all(more.map((p) => join(p, code)));
  await add(b, 'https://youtu.be/dQw4w9WgXcQ');
  await b.page.click('#tab-playlist');
  await b.page.locator('.pick').nth(1).click();
  await wait(16_000);
  const all = [martin, luke, awa, ...more];
  await together(all, 'YouTube', 0.25);
  const fits = (p) => p.page.evaluate(() => { const a = document.querySelector('#player iframe'); const r = a.getBoundingClientRect(); const f = document.querySelector('#frame').getBoundingClientRect(); return [a.clientWidth, Math.abs(r.width - f.width) + Math.abs(r.height - f.height) < 3]; });
  await luke.page.evaluate(() => window.stv.screen.light(true));
  await awa.page.evaluate(() => window.stv.screen.light(true));
  await wait(1000);
  const f = await Promise.all([luke, awa].map(fits));
  ok(f.every((x) => x[1]) && f[0][0] < 430, `weak line: light picture (${f.map((x) => x[0])} px wide), still filling the screen`);
  await b.page.click('#tab-people');
  await b.page.locator('[data-person=Luke]', { hasText: 'weak' }).waitFor();
  await b.page.click('#tab-playlist');
  await b.page.getByText('Stand-in film').first().waitFor();
  const extra = await person('Late');
  await extra.page.fill('#name', 'Late');
  await extra.page.fill('#code', code);
  await extra.page.click('#join');
  await extra.page.locator('#homeErr', { hasText: '10' }).waitFor();
  ok(true, 'the eleventh person is told that the room is full');
  await more[0].page.evaluate(() => { window.fake.seekTo(5); });
  await wait(8000);
  await together(all, 'somebody touched their player', 0.25);
  await b.page.click('#tab-people');
  await b.page.setViewportSize({ width: 1280, height: 760 });
  await shot(b, 'room');
  await awa.page.click('#tab-chat');
  await awa.page.click('#emoji');
  await shot(awa, 'phone');
  const wide = await awa.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(wide <= 0, 'nothing sticks out of the phone screen');

  await extra.page.fill('#code', 'ZZZZZZ');
  await extra.page.click('#join');
  await extra.page.locator('#homeErr', { hasText: 'No room' }).waitFor();
  ok(true, 'a wrong code says so');
}

if (PART === 'faces') {
  console.log('- full screen, jumps, microphone and camera');
  // As in the Android app: the page is refused the whole screen, and must fill its own window, sideways while upright.
  await awa.page.evaluate(() => (Element.prototype.requestFullscreen = () => Promise.reject(new Error('no'))));
  await awa.page.click('#fullscreen');
  await wait(600);
  const box = () => awa.page.evaluate(() => { const r = document.querySelector('#stage').getBoundingClientRect(); const v = document.querySelector('#frame').getBoundingClientRect(); return [r.x, r.y, r.width, r.height, v.width, v.height].map(Math.round); });
  let f = await box();
  ok(f[0] === 0 && f[1] === 0 && f[2] === 390 && f[3] === 844 && f[5] === 844, `the film fills the upright phone sideways (${f})`);
  await shot(awa, 'phone-full');
  await wait(4500);
  f = await box();
  ok(f[4] > 360, `the buttons go away by themselves (${f})`);
  await together([martin, luke, awa], 'in full screen');
  await awa.page.setViewportSize({ width: 844, height: 390 });
  f = await box();
  ok(f[2] === 844 && f[3] === 390, `phone turned (${f})`);
  await awa.page.touchscreen.tap(422, 380);
  await awa.page.waitForSelector('#controls');
  await wait(300);
  ok((await look([awa]))[0].on, 'the tap that brings the buttons back presses none of them');
  await awa.page.click('#fullscreen');
  await shot(awa, 'phone-side');
  await awa.page.setViewportSize({ width: 390, height: 844 });
  await luke.page.click('#fullscreen');
  await luke.page.waitForFunction(() => document.fullscreenElement?.id === 'stage');
  await luke.page.keyboard.press('Escape');
  await luke.page.evaluate(() => document.fullscreenElement && document.exitFullscreen());
  await luke.page.waitForFunction(() => !document.querySelector('#stage').classList.contains('full'));
  ok(true, 'real full screen on a computer, and out again');
  const at = (await look([martin]))[0].pos;
  await martin.page.click('#skip30');
  await wait(6000);
  const l = await together([martin, luke, awa], '30 seconds forward');
  ok(l[0].pos > at + 30, 'jumped');
  await martin.page.click('#cam');
  await luke.page.click('#mic');
  for (const p of [luke, awa]) await p.page.waitForFunction(() => { const v = document.querySelector('#cams video'); return v?.videoWidth > 0 && v.currentTime > 0; });
  ok(true, 'Luke and Awa see Martin');
  const hears = (p) => p.page.waitForFunction(() => [...window.stv.call.links.values()].some((x) => x.a.receiver.getSynchronizationSources()[0]?.audioLevel > 0));
  await Promise.all([hears(martin), hears(awa)]);
  ok(true, 'Martin and Awa hear Luke, though Awa switched nothing on');
  await shot(martin, 'faces');
  await shot(awa, 'phone-faces');
  const wide = await awa.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(wide <= 0, 'nothing sticks out of the phone screen');
  await martin.page.click('#cam');
  await awa.page.waitForFunction(() => document.querySelector('#cams').hidden);
  ok(true, 'camera off');
}

ok(!errors.length, 'no error in any page ' + errors.join(' | '));
await browser.close();
console.log(failed ? `${failed} FAILED` : 'ALL GOOD');
process.exit(failed ? 1 : 0);
