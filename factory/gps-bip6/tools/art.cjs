// Paints the arrows and icons of the watch as small pictures, from the same shapes as the round watch. node tools/art.cjs
const { chromium } = require('playwright'), fs = require('fs'), path = require('path')
const out = path.join(__dirname, '../assets/bip-6/i'); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true })
const head = (x, y, d) => `<path d="M0 0 L32 34 L-32 34 Z" transform="translate(${x} ${y}) rotate(${d})" fill="C" stroke="C" stroke-width="6" stroke-linejoin="round"/>`
const stem = (d, w = 17) => `<path d="${d}" fill="none" stroke="C" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`
const flip = (s) => `<g transform="translate(120 0) scale(-1 1)">${s}</g>`
const A = {
  straight: stem('M60 112 V44') + head(60, 6, 0),
  right: stem('M34 112 V62 Q34 42 54 42 H80') + head(110, 42, 90),
  slight_right: stem('M42 112 V80 Q42 70 49 63 L72 40') + head(96, 16, 45),
  sharp_right: stem('M36 112 V38 Q36 20 50 32 L76 62') + head(97, 87, 136),
  uturn: stem('M90 112 V44 A25 25 0 0 0 40 44 V68') + head(40, 104, 180),
  round: stem('M40 68 A20 20 0 1 1 80 68 A20 20 0 1 1 40 68 M60 116 V88 M60 48 V34', 13) + head(60, 2, 0),
  arrive: '<path fill-rule="evenodd" d="M60 116 C36 84 24 68 24 46 A36 36 0 0 1 96 46 C96 68 84 84 60 116 Z M46 46 A14 14 0 1 0 74 46 A14 14 0 1 0 46 46 Z" fill="C"/>',
}
for (const k of ['right', 'slight_right', 'sharp_right']) A[k.replace('right', 'left')] = flip(A[k])
const o = (x, y, r) => `M${x - r} ${y} A${r} ${r} 0 1 1 ${x + r} ${y} A${r} ${r} 0 1 1 ${x - r} ${y} `
const I = { route: o(10, 35, 4.5) + o(34, 9, 4.5) + 'M15 35 H27 A7 7 0 0 0 27 22 H17 A7 7 0 0 1 17 9 H29', home: 'M6 21 L22 7 L38 21 M11 18 V37 H33 V18', work: 'M6 15 H38 V36 H6 Z M16 15 V9 H28 V15 M6 25 H38', near: 'M22 40 C12 28 9 23 9 17 A13 13 0 0 1 35 17 C35 23 32 28 22 40 Z ' + o(22, 17, 4.5), back: 'M14 8 L6 16 L14 24 M7 16 H27 A10 10 0 0 1 27 36 H14', mic: 'M15 11 A7 7 0 0 1 29 11 V20 A7 7 0 0 1 15 20 Z M8 21 A14 14 0 0 0 36 21 M22 35 V41', sound: 'M6 17 H13 L23 9 V35 L13 27 H6 Z M29 16 A9 9 0 0 1 29 28 M34 10 A17 17 0 0 1 34 34', muted: 'M6 17 H13 L23 9 V35 L13 27 H6 Z M29 17 L39 27 M39 17 L29 27', lost: o(22, 22, 16) + 'M29 15 L25 25 L15 29 L19 19 Z', end: 'M11 11 L33 33 M33 11 L11 33', cafe: 'M8 15 H31 V26 A9 9 0 0 1 22 35 H17 A9 9 0 0 1 8 26 Z M31 18 H34 A5 5 0 0 1 34 28 H30 M15 5 V9 M23 5 V9', pharmacy: 'M17 7 H27 V17 H37 V27 H27 V37 H17 V27 H7 V17 H17 Z', bakery: 'M9 20 A7 7 0 0 1 13 8 H31 A7 7 0 0 1 35 20 V36 H9 Z', food: 'M12 6 V16 A5 5 0 0 0 22 16 V6 M17 6 V38 M31 38 V6 C26 9 25 17 26 24 H31', bag: 'M9 15 H35 L37 38 H7 Z M15 15 V13 A7 7 0 0 1 29 13 V15', phone: 'M14 4 H30 A3 3 0 0 1 33 7 V37 A3 3 0 0 1 30 40 H14 A3 3 0 0 1 11 37 V7 A3 3 0 0 1 14 4 Z M20 34 H24' }
const C = { foot: '#ff4fd8', bike: '#2fe6ff', car: '#ff8a1f', gone: '#5b6684', dark: '#1a0616', soft: '#c7d2ee', white: '#ffffff', amber: '#ffb257', blue: '#8fc2ff' }
const jobs = []
for (const k in A) { for (const c of ['foot', 'bike', 'car', 'gone']) jobs.push([`${k}_${c}`, 140, 120, A[k], C[c]]); for (const c of ['foot', 'bike', 'car']) jobs.push([`${k}_${c}_s`, 54, 120, A[k], C[c]]); jobs.push([`${k}_dark`, 122, 120, A[k], C.dark], [`${k}_soft`, 36, 120, A[k], C.soft]) }
const ic = (k, n, size, c, w = 4) => jobs.push([n || k, size, 44, `<path d="${I[k]}" fill="none" stroke="C" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`, C[c]])
for (const k of ['home', 'work', 'near', 'back', 'sound', 'muted', 'end', 'route']) ic(k, '', 50, 'white')
ic('lost', '', 50, 'amber'); ic('mic', '', 54, 'dark', 4.4); ic('phone', '', 84, 'amber', 3); ic('near', 'spot', 84, 'amber', 3.4); ic('lost', 'seek', 110, 'amber', 3)
for (const k of ['home', 'work', 'near', 'cafe', 'pharmacy', 'bakery', 'food', 'bag']) ic(k, 'k_' + k, 46, 'blue')
jobs.push(['needle', 38, 38, '<path d="M19 4 L31 32 L19 25 L7 32 Z" fill="C"/>', C.white])
jobs.push(['big', 124, 150, '<path d="M75 12 L122 128 L75 102 L28 128 Z" fill="C" stroke="C" stroke-width="8" stroke-linejoin="round"/>', C.amber])
jobs.push(['done', 130, 130, '<path d="M65 120 C35 84 25 68 25 49 A40 40 0 0 1 105 49 C105 68 95 84 65 120 Z" fill="C"/><path d="M47 50 L60 63 L84 37" fill="none" stroke="#00240f" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>', '#3ddc84'])
;(async () => {
  const b = await chromium.launch(), p = await b.newPage()
  for (const [n, s, v, body, c] of jobs) { await p.setViewportSize({ width: s, height: s }); await p.setContent(`<style>body{margin:0}</style><svg style="display:block" width="${s}" height="${s}" viewBox="0 0 ${v} ${v}">${body.replace(/"C"/g, `"${c}"`)}</svg>`); await p.screenshot({ path: `${out}/${n}.png`, omitBackground: true }) }
  await b.close(); console.log(jobs.length, 'pictures')
})()
