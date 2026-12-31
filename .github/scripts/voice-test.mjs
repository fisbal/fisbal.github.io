// GPS OS voice (voice-test.yml): real sentences by the phone's own voice, recorded as they leave the emulated speaker, are
// compared with the whole sentence as the voice engine made it: is the end missing?
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
const PKG = process.env.PKG, SR = 16000;
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', timeout: 90000, maxBuffer: 1 << 26 }).replace(/\r/g, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => (console.log(s), fs.appendFileSync('voice-result.txt', s + '\n'));
async function page() {
  for (let i = 0, last = ''; i < 90; i++) {
    try {
      const pid = adb('shell', 'pidof', PKG).trim().split(' ')[0];
      adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid);
      const p = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((x) => x.type === 'page' && x.url.includes('/www/'));
      const ws = new WebSocket(p.webSocketDebuggerUrl); await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
      let n = 0; const open = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); open.get(m.id)?.(m); open.delete(m.id); };
      const run = (c) => new Promise((ok, no) => { const id = ++n, t = setTimeout(() => no(new Error('no answer')), 15000); open.set(id, (m) => { clearTimeout(t); m.result?.exceptionDetails ? no(new Error(m.result.exceptionDetails.exception?.description)) : ok(m.result?.result?.value); }); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: c, returnByValue: true, awaitPromise: true } })); });
      if (await run(`!!window.gpsVoice&&!!window.gpsS&&document.readyState==='complete'&&MBVoice.ready()`)) return run;
    } catch (e) { if (i % 15 === 14) say('waiting: ' + (e.message || e.type)); }
    await wait(1000);
  }
  throw new Error('no page or no voice');
}
const T = ['In 400 metres, turn left onto Main Street.', 'Turn right onto Boulevard Louis.', 'Take the exit onto Highway 40 East. Not the first exit: take the second one.', 'Your destination is on the right, number 1234.', 'Turn left.'];
const wav = (f) => { const b = fs.readFileSync(f); let i = 12, sr = SR, ch = 1; while (i < b.length - 8) { const k = b.toString('latin1', i, i + 4), n = b.readUInt32LE(i + 4); if (k === 'fmt ') { ch = b.readUInt16LE(i + 10); sr = b.readUInt32LE(i + 12); } if (k === 'data') { i += 8; break; } i += 8 + n + (n & 1); } const o = []; for (; i + 1 < b.length; i += 2 * ch) o.push(b.readInt16LE(i) / 32768); return { x: o, sr }; };
const env = (x, sr) => { const n = Math.round(sr / 100), o = []; for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let j = i; j < i + n; j++) s += x[j] * x[j]; o.push(Math.sqrt(s / n)); } return o; }; // 10 ms each
const raw = (f) => { const b = fs.readFileSync(f), o = new Float32Array(b.length >> 1); for (let i = 0; i < o.length; i++) o[i] = b.readInt16LE(i * 2) / 32768; return o; };
const span = (e) => { const top = Math.max(...e), on = e.map((v) => v > top * 0.03); return [on.indexOf(true), on.lastIndexOf(true)]; };
// where the whole sentence lies in the recording, then how much of its start and its end is really there
function compare(rec, ref) {
  const [a, b] = span(ref), r = ref.slice(a, b + 1), pad = Array(120).fill(0), R = [...pad, ...rec, ...pad]; let best = -1, at = 0;
  const nr = Math.sqrt(r.reduce((s, v) => s + v * v, 0));
  for (let i = 0; i + r.length <= R.length; i++) { let s = 0, q = 0; for (let j = 0; j < r.length; j++) { s += R[i + j] * r[j]; q += R[i + j] ** 2; } const c = s / (nr * Math.sqrt(q) || 1); if (c > best) { best = c; at = i; } }
  let sr = 0, sq = 0; for (let j = 0; j < r.length; j++) { sr += r[j] * R[at + j]; sq += r[j] * r[j]; } const g = sr / sq;
  const there = r.map((v, j) => R[at + j] > 0.3 * g * v || g * v < 0.0008); let miss = 0, miss0 = 0;
  for (let j = r.length - 1; j >= 0 && !there[j]; j--) miss++; for (let j = 0; j < r.length && !there[j]; j++) miss0++;
  return { fit: +best.toFixed(3), whole: r.length * 10, startMissing: miss0 * 10, endMissing: miss * 10 };
}
const dump = (f) => new Promise((r) => { const p = spawn('parec', ['-d', 'out.monitor', '--format=s16le', '--rate=' + SR, '--channels=1', '--latency-msec=30'], { stdio: ['ignore', fs.openSync(f, 'w'), 'ignore'] }); setTimeout(() => r(p), 400); });
let bad = 0;
try {
  try { adb('root'); } catch {} await wait(3000); adb('wait-for-device');
  const refs = {};
  for (const v of ['new', 'base']) {
    adb('install', '-r', '-d', v + '.apk'); for (const x of ['ACCESS_FINE_LOCATION', 'POST_NOTIFICATIONS']) try { adb('shell', 'pm', 'grant', PKG, 'android.permission.' + x); } catch {}
    adb('shell', 'cmd', 'media_session', 'volume', '--stream', '3', '--set', '12');
    adb('shell', 'am', 'start', '-n', `${PKG}/com.martinb.shell.MainActivity`);
    await wait(8000); const run = await page(); await run(`gpsS.voice=true;gpsVoice.stop();window.__t=[];{const f=__mbVoice;__mbVoice=w=>{__t.push([w,Math.round(performance.now())]);f(w)}};0`); await wait(6000);
    say(`== ${v}  ${(await run('navigator.userAgent')).match(/Android \d+/)}`);
    for (let k = 0; k < T.length; k++) for (const how of ['alone', 'followed']) {
      await wait(5000); await run('__t=[];0'); const f = `${v}-${k}-${how}.raw`, rec = await dump(f);
      await run(`gpsVoice.say(${JSON.stringify(T[k])},{turn:true});${how === 'followed' ? `setTimeout(()=>gpsVoice.say('Slow down.',{turn:false}),2500);` : ''}0`);
      await wait(how === 'followed' ? 13000 : 11000); rec.kill();
      const ev = await run('JSON.stringify(__t)');
      if (v === 'new' && how === 'alone') { adb('pull', `/data/data/${PKG}/cache/voice.wav`, `ref-${k}.wav`); const w = wav(`ref-${k}.wav`); refs[k] = env(w.x, w.sr); }
      const c = compare(env(raw(f), SR), refs[k]); const e = JSON.parse(ev), t = e.map((x) => x[0][0] + (x[1] - (e[0]?.[1] || 0))).join(' ');
      say(`${k} ${how}: ${JSON.stringify(c)} events ${t}`);
      if (v === 'new' && (c.fit < 0.9 || c.endMissing > 60 || c.startMissing > 60)) bad++;
    }
  }
  if (!Object.values(refs).length) bad++;
  say(bad ? `FAIL ${bad}` : 'VOICE TEST PASSED'); if (bad) process.exitCode = 1;
} catch (e) { say('FAIL ' + e.message); try { say(adb('logcat', '-d', '-s', 'TextToSpeech:*', 'AndroidRuntime:E', 'chromium:E').slice(-2500)); } catch {} process.exitCode = 1; }
