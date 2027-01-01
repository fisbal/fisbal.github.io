// The whole app in a browser with a pretend watch and a pretend phone: every screen, every tap, English and French.
// node tools/check.cjs <folder for the pictures> [en|fr]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..'), out = process.argv[2] || root + '/dist/shots', scenes = fs.readFileSync(root + '/../gps-watch/app/src/shared/java/com/martinb/gpsos/watch/Scenes.java', 'utf8')
fs.mkdirSync(out, { recursive: true })
const LINE = JSON.parse('"' + scenes.match(/LINE = "(.*)";/)[1] + '"')
const STREETS = JSON.parse(fs.readFileSync(__dirname + '/streets.json', 'utf8')) // what wear.js sent for the real streets of Québec City
const fake = ['@zeppos/zml/base-page', '@zeppos/zml/base-side', '@zos/ui', '@zos/display', '@zos/interaction', '@zos/router', '@zos/sensor', '@zos/settings', '@zos/storage', '@zos/app', '@zos/app-service', '@zos/alarm', '@zos/notification']
const html = (fr) => `<meta charset=utf-8><style>@font-face{font-family:B;src:url(/assets/bip-6/fonts/b.ttf)}@font-face{font-family:M;src:url(/assets/bip-6/fonts/m.ttf)}body{margin:0;background:#333}#w{position:relative;width:390px;height:450px;overflow:hidden;border-radius:90px;background:#000;user-select:none}</style><div id=w></div>
<script type=importmap>{"imports":{${fake.map((f) => `"${f}":"/tools/fakewatch.js"`).join()},"./widths":"/page/widths.js"}}</script>
<script>window.french = ${fr}</script><script type=module>await document.fonts.load('20px B'); await document.fonts.load('20px M'); await import('/tools/fakewatch.js'); await import('/app-side/index.js'); await import('/page/index.js')</script>`
// the pretend phone: the same answers as ZeppLink.java and wear.js
let mode = 'yes', queue = [], heard = [], trip = ''
const put = (p, o) => queue.push(['/k/' + p, o])
const answer = (q, fr) => {
  heard.push(q.c)
  if (q.c === 'streets') put('streets', STREETS[q.k])
  if (q.c === 'trip') put('trip', { id: 'r1', g: LINE })
  if (q.c === 'near' || q.c === 'say') { put('ok', {}); put('list', { t: q.q || (fr ? 'Autour' : 'Nearby'), l: [['Café Krieghoff', '40 m', 'cafe', 46.8042, -71.2252], ['Boulangerie Artisanale Saint-Jean-Baptiste', '60 m', 'bakery', 46.8039, -71.2254], ['Brunet', '60 m', 'pharmacy', 46.8048, -71.226], ['Brasserie Cartier', '90 m', 'restaurant', 46.805, -71.226]].map(([n, s, k, la, lo]) => ({ n, s, k, la, lo })) }) }
  if (q.c === 'home') put('msg', { t: fr ? 'La maison n’est pas enregistrée. Ajoutez-la dans Mes lieux sur votre téléphone.' : 'Home is not saved yet. Add it in My places on your phone.' })
  if (q.c === 'end') put('done', {})
}
;(async () => {
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0], fr = /fr/.test(q.headers.referer || q.url)
    if (u === '/') { r.setHeader('content-type', 'text/html'); return r.end(html(/fr/.test(q.url))) }
    if (u === '/k') { let b = ''; q.on('data', (d) => (b += d)); return q.on('end', () => { if (mode === 'off') return r.destroy(); if (!/^[a-z0-9]{32}$/.test(q.headers['x-kelali'])) { r.statusCode = 403; return r.end('{}') } const j = JSON.parse(b); if (j.c === 'peek') { heard.push('peek'); return r.end(JSON.stringify(mode === 'old' ? { s: 'yes', m: [] } : mode === 'yes' ? { s: 'yes', trip } : { s: 'no' })) } if (mode !== 'yes') return r.end(JSON.stringify({ s: mode === 'old' ? 'yes' : mode, m: [] })); if (j.c) answer(j, fr); r.end(JSON.stringify({ s: 'yes', m: queue })); queue = [] }) }
    let f = path.join(root, u); if (!fs.existsSync(f)) f += '.js'; if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() }
    r.setHeader('content-type', f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); r.end(fs.readFileSync(f))
  })
  await new Promise((ok) => srv.listen(0, ok))
  const b = await chromium.launch()
  let wrong = 0
  const one = async (fr) => {
    const p = await b.newPage({ viewport: { width: 390, height: 450 } }), bad = [], tag = fr ? 'fr-' : ''
    const ok = (what, yes) => { if (!yes) wrong++; console.log(yes ? '  ok ' : '  BAD', tag + what) }
    p.on('pageerror', (e) => bad.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/ERR_EMPTY/.test(m.text()) && bad.push(m.text()))
    const wait = (ms) => p.waitForTimeout(ms), tap = (x, y) => p.mouse.click(x, y), at = () => p.evaluate(() => page.state.screen), log = () => p.evaluate(() => log.splice(0)), shot = async (n) => { await wait(60); await p.screenshot({ path: `${out}/${tag}${n}.png` }) }
    const live = async (o) => { put('live', { nav: true, lang: fr ? 'fr' : 'en', mode: 'foot', snd: true, lat: 46.803898, lng: -71.225537, h: 49, kmh: 5, id: 'r1', i: 2, t: 'turn', m: 'left', ds: '80 m', d: 80, leg: 523, s: 60, r: 'Av. De Salaberry', eta: '10:28', km: '1.5 km', nm: 'right', nd: '22 m', ...o }); await wait(1250) }
    const until = async (f, ms = 3000) => { for (let i = 0; i < ms / 50; i++) { if (await f()) return true; await wait(50) } return false }
    queue = []; heard = []; mode = 'ask'
    trip = ''; await p.goto(`http://localhost:${srv.address().port}/?${fr ? 'fr' : 'en'}`)
    await p.waitForFunction(() => window.page && window.side, null, { timeout: 8000 }).catch(() => console.log(bad))
    ok('asks for a yes on the phone', await until(async () => (await at()) === 'note')); await shot('01-connect')
    mode = 'yes'; await tap(195, 380); await wait(1300)
    ok('start', (await at()) === 'start' && heard.includes('hello')); await shot('02-start')
    const says = (r) => until(() => p.evaluate((r) => new RegExp(r).test(w.textContent), r), 8000)
    ok('the start screen says what is missing', await says('Auto-open is off|Ouverture auto éteinte'))
    await tap(195, 432); ok('link screen', (await at()) === 'link' && await says('connected|relié')); await shot('02-link-off')
    await p.evaluate(() => swipe()); mode = 'old'; ok('old phone app', await says('update Kelali|mise à jour')); mode = 'off'; ok('phone app closed', await says('open Kelali OS|ouvrez Kelali')); await shot('02-start-closed'); mode = 'yes'
    await tap(107, 360); ok('nearby waits', (await at()) === 'wait'); await shot('03-wait')
    ok('nearby', await until(async () => (await at()) === 'list')); await shot('04-nearby')
    await tap(195, 405); await shot('05-nearby-more')
    await tap(195, 110); ok('a place is asked for', await until(() => heard.includes('go')))
    await live({}); ok('trip starts', (await at()) === 'turn'); await shot('06-turn')
    await wait(1200); await tap(195, 200); ok('map', (await at()) === 'map'); await shot('07-map')
    ok('the line has come', heard.includes('trip') && (await p.evaluate(() => page.state.way.near.length)) > 20)
    ok('the streets have come', await until(() => p.evaluate(() => page.state.town.near && page.state.town.near.s.length > 50))); await shot('07-map-100')
    await tap(195, 300); ok('zoom out', (await p.evaluate(() => page.state.zoom)) === 2); await shot('08-map-200'); await tap(195, 300); ok('the bigger streets have come', await until(() => p.evaluate(() => page.state.town.far && page.state.town.far.s.length > 50), 8000)); await shot('08-map-500'); await tap(195, 120); await tap(195, 120)
    await tap(336, 384); ok('menu', (await at()) === 'menu'); await shot('09-menu')
    await tap(107, 140); await wait(100); ok('sound off', await until(() => heard.includes('sound'))); await shot('10-muted')
    await tap(283, 140); ok('full route', await p.evaluate(() => page.state.whole)); await shot('11-whole')
    await p.evaluate(() => swipe()); ok('swipe goes back', (await at()) === 'turn'); await log()
    await live({ d: 18, ds: '20 m' }); ok('two short buzzes for left', (await until(async () => (await p.evaluate(() => log.length)) === 2)) && (await log()).every((x) => x === 'buzz s')); await shot('12-now-20m')
    await live({ d: 8, ds: '10 m' }); await shot('13-now'); ok('one buzz per turn', !(await log()).length)
    await live({ mode: 'drive', i: 3, m: 'right', d: 110, ds: '110 m', leg: 400, kmh: 38, r: 'Rue Saint-Paul', s: 14 }); await shot('14-drive')
    await live({ mode: 'drive', i: 4, m: 'uturn', d: 30, ds: '30 m', kmh: 0, s: 16, r: 'Boulevard Mathieu' }); ok('standing still is not turning', !(await log()).length); await shot('15-standing')
    await live({ mode: 'drive', i: 4, m: 'uturn', d: 30, ds: '30 m', kmh: 12, s: 9 }); await wait(700); ok('three buzzes to turn around', (await log()).length === 3); await shot('16-uturn')
    for (const [t, m] of [['turn', 'slight left'], ['turn', 'sharp right'], ['roundabout', 'right'], ['new name', 'straight'], ['arrive', '']]) { await live({ mode: 'bike', i: 5, t, m, d: 1250, ds: '1.3 km', r: 'Boulevard René-Lévesque Ouest', nm: 'slight right', nd: '120 m' }); await shot('17-' + (t + '-' + m).replace(/ /g, '-')) }
    mode = 'off'; ok('says when the phone is away', await until(() => p.evaluate(() => /not in reach|hors de portée/.test(w.textContent)), 16000)); await shot('18-away'); mode = 'yes'
    put('done', { arrived: true, r: 'Av. Honoré-Mercier', s: fr ? 'à votre gauche' : 'on your left', d: '2.0 km · 27 min' }); ok('arrived', await until(async () => (await at()) === 'arrived', 9000)); await shot('19-arrived')
    await tap(195, 200); ok('start again', (await at()) === 'start')
    await tap(107, 237); ok('a note from the phone', await until(async () => (await at()) === 'note')); await shot('20-note'); await tap(195, 380)
    await p.evaluate(() => (spoken = 'Château Frontenac')); await tap(195, 110); ok('spoken place', await until(async () => (await at()) === 'list' && heard.includes('say')))
    await p.evaluate(() => swipe()); await tap(283, 360); ok('save this spot', (await at()) === 'mark'); await shot('21-mark')
    await p.evaluate(() => (gps = [46.8039, -71.2255])); await wait(1200); await shot('22-mark-ready'); await tap(195, 336); ok('kept', (await at()) === 'lost' && !!(await p.evaluate(() => kept.start)))
    await p.evaluate(() => (gps = [46.8079, -71.2255])); await wait(1200); ok('445 m to start', /450 m|440 m/.test(await p.evaluate(() => w.textContent))); await shot('23-lost')
    await log(); await tap(195, 380); await wait(300); ok('a short touch on SOS does nothing', !(await log()).some((x) => /launch/.test(x)))
    await p.mouse.move(195, 360); await p.mouse.down(); await wait(3200); await p.mouse.up(); ok('three seconds open the phone screen', (await log()).includes('launch 9'))
    await p.evaluate(() => swipe()); mode = 'off'; await tap(283, 237); ok('says to open the phone app', await until(async () => (await at()) === 'note', 14000)); await shot('24-closed')
    // the app is closed on the watch, then a trip begins on the phone
    mode = 'yes'; await p.evaluate(() => swipe()); await log(); await p.evaluate(() => { kept.stay = 0; page.stay() })
    ok('asks once for the background part, and starts it', (await log()).join() === 'permission,service app-service/trip' && await until(() => p.evaluate(() => !!window.service)))
    await p.evaluate(() => page.stay()); ok('not started twice', !(await log()).length)
    await p.evaluate(() => { kept.ver = '0.4.0'; page.stay() }); ok('after an update the old background part is replaced', await until(async () => (await p.evaluate(() => log.join())) === 'stop app-service/trip,service app-service/trip', 4000)); await log()
    heard = []; await p.evaluate(() => perMinute()); await wait(300); ok('rests while the app is open', !heard.includes('peek'))
    await p.evaluate(() => page.onDestroy()); await wait(2200); heard = []; await wait(2500); ok('closed: the phone is left alone ' + heard, !heard.length)
    await p.evaluate(() => { perMinute() }); await wait(600); ok('closed: one look, no trip', heard.join() === 'peek' && !(await log()).length)
    const first = await p.evaluate(() => { const n = Date.now.bind(Date); Date.now = () => n() + 55000; return service.asked })
    ok('asks again at once after an empty answer', await until(() => p.evaluate((t) => service.asked > t + 50000, first), 6000))
    trip = 't1'; ok('a trip opens the app', await until(async () => (await p.evaluate(() => log.join())) === 'alarm page/index trip', 6000)); await log()
    await p.evaluate(() => { perMinute() }); await wait(300); ok('not opened: a buzz with a button', /^notify (Your trip has started|Votre trajet commence)$/.test((await log()).join()))
    await p.evaluate(() => { perMinute() }); await wait(300); ok('then quiet', !(await log()).length)
    await p.evaluate(() => (side.open = Date.now())); trip = 't2'; await p.evaluate(() => { perMinute() }); await wait(300); ok('the next trip opens it again, also when the goodbye was lost', (await log()).join() === 'alarm page/index trip')
    await p.evaluate(() => { page.onInit(); page.build() }); ok('connected', await says('Phone connected|Téléphone relié')); await shot('26-start-linked'); await tap(195, 432); await wait(400); await shot('27-link-on')
    ok('the link screen tells what was done', await says('alarm 1') && await says(' s, (trip|trajet)')); await p.evaluate(() => page.onDestroy())
    trip = ''; await p.evaluate(() => { page.onInit('trip'); page.build() }); await wait(200); await log(); heard = []; await live({}); ok('the phone hears that the trip is shown', await until(() => heard.includes('seen'))); ok('opened by the alarm: the turn, and a buzz', (await at()) === 'turn' && (await log()).includes('buzz l')); await shot('25-opened')
    const cut = await p.evaluate(() => window.cut || []), most = await p.evaluate(() => bytes)
    ok('nothing cut off ' + cut, !cut.length); ok('largest message ' + most + ' bytes', most < 8000); ok('no errors ' + bad.join(' | '), !bad.length)
    await p.close()
  }
  const only = process.argv[3]; if (only !== 'fr') await one(false); if (only !== 'en') await one(true)
  await b.close(); srv.close()
  console.log(wrong ? wrong + ' wrong' : 'all good'); process.exit(wrong ? 1 : 0)
})()
