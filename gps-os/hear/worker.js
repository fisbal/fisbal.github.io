/* Kelali OS · hears a place name on this device. The voice never leaves the phone.
   Model: facebook/wav2vec2-xlsr-53-espeak-cv-ft (Apache 2.0), 8-bit ONNX copy, kept in the cache "gpsos-hear" (hear.js asks for it on Wi-Fi). */
importScripts('../lanecam/ort.js', 'sound.js');
const at = self.location.href.replace(/[^/]*$/, ''), MODEL = 'https://huggingface.co/KraZho/wav2vec2-xlsr-53-espeak-cv-ft-ONNX-int8/resolve/65a4450e0c663fd15a8e288660246ee8cd3890ab/onnx/model_quantized.onnx';
const SUM = '4a37c09cf848075f9d35e7b9e28418615a1514066009000b5bca9e338313c7bf', KEY = 'https://gpsos.local/hear/1', BOX = 'gpsos-hear';
let ses = null, S = null, vocab = null, tree = null, count = 0;
const need = async r => { if (!r.ok) throw new Error(r.url + ' ' + r.status); return r; };
const SIZE = 355377040, CUT = 16e6, parts = Math.ceil(SIZE / CUT);
async function whole(box) { const buf = new Uint8Array(SIZE); for (let i = 0; i < parts; i++) { const r = await box.match(KEY + '/' + i); if (!r) return null; buf.set(new Uint8Array(await r.arrayBuffer()), i * CUT); } return buf; }
async function get() { // in pieces: a lost connection goes on where it stopped. Every byte is checked once at the end.
  const box = await caches.open(BOX); if (await box.match(KEY)) return true;
  for (let i = 0; i < parts; i++) {
    if (await box.match(KEY + '/' + i)) continue;
    const from = i * CUT, to = Math.min(SIZE, from + CUT), b = await (await need(await fetch(MODEL, { headers: { Range: `bytes=${from}-${to - 1}` } }))).arrayBuffer(); if (b.byteLength !== to - from) throw new Error('a piece of the listener is not whole');
    await box.put(KEY + '/' + i, new Response(b)); postMessage({ part: Math.round((i + 1) / parts * 100) });
  }
  const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await whole(box)))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (sum !== SUM) { await caches.delete(BOX); throw new Error('the listener arrived damaged'); }
  await box.put(KEY, new Response('ok')); return true;
}
const sounds = () => S ||= (async () => { const [v, w] = await Promise.all(['vocab.json', 'words.txt'].map(async f => (await need(await fetch(at + f))).text())); vocab = JSON.parse(v); return hearSound.make(vocab, w); })().catch(e => { S = null; throw e; });
const open = () => ses ||= (async () => {
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { mjs: at + '../lanecam/ort-wasm.js', wasm: at + '../lanecam/ort.wasm' };
  ort.env.wasm.wasmBinary = await (await need(await fetch(at + '../lanecam/ort.wasm'))).arrayBuffer();
  const box = await caches.open(BOX), m = await box.match(KEY) && await whole(box); if (!m) throw new Error('no listener yet');
  return ort.InferenceSession.create(m, { executionProviders: ['wasm'] });
})().catch(e => { ses = null; throw e; });
function voice(u) { // the watch sends 8-bit mu-law, 16000 a second. Cut the silence around the words, then even out the loudness.
  const a = new Float32Array(u.length); let m = 0;
  for (let i = 0; i < u.length; i++) { const v = ~u[i] & 255, t = (((v & 15) << 3) + 132 << (v >> 4 & 7)) - 132; a[i] = (v & 128 ? -t : t) / 32768; m += a[i]; }
  m /= a.length; const B = 320, e = []; for (let i = 0; i + B <= a.length; i += B) { let s = 0; for (let k = 0; k < B; k++) s += (a[i + k] - m) ** 2; e.push(Math.sqrt(s / B)); }
  const low = [...e].sort((p, q) => p - q), floor = low[e.length >> 3] || 0, top = low[Math.floor(e.length * .97)] || 0, cut = Math.max(floor * 2, top * .06, .0008);
  let f = e.findIndex((v, i) => v > cut && (e[i + 1] || 0) > cut), l = e.length - 1; while (l > f && !(e[l] > cut && e[l - 1] > cut)) l--;
  if (f < 0 || top < .0015 || l - f < 6) return null;
  const s = a.slice(Math.max(0, (f - 12) * B), Math.min(a.length, (l + 16) * B)); let q = 0, d = 0; for (const v of s) q += v; q /= s.length; for (const v of s) d += (v - q) ** 2; d = Math.sqrt(d / s.length) + 1e-7;
  for (let i = 0; i < s.length; i++) s[i] = (s[i] - q) / d; return s;
}
const jobs = {
  get, open: async () => { await Promise.all([open(), sounds()]); return true; },
  names: async ({ list }) => { tree = hearSound.tree(list, await sounds()); count = list.length; return count; },
  hear: async ({ pcm }) => {
    const t0 = performance.now(), a = voice(pcm); if (!a) return { quiet: true };
    const s = await open(), snd = await sounds(); if (!tree) throw new Error('no names'); const r = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', a, [1, a.length]) }))[s.outputNames[0]], [, T, W] = r.dims, t1 = performance.now();
    const v = hearSound.find(r.data, T, W, vocab['<pad>'], tree, count, snd), o = [...v.keys()].sort((p, q) => v[q] - v[p]).slice(0, 40).map(i => [i, +v[i].toFixed(2)]);
    return { best: o, secs: +(a.length / 16000).toFixed(1), ms: [Math.round(t1 - t0), Math.round(performance.now() - t1)] };
  }
};
let line = Promise.resolve(); // one thing at a time
onmessage = ({ data: d }) => { line = line.then(async () => { try { postMessage({ id: d.id, ok: await jobs[d.op](d) }); } catch (e) { postMessage({ id: d.id, err: String(e?.message || e) }); } }); };
