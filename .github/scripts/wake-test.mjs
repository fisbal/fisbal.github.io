// "Kelali" opens the app (wake-test.yml): only when it was turned on, on the charger or always, over another app, from a dark screen.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const PKG = process.env.PKG, API = +process.env.API;
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 }).replace(/\r/g, '');
const sh = (c) => adb('shell', c);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => (console.log(s), fs.appendFileSync('wake-result.txt', s + '\n'));
const photo = (name) => { try { fs.writeFileSync(`wake-${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 })); } catch {} };
let bad = 0;
const check = (ok, what) => { say((ok ? 'ok: ' : 'NOT OK: ') + what); if (!ok) { bad++; why(); } };
async function until(what, fn, s = 30) {
  const end = Date.now() + s * 1000; let last;
  while (Date.now() < end) { try { if ((last = await fn())) return last; } catch (e) { last = e.message; } await wait(500); }
  say(`   ${what}: not after ${s} s (${last})`); return null;
}
async function page() {
  return until('the app page', async () => {
    const pid = sh(`pidof ${PKG}`).trim().split(' ')[0]; if (!pid) return;
    adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid);
    const p = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((x) => x.type === 'page' && x.url.includes('/www/')); if (!p) return;
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('no line')))));
    let n = 0; const open = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); open.get(m.id)?.(m); open.delete(m.id); };
    const run = (code) => new Promise((ok, no) => {
      const id = ++n, t = setTimeout(() => no(new Error('no answer')), 30000);
      open.set(id, (m) => { clearTimeout(t); const r = m.result; if (m.error || r.exceptionDetails) no(new Error(m.error?.message || r.exceptionDetails.exception?.description)); else ok(r.result.value); });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true, awaitPromise: true } }));
    });
    const r = await run(`location.href.includes('/www/')&&document.readyState==='complete'&&!!window.gpsS&&!!window.MBWake`);
    if (r) return { run };
    throw Error(await run(`[location.href,document.readyState,document.visibilityState,typeof gpsS,typeof MBWake,navigator.userAgent].join(' ')`));
  }, 180);
}
const launch = () => sh(`am start -n ${PKG}/com.martinb.shell.MainActivity`);
const other = async () => { sh('am start -a android.settings.SETTINGS'); await wait(3000); };
const top = () => (sh('dumpsys activity activities').match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:].*/) || [''])[0];
const mine = () => top().includes(`${PKG}/com.martinb.shell.MainActivity`);
const state = async (p) => JSON.parse(await p.run('MBWake.state()'));
// what the phone was doing when something went wrong, in the job's log (the files can't be read from everywhere)
const why = (p) => { try {
  const pw = sh('dumpsys power'), g = (t, r) => (t.match(r) || ['?'])[0].trim();
  say('   why: ' + [g(pw, /mWakefulness=\w+/), 'top ' + top(), g(sh('dumpsys window'), /mCurrentFocus=.*/), g(sh('dumpsys activity activities'), /KeyguardShowing=\w+/i), g(sh('dumpsys activity services ' + PKG), /isForeground=\w+/)].join(' | '));
  say(adb('logcat', '-d', '-v', 'time').split('\n').filter((l) => /MBWake|AndroidRuntime|ackground activity|ActivityTaskManager: START|BackgroundStart|fullScreenIntent|Waking up|Going to sleep|RecordActivity|chromium.*rror/i.test(l)).slice(-22).map((l) => '     ' + l.slice(0, 260)).join('\n'));
} catch (e) { say('   why: ' + e.message); } };
const there = (id) => new RegExp(`NotificationRecord\\([^\\n]*pkg=${PKG} [^\\n]*id=${id}\\b`).test(notes()); // on the phone now, not in its history
const notes = () => sh('dumpsys notification --noredact');
// the sound file lies there the moment the microphone opens: silence, the word, silence
const DIR = `/sdcard/Android/data/${PKG}/files`;
const mouth = (f) => { if (!f) return sh(`rm -f ${DIR}/say.raw`); adb('push', f, '/data/local/tmp/say.raw'); sh(`mkdir -p ${DIR}; cp /data/local/tmp/say.raw ${DIR}/say.raw; chmod 666 ${DIR}/say.raw`); };
const YES = 'factory/gps-wake/test/' + fs.readdirSync('factory/gps-wake/test').find((f) => f.startsWith('yes')), NO = 'factory/gps-wake/test/' + fs.readdirSync('factory/gps-wake/test').find((f) => f.startsWith('no'));
const plug = (on) => sh(on ? 'dumpsys battery set ac 1' : 'dumpsys battery unplug');

try {
  adb('wait-for-device'); await until('the phone', () => sh('getprop sys.boot_completed').trim() === '1', 60);
  plug(true); sh('dumpsys battery set level 80');
  adb('install', '-r', 'app.apk'); sh('settings put system screen_off_timeout 1800000');
  for (const x of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) try { sh(`pm grant ${PKG} android.permission.${x}`); } catch {}
  launch(); let p = await page(); if (!p) throw Error('no page');
  let s = await state(p); check(!s.on && !s.running && !s.mic, 'new install: off, no microphone asked or used');
  await p.run(`document.getElementById('layerMenu').hidden=false;document.getElementById('wakeBox').scrollIntoView({block:'start'});0`); await wait(1500); photo('1-choice');
  await p.run(`document.getElementById('optWake').click();0`); await wait(2500); photo('2-question');
  check(/permission/i.test(top()) || /GrantPermissions/.test(sh('dumpsys activity activities')), 'Android asks for the microphone');
  sh(`pm grant ${PKG} android.permission.RECORD_AUDIO`); sh('input keyevent BACK'); await wait(1500); launch(); await wait(2000);
  p = await page(); s = await state(p); if (!s.running) { await p.run(`MBWake.set(true,false,'en');0`); await wait(1500); s = await state(p); }
  check(s.on && s.running && !s.listening, 'turned on: ready, and silent while the app is in front ' + JSON.stringify(s));

  mouth(YES); await p.run(`document.getElementById('layerMenu').hidden=false;document.getElementById('btnWakeTest').click();0`);
  const t = await until('the try-out', () => p.run(`document.getElementById('wakeEar').textContent.includes('✓')&&document.getElementById('wakeEar').textContent`), 20);
  check(!!t, 'the try-out in the settings hears it: ' + t); await p.run(`document.getElementById('wakeBox').scrollIntoView({block:'start'});0`); photo('3-tried'); mouth(null); await wait(1500);

  // learning the owner's voice: four words of it; from here on only that voice counts
  mouth('factory/gps-wake/test/teach.raw'); await p.run(`document.getElementById('btnWakeTeach').click();0`);
  const le = await until('the lesson', () => p.run(`document.getElementById('wakeEar').textContent.includes('✓')&&document.getElementById('wakeEar').textContent`), 40);
  s = await state(p); check(!!le && s.knows && !s.teaching, 'it learns the voice from four words: ' + le); await p.run(`document.getElementById('wakeBox').scrollIntoView({block:'start'});0`); photo('3-taught'); mouth(null); await wait(2500);

  sh(`appops set ${PKG} SYSTEM_ALERT_WINDOW allow`);
  // over another app
  mouth(NO); await other(); await until('listening', async () => /RecordActivityMonitor/.test(sh('dumpsys audio')) && (await state(p)).listening, 15);
  await wait(12000); check(!mine() && (await state(p)).listening, 'another app in front, other words: it listens and does not open'); photo('4-other-words');
  launch(); await wait(2500); check(!(await state(p)).listening, 'app in front again: microphone closed');
  await p.run(`window.__t=[];(()=>{const o=MBWear.trip.bind(MBWear);window.MBWear={trip:x=>{__t.push(x);o(x)},ready:()=>false}})();0`);
  mouth(YES); await other(); let t0 = Date.now();
  check(!!(await until('open', mine, 20)), `"Kelali" over another app: the app opens (${((Date.now() - t0) / 1000).toFixed(1)} s, the silence in the file included)`); await wait(2000); photo('5-opened');
  check((await p.run('__t.length===1&&/^v[a-z0-9]+$/.test(__t[0])')) === true, 'the watch is told once'); mouth(null);

  // on the charger only
  plug(false); mouth(YES); await other(); await wait(9000); check(!mine() && !(await state(p)).listening, 'not on the charger: the microphone stays closed');
  plug(true); check(!!(await until('open', mine, 25)), 'put on the charger: it listens again by itself and opens'); mouth(null);
  plug(false); await p.run(`MBWake.set(true,true,'en');0`); mouth(YES); await other(); check(!!(await until('open', mine, 20)), '"Always": opens without the charger'); mouth(null);
  sh('dumpsys battery set level 15'); mouth(YES); await other(); await wait(9000); check(!mine(), '"Always" under 20 %: rests'); sh('dumpsys battery set level 80'); plug(true); mouth(null); await wait(500);

  // the notification that stays: Android's switch hides it, and the listening goes on without it
  plug(false); await p.run(`MBWake.set(true,false,'en');0`); await wait(2500); check(there(7411), 'the message is there'); launch(); await wait(2500);
  p = await page(); if (!p) throw Error('no page'); // on the virtual Android 15 the changed battery crashes Android's own system UI, and its restart makes Android start the page again
  await p.run(`document.getElementById('layerMenu').hidden=false;document.getElementById('wakeBox').scrollIntoView({block:'start'});document.getElementById('btnWakeHide').click();0`); await wait(4000); photo('12-switch');
  sh('uiautomator dump /sdcard/u.xml'); const sw = sh('cat /sdcard/u.xml').match(/<node[^>]*(?:class="android.widget.Switch"|resource-id="[^"]*switch[^"]*")[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (sw) sh(`input tap ${(+sw[1] + +sw[3]) >> 1} ${(+sw[2] + +sw[4]) >> 1}`); await wait(2500); photo('13-hidden'); s = await state(p);
  check(!!sw && s.hidden && s.running && !there(7411), 'hidden with one switch, the service stays ' + JSON.stringify(s));
  launch(); await wait(2500); check((await p.run(`document.getElementById('btnWakeHide').hidden`)) === true, 'the button goes away then');
  mouth(YES); await other(); plug(true); check(!!(await until('open', mine, 25)), 'hidden: "Kelali" still opens the app'); check(!there(7411), 'and the message does not come back'); mouth(null);

  // dark screen, with and without "display over other apps"
  for (const over of [true, false]) {
    launch(); await wait(3000); sh(`appops set ${PKG} SYSTEM_ALERT_WINDOW ${over ? 'allow' : 'deny'}`); mouth(YES);
    sh('input keyevent SLEEP'); check(!!(await until('open', () => mine() && /mWakefulness=Awake/.test(sh('dumpsys power')), 30)), `dark screen, ${over ? 'allowed over other apps' : 'not allowed over other apps'}: lights up and opens`); photo(over ? '6-dark' : '7-dark'); mouth(null);
    sh('input keyevent WAKEUP'); sh('wm dismiss-keyguard'); await wait(1500);
  }
  launch(); await wait(3000); sh('input keyevent SLEEP'); await wait(8000);
  check(!/mWakefulness=Awake/.test(sh('dumpsys power')), 'screen turned off afterwards, nothing said: it stays dark'); sh('input keyevent WAKEUP'); sh('wm dismiss-keyguard'); await wait(1500);
  launch(); await wait(2500); mouth(YES); await other(); await until('a card', () => there(7413), 12); photo('8-card');
  check(!mine() && there(7413), 'another app, not allowed over it: a card to tap'); mouth(null);
  await wait(1000); sh('input keyevent SLEEP'); await wait(12000); check(!/mWakefulness=Awake/.test(sh('dumpsys power')) && !there(7413), 'the card goes away by itself and does not light the screen later'); sh('input keyevent WAKEUP'); sh('wm dismiss-keyguard'); await wait(1500);

  // locked with a code: never around the lock
  sh('locksettings set-pin 1234'); sh(`appops set ${PKG} SYSTEM_ALERT_WINDOW allow`); launch(); await wait(3000); mouth(YES); sh('input keyevent SLEEP'); await wait(1000);
  let seen = false; const lit = await until('light', () => { seen ||= mine() && /KeyguardShowing=false/i.test(sh('dumpsys activity activities')); return /mWakefulness=Awake/.test(sh('dumpsys power')); }, 20); await wait(1500); photo('9-locked');
  check(!!lit && !seen, 'locked phone: lights up and asks for the code, the app is not shown before'); mouth(null);
  const open = () => !/KeyguardShowing=true/i.test(sh('dumpsys activity activities'));
  sh('input keyevent WAKEUP'); await wait(1000); sh('input text 1234'); sh('input keyevent ENTER'); await wait(3000); photo('10-unlocked');
  if (!open()) { sh('wm dismiss-keyguard'); await wait(2000); sh('input text 1234'); sh('input keyevent ENTER'); await wait(3000); }
  check(mine() && open(), 'after the code the app is there');
  sh('locksettings clear --old 1234'); sh('input keyevent WAKEUP'); sh('wm dismiss-keyguard'); await wait(1000);

  // an update ends the service: one tap brings it back
  sh('input keyevent WAKEUP'); sh('wm dismiss-keyguard'); adb('install', '-r', 'app.apk'); await wait(6000); check(there(7412), 'after an update: a card asks for one tap'); photo('11-ask');
  launch(); p = await page(); if (!p) { why(); throw Error('no page after the update'); } await wait(2000); check((await state(p)).running, 'opening the app is enough too');
  await p.run(`document.getElementById('optWake').click();0`); await wait(2000); s = await state(p);
  check(!s.on && !s.knows && !s.running && !/WakeService/.test(sh(`dumpsys activity services ${PKG}`)), 'turned off: the service and the pattern of the voice are gone');
  const crash = adb('logcat', '-d', '-b', 'crash').split('\n').filter((l) => l.includes(PKG)); check(!crash.length, 'no crash ' + crash.slice(0, 3).join(' | '));
} catch (e) { say('STOPPED: ' + e.message); why(); photo('stopped'); bad++; }
fs.writeFileSync('wake-log.txt', adb('logcat', '-d').split('\n').filter((l) => /MBWake|AndroidRuntime|BackgroundActivity|Background activity|ActivityTaskManager: START|Foreground service/.test(l)).slice(-400).join('\n'));
say(bad ? `${bad} NOT OK` : 'ALL OK'); process.exit(bad ? 1 : 0);
