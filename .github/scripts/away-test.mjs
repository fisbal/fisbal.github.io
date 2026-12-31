// GPS OS behind another app (away-test.yml): a trip must go on while Spotify, a call or anything else covers it, the music
// must be turned down for each sentence and never stopped, and the map must be there again on return.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const PKG = process.env.PKG, LONG = +(process.env.LONG || 390);
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 }).replace(/\r/g, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => (console.log(s), fs.appendFileSync('away-result.txt', s + '\n'));
const photo = (name) => fs.writeFileSync(`away-${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));
let bad = 0;
const check = (ok, what) => { say((ok ? 'ok: ' : 'NOT OK: ') + what); if (!ok) bad++; };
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
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true, awaitPromise: true } }));
    });
    return (await run(`location.href.includes('/www/')&&document.readyState==='complete'&&!!window.gpsS&&!!window.gpsRouteTo`)) && { run };
  }, 180);
}
const launch = () => adb('shell', 'am', 'start', '-n', `${PKG}/com.martinb.shell.MainActivity`);
const other = () => adb('shell', 'am', 'start', '-a', 'android.settings.SETTINGS'); // stands for Spotify: any app in front
const service = () => { const d = adb('shell', 'dumpsys', 'activity', 'services', PKG); return /KeepAliveService/.test(d) && (d.match(/isForeground=true.*/) || [''])[0]; };
// Android's own list: does the app ask the satellite receiver right now (history left out, as in gps-test.mjs)
const sats = () => {
  const d = adb('shell', 'dumpsys', 'location').split(/^\s*(?:Historical|Event Log|Location Settings History)/im)[0].split('\n');
  const i = d.findIndex((l) => /^\s*gps provider/i.test(l)); if (i < 0) return true;
  const n = d.slice(i + 1).findIndex((l) => /^\s*\w+ provider\b/i.test(l));
  const a = d.slice(i, n < 0 ? i + 30 : i + 1 + n).map((l) => l.trim()).filter((l) => /ProviderRequest|Request\[/.test(l));
  say('   Android: ' + (a.join(' | ').slice(0, 700) || 'nobody'));
  return a.some((l) => l.includes(PKG));
};
const sound = () => adb('shell', 'dumpsys', 'audio').split('\n').filter((l) => /requestAudioFocus\(\)/.test(l) && l.includes(PKG));

// the emulated receiver drives along the route, 12 m each second
let at = [-72.4843, 45.8830], line = null, i = 0, moving = false;
(async () => { for (;;) { if (line && moving && i < line.length - 1) at = line[++i]; try { adb('emu', 'geo', 'fix', at[0].toFixed(6), at[1].toFixed(6), '90', '9', moving ? '23' : '0'); } catch {} await wait(1000); } })();
const steps = (c, g) => { const o = [c[0]]; let acc = 0; for (let k = 1; k < c.length; k++) { const a = c[k - 1], b = c[k], d = Math.hypot((b[0] - a[0]) * 77500, (b[1] - a[1]) * 111000); let p = 0; while (acc + d - p >= g) { p += g - acc; acc = 0; o.push([a[0] + (b[0] - a[0]) * p / d, a[1] + (b[1] - a[1]) * p / d]); } acc += d - p; } return o; };
const state = (p) => p.run(`(()=>({t:gpsS.pos&&gpsS.pos.t,ll:gpsS.pos&&[gpsS.pos.lng,gpsS.pos.lat],hdg:gpsS.pos&&gpsS.pos.hdg,spd:gpsS.pos&&gpsS.pos.spd,nav:gpsS.nav,hidden:document.hidden,step:gpsS.stepIdx,left:document.getElementById('hudKm')?.textContent,said:(window.__v||[]).length}))()`);
const listen = (p) => p.run(`window.__v=[];window.__w=[];(()=>{const g=gpsVoice.say;gpsVoice.say=(t,h)=>g(typeof t==='function'?()=>{const x=t();if(x)__w.push(x);return x}:t,h);const f=window.__mbVoice;window.__mbVoice=w=>{if(w==='start')__v.push(Date.now());f(w)}})();window.__same=1;window.__gap=0;window.__tk=Date.now();setInterval(()=>{const t=Date.now();__gap=Math.max(__gap,t-__tk);__tk=t},1000);0`);

try {
  try { adb('root'); } catch {}
  await wait(3000); adb('wait-for-device');
  // newer web views stop a page's timers after 1 minute out of sight and in silence, the one of this emulator later: same rule here
  adb('shell', 'echo "webview --enable-features=stop-in-background:DelayForBackgroundTabFreezingMills/60000" > /data/local/tmp/webview-command-line; chmod 644 /data/local/tmp/webview-command-line');
  adb('install', '-r', 'app.apk');
  for (const x of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) try { adb('shell', 'pm', 'grant', PKG, 'android.permission.' + x); } catch {}
  launch(); let p = await page();
  say('phone: ' + (await p.run('navigator.userAgent')) + ' ' + (await p.run('MBGps.state()')) + ' voice ' + (await p.run('MBVoice.ready()')));
  await listen(p);
  await p.run(`gpsS.watch==null&&document.getElementById('btnLocate').click();0`);
  await until('a position', () => p.run('!!gpsS.pos'), 90);
  check(!service(), 'no trip: nothing runs out of sight');
  await p.run(`gpsRouteTo({name:'Goal',lng:-72.3100,lat:45.7700});0`);
  await p.run(`window.__e=[];addEventListener('error',e=>__e.push(e.message));addEventListener('unhandledrejection',e=>__e.push(String(e.reason)));0`);
  const c = await until('a route', () => p.run('gpsS.route&&gpsS.route.geometry.coordinates'), 90).catch(async (e) => { photo('no-route'); say('   page: ' + (await p.run(`JSON.stringify([navigator.onLine,__e.slice(0,5),document.getElementById('toast').textContent,gpsS.pos])`))); throw e; });
  await p.run(`document.getElementById('btnGo').click();0`); await wait(3000);
  line = steps(c, 12); moving = true; say(`route: ${line.length} seconds of driving`);
  await until('the service', () => service(), 15); say('ok: trip started, service: ' + service());
  await wait(15000); photo('1-trip');

  other(); await wait(6000);
  let a = await state(p); await wait(30000); let b = await state(p);
  say('   ' + JSON.stringify(a)); say('   ' + JSON.stringify(b)); photo('2-other-app');
  check(b.hidden && b.nav, 'another app is in front and the trip is still on');
  check(b.t > a.t + 20000 && Math.hypot(b.ll[0] - a.ll[0], b.ll[1] - a.ll[1]) > 0.001, 'the position goes on behind the other app');
  say(`... ${LONG} s behind the other app`); await wait(LONG * 1000 - 36000);
  a = await state(p);
  const late = await p.run(`new Promise(r=>{const t=performance.now();let n=0;const f=()=>++n<5?setTimeout(f,150):r(Math.round(performance.now()-t));setTimeout(f,150)})`);
  await wait(20000); b = await state(p); say('   ' + JSON.stringify(a)); say('   ' + JSON.stringify(b));
  check(b.t > a.t + 12000 && b.nav, `still guiding after ${LONG} s`);
  const gap = await p.run('Math.max(__gap,Date.now()-__tk)');
  check(gap < 15000, `the page never stood still out of sight: longest pause ${gap} ms`);
  say('   receiver asked for by the app: ' + sats() + ' ' + (await p.run('MBGps.state()')));
  check(late < 8000, `sentences still come in time out of sight: five short waits took ${late} ms`);
  check(b.step > 1 || b.said > 0, `turns passed: step ${b.step}, sentences really spoken: ${b.said}`);
  say('   last words: ' + (await p.run('JSON.stringify(__w.slice(-8))')));
  const f = sound(); say('   focus: ' + (f.slice(-3).map((l) => l.trim()).join(' | ') || 'none asked'));
  if (await p.run('MBVoice.ready()') && b.said) {
    check(f.length && f.every((l) => /req=3/.test(l)), 'the music is only turned down (never stopped) for a sentence');
    await until('the music back', () => !adb('shell', 'dumpsys', 'audio').split('\n').some((l) => /^\s*source:/.test(l) && l.includes(PKG)), 30); say('ok: the music is given back');
  } else say('   no voice on this emulator: turning the music down not tested');

  launch(); await wait(8000); a = await state(p); b = await p.run('({same:window.__same,style:!!gpsMap.style,lost:gpsMap.painter.context.gl.isContextLost()})'); photo('3-back');
  check(!a.hidden && a.nav && b.same === 1 && b.style && !b.lost, 'back in front: same page, same trip, map there ' + JSON.stringify(b));

  // quick changes between the two apps, as somebody choosing songs
  for (let k = 0; k < 8; k++) { other(); await wait(500 + k * 150); launch(); await wait(500 + k * 100); }
  await wait(4000); a = await state(p);
  check(a.nav && !a.hidden && (await p.run('window.__same')) === 1 && service(), 'eight quick changes of app: still the same trip');

  // the car turns the phone to its night look: the page must not start again
  adb('shell', 'cmd', 'uimode', 'night', 'yes'); await wait(3000); adb('shell', 'cmd', 'uimode', 'night', 'no'); await wait(2000);
  check((await p.run('window.__same')) === 1, 'day and night look changed: the page did not start again');

  // memory taken by another app: Android ends the page's process
  const pids = adb('shell', 'ps', '-A', '-o', 'PID,NAME').split('\n').filter((l) => /webview.*sandboxed|sandboxed_process/.test(l)).map((l) => l.trim().split(/\s+/)[0]);
  if (pids.length) {
    adb('shell', 'kill', '-9', ...pids); await wait(8000); p = await page();
    await until('the trip again', () => p.run('gpsS.nav'), 90); check(!(await p.run('window.__same')), "the page's process was ended: the app opened the map again and the trip goes on");
    photo('4-after-kill'); await until('the service again', () => service(), 20);
  } else say('   the page has no process of its own here: not tested');

  // parked with the trip still open, another app in front: the satellites must rest (after 90 s here, 30 min in the app)
  const on = async () => JSON.parse(await p.run('MBGps.state()')).on;
  moving = false; await wait(6000); await p.run('gpsAway.rest=90000;0');
  other(); await wait(20000); check(await on(), 'just parked, another app in front: the receiver is still on');
  await until('the receiver at rest', async () => !(await on()), 150).then(() => say('ok: parked: the satellites rest'), (e) => check(false, 'parked: ' + e.message));
  await wait(4000); check(!service(), 'parked: the service is gone'); check(!sats(), 'parked: Android sees no satellite request from the app');
  launch(); await wait(3000); moving = true; const t1 = (await state(p)).t; await wait(12000); a = await state(p);
  check(a.nav && !a.hidden && a.t > t1 + 5000 && service(), 'back in front: the trip is still on, with its position');

  other(); await wait(3000); await p.run(`gpsHud&&document.getElementById('hudEnd')?.click();0`).catch(() => {});
  if (await p.run('gpsS.nav')) await p.run(`document.getElementById('btnGo').click();0`);
  check(!(await p.run('gpsS.nav')), 'the trip is ended out of sight'); await wait(4000);
  check(!service(), 'the trip is over: the service is gone');
  await wait(24000); check(!(await on()), 'the trip is over: the receiver is let go'); check(!sats(), 'the trip is over: Android sees no satellite request from the app');
  check(!/FATAL|ANR in/.test(adb('logcat', '-d', '-s', 'AndroidRuntime:E', 'ActivityManager:E').split('\n').filter((l) => l.includes(PKG)).join('\n')), 'no crash');
  if (bad) throw new Error(bad + ' checks failed');
  say('AWAY TEST PASSED');
} catch (e) {
  say('FAIL ' + e.message);
  // where is each part of the app standing? (a page that does not answer)
  try { const pid = adb('shell', 'pidof', PKG).trim().split(' ')[0]; adb('shell', 'kill', '-3', pid); await wait(4000); const t = adb('shell', 'cat $(ls -t /data/anr/trace* | head -1)'); say(t.split(/\n\n/).filter((x) => /^"(main|JavaBridge|voice|CrRenderer)/.test(x)).map((x) => x.split('\n').filter((l) => /^"|^\s+at |waiting|native: #0[0-5]/.test(l)).slice(0, 16).join('\n')).join('\n').slice(0, 5000)); } catch (x) { say('no trace ' + x.message.slice(0, 200)); }
  try { photo('fail'); fs.writeFileSync('away-log.txt', adb('logcat', '-d', '-t', '4000')); say(adb('logcat', '-d', '-s', 'MBShell:*', 'MBGps:*', 'AndroidRuntime:E').slice(-1500)); } catch {}
  process.exitCode = 1;
}
process.exit();
