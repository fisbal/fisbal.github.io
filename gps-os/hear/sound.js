/* Kelali OS · how a place name sounds, and which name fits a sound best. No map and no network in here: worker.js feeds it.
   A name gets its French and its English sound, because people here say "Montcalm" both ways. The sounds of common words
   come from words.txt (made by factory/hear/make_words.py); any other word is read with the French rules below. */
(root => {
const V = ['a', 'ɑ̃', 'ɛ', 'ɛ̃', 'e', 'ə', 'i', 'o', 'ɔ', 'ɔ̃', 'ø', 'œ', 'u', 'y', 'b', 'd', 'f', 'ɡ', 'k', 'l', 'm', 'n', 'ɲ', 'p', 'ʁ', 's', 'ʃ', 't', 'v', 'z', 'ʒ', 'j', 'w'];
const flat = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// French spelling, longest first: [letters, sounds]. A capital letter marks what was decided in the lines above it.
const R = [
  ['gueuil', 'ɡ œ j'], ['ies?$', 'i'], ['eaux?$', 'o'], ['eau', 'o'], ['aux$', 'o'], ['au', 'o'], ['oeu(?=[rlfb])', 'œ'], ['oeu', 'ø'], ['œu', 'œ'], ['eu(?=[rlfbvn])', 'œ'], ['eux?$', 'ø'], ['eu', 'ø'], ['oû|ou', 'u'],
  ['ain(?![aeiouyéèên])|ein(?![aeiouyéèên])|aim(?![aeiouyéèêm])', 'ɛ̃'], ['oin(?![aeiouyéèên])', 'w ɛ̃'], ['ien(?![aeiouyéèên])', 'j ɛ̃'], ['yn(?![aeiouyéèên])|ym(?=[bp])|in(?![aeiouyéèêhn])|im(?=[bp])', 'ɛ̃'], ['un(?![aeiouyéèên])|um(?=[bp])', 'ɛ̃'],
  ['[ae]n(?![aeiouyéèêhn])|[ae]m(?=[bp])', 'ɑ̃'], ['on(?![aeiouyéèêhn])|om(?=[bp])', 'ɔ̃'], ['oî|oi', 'w a'], ['oy(?=[aeiouéè])', 'w a j'], ['ay(?=[aeiouéè])', 'ɛ j'],
  ['ouill', 'u j'], ['[eu]euil|euil|ueil', 'œ j'], ['eill?', 'ɛ j'], ['aill?(?=e|$)', 'a j'], ['(?<=[bcdfgjklmnpqrstvz])ill(?=e)', 'i j'], ['ville', 'v i l'],
  ['[aâ]i(?=[a-z]|$)', 'ɛ'], ['ei', 'ɛ'], ['ê|è|ë', 'ɛ'], ['é', 'e'], ['er$|ez$', 'e'], ['et$', 'ɛ'], ['ies?$', 'i'], ['es$|e$', ''], ['ent$', 'ɑ̃'],
  ['e(?=[bcdfgklmnprstvz]{2})|e(?=[cflrx]$)', 'ɛ'], ['e', 'ə'], ['i(?=[aeouéè])', 'j'], ['[iîï]', 'i'], ['y', 'i'], ['ô|o$|o(?=[st]$)|o(?=se)', 'o'], ['o', 'ɔ'], ['[uûü]', 'y'], ['[aàâä]', 'a'],
  ['sch|sh|ch', 'ʃ'], ['ph', 'f'], ['th', 't'], ['gn', 'ɲ'], ['qu|q', 'k'], ['gu(?=[eiyéèê])', 'ɡ'], ['ge(?=[aou])', 'ʒ'], ['g(?=[eiyéèêîï])', 'ʒ'], ['gg|g', 'ɡ'], ['ç', 's'], ['cc(?=[eiyéè])', 'k s'], ['sc(?=[eiyéè])', 's'], ['c(?=[eiyéèêîï])', 's'], ['cc|ck|c|kk|k', 'k'],
  ['ss', 's'], ['(?<=[aeiouyéèêâîôû])s(?=[aeiouyéèê])', 'z'], ['[sxzdtp]s?$', ''], ['s', 's'], ['x', 'k s'], ['zz|z', 'z'], ['bb|b', 'b'], ['dd|d', 'd'], ['ff|f', 'f'], ['j', 'ʒ'], ['ll|l', 'l'], ['mm|m', 'm'], ['nn|n', 'n'], ['pp|p', 'p'], ['rr|r', 'ʁ'], ['tt|t', 't'], ['v|w', 'v'], ['h', '']
].map(([a, b]) => [new RegExp('(?:' + a + ')', 'y'), b]);
function read(w) { // one word with French rules
  const o = []; for (let i = 0; i < w.length;) { let hit = 0; for (const [r, s] of R) { r.lastIndex = i; const m = r.exec(w); if (m && m[0].length) { if (s) o.push(...s.split(' ')); i += m[0].length; hit = 1; break; } } if (!hit) i++; }
  return o.length ? o : w.length === 1 ? read(w + 'é') : o;
}
const FR = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix sept', 'dix huit', 'dix neuf'], FT = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre vingt', 'quatre vingt'];
const EN = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'], ET = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function number(n, en) {
  if (n > 9999) return String(n).split('').map(d => (en ? EN : FR)[d]).join(' ');
  if (n >= 1000) return en ? (n % 1000 < 100 ? EN[n / 1000 | 0] + ' thousand ' + (n % 1000 ? number(n % 1000, en) : '') : number(n / 100 | 0, en) + ' ' + (n % 100 ? number(n % 100, en) : 'hundred')) : (n < 2000 ? '' : FR[n / 1000 | 0] + ' ') + 'mille ' + (n % 1000 ? number(n % 1000, en) : '');
  if (n >= 100) return en ? EN[n / 100 | 0] + ' hundred ' + (n % 100 ? number(n % 100, en) : '') : (n < 200 ? '' : FR[n / 100 | 0] + ' ') + 'cent ' + (n % 100 ? number(n % 100, en) : '');
  if (n < 20) return (en ? EN : FR)[n];
  const t = n / 10 | 0, u = n % 10; if (en) return ET[t] + (u ? ' ' + EN[u] : '');
  return t === 7 || t === 9 ? FT[t] + ' ' + FR[10 + u] : FT[t] + (u ? (u === 1 && t < 8 ? ' et ' : ' ') + FR[u] : '');
}
const SHORT = { st: 'saint', ste: 'sainte', av: 'avenue', ave: 'avenue', boul: 'boulevard', blvd: 'boulevard', ch: 'chemin', dr: 'drive', rd: 'road', mt: 'mont' };
function make(vocab, table) { // vocab: sound -> number, table: the text of words.txt
  const words = new Map(), lines = table.split('\n'), ph = lines[0].split(' ').map(p => vocab[p]);
  for (let i = 1; i < lines.length; i++) { const [w, f, e] = lines[i].split('\t'); if (w) words.set(w, [f, e]); }
  const seen = new Map(), code = s => { const o = []; for (let i = 0; i < s.length; i++) o.push(ph[s.charCodeAt(i) - 48]); return o; };
  const own = w => { let o = seen.get(w); if (!o) seen.set(w, o = read(w).map(p => vocab[p]).filter(x => x != null)); return o; };
  const split = (name, en) => name.toLowerCase().replace(/\d+/g, n => ' ' + number(+n, en) + ' ').replace(/['’`]s\b/g, 's').split(/[^\p{L}\p{M}]+/u).filter(Boolean).map(w => SHORT[w] || w);
  const word = (w, en) => { const t = words.get(w) || words.get(flat(w)), c = t && (en ? t[1] || t[0] : t[0]); return c ? code(c) : own(w); };
  // all the ways to say a name: [[sounds], cost]
  function ways(name) {
    const out = [], had = new Set(), add = (ws, en, cost) => { const s = ws.flatMap(w => word(w, en)); if (s.length < 2 || s.length > 48) return; const k = s.join(); if (!had.has(k)) { had.add(k); out.push([s, cost]); } };
    for (const en of [false, true]) {
      const parts = name.split(/\s[-–|:]\s|[/(),]/).map(s => s.trim()).filter(s => s.length > 2);
      for (const p of new Set([name, ...parts])) {
        const ws = split(p, en), c = p === name ? 0 : 2; add(ws, en, c);
        if (ws.length > 1 && ws.length < 7) for (let i = 1; i < ws.length; i++) { const rest = ws.slice(i); if (rest.join('').length > 5 && !/^(de|du|des|d|l|la|le|les|et|and|of|the|à|au|aux|sur|sous|en)$/.test(rest[0])) add(rest, en, c + 6); } // "Château Frontenac" for "Fairmont Le Château Frontenac"
      }
    }
    return out;
  }
  return { ways, word, split, pairs: similar(vocab) };
}
/* All the names as one tree: names that begin alike share their beginning. */
function tree(list, S) { // list: [name, bonus]
  const par = [-1], pho = [-1], kids = new Map(), ends = [];
  list.forEach(([name, bonus], i) => { for (const [s, cost] of S.ways(name)) { let n = 0; for (const p of s) { const k = n * 512 + p; let m = kids.get(k); if (m === undefined) { m = par.length; kids.set(k, m); par.push(n); pho.push(p); } n = m; } ends.push([n, i, (bonus || 0) - cost]); } });
  return { par: Int32Array.from(par), pho: Int16Array.from(pho), ends };
}
/* lp: for every slice of time the cost of every sound (0 = the sound heard best). Returns the best score of every name. */
function fit(lp, T, W, pad, t, n, starts) {
  const { par, pho, ends } = t, M = par.length, Q = new Float32Array(M).fill(-1e9), B = new Float32Array(M).fill(-1e9);
  for (let f = 0; f < T; f++) {
    const o = f * W, b = lp[o + pad], s = starts[f];
    for (let i = M - 1; i > 0; i--) { // children first: they need their parent as it was one slice ago
      const p = par[i], x = pho[i], q = Q[i]; let v = q; const pb = p ? B[p] : s; if (pb > v) v = pb; if (p && pho[p] !== x && Q[p] > v) v = Q[p];
      B[i] = (B[i] > q ? B[i] : q) + b; Q[i] = v + lp[o + x];
    }
  }
  const best = new Float32Array(n).fill(-1e9); for (const [e, i, c] of ends) { const v = Math.max(Q[e], B[e]) + c; if (v > best[i]) best[i] = v; } return best;
}
/* What people say before the name. starts[f] = the cost of a name that begins at slice f. */
const SAY = ['take me to', 'bring me to', 'drive me to', 'go to', 'navigate to', 'directions to', 'i want to go to', 'take me to the', 'go to the', 'amène moi à', 'amène moi au', 'amène moi à la', 'emmène moi à', 'je veux aller à', 'je veux aller au', 'aller à', 'va à'];
function starts(lp, T, W, pad, S) {
  const out = new Float32Array(T + 1).fill(-1e9); let quiet = 0;
  for (let f = 0; f <= T; f++) { out[f] = quiet; if (f < T) quiet += Math.max(lp[f * W + pad], -12); } // silence is free, any other word costs a lot
  for (const say of SAY) { const s = [...new Set([false, true].map(en => S.split(say, en).flatMap(w => S.word(w, en)).join()))].map(x => x.split(',').map(Number));
    for (const c of s) { const n = c.length, Q = new Float32Array(n).fill(-1e9), B = new Float32Array(n).fill(-1e9); let z = 0;
      for (let f = 0; f < T; f++) { const o = f * W; for (let i = n - 1; i >= 0; i--) { let v = Q[i]; const pb = i ? B[i - 1] : z; if (pb > v) v = pb; if (i && c[i] !== c[i - 1] && Q[i - 1] > v) v = Q[i - 1]; B[i] = Math.max(B[i], Q[i]) + lp[o + pad]; Q[i] = v + lp[o + c[i]]; } z += lp[o + pad]; const e = Math.max(Q[n - 1], B[n - 1]) - .3; if (e > out[f + 1]) out[f + 1] = e; } } }
  return out;
}
/* Sounds that people (and the listener) take for one another: r in French and English, p and b, the vowels of "Montcalm". */
const NEAR_BY = [[1, 'ʁ r ɹ ɾ x ɣ χ h'], [1, 'a ɐ ɑ ɑː aː æ ʌ'], [1, 'e ɛ eː ɛː eɪ ɪ ə'], [1, 'i iː ɪ j ᵻ'], [1, 'o ɔ oː ɔː oʊ ɒ'], [1, 'u uː ʊ w'], [1, 'y u ʉ yː iː i ø'], [1, 'ø œ ə ɜː ɚ ʌ'], [1, 'ɛɹ ɛ ʁ'], [1, 'ɔːɹ ɔ ɔː o ʁ'], [1, 'ɑːɹ a ɑː ʁ'], [1, 'ɑ̃ ɑ ɔ̃ ɑː ɔ ɔ̃ a n'], [1, 'ɛ̃ æ ɛ œ̃ a ɐ n'], [1, 'ɔ̃ ɔ o oʊ ɔː n ɑː ɑ̃'],
  [2, 'p b'], [2, 't d ɾ'], [2, 'k ɡ'], [2, 'f v'], [2, 's z'], [2, 'ʃ ʒ s tʃ dʒ'], [1, 'tʃ t ʃ'], [1, 'dʒ d ʒ'], [2, 'm n ŋ ɲ'], [1, 'ɲ n j'], [2, 'l ɫ əl'], [1, 'θ t f s'], [1, 'ð d z'], [2, 'b v'], [3, 'p t k'], [3, 'l ʁ r ɹ ɾ w']];
function similar(vocab) { const m = new Map(); for (const [c, g] of NEAR_BY) { const l = g.split(' ').map(x => vocab[x]).filter(x => x != null); for (const a of l) for (const b of l) if (a !== b) { const k = a * 512 + b; m.set(k, Math.min(m.get(k) ?? 99, c)); } } return Int32Array.from([...m].flatMap(([k, c]) => [k >> 9, k & 511, c])); }
const LOW = -6, FAR = 1;
function scores(x, T, W, pairs) { // the numbers of the model -> costs, never worse than LOW
  const o = new Float32Array(T * W), r = new Float32Array(W);
  for (let f = 0; f < T; f++) { let m = -1e9; const b = f * W; for (let i = 0; i < W; i++) if (x[b + i] > m) m = x[b + i]; for (let i = 0; i < W; i++) o[b + i] = r[i] = Math.max(x[b + i] - m, LOW); for (let k = 0; k < pairs.length; k += 3) { const v = r[pairs[k + 1]] - pairs[k + 2] * FAR; if (v > o[b + pairs[k]]) o[b + pairs[k]] = v; } }
  return o;
}
function find(x, T, W, pad, t, n, S) { const lp = scores(x, T, W, S.pairs); return fit(lp, T, W, pad, t, n, starts(lp, T, W, pad, S)); }
const api = { make, tree, find, read, number, V };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.hearSound = api;
})(typeof self !== 'undefined' ? self : globalThis);
