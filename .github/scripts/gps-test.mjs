// GPS OS on an emulated phone without Google services (gps-test.yml). Android's own "fused" position, the only one the
// WebView asks for on such a phone, is switched off: it stands for a maker's version that never passes the satellites on.
// Android 10 (the P40 Pro's version): its old WebView can't run the whole app, so there the page's position is read directly.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const PKG = process.env.PKG, API = +process.env.API, FULL = API >= 31;
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 }).replace(/\r/g, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => (console.log(s), fs.appendFileSync('gps-result.txt', s + '\n'));
const photo = (name) => fs.writeFileSync(`gps-${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));
const check = (ok, what) => { if (!ok) throw new Error(what); say('ok: ' + what); };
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
      const id = ++n, t = setTimeout(() => no(new Error('no answer')), 20000);
      open.set(id, (m) => { clearTimeout(t); const r = m.result; if (m.error || r.exceptionDetails) no(new Error(m.error?.message || r.exceptionDetails.exception?.description)); else ok(r.result.value); });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: code, returnByValue: true } }));
    });
    return (await run(`location.href.includes('/www/')&&document.readyState==='complete'${FULL ? '&&!!window.gpsS' : ''}`)) && { run };
  }, 180);
}
const launch = () => adb('shell', 'am', 'start', '-n', `${PKG}/com.martinb.shell.MainActivity`);
const LNG = -72.52197, LAT = 45.89253; // Drummondville
let feeding = true;
(async () => { for (let i = 0; ; i++) { if (feeding) try { adb('emu', 'geo', 'fix', String(LNG + (i % 2) * 1e-5), String(LAT), '90', '9'); } catch {} await wait(1000); } })();
const near = (p) => p && Math.abs(p[0] - LAT) < 1e-3 && Math.abs(p[1] - LNG) < 1e-3;
// Android's own list: who is asking the gps receiver now (each version prints it its own way), history left out
const askers = () => {
  const d = adb('shell', 'dumpsys', 'location').split(/^\s*(?:Historical|Event Log|Location Settings History)/im)[0].split('\n');
  if (API < 31) return d.filter((l) => /UpdateRecord\[gps/.test(l) && l.includes(PKG)).map((l) => l.trim());
  const i = d.findIndex((l) => /^\s*gps provider/i.test(l)); if (i < 0) return ['?'];
  const n = d.slice(i + 1).findIndex((l) => /^\s*\w+ provider\b/i.test(l));
  return d.slice(i, n < 0 ? i + 30 : i + 1 + n).map((l) => l.trim()).filter((l) => /ProviderRequest|Request\[/.test(l));
};
const listening = () => { const a = askers(); say('   Android: ' + (a.join(' | ').slice(0, 400) || 'nobody')); return a.some((l) => l.includes(PKG)); };

try {
  try { adb('root'); } catch {}
  await wait(3000); adb('wait-for-device');
  check(!adb('shell', 'pm', 'list', 'packages').includes('com.google.android.gms'), 'this phone has no Google services');
  say(adb('shell', 'pm', 'disable-user', '--user', '0', 'com.android.location.fused').trim());
  try { adb('shell', 'settings', 'put', 'secure', 'location_mode', '3'); } catch {}
  adb('install', '-r', 'app.apk');
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']) adb('shell', 'pm', 'grant', PKG, 'android.permission.' + p);
  launch();
  let p = await page();
  say('phone: ' + (await p.run('navigator.userAgent')) + ' ' + (await p.run('MBGps.state()')));
  check((await p.run('JSON.parse(MBGps.state()).google')) === false, 'the app sees that Google services are missing');
  // the old way: what the page alone would get
  await p.run(`window.old=[];Object.getPrototypeOf(navigator.geolocation).watchPosition.call(navigator.geolocation,p=>old.push(p.coords.accuracy),e=>old.push('error '+e.code+' '+e.message),{enableHighAccuracy:true,maximumAge:0,timeout:30000});0`);
  if (FULL) await p.run(`gpsS.watch==null&&document.getElementById('btnLocate').click();0`);
  else await p.run(`window.got=null;navigator.geolocation.watchPosition(p=>{got=p},()=>{},{enableHighAccuracy:true,maximumAge:0,timeout:30000});0`);
  const pos = FULL ? 'window.gpsS&&gpsS.pos&&[gpsS.pos.lat,gpsS.pos.lng,gpsS.pos.acc]' : 'window.got&&[got.coords.latitude,got.coords.longitude,got.coords.accuracy]';
  const at = await until('a satellite position', async () => { const a = await p.run(pos); return near(a) && a; }, 90);
  check(at[2] < 50, `the app found itself with the satellites: ${at.map((x) => +x.toFixed(6)).join(', ')} m`);
  await wait(35000);
  say('the old way, same phone, same time: ' + (await p.run('JSON.stringify(old.slice(0,4))')) + ' after 35 s');
  photo('1-found');
  check(listening(), 'the receiver is on while the app is in front');

  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await wait(4000);
  check(!listening(), 'the receiver rests when the app is left');
  launch(); await wait(3000); p = await page();
  const stamp = FULL ? 'gpsS.pos.t' : 'got.timestamp', t0 = await p.run(stamp);
  await until('positions again', async () => (await p.run(stamp)) > t0 + 2000, 60);
  say('ok: positions come again when the app is back');

  if (FULL) { // Android 12+: only the approximate position allowed
    adb('shell', 'am', 'force-stop', PKG);
    adb('shell', 'pm', 'revoke', PKG, 'android.permission.ACCESS_FINE_LOCATION');
    launch(); p = await page();
    await p.run(`gpsS.watch==null&&document.getElementById('btnLocate').click();0`);
    await until('the button for the precise position', () => p.run(`!document.getElementById('satRow').hidden&&document.getElementById('btnSat').textContent`), 40);
    say('ok: approximate only: "' + (await p.run(`document.getElementById('btnSat').textContent+'" / "'+document.getElementById('accNote').textContent`)) + '"');
    photo('2-approximate');
    await p.run(`document.getElementById('btnSat').click();0`); await wait(3000); photo('3-question');
    const top = adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find((l) => /ResumedActivity/.test(l)) || '';
    check(/permission/i.test(top), 'the button opens the Android question');
    adb('shell', 'pm', 'grant', PKG, 'android.permission.ACCESS_FINE_LOCATION');
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await wait(1500); launch(); p = await page();
    await until('a satellite position once allowed', async () => near(await p.run(pos)), 60);
    check(await p.run(`document.getElementById('satRow').hidden`), 'once allowed, found by satellite and the button is gone');
  }
  check(!adb('logcat', '-d', '-s', 'AndroidRuntime:E').includes(PKG), 'no crash');
  say('GPS TEST PASSED');
} catch (e) {
  say('FAIL ' + e.message);
  try { photo('fail'); fs.writeFileSync('gps-log.txt', adb('logcat', '-d', '-t', '3000')); fs.writeFileSync('gps-dump.txt', adb('shell', 'dumpsys', 'location')); say(adb('logcat', '-d', '-s', 'MBGps:*', 'AndroidRuntime:*').slice(-2000)); } catch {}
  process.exitCode = 1;
}
process.exit();
