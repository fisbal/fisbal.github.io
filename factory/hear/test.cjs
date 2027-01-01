/* The phone side of "Where to?" from the watch, in a real browser: node test.cjs <model.onnx> <clips.json> [first] [step]
   clips.json: [{f: wav 16 kHz mono 16-bit, p: the place said, l: language}]. The position is pretend, in Québec City. */
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '../../gps-os'), [, , MODEL, CLIPS, first = 0, step = 1] = process.argv, dir = path.dirname(CLIPS);
const mime = { js: 'text/javascript', html: 'text/html', css: 'text/css', json: 'application/json', png: 'image/png', wasm: 'application/wasm' };
const nz = x => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), wait = ms => new Promise(r => setTimeout(r, ms));
function mulaw(s) { const g = s < 0 ? 128 : 0; s = Math.min(32635, Math.abs(s)) + 132; const e = 31 - Math.clz32(s) - 7; return ~(g | e << 4 | s >> e + 3 & 15) & 255; }
(async () => {
  const srv = http.createServer((q, s) => { if (q.url === '/model') { const [, a, z] = /(\d+)-(\d+)/.exec(q.headers.range); s.writeHead(206, { 'content-length': z - a + 1 }); return fs.createReadStream(MODEL, { start: +a, end: +z }).pipe(s); } if (q.url === '/hear/worker.js') { s.writeHead(200, { 'Content-Type': 'text/javascript' }); return s.end(fs.readFileSync(ROOT + '/hear/worker.js', 'utf8').replace(/MODEL = '[^']+'/, "MODEL = '/model'")); } const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, b) => { if (e) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'Content-Type': mime[f.split('.').pop()] || 'application/octet-stream' }); s.end(b); }); }).listen(0);
  const box = fs.mkdtempSync(path.join(require('os').tmpdir(), 'hear-')), x = await chromium.launchPersistentContext(box, { viewport: { width: 300, height: 480 }, serviceWorkers: 'block', proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost' }, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await x.addInitScript(() => {
    for (const [k, v] of Object.entries({ quality: 'balanced', style: 'streets', lang: 'en', worldLater: Date.now() + 1e9 })) localStorage.setItem('gpsos.' + k, JSON.stringify(v));
    window.__out = []; window.MBWear = { ready: () => true, trip() {}, send: (p, j) => __out.push([p, JSON.parse(j)]), tile() {} };
    Object.defineProperty(navigator, 'connection', { value: { type: 'wifi', addEventListener() {} } });
    navigator.geolocation.watchPosition = f => { setInterval(() => f({ coords: { longitude: -71.2289, latitude: 46.8005, accuracy: 5, speed: 0 }, timestamp: Date.now() }), 1000); return 1; };
    navigator.geolocation.getCurrentPosition = f => f({ coords: { longitude: -71.2289, latitude: 46.8005, accuracy: 5, speed: 0 }, timestamp: Date.now() });
  });
  const p = await x.newPage(); p.on('pageerror', e => console.log('PAGE ERROR', e.message)); p.on('console', m => /hear|watch/.test(m.text()) && console.log('log:', m.text().slice(0, 200)));
  await p.goto('http://localhost:' + srv.address().port + '/'); await p.waitForFunction('window.gpsHear&&window.__mbWear', null, { timeout: 30000 }); await wait(3000);
  const cmd = j => p.evaluate(j => { __mbWear(j); }, j);
  await cmd({ c: 'hello' }); await wait(500); console.log('an old watch app: nothing downloaded', await p.evaluate(() => !gpsHear.state.busy && !gpsHear.state.ready));
  let t = Date.now(); await cmd({ c: 'hello', ear: 1 }); await p.waitForFunction('gpsHear.state.ready', null, { timeout: 25000 }); console.log('listener here and checked in', Date.now() - t, 'ms');
  await cmd({ c: 'hello', ear: 1 }); console.log('watch told', await p.evaluate(() => __out.filter(o => o[0] === '/k/live').at(-1)[1].ear));
  t = Date.now(); await cmd({ c: 'mic' }); await p.evaluate(() => gpsHear.warm([-71.2289, 46.8005])); console.log('ready to listen in', Date.now() - t, 'ms');
  const R = {}, M = JSON.parse(fs.readFileSync(CLIPS)).filter((_, i) => i % step === +first);
  const quiet = Buffer.alloc(32000, 255).toString('base64'); await p.evaluate(() => { __out.length = 0; }); await cmd({ c: 'ear', a: quiet }); await p.waitForFunction(() => __out.some(o => /msg|list/.test(o[0]))); console.log('silence:', JSON.stringify(await p.evaluate(() => __out.find(o => /msg|list/.test(o[0]))[1])).slice(0, 120));
  for (const m of M) {
    const w = fs.readFileSync(path.join(dir, m.f)), u = Buffer.alloc((w.length - 44) >> 1); for (let i = 0; i < u.length; i++) u[i] = mulaw(w.readInt16LE(44 + i * 2));
    await p.evaluate(() => { __out.length = 0; }); t = Date.now(); await cmd({ c: 'ear', a: u.toString('base64') }); await p.waitForFunction(() => __out.some(o => /msg|list/.test(o[0])), null, { timeout: 30000 });
    const ms = Date.now() - t, o = await p.evaluate(() => __out.find(o => /msg|list/.test(o[0]))[1]), l = (o.l || []).map(a => a.n), hit = l.map(n => (' ' + nz(n) + ' ').includes(' ' + nz(m.p) + ' ')), q = R[m.l] ||= { first: 0, top3: 0, list: 0, of: 0, ms: 0 };
    q.first += !!hit[0]; q.top3 += hit.slice(0, 3).some(Boolean); q.list += hit.some(Boolean); q.of++; q.ms += ms; if (!hit.slice(0, 3).some(Boolean)) console.log('  ', m.l, m.p, '->', l.slice(0, 5).join(' | ') || o.t);
  }
  for (const q of Object.values(R)) q.ms = Math.round(q.ms / q.of); console.log(JSON.stringify(R), 'last', JSON.stringify(await p.evaluate(() => [gpsHear.state.last.ms, gpsHear.state.last.secs])));
  await x.close(); fs.rmSync(box, { recursive: true }); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
