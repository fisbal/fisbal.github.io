// SUNMusic: a text goes in, a sung song comes out. The singer is a replaceable engine (see ENGINES).
// Engines need programs or web services, so they run in the installed desktop app; everything else works in the browser.
const VOICES = { woman: ['Woman', 'warm soulful female lead vocal'], man: ['Man', 'warm soulful male lead vocal'], duet: ['Duet', 'male and female duet vocals'], choir: ['Choir', 'full choir vocals, rich harmonies'] };
const FILES = 'https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF/resolve/main/';
// Exact sizes and checksums, so a broken or changed download is never run.
const PARTS_OWN = [
  ['engine.zip', 137805556, '636f1d9bb7b8966f0a0c35dfad0f19edb122cb6e79f7d9a00232f4b51e7b4108', 'https://github.com/ace-step/acestep.vst3/releases/download/v0.1.0/acestep-windows-x64.zip'],
  ['vae-BF16.gguf', 337420928, '0599862ac5d15cd308e1d2e368373aea6c02e25ebd1737ad4a4562a0901b0ef8'], ['acestep-5Hz-lm-0.6B-Q8_0.gguf', 709846656, 'bdaf9e292d4470f31c19cafeaca1b74936a114667e3a85e5d33b65247e9908ec'],
  ['Qwen3-Embedding-0.6B-Q8_0.gguf', 784144960, '972f23255e46adfe744a0eb9a0039f3c63988f65753b0968d776e8b27168c321'], ['acestep-v15-turbo-Q8_0.gguf', 2549528000, '288f708a61cfc241013a98a62f98ba331f83fe34d0d3559acdd9b0f6a2f7cd6b']];
let desk = null, inst = 'unavailable', G = { phase: '', msg: '', frac: 0, stop: null, own: false, home: '', win: true }, EN = {}; try { EN = JSON.parse(LS.get('studio-engine') || '{}'); } catch { }
const saveEN = () => LS.set('studio-engine', JSON.stringify(EN)), P2 = (...a) => a.join(G.win ? '\\' : '/'), dir = () => P2(G.home, 'StudioManager');

/* ---------- running programs on the computer, only in the installed app ---------- */
function runIt(cmd, args, { input, line, slow } = {}) { // no command line shell: every argument stays an argument
  let ch; const p = new Promise((ok, no) => { let out = '', err = ''; ch = desk.childProcess.spawn(cmd, args); ch.stdout.on('data', d => { out = (out + d).slice(-2e5); line?.(d); }); ch.stderr.on('data', d => { err = (err + d).slice(-4000); line?.(d); }); ch.on('error', no); ch.on('close', code => code === 0 ? ok(out) : no(new Error(tidy(err || out) || `${cmd} stopped (${code})`))); if (input !== undefined) ch.stdin.write(input).then(() => ch.stdin.end()).catch(no); });
  p.child = ch; return p;
}
const tidy = s => { const l = s.trim().split('\n').filter(Boolean); try { const j = JSON.parse(l.at(-1)); return j.error?.message || j.error || l.at(-1); } catch { return (l.at(-1) || '').replace(/^curl: \(\d+\) /, '').slice(0, 200); } };
const okUrl = u => { const x = new URL(u); if (!/^https?:$/.test(x.protocol) || x.username) throw new Error('That address is not valid.'); if (x.protocol === 'http:' && !/^(127\.0\.0\.1|localhost)$/.test(x.hostname)) throw new Error('Use an https address for a server on the internet.'); return x.href.replace(/\/$/, ''); };
let tmpN = 0;
async function http(url, { json, out, head, max = 7200, line } = {}) { // bodies go through files, secrets through standard input, never the command line
  const a = ['-sS', '--fail-with-body', '-L', '-m', String(max), '-K', '-']; let body; if (json) { body = P2(dir(), `ask${++tmpN}.json`); await desk.fs.writeFile(body, JSON.stringify(json), 'utf8'); a.push('-H', 'Content-Type: application/json', '--data-binary', '@' + body); } if (out) a.push('-o', out); a.push(url);
  const p = runIt(G.win ? 'curl.exe' : 'curl', a, { input: head ? `header = "${head}"\n` : '\n', line }); G.child = p.child;
  try { return await p; } catch (e) { if (out) { const t = await desk.fs.readFile(out, 'utf8').then(x => x.slice(0, 2000)).catch(() => ''); const m = tidy(t); if (m && m.length < 200 && /^[\x20-\x7e]+$/.test(m)) throw new Error(m); } throw e; } finally { G.child = null; if (body) desk.fs.rm(body).catch(() => { }); }
}
async function slurp(path) { // big files are read in parts, as small as the app allows
  try { return await desk.fs.readFile(path); } catch (e) { if (!/^EFBIG/.test(e.message)) throw e; } const { size } = await desk.fs.stat(path), all = new Uint8Array(size), part = path + '.part', url = 'file:///' + encodeURI(path.replace(/\\/g, '/').replace(/^\//, '')); let step = 8e6;
  for (let i = 0; i < size;) { await runIt(G.win ? 'curl.exe' : 'curl', ['-sS', '-r', `${i}-${Math.min(size, i + step) - 1}`, '-o', part, url]); try { const b = await desk.fs.readFile(part); all.set(b, i); i += b.length; } catch (e) { if (!/^EFBIG/.test(e.message) || step < 3e5) throw e; step /= 2; } } desk.fs.rm(part).catch(() => { }); return all;
}

// A key is kept on this computer only, locked with the Windows account. It never enters the song or the cloud.
const ps = (code, input) => runIt('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { input }), keys = {};
async function keepKey(name, v) { if (!/^[\w.\-:\/~+=]{8,900}$/.test(v)) throw new Error('That does not look like a key.'); keys[name] = v; const f = P2(dir(), name + '.key'); if (G.win) await desk.fs.writeFile(f, (await ps('$s=[Console]::In.ReadLine(); ConvertFrom-SecureString (ConvertTo-SecureString $s -AsPlainText -Force)', v + '\n')).trim(), 'utf8'); else toast('The key is remembered until you close the app.'); EN[name] = true; saveEN(); }
async function key(name) { if (keys[name]) return keys[name]; const f = P2(dir(), name + '.key'); if (!EN[name] || !G.win || !await desk.fs.exists(f)) return ''; return keys[name] = (await ps('$s=ConvertTo-SecureString ([Console]::In.ReadLine()); [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))', (await desk.fs.readFile(f, 'utf8')).trim() + '\n')).trim(); }

/* ---------- the engines ---------- */
const say = (msg, frac = G.frac) => { msg = (G.pre || '') + msg; G.msg = msg; G.frac = frac; const m = $('#g-msg'), b = $('#g-bar'); if (m) m.textContent = msg; if (b) b.style.width = frac * 100 + '%'; };
const nap = ms => new Promise(r => setTimeout(r, ms));
let server = null;
async function startOwn() {
  const url = 'http://127.0.0.1:8085'; if (server) return url; say('Waking the singer', .02); const m = n => P2(dir(), 'models', n), mine = {}; let log = '';
  const p = runIt(P2(dir(), 'engine', 'ace-server.exe'), ['--lm', m(PARTS_OWN[2][0]), '--embedding', m(PARTS_OWN[3][0]), '--dit', m(PARTS_OWN[4][0]), '--vae', m(PARTS_OWN[1][0]), '--host', '127.0.0.1', '--port', '8085', '--mp3-bitrate', '320', '--sleep', '120', ...(EN.fast ? [] : ['--no-fa'])], { line: d => { log = (log + d).slice(-600); G.hear?.(d); } });
  server = mine; mine.child = p.child; p.catch(e => { mine.err = e; }).finally(() => { if (server === mine) server = null; mine.gone = true; });
  for (let i = 0; i < 240; i++) { await nap(500); if (mine.gone) throw new Error('The singer could not start. ' + (mine.err?.message || '')); try { if (/ok/.test(await http(url + '/health', { max: 3 }))) return url; } catch { } } throw new Error('The singer did not wake up in two minutes.');
}
const ENGINES = {
  own: { name: 'Our own singer', note: 'ACE-Step 1.5, on this computer', ready: () => G.own,
    async sing(q) { const u = await startOwn(), a = P2(dir(), 'plan.json'), b = P2(dir(), 'song.bin'), want = Math.round(q.duration * 5); let codes = 0;
      G.hear = d => { const x = /(\d+) total codes/.exec(d), s = /Step (\d+)\/(\d+)/.exec(d); if (x) say('Composing the melody', .05 + .45 * Math.min(1, x[1] / want)); if (s) say('Singing and playing', .5 + .4 * s[1] / s[2]); if (/VAE/.test(d)) say('Recording. This last step takes several minutes', .92); };
      try { say('Reading your words', .04); await http(u + '/lm', { json: { caption: q.caption, lyrics: q.lyrics, bpm: q.bpm, duration: q.duration, keyscale: q.key, timesignature: '4', vocal_language: q.lang }, out: a }); const plan = JSON.parse(await desk.fs.readFile(a, 'utf8')); say('Singing and playing', .5); await http(u + '/synth?wav=1', { json: Array.isArray(plan) ? plan[0] : plan, out: b }); say('Listening back', .97); return [unpack(await slurp(b))]; } finally { G.hear = null; } } },
  server: { name: 'My own server', note: 'ACE-Step 1.5 on a rented graphics card', ready: () => !!EN.url,
    async sing(q) { const u = okUrl(EN.url), k = await key('server'), head = k ? 'Authorization: Bearer ' + k : ''; const ask1 = async (p, json) => { const r = JSON.parse(await http(u + p, { json, head, max: 120 })); if (r.error) throw new Error(r.error); return r.data; };
      say('Sending the song', .05); const t = await ask1('/release_task', { prompt: q.caption, lyrics: q.lyrics, vocal_language: q.lang, bpm: q.bpm, key_scale: q.key, time_signature: '4', audio_duration: q.duration, thinking: true, batch_size: 2, audio_format: 'flac' });
      for (let i = 0; i < 1200; i++) { await nap(3000); if (G.off) throw new Error('Stopped.'); say('The server is singing', Math.min(.9, .1 + i * .02)); const [r] = await ask1('/query_result', { task_id_list: [t.task_id] }); if (r?.status === 2) throw new Error('The server could not make this song.'); if (r?.status === 1) { const list = JSON.parse(r.result), all = []; for (const [j, x] of list.entries()) { const f = P2(dir(), `song${j}.bin`); await http(new URL(x.file, u + '/').href, { out: f, head }); all.push(unpack(await slurp(f))); } return all; } } throw new Error('The server took too long.'); } },
  lyria: { name: 'Google Lyria', note: 'about $0.08 a song on your own Google account', ready: () => !!EN.lyria,
    async sing(q) { const f = P2(dir(), 'lyria.json'); say('Google Lyria is singing', .3); await http('https://generativelanguage.googleapis.com/v1beta/interactions', { json: { model: 'lyria-3.5', input: `${q.lang === 'fr' ? 'Crée une chanson complète en français' : 'Create a full song'}, ${Math.round(q.duration / 6) / 10} minutes. Style: ${q.caption}. ${q.bpm} BPM, ${q.key}.\nSing exactly these lyrics:\n\n${q.lyrics}` }, out: f, head: 'x-goog-api-key: ' + await key('lyria'), max: 600 });
      const r = JSON.parse(new TextDecoder().decode(await slurp(f))), a = (r.steps || []).filter(s => s.type === 'model_output').flatMap(s => s.content || []).filter(c => c.type === 'audio' && c.data); if (!a.length) throw new Error('Google sent no audio back. Try other words.'); return a.map(x => Uint8Array.from(atob(x.data), c => c.charCodeAt(0))); } }
};
function unpack(b) { // some answers carry the sound and a second part in one envelope
  if (b[0] !== 45 || b[1] !== 45) return b; const txt = (a, z) => String.fromCharCode(...b.subarray(a, Math.min(z, a + 2000))), find1 = (s, from) => { const w = [...s].map(c => c.charCodeAt(0)); outer: for (let i = from; i < b.length - w.length; i++) { for (let j = 0; j < w.length; j++) if (b[i + j] !== w[j]) continue outer; return i; } return -1; };
  const line = txt(0, 200).split('\r\n')[0]; let at = 0; while (at >= 0) { const h = find1('\r\n\r\n', at); if (h < 0) break; const z = find1('\r\n' + line, h + 4), type = txt(at, h); if (/audio\//i.test(type)) return b.slice(h + 4, z < 0 ? b.length : z); at = z < 0 ? -1 : z + 2; } throw new Error('The engine answered without sound.');
}

/* ---------- setting up our own singer ---------- */
async function setup() {
  const say1 = await desk.permissions.request(['full-access']); if (say1['full-access'] === 'denied') { await desk.permissions.manage(); if (await desk.permissions.state('full-access') !== 'granted') return; } await home(); if (!G.win) return toast('Our own singer is ready for Windows only. Use a server on this computer.');
  G.phase = 'setup'; G.off = false; draw(); const total = PARTS_OWN.reduce((n, x) => n + x[1], 0); let before = 0;
  try {
    for (const d of ['models', 'engine']) await desk.fs.mkdir(P2(dir(), d), { recursive: true });
    for (const [name, size, sum, url] of PARTS_OWN) { const f = url ? P2(dir(), name) : P2(dir(), 'models', name), got = async p => (await desk.fs.stat(p).catch(() => ({ size: 0 }))).size;
      if (await got(f) !== size) { const tmp = f + '.part'; const tick = setInterval(async () => { const g = await got(tmp); say(`Downloading ${((before + g) / 1e9).toFixed(1)} of ${(total / 1e9).toFixed(1)} GB`, (before + g) / total); }, 1000);
        try { if (await got(tmp) !== size) { const p = runIt('curl.exe', ['-sS', '-f', '-L', '--retry', '8', '--retry-delay', '3', '-C', '-', '-o', tmp, url || FILES + name]); G.child = p.child; await p; } } finally { clearInterval(tick); G.child = null; }
        say(`Checking ${name}`, (before + size) / total); const h = await runIt('certutil.exe', ['-hashfile', tmp, 'SHA256']); if (!h.replace(/\s/g, '').toLowerCase().includes(sum)) { await desk.fs.rm(tmp); throw new Error(`${name} arrived damaged. Press the button again.`); } await desk.fs.rename(tmp, f); }
      before += size; }
    say('Unpacking', 1); await runIt('tar.exe', ['-xf', P2(dir(), 'engine.zip'), '-C', P2(dir(), 'engine')]); G.own = true; EN.kind = 'own'; saveEN(); toast('The singer is ready.');
  } catch (e) { toast(G.off ? 'Download paused. Press the button to go on from there.' : 'Setup stopped: ' + e.message); }
  G.phase = ''; draw();
}
async function home() { if (G.home) return; G.win = await desk.os.platform() === 'win32'; G.home = await desk.os.homedir(); await desk.fs.mkdir(dir(), { recursive: true }); await look(); }
async function look() { const has = await Promise.all(PARTS_OWN.slice(1).map(async ([n, size]) => (await desk.fs.stat(P2(dir(), 'models', n)).catch(() => ({}))).size === size)); G.own = has.every(Boolean) && await desk.fs.exists(P2(dir(), 'engine', 'ace-server.exe')); }
function appIcon() { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 256, 256); g.addColorStop(0, '#ffe9a8'); g.addColorStop(.5, '#d59a2c'); g.addColorStop(1, '#8a5a12'); x.fillStyle = '#0b0c0e'; x.beginPath(); x.roundRect(8, 8, 240, 240, 54); x.fill(); x.strokeStyle = x.fillStyle = g; x.lineWidth = 12; x.stroke(); x.lineCap = 'round'; x.lineWidth = 15; [[62, 14], [88, 34], [114, 52], [140, 26]].forEach(([a, h]) => { x.beginPath(); x.moveTo(a, 128 - h); x.lineTo(a, 128 + h); x.stroke(); }); x.fillStyle = '#25d3e6'; x.beginPath(); x.moveTo(164, 92); x.lineTo(208, 128); x.lineTo(164, 164); x.fill(); return c.toDataURL('image/png'); }
async function singerStart() { try { desk = await window.claude?.use?.('desktop') || null; } catch { } if (!desk) return; if (desk.fs) { inst = 'app'; desk.app?.dock.setIcon(appIcon()).catch(() => { }); try { if (await desk.permissions.state('full-access') === 'granted') await home(); } catch { } } else inst = await desk.install?.state().catch(() => 'unavailable') || 'unavailable'; if (/song|write/.test(room)) draw(); }
const engine = () => { if (inst !== 'app') return null; const k = EN.kind && ENGINES[EN.kind]?.ready() ? EN.kind : Object.keys(ENGINES).find(x => ENGINES[x].ready()); return k ? { id: k, ...ENGINES[k] } : null; };

/* ---------- text to song ---------- */
const HEADS = [['intro', /^intro/], ['prechorus', /^(pre-?\s?chorus|pr[ée]-?\s?refrain)/], ['chorus', /^(chorus|refrain|hook|ch(?:œ|oe)ur)/], ['bridge', /^(bridge|pont)/], ['outro', /^(outro|ending|fin$|coda)/], ['verse', /^(verse|couplet|strophe|v\d)/]];
function parseLyrics(t) { // knows [Chorus], Refrain:, Couplet 2 and so on; a block that comes back is a chorus
  const out = []; let type = null; for (const block of t.replace(/\r/g, '').split(/\n\s*\n/)) { let rows = []; const flush = () => { if (rows.length) out.push({ type, text: rows.join('\n') }); rows = []; };
    for (const raw of block.split('\n')) { const r = raw.trim(); if (!r) continue; const h = r.replace(/^[\[(*#\s]+|[\])*:\s]+$/g, '').toLowerCase(), k = r.length < 32 && (/^[\[(*#]|:$/.test(r) || h.split(/\s+/).length < 3) && HEADS.find(x => x[1].test(h)); if (k) { flush(); type = k[0]; if (/intro|outro/.test(type) && !block.split('\n').slice(1).join('').trim()) { out.push({ type, text: '' }); type = null; } } else rows.push(...(r.length > 64 ? split(r) : [r])); } flush(); type = null; }
  const seen = {}; out.forEach(s => { const k = s.text.toLowerCase().replace(/\W/g, ''); if (k) seen[k] = (seen[k] || 0) + 1; }); return out.map(s => ({ type: s.type || (seen[s.text.toLowerCase().replace(/\W/g, '')] > 1 ? 'chorus' : 'verse'), text: s.text }));
}
const split = r => { const o = []; let l = ''; for (const w of r.split(/\s+/)) { l += (l ? ' ' : '') + w; if (l.length > 44 || l.length > 18 && /[,;:.!?]$/.test(w)) { o.push(l); l = ''; } } if (l) o.length && l.length < 12 ? o[o.length - 1] += ' ' + l : o.push(l); return o; };
const barsFor = (type, text) => { const n = text.split('\n').filter(Boolean).length; return !n || /intro|outro/.test(type) ? 4 : [4, 8, 12, 16].find(b => b >= n * 2) || 16; };
const setSections = list => { S.sections = list.map(x => ({ id: uid('s'), type: TYPES[x.type] ? x.type : 'verse', text: String(x.text || '').trim(), bars: barsFor(x.type, String(x.text || '')) })); S.taps = null; };
function songLen() { const n = lyricCount(), beat = 60 / S.bpm; const auto = n * 8 * beat + S.sections.length * 2 * beat + 18; return Math.round(clamp(S.make.len === 'short' ? Math.min(auto, 75) : auto, 30, 240)); }
const lyricCount = () => S.sections.reduce((a, s) => a + textLines(s).length, 0);
async function makeSong(again, only) {
  if (G.phase) return; const text = again ? '' : (S.make.words || S.make.text).trim(), old = again && lyricCount(); if (!text && !old) { toast('Paste your text first.'); return $('#mk-text')?.focus(); }
  if (S.make.wish.trim() && S.make.wish !== S.make.wished) await wish(); const en = engine(); G.phase = 'make'; G.off = false; G.msg = 'Starting'; G.frac = 0; stop(); draw();
  try {
    if (text && !again) { S.sample = false; if (S.kind !== 'song') S.kind = 'song'; if (!ask) await askReady; if (S.make.mode === 'turn' && !ask) { G.phase = ''; draw(); return A.noWrite(); } if (S.make.mode === 'turn' && ask) { say('Writing the lyrics', .02); await lyricsFromText(); } else { setSections(parseLyrics(text)); if (!S.title.trim() || S.title === 'New song') S.title = (S.sections.map(s => textLines(s)[0]).find(Boolean) || 'New song').slice(0, 60).replace(/[,.;:]$/, ''); S.make.laid = S.make.text.trim(); S.craft = null; S.rel.ai.lyrics ||= 'me'; } S.chart = {}; S.versions = []; S.sung = ''; commit({ quiet: true }); }
    if (G.off) throw new Error('Stopped.');
    if (only) { G.phase = ''; draw(); return toast('Your lyrics are ready. Change any word you like.'); } room = easy() ? 'write' : 'song'; draw();
    if (en) { await home(); const q = { caption: caption(), lyrics: singable(), bpm: S.bpm, key: `${KEYS[S.key].replace('♯', '#').replace('♭', 'b')} ${S.make.keymode || (E.STYLES[S.style].scale[2] === 4 ? 'major' : 'minor')}`, lang: LANGS[S.rel.lang]?.[0] || 'unknown', duration: songLen() }; S.pair = null; await singTwo(en, q); }
    else { say('The studio band is playing', .5); G.phase = ''; await band(1); toast('This is the band only. It has no voice yet.'); }
    commit(); P.at = 0;
  } catch (e) { status(''); toast(G.off && S.pair?.length ? 'Stopped. Your first song is kept.' : G.off ? 'Stopped.' : e.message || 'That did not work. Try again.'); commit({ quiet: true }); }
  G.phase = ''; G.pre = ''; draw(); overview();
}
/* Two different full songs from one press. The first can be heard while the second is being sung. */
const SECOND = ['a different melody, sparse opening, more rhythmic groove', 'a different melody, fuller opening, more open chorus', 'a different melody, more intimate verses, bigger final chorus'];
async function singTwo(en, q) {
  G.pre = 'Song 1 of 2. '; let all = await en.sing(q); if (G.off) throw new Error('Stopped.');
  const got = async (a, use) => { await addVersion(new Blob([a]), en.name, false, use); S.pair = [...(S.pair || []), S.versions[0].id].slice(0, 2); S.rel.ai.music = S.rel.ai.voice = 'all'; S.rel.suno = ''; commit(); };
  await got(all[0], true); if (all[1]) { await got(all[1], !S.sung); return toast('Two songs are ready. Listen to both and keep the one you like best.'); }
  G.pre = 'Song 2 of 2. '; say('Starting', 0); draw(); toast('Your first song is ready. You can listen while the second one is being sung.');
  try { all = await en.sing({ ...q, caption: `${q.caption}, ${SECOND[Math.floor(Math.random() * SECOND.length)]}` }); if (G.off) throw new Error('Stopped.'); await got(all[0], !S.sung); toast('Two songs are ready. Listen to both and keep the one you like best.'); }
  catch (e) { if (G.off) throw e; throw new Error('Your first song is ready. The second one did not work: ' + e.message); }
}
async function addVersion(blob, by, lossy = false, use = true) {
  const b = await ac().decodeAudioData(await blob.arrayBuffer()), L = b.getChannelData(0).slice(), R = b.numberOfChannels > 1 ? b.getChannelData(1).slice() : L.slice(), id = uid('rec-'); let top = 0; for (let i = 0; i < L.length; i += 3) top = Math.max(top, Math.abs(L[i])); if (top < .01) throw new Error('The engine returned silence. Try again.');
  setBuf(id, toBuffer(L, R)); put(id, { L, R }); S.versions = [{ id: uid('ver'), buf: id, by, lossy, at: Date.now(), len: b.duration }, ...(S.versions || [])].slice(0, 8); if (use) useVersion(S.versions[0]);
}
function useVersion(v) { // a finished song sits alone on its track; your own recorded voice stays
  let t = S.tracks.find(t => t.clips.some(c => c.buf === S.sung)); S.tracks = S.tracks.filter(x => !x.part); if (!t || !S.tracks.includes(t)) { t = { id: uid('t'), name: 'Song', color: '#f0bb4b', vol: .85, pan: 0, space: 0, mute: false, solo: false, clips: [] }; S.tracks.unshift(t); }
  t.mute = false; t.clips = [{ id: uid('c'), buf: v.buf, start: 0, off: 0, dur: BUF.get(v.buf)?.duration || v.len, fi: 0, fo: .05 }]; S.sung = v.buf; S.rel.lossy = !!v.lossy; S.taps = null; Object.assign(S.fx, { low: 0, mid: 0, high: 0, glue: 0, width: 1 }); M = null;
}

/* ---------- the room ---------- */
const mkSeg = (k, o, v) => `<div class="seg" role="group">${Object.entries(o).map(([x, n]) => `<button data-a="mk" data-k="${k}" data-v="${x}" aria-pressed="${x === String(v)}">${esc(n)}</button>`).join('')}</div>`;
function enginePanel() {
  const en = engine(), busy_ = G.phase === 'setup', other = `<details id="d-eng"><summary><h2>Other singers</h2></summary><div class="paper"><label>Address of your own server<input id="en-url" value="${esc(EN.url || '')}" placeholder="https://your-pod-8000.proxy.runpod.net" spellcheck="false"></label><label>Its password, if it has one<input id="en-server" type="password" autocomplete="off" placeholder="${EN.server ? 'Saved on this computer' : ''}"></label><button data-a="enServer">Use this server</button><label>Google Lyria key<input id="en-lyria" type="password" autocomplete="off" placeholder="${EN.lyria ? 'Saved on this computer' : ''}"></label><button data-a="enLyria">Use Google Lyria</button><p>Keys are locked with your Windows account and never leave this computer, except to the service they belong to.</p></div></details>`;
  if (inst !== 'app') return `<section class="panel out"><h2>The singer</h2><p>Our own singer runs on your computer, in the Windows app: one free download, then it sings your words. Here in the browser the band plays your song, and you can record or import a voice.</p>${inst === 'available' ? '<button class="gold" data-a="appInstall">Install the studio app</button>' : inst === 'installed' ? '<button class="gold" data-a="appOpen">Open the studio app</button>' : '<a class="btn gold" href="https://github.com/fisbal/fisbal.github.io/releases/download/studio-manager-latest/StudioManager-Setup.exe" target="_blank" rel="noopener">Get the Windows app</a>'}</section>`;
  if (busy_) return `<section class="panel out"><h2>Setting up the singer</h2><p id="g-msg">${esc(G.msg)}</p><i class="gbar"><u id="g-bar" style="width:${G.frac * 100}%"></u></i><button data-a="gStop">Pause</button></section>`;
  const list = Object.entries(ENGINES).filter(([, e]) => e.ready()); return `<section class="panel out"><h2>The singer</h2>${en ? `<p class="by"><b>${esc(en.name)}</b><br>${esc(en.note)}</p>${list.length > 1 ? `<div class="seg" role="group">${list.map(([k, e]) => `<button data-a="enUse" data-v="${k}" aria-pressed="${k === en.id}">${esc(e.name)}</button>`).join('')}</div>` : ''}` : '<p>ACE-Step 1.5 is free and open. It sings your words in 50 languages on this computer, with no subscription. Its makers allow releasing the songs.</p>'}${G.own ? '' : `<button class="${en ? '' : 'gold'}" data-a="enSetup">Set up our own singer</button><p>Free. One download of 4.5 GB.</p>`}${other}</section>`;
}
const busyMake = () => `<div class="going"><p id="g-msg">${esc(G.msg)}</p><i class="gbar"><u id="g-bar" style="width:${G.frac * 100}%"></u></i><button data-a="gStop">Stop</button></div>`;
const textPanel = () => { const m = S.make, [act, big, small] = nextStep(); return `<section class="panel maker"><div class="top"><h2>Start with your text</h2>${seg('kind', { song: 'Song', spoken: 'Spoken word' }, S.kind)}${easySeg()}</div><textarea id="mk-text" data-mk="text" rows="7" placeholder="Paste a story, a poem, a letter, finished lyrics, or a whole page with its title and sound">${esc(m.text)}</textarea>${sheetPanel()}<div class="mkrow">${mkSeg('mode', { turn: 'This is a text: write lyrics from it', lyrics: 'These are my lyrics: keep them' }, m.mode)}</div>${G.phase === 'make' ? busyMake() : `<div class="row"><button class="gold big" data-a="${act}">${big}</button>${act === 'makeSong' ? '<button class="big" data-a="toLyrics">Only the lyrics first</button>' : ''}<span class="mute">${small}</span></div>`}${handPanel()}${canPanel()}<div class="row">${isBlank() ? '<button data-a="byHand">Write line by line</button><span class="grow"></span>' : ''}<span class="mute">See one text become a song:</span><button data-a="example" data-v="English">English</button><button data-a="example" data-v="French">Français</button></div></section>${isBlank() ? recentPanel() : ''}`; };
const recentPanel = () => { const l = Object.entries(LIB).filter(([, m]) => !m.gone).sort((a, b) => b[1].at - a[1].at); return l.length ? `<section class="panel recent"><div class="top"><h2>Go on with a song</h2>${l.length > 6 ? '<button data-a="library">All songs</button>' : ''}</div><div class="cards">${l.slice(0, 6).map(([id, m]) => `<button data-a="open" data-id="${esc(id)}"><b>${esc(m.title || 'Untitled')}</b><small>${new Date(m.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small></button>`).join('')}</div></section>` : ''; };
VIEW.song = () => { const mk = G.phase === 'make', n = lyricCount(), vs = S.versions || []; return `${voicePanel()}${pairPanel()}${songPanel()}<div class="two"><div class="stack"><section class="panel maker"><div class="top"><h2>${esc(S.title || 'Your song')}</h2><button data-a="go" data-v="write">${n ? 'Edit the words' : 'Start with a text'}</button></div>${n ? `<pre class="lyr">${esc(singable())}</pre>` : `<p>No words yet. Paste a text in ${ROOMS.write} and it comes here as a song.</p>`}
  ${mk ? (S.pair?.length ? '' : busyMake()) : `<button class="gold wide big" data-a="another"${n ? '' : ' disabled'}>${engine() ? vs.length ? 'Make two more songs' : 'Make two songs' : 'Play the band only'}</button>`}${mk || engine() ? '' : canPanel()}</section>${readyPanel()}</div>
  <aside>${vs.length ? `<section class="panel"><h2>Your songs</h2><ul class="lib vers">${vs.map((v, i) => `<li class="${v.buf === S.sung ? 'on' : ''}"><button data-a="ver" data-id="${v.id}"><b>Song ${vs.length - i}</b><small>${fmt(v.len)}, ${esc(v.by)}</small></button><button class="ico bin" data-a="dropVer" data-id="${v.id}" aria-label="Delete song ${vs.length - i}" title="Delete">${BIN}</button></li>`).join('')}</ul></section>` : ''}${S.tracks.length ? `<section class="panel"><h2>Next</h2><p>The song goes along by itself, mastered and with its words.</p><button class="gold wide big" data-a="go" data-v="video">Make the video in ${ROOMS.video}</button></section>` : ''}${enginePanel()}
  <section class="panel out"><h2>Made a song elsewhere?</h2><p>Bring the finished file in and go straight to the video and the release.</p><button data-a="bring">Import a finished song</button></section></aside></div>`; };
Object.assign(A, {
  byHand: () => { S.make.byHand = true; draw(); $('.sec textarea')?.focus(); },
  mk: d => { S.make[d.k] = d.v; if (d.k === 'voice') S.make.sung = ''; commit({ own: false }); }, makeSong: () => makeSong(), toLyrics: () => makeSong(false, true), another: () => makeSong(true), gStop: () => { G.off = true; G.child?.kill().catch(() => { }); if (G.phase === 'make' && server) { server.child.kill().catch(() => { }); server = null; } },
  ver: d => { const v = S.versions.find(x => x.id === d.id); if (!BUF.has(v.buf)) return toast('That recording is on another device.'); useVersion(v); commit(); play(0); }, bring: () => $('#f-song').click(),
  appInstall: async () => { const s = await desk.install.request().catch(() => 'failed'); inst = s === 'installed' ? 'installed' : inst; draw(); }, appOpen: () => desk.install.open?.().catch(() => toast('Open it from the Windows Start menu.')), enSetup: () => setup().catch(e => { G.phase = ''; draw(); toast(/EPERM/.test(e.message) ? 'The app needs your permission to run programs on this computer.' : e.message); }),
  enUse: d => { EN.kind = d.v; saveEN(); draw(); }, enServer: async () => { try { const u = okUrl($('#en-url').value.trim()), k = $('#en-server').value.trim(); await home(); if (k) await keepKey('server', k); const h = await http(u + '/health', { max: 20, head: (await key('server')) ? 'Authorization: Bearer ' + keys.server : '' }); if (!/ok/.test(h)) throw new Error('That server did not answer like an ACE-Step server.'); EN.url = u; EN.kind = 'server'; saveEN(); toast('Connected.'); draw(); } catch (e) { toast(e.message || 'That server did not answer.'); } },
  enLyria: async () => { try { const k = $('#en-lyria').value.trim(); if (!k && !EN.lyria) return toast('Paste your Google key first.'); await home(); if (k) await keepKey('lyria', k); EN.kind = 'lyria'; saveEN(); toast('Google Lyria is ready.'); draw(); } catch (e) { toast(e.message); } }
});
document.addEventListener('change', async e => {
  const t = e.target; 
  if (t.id === 'f-song') { const f = t.files[0]; t.value = ''; if (!f) return; try { status('Opening ' + f.name, .5); if (S.sample) { const a = S.artist, x = sample(); Object.assign(x, { sample: false, artist: a, title: f.name.replace(/\.\w+$/, '').slice(0, 80), tracks: [] }); x.sections = [{ id: uid('s'), type: 'verse', bars: 8, text: '' }]; S = x; } await addVersion(f, 'Imported', !/\.(wav|flac|aiff?)$/i.test(f.name)); commit(); S.pair = null; toast('Your song is in. Paste its words in Lyrics for the video.'); } catch { toast('That file could not be opened. WAV and MP3 work best.'); } status(''); draw(); }
});
window.claude?.hot?.snapshot?.(() => ({ song: JSON.stringify(S), room })); window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
