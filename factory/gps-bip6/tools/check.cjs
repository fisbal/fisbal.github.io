// Runs the watch page in a browser with a pretend watch and a pretend phone, and takes pictures. node tools/check.cjs <folder for the pictures>
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path')
const root = path.join(__dirname, '..'), out = process.argv[2] || root + '/dist/shots'
fs.mkdirSync(out, { recursive: true })
const html = `<meta charset=utf-8><style>@font-face{font-family:B;src:url(/assets/bip-6/fonts/b.ttf)}@font-face{font-family:M;src:url(/assets/bip-6/fonts/m.ttf)}body{margin:0;background:#333}#w{position:relative;width:390px;height:450px;overflow:hidden;border-radius:90px;background:#000}</style><div id=w></div>
<script type=importmap>{"imports":{"@zeppos/zml/base-page":"/tools/fakewatch.js","@zos/ui":"/tools/fakewatch.js","@zos/display":"/tools/fakewatch.js","@zos/fs":"/tools/fakewatch.js","@zos/device":"/tools/fakewatch.js","./demo":"/page/demo.js"}}</script>
<script>window.assets = s => s[0] === '/' ? s : '/assets/bip-6/' + s
window.phone = (q, page) => new Promise(ok => setTimeout(() => { ok({ ok: true, got: 800, made: 120 }); const on = {}; setTimeout(() => { page.onReceivedFile({ filePath: '/tools/ground720.png', params: { type: 'map' }, on: (k, f) => (on[k] = f) }); let n = 0; const t = setInterval(() => { on.progress({ data: { loadedSize: ++n, fileSize: 10 } }); if (n === 10) { clearInterval(t); on.change({ data: { readyState: 'transferred' } }) } }, 150) }, 100) }, 900))</script>
<script type=module>await document.fonts.load('20px B'); await document.fonts.load('20px M'); await import('/page/index.js')</script>`
const srv = http.createServer((q, r) => { const u = q.url.split('?')[0]; if (u === '/') { r.setHeader('content-type', 'text/html'); return r.end(html) }; let f = path.join(root, u); if (!fs.existsSync(f)) f += '.js'; if (!fs.existsSync(f)) { r.statusCode = 404; return r.end() } r.setHeader('content-type', f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); r.end(fs.readFileSync(f)) }).listen(0, async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 390, height: 450 } }), bad = []
  p.on('pageerror', (e) => bad.push(e.message)); p.on('console', (m) => m.type() === 'error' && bad.push(m.text()))
  await p.goto('http://localhost:' + srv.address().port)
  for (const [n, t] of [['1-drawn', 5000], ['2-picture', 9000], ['3-sending', 5400], ['4-phone-picture', 4000], ['5-result', 9000]]) { await p.waitForTimeout(t); await p.screenshot({ path: `${out}/${n}.png` }) }
  const last = await p.evaluate(() => page.state.out), done = await p.evaluate(() => page.state.done), cut = await p.evaluate(() => window.cut || [])
  console.log(last, { done, cut, bad })
  await b.close(); srv.close()
  if (bad.length || !done || cut.length || last.some((x) => !x || /error/.test(x))) process.exit(1)
})
