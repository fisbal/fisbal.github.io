// "Show on TV" on an emulated phone (tv-test.yml). Android's "simulate secondary displays" stands in for the TV; the two pages are
// driven and read through the WebView's debugging port, which only trial copies of the app open.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const PKG = process.env.PKG;
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 }).replace(/\r/g, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (s) => (console.log(s), fs.appendFileSync('tv-result.txt', s + '\n'));
const photo = (name) => fs.writeFileSync(`tv-${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));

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

async function pages() {
  const pid = adb('shell', 'pidof', PKG).trim().split(' ')[0];
  adb('forward', 'tcp:9222', 'localabstract:webview_devtools_remote_' + pid);
  return (await (await fetch('http://127.0.0.1:9222/json')).json()).filter((p) => p.type === 'page');
}
/** One page of the app: run code in it, take its picture. */
async function open(find) {
  // a page that is still opening may move to another process and leave the line dead: then take a new line
  return until('a page that answers', async () => {
    const p = await line(find);
    return (await p.run('document.readyState')) === 'complete' && p;
  }, 180);
}
async function line(find) {
  const page = await until('page', async () => (await pages()).find(find));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error('no debugging line')))));
  let n = 0;
  const open = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    open.get(m.id)?.(m);
    open.delete(m.id);
  };
  const ask = (method, params = {}) =>
    new Promise((ok, no) => {
      const id = ++n, t = setTimeout(() => no(new Error(method + ': no answer')), 20000);
      open.set(id, (m) => (clearTimeout(t), m.error ? no(new Error(m.error.message)) : ok(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  const run = async (code) => {
    const r = await ask('Runtime.evaluate', { expression: code, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'error in the page');
    return r.result.value;
  };
  const has = (id) => run(`!!document.querySelector('[data-testid="${id}"]')`);
  return {
    run,
    has,
    see: (id, s) => until(id, () => has(id), s),
    tap: async (id) => (await until(id, () => has(id)), run(`document.querySelector('[data-testid="${id}"]').click()`)),
    photo: async (name) => fs.writeFileSync(`tv-${name}.png`, Buffer.from((await ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
  };
}

try {
  adb('install', '-r', 'app.apk');
  adb('shell', 'settings', 'put', 'global', 'overlay_display_devices', 'none');
  adb('logcat', '-c');
  adb('shell', 'am', 'start', '-n', `${PKG}/com.martinb.shell.MainActivity`);
  const phone = await open((p) => p.url.includes('/www/') && !p.url.includes('tv='));
  await phone.see('name', 120);
  await phone.run(`{const i=document.querySelector('[data-testid=name]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Martin');i.dispatchEvent(new Event('input',{bubbles:true}))}`);
  await phone.tap('create-finalo');
  await phone.see('room-code', 60);
  for (let i = 0; i < 3; i++) await phone.tap('add-bot');
  if ((await phone.run('MBTv.status()')) !== 'off') throw new Error('a TV before there is one: ' + (await phone.run('MBTv.info()')));
  await phone.tap('tv');
  await wait(800);
  photo('1-phone-choose');
  await phone.tap('tv-start');
  await wait(4000);
  photo('2-android-list');
  say('Android opened: ' + adb('shell', 'dumpsys', 'activity', 'activities').match(/(topResumedActivity|mResumedActivity).*/)?.[0] + ' · ' + adb('logcat', '-d', '-s', 'MBTv:*').split('\n').filter((l) => /way|list/.test(l)).map((l) => l.replace(/.*MBTv *: */, '')).join(', '));
  adb('shell', 'am', 'start', '-n', `${PKG}/com.martinb.shell.MainActivity`);
  await wait(1500);

  // the TV answers
  adb('shell', 'settings', 'put', 'global', 'overlay_display_devices', '1920x1080/320');
  await until('the table on the TV', async () => (await phone.run('MBTv.status()')) === 'on', 60);
  say('TV on by itself once connected: ' + (await phone.run('MBTv.info()')));
  const tv = await open((p) => p.url.includes('tv=app'));
  const inTv = (code) => tv.run(`(()=>{const d=document.querySelector('iframe')?.contentDocument;return d&&(${code})})()`);
  await until('the lobby on the TV', () => inTv(`!!d.querySelector('[data-testid=tv-lobby]')`), 90);
  const size = await tv.run('JSON.stringify([innerWidth*devicePixelRatio,innerHeight*devicePixelRatio,screen.width*devicePixelRatio,screen.height*devicePixelRatio].map(Math.round))');
  say('TV page and TV: ' + size);
  const [w, h] = JSON.parse(size);
  if (Math.abs(w - 1920) > 4 || Math.abs(h - 1080) > 4) throw new Error('not full screen');
  await wait(2500);
  await tv.photo('3-lobby');
  photo('4-phone-with-tv');
  await phone.run(`document.querySelector('[data-testid=tv-modal]')?.parentElement.click()`);
  await phone.tap('start');
  await until('the game on the TV', () => inTv(`!!d.querySelector('.tv.is-playing')`), 60);
  await wait(9000);
  await tv.photo('5-game');
  photo('6-phone-in-game');
  const box = await tv.run(`(()=>{const r=document.querySelector('iframe').getBoundingClientRect();return Math.abs(r.width-innerWidth)<3&&Math.abs(r.height-innerHeight)<3})()`);
  if (!box) throw new Error('bars around the table');
  say('Game on the TV, full screen');

  // turning the phone, and leaving the app for a moment, must not lose the TV
  adb('shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0');
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '1');
  await wait(3000);
  if ((await phone.run('MBTv.status()')) !== 'on') throw new Error('the TV is lost when the phone turns');
  adb('shell', 'settings', 'put', 'system', 'user_rotation', '0');
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
  await wait(3000);
  adb('shell', 'am', 'start', '-n', `${PKG}/com.martinb.shell.MainActivity`);
  await wait(3000);
  if ((await phone.run('MBTv.status()')) !== 'on') throw new Error('the TV is lost after the home screen');
  say('Turned and left the app: still on the TV');

  adb('shell', 'settings', 'put', 'global', 'overlay_display_devices', 'none');
  await until('the TV gone', async () => (await phone.run('MBTv.status()')) === 'off', 30);
  await wait(1500);
  if (!(await phone.run(`!!document.querySelector('.felt')`))) throw new Error('the phone lost the game');
  photo('7-phone-tv-gone');
  // and back again
  adb('shell', 'settings', 'put', 'global', 'overlay_display_devices', '1920x1080/320');
  await until('the TV again', async () => (await phone.run('MBTv.status()')) === 'found', 30);
  await phone.run('MBTv.start("")');
  const again = await open((p) => p.url.includes('tv=app'));
  await until('the game again', () => again.run(`!!document.querySelector('iframe')?.contentDocument.querySelector('.tv.is-playing')`), 60);
  say('TV unplugged and connected again: the game comes back');
  say('TV TEST PASSED');
} catch (e) {
  say('FAIL ' + e.message);
  try {
    photo('fail');
    fs.writeFileSync('tv-log.txt', adb('logcat', '-d', '-t', '3000'));
    say(adb('logcat', '-d', '-s', 'MBTv:*', 'AndroidRuntime:*').slice(-3000));
  } catch {}
  process.exitCode = 1;
}
process.exit();
