// Producer OS sound engine. Runs in a Web Worker (and in Node for tests).
(() => {
// Everything here is plain DSP on Float32Array at 48 kHz. Instruments are recorded notes from smp/ (see BANK);
// if a file cannot load, a synthesised version plays instead. No outside service.
const SR = 48000, TAU = Math.PI * 2;

/* ---------- small helpers ---------- */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
const hz = m => 440 * Math.pow(2, (m - 69) / 12);
const stereo = n => [new Float32Array(n), new Float32Array(n)];
// While LOG is on, every note that is placed is also written down, which is how MIDI files are made.
let LOG = null; const TAG = new WeakMap();
function add(out, note, at, gain, pan) {
  if (LOG && TAG.has(note)) { const [m, d] = TAG.get(note); LOG.push({ m, d, t: Math.max(0, at), v: gain }); }
  const i0 = Math.max(0, Math.round(at * SR)), gl = gain * Math.cos((pan + 1) * Math.PI / 4) * 1.414, gr = gain * Math.sin((pan + 1) * Math.PI / 4) * 1.414;
  const L = out[0], R = out[1], st = Array.isArray(note), a = st ? note[0] : note, b = st ? note[1] : note, n = Math.min(a.length, L.length - i0);
  if (st) { for (let i = 0; i < n; i++) { L[i0 + i] += a[i] * gl; R[i0 + i] += b[i] * gr; } return; }
  for (let i = 0; i < n; i++) { const v = note[i]; L[i0 + i] += v * gl; R[i0 + i] += v * gr; }
}

/* ---------- styles ---------- */
const MAJ = [0, 2, 4, 5, 7, 9, 11], MIN = [0, 2, 3, 5, 7, 8, 10];
const I = (keys, pad, choir, lead, parts = 'drums bass keys strings choir melody') => ({ inst: { keys, strings: pad, choir, melody: lead, bass: 'bass', drums: 'drums' }, parts: parts.split(' ') });
const STYLES = {
  worship:   { name: 'Worship',       bpm: 74,  key: 7,  scale: MAJ, verse: [0, 4, 5, 3], chorus: [3, 0, 4, 5], bridge: [5, 3, 0, 4], add: 1, swing: 0,   drums: 'ballad', keys: 'arp',  bass: 'long', ...I('piano', 'strings', 'choir', 'flute') },
  gospel:    { name: 'Gospel',        bpm: 92,  key: 5,  scale: MAJ, verse: [0, 5, 1, 4], chorus: [3, 4, 2, 5], bridge: [3, 2, 1, 4], add: 6, swing: .16, drums: 'soul',   keys: 'stab', bass: 'walk', ...I('piano', 'hammond', 'choir', 'oboe') },
  acoustic:  { name: 'Acoustic',      bpm: 80,  key: 2,  scale: MAJ, verse: [0, 3, 0, 4], chorus: [3, 4, 0, 5], bridge: [5, 4, 3, 3], add: 1, swing: 0,   drums: 'ballad', keys: 'arp',  bass: 'long', ...I('guitar', 'strings', 'choir', 'flute') },
  cathedral: { name: 'Hymn',          bpm: 66,  key: 2,  scale: MAJ, verse: [0, 3, 4, 0], chorus: [3, 4, 5, 3], bridge: [5, 1, 4, 0], add: 0, swing: 0,   drums: '',       keys: 'hold', bass: 'long', ...I('organ', 'strings', 'choir', 'oboe', 'keys strings choir melody') },
  scripture: { name: 'Calm bed', bpm: 60,  key: 0,  scale: MAJ, verse: [0, 3, 5, 4], chorus: [3, 0, 5, 4], bridge: [5, 3, 0, 4], add: 1, swing: 0,   drums: '',       keys: 'sparse', bass: 'long', calm: 1, ...I('harp', 'strings', 'choir', 'flute', 'keys strings choir') },
  afro:      { name: 'Afrobeat',      bpm: 106, key: 9,  scale: MIN, verse: [0, 5, 2, 6], chorus: [5, 6, 0, 2], bridge: [3, 5, 6, 0], add: 6, swing: .06, drums: 'afro',   keys: 'offs', bass: 'sync', ...I('guitar', 'hammond', 'choir', 'flute') },
  cinematic: { name: 'Cinematic',     bpm: 80,  key: 2,  scale: MIN, verse: [0, 5, 3, 6], chorus: [5, 2, 6, 0], bridge: [3, 0, 5, 4], add: 1, swing: 0,   drums: 'epic',   keys: 'arp',  bass: 'long', ...I('harp', 'strings', 'choir', 'oboe') },
  lofi:      { name: 'Lo-fi',         bpm: 78,  key: 0,  scale: MAJ, verse: [1, 4, 0, 5], chorus: [3, 2, 1, 4], bridge: [5, 1, 4, 0], add: 6, swing: .22, drums: 'boom',   keys: 'stab', bass: 'walk', ...I('piano', 'strings', 'choir', 'flute', 'drums bass keys strings melody') }
};
/* More rhythms, written as grids of one bar. Drums: 1 to 9 is how hard, a dot is silence. k kick, s snare, r rim, c clap, h hat, o open hat, q shaker,
   d ride, m tambourine, p and P high and low conga, u muted conga, b cowbell, v claves, t and T timbales, g guiro, a maracas.
   Bass: 0 root, 3 third, 5 fifth, 6 sixth, 7 seventh, 8 octave, - keeps holding. Chords (k for keys, h for the second instrument): X long, x short, n the next broken note, l low note.
   Capital letters D, B, K, H are used instead (or added) when the chorus opens up. */
const R = (name, bpm, key, minor, verse, chorus, bridge, inst, g, more = {}) => ({ name, bpm, key, scale: minor ? MIN : MAJ, verse, chorus, bridge, add: 6, swing: 0, inst: { drums: 'drums', bass: 'bass', choir: 'choir', melody: 'flute', ...inst }, parts: 'drums bass keys strings choir melody'.split(' '), g, ...more });
const LINE = '9.6.9.6.9.6.9.6.', ALL = '7353735373537353', TWO4 = '....8.......8...', FLOOR = '9...9...9...9...', CLAVE = '7..7..7...7.7...';
Object.assign(STYLES, {
  afrobeats: R('Afrobeats', 103, 9, 1, [0, 5, 2, 6], [5, 6, 0, 0], [3, 4, 5, 6], { keys: 'epiano', strings: 'eguitar', bass: 'sub', melody: 'marimba' }, { d: { k: '9.....6.8.....5.', r: '...7..7...7.7...', q: ALL, u: '..3..4....3..4..' }, D: { c: '............6...', p: '.....5.....5..5.', o: '..............4.' }, b: '0--0..5-..7.8...', k: '..x..x....x..x..', h: 'n.nn.n..n.nn.n..' }, { add: 6, sing: 1 }),
  amapiano:  R('Amapiano', 112, 5, 1, [0, 5, 3, 4], [5, 6, 2, 0], [3, 3, 5, 6], { keys: 'epiano', strings: 'warm', bass: 'log', melody: 'sax' }, { d: { k: '6...6...6...6...', q: '6263626362636263', r: '..5..5....5..5..' }, D: { c: '....6.......6...', p: '...4..5....4..5.', o: '..4...4...4...4.' }, b: '......0-....0.3.', B: '...0..0.0..5..30', k: 'X-....x-..X---..', h: '' }, { sing: 1 }),
  highlife:  R('Highlife', 116, 5, 0, [0, 3, 4, 0], [3, 0, 4, 0], [1, 4, 3, 4], { keys: 'eguitar', strings: 'brass', melody: 'sax' }, { d: { k: '8...7...8...7...', s: '....5.......5..3', b: CLAVE, h: LINE, u: '..4...44..4...44' }, D: { p: '..5..5....5..55.', m: '5.5.5.5.5.5.5.5.' }, b: '0.0.3.5.6.5.3.5.', k: 'n.nnn.n.n.nnn.n.', h: '', H: 'x..x..X-....x.x.' }, { add: 0, sing: 1 }),
  soukous:   R('Soukous', 128, 7, 0, [0, 3, 4, 3], [0, 3, 4, 3], [5, 3, 4, 4], { keys: 'eguitar', strings: 'mute', melody: 'sax' }, { d: { k: FLOOR, s: '7..6..7...6.7...', h: '..7...7...7...7.', a: ALL }, D: { m: '6.6.6.6.6.6.6.6.', p: '..5..55...5..55.', o: '..............5.' }, b: '0.0.3.5...5.3.5.', k: 'n.nnn.nnn.nnn.nn', K: 'nnnnnnnnnnnnnnnn', h: 'x..x..x...x.x...' }, { add: 0, sing: 1 }),
  rumba:     R('Congolese rumba', 92, 0, 0, [0, 3, 4, 0], [3, 4, 0, 5], [5, 1, 4, 4], { keys: 'eguitar', strings: 'mute', melody: 'sax' }, { loud: 1.7, d: { k: '7.......6.......', v: CLAVE, u: '5.4.4...5.4.4...', p: '......66......66', a: ALL }, D: { s: '....4.......4..3', b: '6...6...6...6...' }, b: '0---..5-8---..5-', k: 'n.n.n.nnn.n.n.nn', h: '..x...x...x...x.' }, { add: 0 }),
  coupe:     R('Coupé-décalé', 124, 9, 1, [0, 5, 6, 0], [5, 6, 0, 0], [3, 5, 6, 6], { keys: 'lead', strings: 'mute', bass: 'sub', melody: 'marimba' }, { d: { k: FLOOR, s: '...7..7....7..7.', a: ALL, p: '..5..5..5..5..5.' }, D: { c: TWO4, o: '..6...6...6...6.', T: '..............67' }, b: '0..0..0.5..5..7.', k: 'n..n..n.n..n..n.', h: '..x...x...x...x.' }, { add: 0 }),
  reggae:    R('Reggae', 76, 9, 1, [0, 3, 0, 3], [5, 6, 0, 0], [3, 4, 5, 6], { keys: 'eguitar', strings: 'hammond', melody: 'sax' }, { d: { k: '....9.......9...', r: '....8.......8...', h: '6.4.7.4.6.4.7.5.' }, D: { k: '7...9...7...9...', s: '....7.......7...', o: '..............5.', q: '3.3.3.3.3.3.3.3.' }, b: '0-.0..3-5--...3.', k: '..x...x...x...x.', h: '..xx..xx..xx..xx' }, { add: 0, swing: .16 }),
  dancehall: R('Dancehall', 98, 4, 1, [0, 0, 5, 6], [5, 6, 0, 0], [3, 3, 5, 6], { keys: 'lead', strings: 'warm', bass: 'sub', melody: 'marimba' }, { kit: 8, d: { k: '9..8....9..8....', s: '......8.......8.', h: '6.6.6.6.6.6.6.6.' }, D: { c: '......6.......6.', q: ALL, b: '............5...' }, b: '0--0--0-5--5--7.', k: '..x..x....x..x..', h: '' }, { add: 0 }),
  kompa:     R('Kompa', 108, 2, 1, [0, 3, 4, 0], [5, 6, 2, 0], [3, 6, 2, 4], { keys: 'mute', strings: 'accordion', melody: 'sax' }, { d: { k: '8.....6.8.....6.', b: '7...5.5.7...5.5.', u: '5..5....5..5....', p: '......66......66', h: '4.4.4.4.4.4.4.4.' }, D: { s: '....6..5....6..5', T: '..............56', m: '5...5...5...5...' }, b: '0---..5-0---3.5.', k: 'x.xx.xx.x.xx.xx.', h: '', H: 'X-----x-X-----x-' }, { add: 6 }),
  zouk:      R('Zouk', 94, 7, 0, [5, 3, 0, 4], [3, 4, 2, 5], [1, 4, 0, 5], { keys: 'epiano', strings: 'warm', melody: 'sax' }, { d: { k: '8.......8.......', r: '7..7..7.7..7..7.', q: ALL, h: '..5...5...5...5.' }, D: { k: '8...6...8...6...', c: TWO4, p: '.....5.5.....5.5' }, b: '0--0..5-8--5..3.', k: 'X--x--x-X--x--x-', h: '' }),
  soca:      R('Soca', 126, 0, 0, [0, 3, 4, 4], [0, 3, 4, 0], [5, 3, 1, 4], { keys: 'mute', strings: 'brass', melody: 'lead' }, { d: { k: FLOOR, s: '...8..8....8..8.', o: '..6...6...6...6.', b: '7.5.77.57.5.77.5' }, D: { c: TWO4, m: ALL, T: '.............677' }, b: '0..0..5.8..5..3.', k: '..x...x...x...x.', h: '', H: 'x..x..x.....X---' }, { add: 0 }),
  blues:     R('Blues', 88, 4, 0, [0, 4, 3, 3, 0, 4, 0, 4], [3, 3, 0, 0, 4, 3, 0, 4], [3, 0, 3, 4], { keys: 'piano', strings: 'hammond', melody: 'eguitar' }, { d: { k: '9.....4.8.....4.', s: TWO4, d: '7...6.4.7...6.4.', h: '....5.......5...' }, D: { k: '9.....6.8.6...6.', o: '......4.......4.' }, b: '0.3.5.6.7.6.5.3.', k: 'l...x.x.l...x.x.', K: 'l.x.x.x.l.x.x.x.', h: '' }, { add: 6, swing: .333, dom: 1, mel: [0, 3, 4, 5, 7, 9, 10] }),
  rnb:       R('R&B', 74, 1, 1, [5, 4, 0, 0], [3, 4, 5, 0], [5, 6, 2, 4], { keys: 'epiano', strings: 'warm', bass: 'sub', melody: 'eguitar' }, { kit: 8, d: { k: '9......5..8.....', s: TWO4, h: '6.6.6.66.6.6.666' }, D: { k: '9......5..8..5..', c: '....7.......7...', q: ALL }, b: '0-----..00---.5.', k: 'X-----..X-x-----', h: '' }, { sw16: .18 }),
  soul:      R('Classic soul', 100, 10, 0, [0, 5, 3, 4], [3, 4, 0, 5], [5, 2, 3, 4], { keys: 'piano', strings: 'brass', melody: 'sax' }, { d: { k: '9.....5.7.9.....', s: TWO4, h: LINE, m: '....6.......6...' }, D: { m: '6.6.8.6.6.6.8.6.', c: '....5.......5...' }, b: '0...0.5.8...5.3.', k: 'x...x...x...x.x.', h: '', H: 'X---....x.x.X---' }, { sing: 1 }),
  funk:      R('Funk', 104, 4, 1, [0, 0, 3, 3], [5, 6, 0, 0], [3, 3, 4, 4], { keys: 'mute', strings: 'brass', melody: 'sax' }, { d: { k: '9..6......8..5..', s: '....9..3.3..9..3', h: '7575757575757575' }, D: { o: '..............7.', m: '....6.......6...', b: '6...6...6...6...' }, b: '0..0..7.8.0..78.', k: 'x.xx..x..xx..x.x', h: '', H: 'x.......x..x....' }),
  hiphop:    R('Hip-hop', 90, 2, 1, [0, 5, 3, 4], [5, 6, 0, 0], [3, 4, 5, 5], { keys: 'piano', strings: 'strings', bass: 'sub', melody: 'flute' }, { d: { k: '9......68.8.....', s: '....9.......9...', h: LINE }, D: { c: '....6.......6...', o: '......5.........', q: ALL }, b: '0-----.00.0-....', k: 'X-------x-..n.n.', h: '' }, { sw16: .22 }),
  trap:      R('Trap', 140, 6, 1, [0, 0, 5, 4], [5, 6, 0, 0], [3, 3, 4, 4], { keys: 'piano', strings: 'warm', bass: 'sub', melody: 'marimba' }, { kit: 8, d: { k: '9.....6....7....', s: '........9.......', h: '7575757575757777' }, D: { c: '........7.......', o: '......5.......5.', k: '9.....6...87....' }, b: '0---------.0--..', k: 'n...n...n..n....', h: '' }, { add: 0 }),
  jazz:      R('Jazz', 124, 5, 0, [1, 4, 0, 5], [3, 6, 2, 5, 1, 4, 0, 0], [5, 1, 4, 0], { keys: 'piano', strings: 'warm', melody: 'sax' }, { loud: 1.9, d: { d: '7...8.5.7...8.5.', h: '....6.......6...', k: '3...3...3...3...' }, D: { r: '......4....4....' }, b: '0---3---5---6---', k: '..x....x........', K: 'x.....x.....x...', h: '' }, { swing: .333 }),
  shout:     R('Praise break', 148, 8, 0, [0, 0, 3, 4], [0, 3, 0, 4], [3, 3, 0, 4], { keys: 'hammond', strings: 'brass', melody: 'sax' }, { d: { k: FLOOR, s: '..7...7...7...7.', m: ALL, h: '6.6.6.6.6.6.6.6.' }, D: { c: '..8...8...8...8.', o: '..5...5...5...5.' }, b: '0.0.3.3.5.5.6.7.', k: 'x..x..x...x.x...', h: '', H: 'x.....x.x.....x.' }, { sing: 1 }),
  pop:       R('Pop', 116, 0, 0, [5, 3, 0, 4], [0, 4, 5, 3], [3, 4, 5, 2], { keys: 'piano', strings: 'warm', melody: 'lead' }, { d: { k: '9.....6.8.......', s: TWO4, h: LINE }, D: { k: FLOOR, c: '....8.......8...', o: '..5...5...5...5.', q: ALL }, b: '0.0.0.0.0.0.0.0.', k: 'X-------X-------', K: 'X--x--x-X--x--x-', h: '' }, { add: 1 }),
  popballad: R('Pop ballad', 70, 9, 0, [0, 5, 3, 4], [3, 4, 0, 5], [5, 2, 3, 4], { keys: 'piano', strings: 'strings', melody: 'oboe' }, { d: { k: '7.......5.......', r: '....4.......4...', h: '4...4...4...4...' }, D: { k: '9......5.68.....', s: TWO4, h: LINE }, b: '0-------0-----5-', k: 'ln.n.n.nn.n.n.n.', K: 'X---x---X---x---', h: '' }, { add: 1 }),
  dance:     R('Dance', 124, 7, 1, [5, 6, 0, 2], [0, 5, 2, 6], [3, 5, 6, 6], { keys: 'piano', strings: 'warm', bass: 'sub', melody: 'lead' }, { kit: 8, d: { k: FLOOR, h: '..7...7...7...7.', q: ALL }, D: { c: '....9.......9...', o: '..8...8...8...8.' }, b: '..0...0...0...0.', k: 'x..x..x...x..x..', h: '' }, { add: 0 }),
  rock:      R('Rock', 128, 4, 0, [0, 4, 5, 3], [0, 3, 4, 3], [5, 3, 0, 4], { keys: 'drive', strings: 'hammond', melody: 'lead' }, { d: { k: '9.....7.9.7.....', s: '....9.......9...', h: '8.6.8.6.8.6.8.6.' }, D: { o: '8.7.8.7.8.7.8.7.', h: '................' }, b: '0.0.0.0.0.0.0.0.', k: 'x.x.x.x.x.x.x.x.', K: 'X-------X-----x-', h: '' }, { add: 0, power: 1 }),
  country:   R('Country', 104, 7, 0, [0, 3, 0, 4], [3, 0, 4, 0], [5, 3, 0, 4], { keys: 'guitar', strings: 'strings', melody: 'eguitar' }, { d: { k: '8.......8.......', s: '....6.......6...', h: '5.5.5.5.5.5.5.5.' }, D: { s: '4.4.8.444.4.8.44', m: '....5.......5...' }, b: '0-------5-------', k: 'l.x.xxx.l.x.xxx.', h: '' }, { add: 0 }),
  eighties:  R('80s synth', 108, 9, 1, [0, 5, 2, 6], [5, 6, 0, 2], [3, 5, 6, 6], { keys: 'lead', strings: 'warm', bass: 'sub', melody: 'sax' }, { d: { k: '9.......9.......', s: '....9.......9...', h: '6.6.6.6.6.6.6.6.' }, D: { k: FLOOR, c: '....8.......8...', T: '..............78' }, b: '0.0.8.0.0.0.8.0.', k: 'n.n.n.n.n.n.n.n.', h: '' }, { add: 0 }),
  salsa:     R('Salsa', 94, 9, 1, [0, 3, 4, 0], [3, 4, 0, 0], [5, 4, 3, 4], { keys: 'piano', strings: 'brass', melody: 'flute' }, { loud: 1.9, d: { v: CLAVE, u: '6.4.7...6.4.7...', p: '......77......77', a: '7.5.7.5.7.5.7.5.', t: '..4.4.4...4.4.4.' }, D: { b: '8.5.8.558.5.8.55', k: '......6.......6.', T: '..............67' }, b: '......5-....8---', k: 'n.nn.n.nn.nn.n.n', h: '', H: 'x..x..x.....x...' }, { add: 0 }),
  bossa:     R('Bossa nova', 68, 5, 0, [0, 1, 4, 0], [3, 2, 1, 4], [5, 1, 4, 4], { keys: 'guitar', strings: 'strings', melody: 'flute' }, { loud: 1.25, d: { k: '6..36..36..36..3', r: '5..5..5...5..5..', h: '3333333333333333' }, D: { a: '4242424242424242', d: '4.4.4.4.4.4.4.4.' }, b: '0-----5-5-----0-', k: 'l.x.x..xl.x..x..', h: '' }),
  bachata:   R('Bachata', 126, 9, 1, [0, 3, 4, 0], [5, 6, 2, 0], [3, 0, 4, 4], { keys: 'eguitar', strings: 'mute', melody: 'eguitar' }, { loud: 1.5, d: { g: '7.557.557.557.55', p: '5.5.5.5.5.5.....', T: '............8...', k: '6.......6.......' }, D: { b: '7...7...7...7...', s: '............6...' }, b: '0-----..3---5---', k: 'n.n.n.n.n.n.n.n.', h: '..x...x...x...x.' }, { add: 0 }),
  reggaeton: R('Reggaeton', 94, 11, 1, [0, 5, 2, 6], [5, 2, 6, 0], [3, 5, 6, 6], { keys: 'mute', strings: 'warm', bass: 'sub', melody: 'marimba' }, { d: { k: FLOOR, s: '...8..8....8..8.', h: '5.5.5.5.5.5.5.5.' }, D: { c: '...6..6....6..6.', q: ALL, T: '..............6.' }, b: '0--0--0-5--5--7.', k: 'n..n..n.n..n..n.', h: '' }, { add: 0 })
});
Object.assign(STYLES.afro, { name: 'Afro gospel' });
const SYNTH = ['sub', 'log'], EXTRA = 'dmpPubvtTga'; // 'perc' and 'drum808' are extra boxes of recorded drums
const kits = style => { const g = STYLES[style].g; return !g ? [] : [...(g.kit ? ['drum808'] : []), ...([...EXTRA].some(v => !/[dm]/.test(v) && (g.d[v] || g.D?.[v])) ? ['perc'] : [])]; };
const INST = { piano: 'Piano', guitar: 'Guitar', organ: 'Church organ', hammond: 'Hammond organ', harp: 'Harp', strings: 'Strings', choir: 'Choir', flute: 'Flute melody', oboe: 'Oboe melody', bass: 'Bass', drums: 'Drums', epiano: 'Electric piano', eguitar: 'Electric guitar', mute: 'Muted guitar', drive: 'Rock guitar', brass: 'Brass', sax: 'Saxophone', marimba: 'Marimba', accordion: 'Accordion', lead: 'Synth', warm: 'Warm pad', sub: 'Sub bass', log: 'Log drum' };

/* ---------- chords: scale degrees by default, or the names the artist types ---------- */
const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], ROOT = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const QUAL = { '': [0, 4, 7], maj: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], '9': [0, 4, 7, 10, 14], add9: [0, 4, 7, 14], '2': [0, 2, 7], sus2: [0, 2, 7], sus: [0, 5, 7], sus4: [0, 5, 7], '4': [0, 5, 7], dim: [0, 3, 6], aug: [0, 4, 8], '5': [0, 7] };
function parseChord(t) {
  const m = /^([A-G])([#b\u266f\u266d]?)(maj7|maj|min|m7|m6|m|add9|sus2|sus4|sus|dim|aug|[245679]?)(?:\/([A-G])([#b\u266f\u266d]?))?$/.exec(t.trim()); if (!m || !QUAL[m[3]]) return null;
  const acc = x => x === '#' || x === '\u266f' ? 1 : x ? -1 : 0, r = (ROOT[m[1]] + acc(m[2]) + 12) % 12; return { r, iv: QUAL[m[3]], bass: m[4] ? (ROOT[m[4]] + acc(m[5]) + 12) % 12 : r, name: t.trim() };
}
const parseChart = t => { const a = String(t || '').split(/[\s|,]+/).filter(Boolean).map(parseChord); return a.length && a.every(Boolean) ? a : null; };
function degree(st, key, d) { const at = k => st.scale[(d + k) % 7] + 12 * Math.floor((d + k) / 7) - st.scale[d], r = (key + st.scale[d]) % 12, iv = st.dom ? [0, 4, 7] : st.power ? [0, 7, 12] : [0, at(2), at(4)]; if (st.dom) return { r, iv: [0, 4, 7, 10], bass: r, name: NOTE[r] + '7' }; return { r, iv: st.add ? [...iv, st.add === 1 ? at(8) : at(st.add)] : iv, bass: r, name: NOTE[r] + (at(2) === 3 ? (at(4) === 6 ? 'dim' : 'm') : '') }; }
const chartKind = t => t === 'chorus' ? 'chorus' : t === 'bridge' ? 'bridge' : 'verse';
const defaultChart = (style, key, kind) => STYLES[style][kind].map(d => degree(STYLES[style], key, d).name).join(' ');
const ENERGY = { intro: .25, verse: .5, prechorus: .7, chorus: 1, bridge: .65, outro: .3 };

// One place decides where bars, chords and lyric lines fall, so music, captions and timeline agree.
function plan(p) {
  const st = STYLES[p.style], bar = 240 / p.bpm, out = []; let b = 0;
  for (const s of p.sections) {
    const kind = chartKind(s.type), prog = parseChart(p.chart?.[kind]) || st[kind].map(d => degree(st, p.key, d));
    const chords = []; for (let i = 0; i < s.bars; i++) chords.push(prog[i % prog.length]);
    if (s.type === 'outro') chords[chords.length - 1] = degree(st, p.key, 0);
    out.push({ ...s, startBar: b, start: b * bar, end: (b + s.bars) * bar, chords, energy: s.level === 'soft' ? .4 : s.level === 'full' ? 1 : st.calm ? .34 : ENERGY[s.type] ?? .6 }); b += s.bars;
  }
  return { bar, bars: b, sections: out, length: b * bar + 3 };
}

/* ---------- recorded instruments: BANK[name] = [{ m, L, R }], one entry per recorded key ---------- */
const BANK = {}, TRIM = { piano: 1.45, guitar: 1.35, harp: 1.1, organ: .9, hammond: .38, strings: .72, choir: .9, flute: 1.05, oboe: 1.05, bass: 1.1, drums: 2.1, epiano: .68, eguitar: 1.15, mute: 2.9, drive: 1.05, brass: .95, sax: 1.05, marimba: 1, accordion: .45, lead: .85, warm: .55 }, RELEASE = { drums: .05, piano: .35, guitar: .3, harp: .8, organ: .25, hammond: .1, strings: .7, choir: .7, flute: .12, oboe: .12, bass: .08, epiano: .3, eguitar: .25, mute: .08, drive: .12, brass: .12, sax: .12, marimba: .5, accordion: .12, lead: .1, warm: .8 };
function sampled(name, m, dur) {
  const rel = RELEASE[name]; let k = BANK[name][0]; for (const x of BANK[name]) if (Math.abs(x.m - m) < Math.abs(k.m - m)) k = x;
  const st = Math.pow(2, (m - k.m) / 12), n = Math.min(Math.round((dur + rel) * SR), Math.floor((k.L.length - 4) / st)), f = Math.round(rel * SR), g = TRIM[name];
  const conv = x => { const o = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * st, j = p | 0, t = p - j, a = j ? x[j - 1] : 0, b = x[j], c = x[j + 1], d = x[j + 2]; const v = b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))), q = n - i; o[i] = v * g * (q < f ? (q / f) ** 1.5 : 1); } return o; };
  return k.R ? [conv(k.L), conv(k.R)] : conv(k.L);
}
const play = (name, synth) => (m, d, x) => BANK[name] ? sampled(name, m, d) : synth(m, d, x);

/* ---------- synthesised stand-ins ---------- */
function piano(m, dur) {
  const f = hz(m), n = Math.round((dur + .35) * SR), o = new Float32Array(n), d = 2.6 * Math.pow(2, (60 - m) / 24);
  for (let h = 1; h <= 9; h++) {
    const fh = f * h * Math.sqrt(1 + .00035 * h * h); if (fh > 15000) break;
    const a = [0, 1, .62, .34, .24, .13, .1, .06, .05, .03][h] * (h % 2 ? 1 : .92), dec = Math.exp(-1 / (SR * d / (1 + .55 * (h - 1))));
    const w = TAU * fh / SR, c = 2 * Math.cos(w); let s1 = Math.sin(-w + h), s2 = Math.sin(-2 * w + h), e = a * .3;
    for (let i = 0; i < n; i++) { const s = c * s1 - s2; s2 = s1; s1 = s; o[i] += s * e; e *= dec; }
  }
  const r = rng(m * 97); let lp = 0; for (let i = 0; i < 900; i++) { lp += .25 * ((r() * 2 - 1) - lp); o[i] += lp * .16 * (1 - i / 900); }
  for (let i = 0; i < 120; i++) o[i] *= i / 120;
  const rel = Math.round(.35 * SR); for (let i = 0; i < rel; i++) { const g = 1 - i / rel; o[n - rel + i] *= g * g; }
  return o;
}
function strings(m, dur, bright) {
  const f = hz(m), n = Math.round((dur + .9) * SR), o = new Float32Array(n), det = [-.11, -.05, .04, .1], ph = [.1, .4, .7, .25], cut = Math.min(.5, TAU * (500 + 2200 * bright) / SR);
  let a = 0, b = 0; const at = .45 * SR, rl = .9 * SR;
  for (let i = 0; i < n; i++) {
    let v = 0; for (let k = 0; k < 4; k++) { ph[k] += f * Math.pow(2, det[k] / 12) / SR; ph[k] -= Math.floor(ph[k]); const dt = f / SR; let s = 2 * ph[k] - 1; if (ph[k] < dt) { const t = ph[k] / dt; s -= t + t - t * t - 1; } else if (ph[k] > 1 - dt) { const t = (ph[k] - 1) / dt; s -= t * t + t + t + 1; } v += s; }
    a += cut * (v * .25 - a); b += cut * (a - b);
    o[i] = b * Math.min(1, i / at) * Math.min(1, (n - i) / rl) * .5;
  }
  return o;
}
function bassNote(m, dur) {
  const f = hz(m), n = Math.round((dur + .08) * SR), o = new Float32Array(n); let p = 0;
  for (let i = 0; i < n; i++) { p += TAU * f / SR; const e = Math.min(1, i / 240) * Math.min(1, (n - i) / 3600) * (.55 + .45 * Math.exp(-i / (SR * .5))); o[i] = Math.tanh((Math.sin(p) + .38 * Math.sin(2 * p) + .16 * Math.sin(3 * p) + .06 * Math.sin(5 * p)) * 1.3) * e * .6; }
  return o;
}
function subNote(m, dur) { const f = hz(m), n = Math.round((dur + .06) * SR), o = new Float32Array(n); let p = 0; for (let i = 0; i < n; i++) { const t = i / SR; p += TAU * f * (1 + .9 * Math.exp(-t * 60)) / SR; o[i] = Math.tanh(Math.sin(p) * 1.7 + .12 * Math.sin(2 * p)) * Math.exp(-t * .9) * Math.min(1, i / 90) * Math.min(1, (n - i) / 2400) * .62; } return o; }
function logNote(m, dur) { const f = hz(m), n = Math.round((Math.max(dur, .3) + .1) * SR), o = new Float32Array(n); let p = 0; for (let i = 0; i < n; i++) { const t = i / SR; p += TAU * f * (1 + .35 * Math.exp(-t * 34)) / SR; o[i] = Math.tanh(1.8 * Math.sin(p + 2.2 * Math.exp(-t * 16) * Math.sin(p * 1.99) + .5 * Math.exp(-t * 60) * Math.sin(p * 5.1))) * Math.exp(-t * 3.4) * Math.min(1, i / 60) * Math.min(1, (n - i) / 2400) * .72; } return o; }
const BASSES = { bass: bassNote, sub: subNote, log: logNote };
function ooh(m, dur) { // sung "ooh/ah" guide voice: harmonics shaped by vowel formants, with delayed vibrato
  const f = hz(m), n = Math.round((dur + .12) * SR), o = new Float32Array(n), H = Math.min(22, Math.floor(9000 / f)), amp = [], fm = [[430, 90, 1], [980, 120, .55], [2550, 220, .2], [3300, 300, .1]];
  for (let h = 1; h <= H; h++) { let g = 0; for (const [c, w, a] of fm) g += a * Math.exp(-(((h * f - c) / (w * 2.2)) ** 2)); amp.push((g + .05) / Math.pow(h, .35)); }
  const s = amp.reduce((x, y) => x + y, 0); let p = 0; const r = rng(m * 31 + n); let br = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, vib = Math.min(1, Math.max(0, (t - .22) * 3)) * .22 * Math.sin(TAU * 5.3 * t); p += TAU * f * (1 + vib * .0578) / SR; if (p > TAU) p -= TAU;
    let v = 0; for (let h = 0; h < H; h++) v += amp[h] * Math.sin(p * (h + 1)); br += .3 * ((r() * 2 - 1) - br);
    o[i] = (v / s + br * .025) * Math.min(1, i / 2600) * Math.min(1, (n - i) / 4800);
  }
  return o;
}
const noiseHit = (seed, dur, dec, hp) => { const n = Math.round(dur * SR), o = new Float32Array(n), r = rng(seed); let l = 0; for (let i = 0; i < n; i++) { const x = r() * 2 - 1; l += hp * (x - l); o[i] = (x - l) * Math.exp(-i / (SR * dec)); } return o; };
function kit() {
  if (BANK.drums) { const d = k => { const x = BANK.drums.find(q => q.m === k), g = TRIM.drums, c = a => a.map(v => v * g); return x.R ? [c(x.L), c(x.R)] : c(x.L); }; return { kick: d(36), snare: d(38), rim: d(37), clap: d(39), hat: d(42), open: d(46), shaker: d(70), crash: d(49), tomL: d(45), tomH: d(50), conL: d(47), conH: d(50) }; }
  const kick = new Float32Array(.42 * SR | 0); let p = 0; for (let i = 0; i < kick.length; i++) { const t = i / SR; p += TAU * (47 + 110 * Math.exp(-t * 38)) / SR; kick[i] = Math.tanh(Math.sin(p) * 1.5) * Math.exp(-t * 9) * .95 + (i < 200 ? (1 - i / 200) * .25 * Math.sin(i * .9) : 0); }
  const sn = noiseHit(5, .3, .075, .12), snare = sn.map((v, i) => v * .5 + Math.sin(TAU * 188 * i / SR) * Math.exp(-i / (SR * .06)) * .45);
  const rim = noiseHit(9, .08, .008, .5).map((v, i) => v * .4 + Math.sin(TAU * 820 * i / SR) * Math.exp(-i / (SR * .013)) * .5);
  const clap = new Float32Array(.3 * SR | 0), cn = noiseHit(12, .3, .06, .2); for (const [d, g] of [[0, .6], [.011, .6], [.023, .9]]) { const k = d * SR | 0; for (let i = 0; i < clap.length - k; i++) clap[i + k] += cn[i] * g * .5; }
  const tom = f => { const o = new Float32Array(.7 * SR | 0); let q = 0; for (let i = 0; i < o.length; i++) { const t = i / SR; q += TAU * f * (1 + .5 * Math.exp(-t * 22)) / SR; o[i] = Math.sin(q) * Math.exp(-t * 6) * .8; } return o; };
  const conga = f => { const o = new Float32Array(.25 * SR | 0); for (let i = 0; i < o.length; i++) { const t = i / SR; o[i] = Math.sin(TAU * f * t * (1 + .06 * Math.exp(-t * 60))) * Math.exp(-t * 19) * .6; } return o; };
  return { kick, snare, rim, clap, hat: noiseHit(3, .06, .014, .62), open: noiseHit(4, .35, .1, .6), shaker: noiseHit(6, .08, .022, .5).map((v, i) => v * Math.min(1, i / 700)), crash: noiseHit(7, 2.6, .7, .55), tomL: tom(72), tomH: tom(108), conL: conga(196), conH: conga(294) };
}

function reverb(x, size, wet) { // Schroeder/Moorer: parallel damped combs, then all-pass diffusers
  const n = x[0].length, C = [1557, 1617, 1491, 1422, 1277, 1356], A = [225, 556, 341];
  for (let ch = 0; ch < 2; ch++) {
    const w = new Float32Array(n), inp = x[ch], sp = ch * 23;
    for (const c0 of C) { const b = new Float32Array(Math.round((c0 + sp) * 1.09 * (.8 + size * .5))), fb = .72 + .2 * size; let j = 0, lp = 0; for (let i = 0; i < n; i++) { const y = b[j]; lp = y * .72 + lp * .28; b[j] = inp[i] + lp * fb; if (++j === b.length) j = 0; w[i] += y; } }
    for (const a0 of A) { const b = new Float32Array(a0 + sp); let j = 0; for (let i = 0; i < n; i++) { const y = b[j], v = w[i] + y * .5; b[j] = v; w[i] = y - v * .5; if (++j === b.length) j = 0; } }
    for (let i = 0; i < n; i++) inp[i] += w[i] * wet * .12;
  }
  return x;
}

/* ---------- arranger ---------- */
function chordOf(ch, center) { return [...new Set(ch.iv.map(v => { let m = ch.r + v; while (m < center - 6) m += 12; while (m >= center + 6) m -= 12; return m; }))].sort((a, b) => a - b); }
const PARTS = ['drums', 'bass', 'keys', 'strings', 'choir', 'melody'];
const CENTER = { epiano: 64, eguitar: 66, mute: 64, drive: 54, brass: 67, sax: 65, marimba: 74, accordion: 69, lead: 69, warm: 64, flute: 77, oboe: 72, harp: 74, piano: 74, guitar: 64, strings: 72, choir: 67, organ: 64, hammond: 64, bass: 38 };
function generate(p, part) { // part: one of PARTS, or an added layer written x-instrument-role
  const st = STYLES[p.style], pl = plan(p), out = stereo(Math.ceil(pl.length * SR)), bar = pl.bar, e8 = bar / 8, e16 = bar / 16, key = p.key, seed = p.seed || 1;
  const [, xi, role] = part.startsWith('x-') ? part.split('-') : [], name = xi || st.inst[part], on = s => !(s.off || []).includes(part), turn = s => (s.seed || 0), cache = new Map(), note = (fn, m, d, x) => { d = Math.round(d * 50) / 50; const k = m + '|' + d + '|' + x; if (!cache.has(k)) { const a = fn(m, d, x); cache.set(k, a); TAG.set(a, [m, d]); } return cache.get(k); };
  const sw = i => (i % 2 ? st.swing * e8 : 0), last = pl.sections.length - 1;
  if (xi) { layer(); return reverb(out, .6, .6); }
  // a grid of 16 (or 12) steps for one bar; longer grids run over several bars
  const cells = (g, b) => { if (!g) return []; const per = g.length % 16 ? 12 : 16, k = b * per % g.length, st16 = bar / per; return [...g.slice(k, k + per)].map((c, i, a) => { let n = 1; while (a[i + n] === '-') n++; return { c, i, len: n * st16, t: i * st16 + (per === 16 ? (i % 4 === 2 ? st.swing * e8 : i % 2 ? (st.sw16 || 0) * e16 : 0) : 0) }; }).filter(x => x.c !== '.' && x.c !== '-'); };
  const G = st.g, open = s => s.energy >= .85;
  if (G && part === 'drums') {
    const k = kit(), x = (box, m) => { const q = BANK[box]?.find(y => y.m === m); if (!q) return null; const c = a => a.map(v => v * 1.5); return q.R ? [c(q.L), c(q.R)] : c(q.L); }, e = G.kit ? { k: x('drum808', 36), s: x('drum808', 38), c: x('drum808', 39), h: x('drum808', 42), o: x('drum808', 46) } : {}, dr = m => { const q = BANK.drums?.find(y => y.m === m); return q ? q.L.map(v => v * TRIM.drums) : null; };
    const V = { k: [e.k || k.kick, 36, .85, 0], s: [e.s || k.snare, 38, .8, .05], r: [k.rim, 37, .6, .15], c: [e.c || k.clap, 39, .6, -.1], h: [e.h || k.hat, 42, .3, .35], o: [e.o || k.open, 46, .26, .35], q: [k.shaker, 70, .34, .45], d: [dr(51) || k.hat, 51, .34, .4], m: [dr(54) || k.shaker, 54, .3, -.4], p: [x('perc', 63) || k.conH, 63, .42, -.35], P: [x('perc', 64) || k.conL, 64, .45, -.25], u: [x('perc', 62) || k.conH, 62, .34, -.3], b: [x('perc', 56) || k.rim, 56, .24, .3], v: [x('perc', 75) || k.rim, 75, .36, .35], t: [x('perc', 65) || k.tomH, 65, .3, .3], T: [x('perc', 66) || k.tomL, 66, .42, .2], g: [x('perc', 73) || k.shaker, 73, .3, .4], a: [x('perc', 69) || k.shaker, 70, .36, .45] }; for (const v of Object.values(V)) TAG.set(v[0], [v[1], .1]);
    pl.sections.forEach((s, si) => { if (!on(s)) return; const R = rng(seed * 7 + si * 991 + 1 + turn(s) * 131), quiet = s.type === 'intro' || s.type === 'outro' && si === last, D = open(s) ? { ...G.d, ...G.D } : G.d; if (open(s) || si === 1) add(out, k.crash, s.start, open(s) ? .26 : .12, -.3);
      for (let b = 0; b < s.bars; b++) { const t = s.start + b * bar, fill = b === s.bars - 1 && s.bars > 2 && si < last && !quiet; for (const [v, grid] of Object.entries(D)) { if (quiet && !/[qhadvg]/.test(v)) continue; const [snd, , g, pan] = V[v]; for (const z of cells(grid, b)) { if (fill && z.i >= 12 && /[sr]/.test(v)) continue; add(out, snd, Math.max(0, t + z.t + (R() - .5) * .007), (G.loud || 1) * g * z.c / 9 * (.88 + R() * .2) * (quiet ? .6 : 1), pan); } }
        if (fill) for (const [i, g] of [[12, .4], [13, .32], [14, .5], [15, .58]]) if (R() < .85) add(out, i < 14 ? k.snare : k.tomL, t + i * e16, g * .8, i < 14 ? 0 : -.3); } });
    return reverb(out, .25, G.kit ? .2 : .32);
  }
  if (G && part === 'bass') {
    pl.sections.forEach((s, si) => { if (s.type === 'intro' || !on(s)) return; s.chords.forEach((d, b) => { const t = s.start + b * bar, low = name === 'sub' ? 28 : 31, root = (() => { let m = d.bass + 24; while (m < low) m += 12; while (m >= low + 12) m -= 12; return m; })(), sev = d.iv[3] === 11 ? 11 : 10, step = { 0: 0, 3: d.iv[1] > 4 ? 7 : d.iv[1], 5: d.iv.includes(6) ? 6 : 7, 6: 9, 7: sev, 8: 12 }, hit = (m, at, len, g) => add(out, note(BANK[name] ? play(name, bassNote) : BASSES[name] || bassNote, m, len), t + at, g, 0);
      if (s.type === 'outro' && b === s.bars - 1) return hit(root, 0, bar * .95, .8); for (const z of cells(open(s) && G.B || G.b, b)) hit(root + step[z.c], z.t, Math.max(z.len * .94, name === 'log' ? .3 : e16 * 1.5), (z.c === '0' ? .74 : .6)); }); });
    return out;
  }
  if (G && (part === 'keys' || part === 'strings' && (G.h || G.H))) {
    const R = rng(seed * 11 + part.length), two = part === 'strings', lead = /[n]/;
    pl.sections.forEach(s => { if (!on(s)) return; let at = 0; const grid = two ? (open(s) ? G.H || G.h : G.h) : open(s) && G.K || G.k; if (!grid) return; const thin = s.energy < .4, g0 = (two ? .24 : .3) + .24 * s.energy;
      s.chords.forEach((d, b) => { const t = s.start + b * bar, c = chordOf(d, (CENTER[name] || 64) + [0, 4, -4][turn(s) % 3]), low = (() => { let m = d.bass + 36; while (m < 41) m += 12; return m; })(), run = [...c, ...c.map(m => m + 12)], hit = (m, q, len, g) => add(out, note(play(name, piano), m, len), t + q + R() * .006, g * (.86 + R() * .28), (two ? .35 : -.2) + (m - 64) / 60);
        if (s.type === 'outro' && b === s.bars - 1) return [low, ...c].forEach((m, i) => hit(m, i * .03, bar * 1.05, g0));
        for (const z of cells(grid, b)) { if (thin && z.i % 4 && grid.length === 16 && !/X/.test(z.c)) continue; if (z.c === 'l') hit(low, z.t, e8 * 1.8, g0); else if (z.c === 'n') hit(run[[0, 2, 1, 3, 2, 4, 3, 5, 4, 2, 3, 1][(at++ + turn(s)) % 12] % run.length], z.t, e8 * 1.3, g0 * (z.i % 4 ? .85 : 1.1)); else c.slice(0, name === 'mute' ? 3 : 4).forEach(m => hit(m, z.t, z.c === 'X' ? Math.max(z.len, e8) * .97 : e16 * (name === 'mute' ? 1 : 1.4), g0 * (z.c === 'X' ? .75 : .7))); } }); });
    return reverb(out, .5, two ? .5 : .4);
  }
  if (part === 'drums') {
    const k = kit(); Object.entries({ kick: 36, snare: 38, rim: 37, clap: 39, hat: 42, open: 46, shaker: 70, crash: 49, tomL: 45, tomH: 50, conL: 64, conH: 63 }).forEach(([n, m]) => TAG.set(k[n], [m, .1]));
    const R0 = rng(seed * 7 + 1); let R = R0; const hum = () => (R() - .5) * .006;
    pl.sections.forEach((s, si) => {
      if (!on(s)) return; R = turn(s) ? rng(seed * 7 + si * 991 + turn(s) * 131) : rng(seed * 7 + si * 991 + 1);
      if (s.type === 'intro' || (si === last && s.type === 'outro')) { if (s.type === 'intro') add(out, k.crash, s.start, .1, .3); return; }
      const big = s.energy >= .95, mid = s.energy >= .6; if (big || si === 1) add(out, k.crash, s.start, big ? .3 : .14, -.3);
      for (let b = 0; b < s.bars; b++) {
        const t = s.start + b * bar, fill = b === s.bars - 1, h = (snd, step, g, pan) => add(out, snd, Math.max(0, t + step * e16 + (step % 4 === 2 ? st.swing * e8 : 0) + hum()), g * (.92 + R() * .16), pan || 0);
        if (st.drums === 'ballad') { h(k.kick, 0, .8); if (big || mid) { h(k.kick, 7, .45); h(k.kick, 10, .7); } h(big ? k.snare : k.rim, 4, big ? .75 : .35, .05); h(big ? k.snare : k.rim, 12, big ? .8 : .38, .05); for (let i = 0; i < 16; i += big ? 2 : 4) h(k.hat, i, i % 4 ? .16 : .24, .35); }
        else if (st.drums === 'soul') { h(k.kick, 0, .8); h(k.kick, 6, .5); h(k.kick, 10, .7); h(k.snare, 4, .62); h(k.snare, 12, .66); if (big) { h(k.clap, 4, .5, -.1); h(k.clap, 12, .55, -.1); } for (let i = 0; i < 16; i += 2) h(k.hat, i, i % 4 ? .15 : .24, .35); if (big) h(k.open, 14, .16, .35); }
        else if (st.drums === 'afro') { for (const i of [0, 6, 8, 14]) h(k.kick, i, i === 0 ? .8 : .6); for (const i of [3, 6, 12]) h(k.rim, i, .42, .15); for (const i of [2, 5, 7, 10, 13, 15]) h(i % 3 ? k.conH : k.conL, i, .26, i % 2 ? -.45 : -.25); for (let i = 0; i < 16; i++) h(k.shaker, i, i % 4 === 2 ? .3 : .15, .4); if (big) h(k.clap, 12, .4); }
        else if (st.drums === 'epic') { h(k.tomL, 0, .95, -.1); if (mid) { h(k.tomL, 6, .6, -.2); h(k.tomH, 10, .6, .25); h(k.kick, 0, .7); } if (big) { h(k.tomL, 8, .85, -.1); h(k.tomH, 14, .5, .25); h(k.snare, 12, .55); } for (let i = 0; i < 16; i += 2) h(k.shaker, i, .13, .4); }
        else { h(k.kick, 0, .85); h(k.kick, 7, .4); h(k.kick, 10, .7); h(k.snare, 4, .5); h(k.snare, 12, .52); for (let i = 0; i < 16; i += 2) h(k.hat, i, i % 4 ? .1 : .17, .3); }
        if (fill && s.bars > 2 && si < last) for (const [i, g] of [[12, .4], [13, .45], [14, .55], [15, .65]]) h(i < 14 ? k.tomH : k.tomL, i, g, i < 14 ? .3 : -.3);
      }
    });
    return reverb(out, .25, .35);
  }
  if (part === 'bass') {
    pl.sections.forEach((s, si) => { if (s.type === 'intro' || !on(s)) return; s.chords.forEach((d, b) => {
      const t = s.start + b * bar, lowest = 31, root = (() => { let m = d.bass + 24; while (m < lowest) m += 12; while (m >= lowest + 12) m -= 12; return m; })(), full = s.energy > .6, h = (m, st8, len, g) => add(out, note(play('bass', bassNote), m, len * e8 * .94), t + st8 * e8 + sw(st8), g, 0);
      if (s.type === 'outro' && b === s.bars - 1) { h(root, 0, 8, .8); return; }
      if (st.bass === 'long') { if (full) { h(root, 0, 3, .85); h(root, 3, 2, .7); h(root, 5, 2, .75); h(root + 7, 7, 1, .55); } else h(root, 0, 7.6, .75); }
      else if (st.bass === 'walk') { h(root, 0, 2, .9); h(root + 7, 3, 1, .6); h(root + 12, 4, 1.5, .65); h(root + 7, 6, 1, .6); h(root, 7, 1, .55); }
      else { h(root, 0, 1.5, .9); h(root, 3, 1, .75); h(root + 7, 5, 1, .6); h(root + 12, 6, 1, .65); h(root, 7, 1, .55); }
    }); });
    return out;
  }
  if (part === 'keys') {
    const R = rng(seed * 11 + 3);
    pl.sections.forEach((s, si) => on(s) && s.chords.forEach((d, b) => {
      const t = s.start + b * bar, c = chordOf(d, (name === 'organ' ? 60 : 64) + [0, 4, -4][turn(s) % 3]), low = (() => { let m = d.bass + 36; while (m < 43) m += 12; return m; })(), g0 = .3 + .28 * s.energy, h = (m, st8, len, g) => add(out, note(play(name, piano), m, len * e8), t + st8 * e8 + sw(st8) + R() * .007, g * (.85 + R() * .3), (m - 64) / 40);
      if (s.type === 'outro' && b === s.bars - 1) { [low - 12, low, ...c].forEach((m, i) => add(out, note(play(name, piano), m, bar * 1.1), t + i * .035, .5, (m - 64) / 40)); return; }
      if (st.keys === 'arp') { h(low, 0, 7, g0 * 1.1); const up = [c[0], c[2], c[3] ?? c[0] + 12, c[2], c[1] + 12, c[2], c[3] ?? c[1], c[2]]; up.push(...up.splice(0, turn(s) % 5)); for (let i = 0; i < 8; i++) if (s.energy > .4 || i % 2 === 0) h(up[i], i, 3, g0 * (i % 4 ? .62 : .85)); if (s.energy > .9) { c.forEach(m => h(m, 0, 4, g0 * .75)); c.forEach(m => h(m, 4, 4, g0 * .6)); } }
      else if (st.keys === 'hold') { [low - 12, low, ...c].forEach(m => h(m, 0, 7.8, g0 * .8)); if (s.energy > .9) c.forEach(m => h(m + 12, 0, 7.8, g0 * .45)); }
      else if (st.keys === 'sparse') { h(low, 0, 7, g0); const up = [c[0], c[1], c[2], c[c.length - 1] + (c.length > 3 ? 0 : 12)]; [[1, 0], [2, 1], [3, 2], [5, 3]].slice(0, b % 2 ? 2 : 4).forEach(([i, k]) => h(up[k], i, 5, g0 * .7)); }
      else if (st.keys === 'stab') { h(low, 0, 3, g0); c.forEach(m => h(m, 0, 2.5, g0 * .8)); c.forEach(m => h(m, 3, 1, g0 * .5)); c.forEach(m => h(m, 5, 2, g0 * .65)); if (s.energy > .9) c.forEach(m => h(m + 12, 7, 1, g0 * .35)); }
      else { h(low, 0, 2, g0 * .8); for (const i of [1, 3, 4, 6]) c.forEach(m => h(m, i, .8, g0 * .6)); }
    }));
    return reverb(out, .5, .5);
  }
  if (part === 'strings') {
    pl.sections.forEach(s => on(s) && s.chords.forEach((d, b) => { const t = s.start + b * bar, g = .1 + .24 * s.energy; chordOf(d, 67 + [0, 4, -4][turn(s) % 3]).slice(0, 3).forEach((m, i) => { const v = note(play(name, strings), m, bar, Math.round(s.energy * 10) / 10); add(out, v, t, g, (i - 1) * .7); if (s.energy > .9) add(out, note(play(name, strings), m - 12, bar, .4), t, g * .8, (1 - i) * .7); }); }));
    return reverb(out, .8, .8);
  }
  function layer() {
    const c0 = CENTER[name] || 66, sc = st.mel || st.scale, R0 = rng(hash(part) + seed); let g = .5;
    pl.sections.forEach((s, si) => { if (!on(s)) return; const R = turn(s) ? rng(hash(part) + seed + si * 991 + turn(s) * 77) : rng(hash(part) + seed + si * 991); g = .34 + .3 * s.energy;
      if (role === 'pad') return s.chords.forEach((d, b) => chordOf(d, c0).slice(0, 3).forEach((m, i) => add(out, note(play(name, strings), m, bar, .6), s.start + b * bar, g * .7, (i - 1) * .5)));
      if (role === 'arp') return s.chords.forEach((d, b) => { const c = chordOf(d, c0), up = [...c, ...c.map(m => m + 12)]; for (let i = 0; i < 8; i++) add(out, note(play(name, piano), up[[0, 1, 2, 3, 4, 3, 2, 1][i] % up.length], e8 * 2), s.start + b * bar + i * e8 + sw(i), g * (i % 4 ? .7 : 1), (i % 2 ? .3 : -.3)); });
      if (role === 'low') return s.chords.forEach((d, b) => { let m = d.bass + 24; while (m < c0 - 16) m += 12; add(out, note(play(name, piano), m, bar * .95), s.start + b * bar, g, 0); });
      // solo: long phrases where nobody sings, short answers after each sung line
      const sung = s.lines && s.lines.length ? (s.end - s.start) / s.lines.length : 0, spots = sung ? s.lines.map((_, i) => [s.start + (i + .74) * sung, sung * .24]) : Array.from({ length: Math.ceil(s.bars / 2) }, (_, i) => [s.start + i * 2 * bar, bar * 1.85]); let deg = 0;
      for (const [t0, len] of spots) { let t = t0; const end = Math.min(t0 + len, s.end); while (t < end - e16) { const ch = s.chords[Math.min(s.bars - 1, Math.floor((t - s.start) / bar))], tones = ch.iv.slice(0, 3).map(v => (ch.r + v) % 12), strong = t === t0 || R() < .4; deg = Math.max(-4, Math.min(5, deg + [-2, -1, -1, 1, 1, 2][Math.floor(R() * 6)])); const pitch = x => key + sc[((x % 7) + 7) % 7] + 12 * Math.floor(x / 7) + 12 * Math.round((c0 - key) / 12); if (strong) for (let k = 0; k < 4; k++) if (tones.includes(((pitch(deg) % 12) + 12) % 12)) break; else deg += 1; const d = Math.min(end - t, e8 * [1, 1, 2, 3][Math.floor(R() * 4)]), last = end - t - d < e8; add(out, note(play(name, ooh), pitch(deg), last ? end - t : d * .96), t, g * (.85 + R() * .3), .15); t += last ? 99 : d; } }
    });
  }
  if (part === 'choir') { // the choir waits, then opens up on the chorus
    pl.sections.forEach((s, si) => { if (!on(s) || s.energy < .3 && !st.calm) return; if (s.type === 'verse' && si < 2 && !st.calm) return; s.chords.forEach((d, b) => { const t = s.start + b * bar, g = (.08 + .26 * s.energy ** 1.6) * (G && !st.sing ? .5 : 1); chordOf(d, 65).slice(0, 3).forEach((m, i) => add(out, note(play(name, ooh), m, bar), t, g, (i - 1) * .55)); if (s.energy > .9) add(out, note(play(name, ooh), chordOf(d, 72)[0], bar), t, g * .7, .2); }); });
    return reverb(out, .85, .9);
  }
  if (part === 'melody') {
    const sc = st.mel || st.scale;
    pl.sections.forEach(s => {
      if (!on(s) || !s.lines || !s.lines.length) return; const slot = (s.end - s.start) / s.lines.length, hi = s.type === 'chorus' ? 2 : 0;
      s.lines.forEach((syl, li) => {
        syl = Math.max(2, Math.min(18, syl)); const R = rng(hash(s.type + li + seed + (turn(s) || ''))), step = Math.max(e16, Math.min(e8 * 1.5, Math.round(slot * .78 / syl / e16) * e16)); let deg = 7 + hi + Math.floor(R() * 3);
        for (let i = 0; i < syl; i++) {
          const t = s.start + li * slot + i * step + (step >= e8 ? e8 : 0); if (t >= s.end - .1) break;
          const ch = s.chords[Math.min(s.bars - 1, Math.floor((t - s.start) / bar))], tones = ch.iv.slice(0, 3).map(v => (ch.r + v) % 12), strong = i === 0 || i === syl - 1 || i % 4 === 0;
          deg += [-2, -1, -1, 0, 1, 1, 2][Math.floor(R() * 7)]; deg = Math.max(5 + hi, Math.min(12 + hi, deg));
          if (strong) { let best = deg, bd = 9; for (let x = deg - 3; x <= deg + 3; x++) if (tones.includes((key + sc[((x % 7) + 7) % 7]) % 12) && Math.abs(x - deg) < bd) { bd = Math.abs(x - deg); best = x; } deg = best; }
          let m = key + sc[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7) + 48; while (m > 79) m -= 12; while (m < 55) m += 12;
          const len = i === syl - 1 ? Math.max(step, Math.min(slot * .3, s.start + (li + 1) * slot - t - .05)) : step * .97;
          add(out, note(play(name, ooh), m, len), t, .5 * (i === 0 ? 1.1 : 1) * (.7 + .4 * s.energy), 0);
        }
      });
    });
    return reverb(out, .6, .6);
  }
}

/* ---------- metering and mastering (ITU-R BS.1770: K-weighting, gating, 4x true peak) ---------- */
function biquad(x, b0, b1, b2, a1, a2) { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; } return y; }
const kw = x => biquad(biquad(x, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, .73248077421585), 1, -2, 1, -1.99004745483398, .99007225036621);
function loudness(L, R) {
  const h = SR / 10, n = Math.floor(L.length / h), e = new Float64Array(n), k = [kw(L), kw(R)];
  for (const x of k) for (let b = 0; b < n; b++) { let s = 0; for (let i = b * h, z = i + h; i < z; i++) s += x[i] * x[i]; e[b] += s / h; }
  const db = v => -.691 + 10 * Math.log10(v + 1e-15), mean = a => a.reduce((x, y) => x + y, 0) / a.length, bl = []; for (let i = 0; i + 4 <= n; i++) bl.push((e[i] + e[i + 1] + e[i + 2] + e[i + 3]) / 4);
  let g = bl.filter(v => db(v) > -70), I = -Infinity; if (g.length) { const th = db(mean(g)) - 10; g = g.filter(v => db(v) > th); I = db(mean(g)); }
  const st = []; for (let i = 0; i < n; i += 5) { let s = 0, c = 0; for (let j = Math.max(0, i - 15); j < Math.min(n, i + 15); j++) { s += e[j]; c++; } st.push(Math.max(-60, db(s / c))); }
  return { lufs: I, short: st }; // short-term curve, one point per 0.5 s
}
const FIR = [0, 1, 2, 3].map(p => { const h = []; for (let i = 0; i < 16; i++) { const t = i - 7 - p / 4, w = .5 + .5 * Math.cos(Math.PI * Math.max(-1, Math.min(1, t / 8.5))); h.push((Math.abs(t) < 1e-9 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * w); } return h; });
function peaks4(L, R) { // per-sample maximum of the 4x oversampled signal
  const n = L.length, pk = new Float32Array(n);
  for (const x of [L, R]) for (let i = 0; i < n; i++) { let m = Math.abs(x[i]); if (i > 8 && i < n - 9 && (m > .1 || Math.abs(x[i + 1]) > .1)) for (let p = 1; p < 4; p++) { const h = FIR[p]; let s = 0; for (let k = 0; k < 16; k++) s += h[k] * x[i + k - 7]; s = Math.abs(s); if (s > m) m = s; } if (m > pk[i]) pk[i] = m; }
  return pk;
}
const maxOf = a => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };
function limiterGain(pk, g, ceil) { // look-ahead limiter: sliding minimum, slow release, box-smoothed attack
  const n = pk.length, W = 240, need = new Float32Array(n), q = new Int32Array(n); let a = 0, b = 0;
  const w = i => { const v = pk[i] * g; return v > ceil ? ceil / v : 1; };
  for (let i = 0; i < n + W; i++) { if (i < n) { const v = w(i); while (b > a && w(q[b - 1]) >= v) b--; q[b++] = i; } const o = i - W; if (o >= 0) { while (q[a] < o - W) a++; need[o] = w(q[a]); } }
  const rel = 1 - Math.exp(-1 / (SR * .09)); let e = 1; for (let i = 0; i < n; i++) { e = need[i] < e ? need[i] : e + (need[i] - e) * rel; need[i] = e; }
  const gain = new Float32Array(n); let s = 0; const at = i => need[i < 0 ? 0 : i >= n ? n - 1 : i], half = W >> 1; for (let i = -half; i <= half; i++) s += at(i); for (let i = 0; i < n; i++) { gain[i] = s / (2 * half + 1); s += at(i + half + 1) - at(i - half); }
  return gain;
}
function master(L, R, target, ceilDb) {
  const before = loudness(L, R), pk = peaks4(L, R), tpIn = maxOf(pk), n = L.length;
  if (!isFinite(before.lufs)) return { silent: true };
  let gdb = target - before.lufs, oL = new Float32Array(n), oR = new Float32Array(n), after, red = 0; const ceil = Math.pow(10, (ceilDb - .15) / 20);
  for (let pass = 0; pass < 5; pass++) {
    const g = Math.pow(10, gdb / 20), lim = limiterGain(pk, g, ceil); red = 1;
    for (let i = 0; i < n; i++) { const v = lim[i] * g; if (lim[i] < red) red = lim[i]; oL[i] = L[i] * v; oR[i] = R[i] * v; }
    after = loudness(oL, oR); const err = target - after.lufs; if (Math.abs(err) < .05) break; gdb += Math.min(3, err * 1.1);
  }
  let tp = maxOf(peaks4(oL, oR)); const c = Math.pow(10, ceilDb / 20); if (tp > c) { const k = c / tp; for (let i = 0; i < n; i++) { oL[i] *= k; oR[i] *= k; } tp = c; after = loudness(oL, oR); }
  const d = v => 20 * Math.log10(v + 1e-9);
  return { L: oL, R: oR, before: { lufs: before.lufs, tp: d(tpIn), short: before.short }, after: { lufs: after.lufs, tp: d(tp), short: after.short }, gain: gdb, reduction: -d(red) };
}

/* ---------- picture analysis: 40 bands, 30 frames a second ---------- */
function spectrum(L, R) {
  const N = 2048, B = 40, fps = 30, F = Math.ceil(L.length / SR * fps), out = new Uint8Array(F * B), re = new Float64Array(N), im = new Float64Array(N), win = Float64Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(TAU * i / N)), ed = Array.from({ length: B + 1 }, (_, i) => Math.max(1, Math.round(45 * Math.pow(12000 / 45, i / B) * N / SR))), cos = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos(TAU * i / N)), sin = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin(TAU * i / N)), prev = new Float64Array(B);
  for (let f = 0; f < F; f++) {
    const c = Math.round(f / fps * SR) - N / 2; for (let i = 0; i < N; i++) { const j = c + i; re[i] = j >= 0 && j < L.length ? (L[j] + R[j]) * .5 * win[i] : 0; im[i] = 0; }
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, k = N / s; for (let i = 0; i < N; i += s) for (let j = 0; j < h; j++) { const w = j * k, a = i + j, b = a + h, x = re[b] * cos[w] - im[b] * sin[w], y = re[b] * sin[w] + im[b] * cos[w]; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y; } }
    for (let b = 0; b < B; b++) { let m = 0; for (let k = ed[b]; k < Math.max(ed[b] + 1, ed[b + 1]); k++) m = Math.max(m, re[k] * re[k] + im[k] * im[k]); let v = (10 * Math.log10(m + 1e-9) + b * .45 + 8) / 58; v = Math.max(0, Math.min(1, v)); prev[b] = v > prev[b] ? prev[b] + (v - prev[b]) * .75 : prev[b] * .84 + v * .16; out[f * B + b] = prev[b] * 255; }
  }
  return { data: out, bands: B, fps, frames: F };
}

/* ---------- FFT, speed and pitch, voice cleaning, hum to notes, MIDI ---------- */
function fft(re, im, N) {
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let z = 2; z <= N; z <<= 1) { const h = z >> 1, a = -TAU / z; for (let j = 0; j < h; j++) { const wr = Math.cos(a * j), wi = Math.sin(a * j); for (let i = j; i < N; i += z) { const b = i + h, x = re[b] * wr - im[b] * wi, y = re[b] * wi + im[b] * wr; re[b] = re[i] - x; im[b] = im[i] - y; re[i] += x; im[i] += y; } } }
}
function stretch(ch, rate) { // WSOLA: overlapping grains, each moved to where it best continues the last one
  if (Math.abs(rate - 1) < .002) return ch.map(x => x.slice()); const G = 2048, H = 1024, S = 600, n = ch[0].length, len = Math.max(G, Math.round(n / rate)), out = ch.map(() => new Float32Array(len + G)), mono = new Float32Array(n); for (const x of ch) for (let i = 0; i < n; i++) mono[i] += x[i];
  const win = Float32Array.from({ length: G }, (_, i) => .5 - .5 * Math.cos(TAU * i / G)); let prev = 0;
  for (let k = 0; k * H < len; k++) {
    const want = Math.round(k * H * rate); let at = want;
    if (k) { const next = prev + H, score = (o, st) => { let a = 0, e = 1e-9; for (let i = 0; i < H; i += st) { const v = mono[want + o + i] || 0; a += v * (mono[next + i] || 0); e += v * v; } return a / Math.sqrt(e); }; let best = -1e9, bo = 0; for (let o = -S; o <= S; o += 6) { const v = score(o, 6); if (v > best) { best = v; bo = o; } } let b2 = -1e9, o2 = bo; for (let o = bo - 5; o <= bo + 5; o++) { const v = score(o, 3); if (v > b2) { b2 = v; o2 = o; } } at = want + o2; }
    prev = at; for (let c = 0; c < ch.length; c++) { const x = ch[c], y = out[c]; for (let i = 0; i < G; i++) { const v = x[at + i]; if (v !== undefined) y[k * H + i] += v * (k === 0 && i < H ? 1 : win[i]); } }
  } return out.map(x => x.slice(0, len));
}
function resample(x, step) { const n = Math.floor((x.length - 3) / step), o = new Float32Array(Math.max(1, n)); for (let i = 0; i < n; i++) { const p = i * step, j = p | 0, t = p - j, a = j ? x[j - 1] : x[j], b = x[j], c = x[j + 1], d = x[j + 2]; o[i] = b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); } return o; }
function clean(L, R) { // learn the steady noise from the quietest moments, take it out, then even the level
  const N = 2048, H = 512, B = N / 2 + 1, n = L.length, F = Math.ceil(n / H) + 4, win = Float64Array.from({ length: N }, (_, i) => Math.sqrt(.5 - .5 * Math.cos(TAU * i / N))), lev = new Float32Array(F), re = new Float64Array(N), im = new Float64Array(N);
  const load = f => { const o = (f - 3) * H; for (let i = 0; i < N; i++) { const j = o + i; if (j >= 0 && j < n) { re[i] = L[j] * win[i]; im[i] = R[j] * win[i]; } else re[i] = im[i] = 0; } };
  for (let f = 0; f < F; f++) { const o = (f - 3) * H; let e = 0; for (let i = 0; i < N; i += 2) e += (L[o + i] || 0) ** 2; lev[f] = e; }
  const order = [...lev.keys()].filter(f => lev[f] > 1e-7).sort((a, b) => lev[a] - lev[b]), quiet = order.slice(0, Math.max(6, Math.floor(order.length * .08))), noise = new Float64Array(B), loud = Math.sqrt((lev[order[Math.floor(order.length * .9)]] || 1)), low = Math.sqrt(lev[quiet.at(-1)] || 0);
  const power = k => { const q = (N - k) % N; return (re[k] ** 2 + im[k] ** 2 + re[q] ** 2 + im[q] ** 2) / 2; };
  for (const f of quiet) { load(f); fft(re, im, N); for (let k = 0; k < B; k++) noise[k] += power(k) / quiet.length; }
  const real = low < loud * .3 ? 1 : .15, out = stereo(n), g = new Float64Array(B).fill(1), raw = new Float64Array(B); // hardly any pause: treat gently, that is voice and not noise
  for (let f = 0; f < F; f++) { load(f); fft(re, im, N); for (let k = 0; k < B; k++) { const hz_ = k * SR / N, w = Math.max(.08, 1 - real * 2.6 * noise[k] / (power(k) + 1e-12)); raw[k] = hz_ < 70 ? .02 : w; }
    for (let k = 0; k < B; k++) { const m = (raw[Math.max(0, k - 1)] + raw[k] * 2 + raw[Math.min(B - 1, k + 1)]) / 4; g[k] = m > g[k] ? g[k] * .25 + m * .75 : g[k] * .7 + m * .3; const q = (N - k) % N; re[k] *= g[k]; im[k] *= g[k]; if (q !== k) { re[q] *= g[k]; im[q] *= g[k]; } }
    for (let i = 0; i < N; i++) im[i] = -im[i]; fft(re, im, N); const o = (f - 3) * H; for (let i = 0; i < N; i++) { const j = o + i; if (j >= 0 && j < n) { out[0][j] += re[i] / N * win[i] / 2; out[1][j] -= im[i] / N * win[i] / 2; } } }
  const [a, b] = out, W = SR / 20, bl = Math.ceil(n / W), rms = new Float32Array(bl); for (let i = 0; i < bl; i++) { let e = 0; for (let j = i * W, z = Math.min(n, j + W); j < z; j++) e += a[j] ** 2 + b[j] ** 2; rms[i] = Math.sqrt(e / W / 2); }
  const talk = [...rms].sort((x, y) => x - y), ref = talk[Math.floor(talk.length * .8)] || .01, goal = .11; let sm = goal / ref; const gain = rms.map(v => { if (v > ref * .2) { const want = Math.max(goal / ref * .5, Math.min(goal / ref * 2.2, goal / v)); sm += (Math.sqrt(want * goal / ref) - sm) * .12; } return sm; });
  let top = 0; for (let i = 0; i < n; i++) { const p = i / W - .5, j = Math.max(0, Math.floor(p)), t = Math.max(0, p - j), q = gain[j] + ((gain[Math.min(bl - 1, j + 1)]) - gain[j]) * Math.min(1, t); a[i] *= q; b[i] *= q; top = Math.max(top, Math.abs(a[i]), Math.abs(b[i])); } if (top > .95) for (let i = 0; i < n; i++) { a[i] *= .95 / top; b[i] *= .95 / top; } return out;
}
function fx(L, R, rate, semi, tidy) { let c = tidy ? clean(L, R) : [L, R]; const q = Math.pow(2, semi / 12); c = stretch(c, rate / q); if (semi) c = c.map(x => resample(x, q)); return c; }
function humNotes(L, R, key, scale) { // YIN pitch tracking at 12 kHz, then notes in the key of the song
  const n = Math.floor(L.length / 4), x = new Float32Array(n); for (let i = 0; i < n; i++) { let v = 0; for (let j = 0; j < 4; j++) v += L[i * 4 + j] + R[i * 4 + j]; x[i] = v / 8; }
  const sr = SR / 4, W = 400, lo = 12, hi = 170, H = 120, raw = []; let top = 0;
  for (let p = 0; p + W + hi < n; p += H) { let e = 0; for (let i = 0; i < W; i++) e += x[p + i] ** 2; e = Math.sqrt(e / W); top = Math.max(top, e); let sum = 0, tau = 0, pv = 1, ppv = 1, f = 0; for (let k = 1; k < hi; k++) { let d = 0; for (let i = 0; i < W; i += 2) { const v = x[p + i] - x[p + i + k]; d += v * v; } sum += d; const c = sum ? d * k / sum : 1; if (k > lo && pv < .16 && c > pv) { tau = k - 1 + .5 * (ppv - c) / (ppv - 2 * pv + c || 1); break; } ppv = pv; pv = c; } if (tau) f = 69 + 12 * Math.log2(sr / tau / 440); raw.push([f, e]); }
  const ok = m => scale.includes((((m - key) % 12) + 12) % 12), snap = f => { const m = Math.round(f); if (ok(m)) return m; return ok(m + (f > m ? 1 : -1)) ? m + (f > m ? 1 : -1) : m + (f > m ? -1 : 1); };
  const med = raw.map((_, i) => { const a = raw.slice(Math.max(0, i - 3), i + 4).filter(v => v[0] && v[1] > top * .06).map(v => v[0]).sort((a, b) => a - b); return a.length > 3 ? a[a.length >> 1] : 0; }), out = []; let cur = null;
  med.forEach((f, i) => { const t = i * H / sr, e = raw[i][1] / (top || 1); if (!f) { if (cur && t - cur.t - cur.d > .06) cur = null; return; } if (cur && Math.abs(f - cur.c) < .7) { cur.d = t - cur.t + .01; cur.c += (f - cur.c) * .1; cur.f.push(f); cur.v = Math.max(cur.v, e); } else { cur = { t, d: .01, c: f, f: [f], v: e }; out.push(cur); } });
  return out.filter(o => o.d > .09).map(o => ({ m: snap(o.f.sort((a, b) => a - b)[o.f.length >> 1]), t: +o.t.toFixed(3), d: +o.d.toFixed(3), v: +(.45 + .5 * o.v).toFixed(2) }));
}
function notes(name, list, len) { const o = stereo(Math.ceil(len * SR)); for (const k of list) add(o, play(name, /flute|oboe|choir/.test(name) ? ooh : piano)(k.m, k.d), k.t, k.v * .7, 0); return reverb(o, .5, .45); }
function midi(bpm, tracks) { // tracks: [{ name, ch, prog, notes: [{m,t,d,v}] }]
  const Q = 480, tick = t => Math.max(0, Math.round(t * bpm / 60 * Q)), vl = v => { const a = [v & 127]; while (v >>= 7) a.unshift(v & 127 | 128); return a; }, b4 = v => [v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255], str = t => [...t].map(c => c.charCodeAt(0) & 127), chunk = (id, d) => [...str(id), ...b4(d.length), ...d], us = Math.round(6e7 / bpm);
  const trk = t => { const ev = [], mx = Math.max(.01, ...t.notes.map(k => k.v)); for (const k of t.notes) { const m = Math.max(0, Math.min(127, Math.round(k.m))); ev.push([tick(k.t), 1, 0x90 | t.ch, m, Math.max(20, Math.min(120, Math.round(k.v / mx * 105)))], [Math.max(tick(k.t) + 30, tick(k.t + k.d)), 0, 0x80 | t.ch, m, 0]); } ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const nm = str(t.name), d = [0, 255, 3, ...vl(nm.length), ...nm, 0, 0xC0 | t.ch, t.prog]; let at = 0; for (const e of ev) { for (const v of vl(e[0] - at)) d.push(v); d.push(e[2], e[3], e[4]); at = e[0]; } d.push(0, 255, 47, 0); return chunk('MTrk', d); };
  const all = [chunk('MThd', [0, 1, 0, tracks.length + 1, Q >> 8, Q & 255]), chunk('MTrk', [0, 255, 81, 3, us >> 16 & 255, us >> 8 & 255, us & 255, 0, 255, 88, 4, 4, 2, 24, 8, 0, 255, 47, 0]), ...tracks.map(trk)]; const o = new Uint8Array(all.reduce((n, a) => n + a.length, 0)); let p = 0; for (const a of all) { o.set(a, p); p += a.length; } return o;
}
const GM = { piano: 0, guitar: 24, organ: 19, hammond: 16, harp: 46, strings: 48, choir: 52, flute: 73, oboe: 68, bass: 33, drums: 0, epiano: 4, eguitar: 27, mute: 28, drive: 29, brass: 61, sax: 65, marimba: 12, accordion: 21, lead: 81, warm: 89, sub: 38, log: 117 };
function score(p, part) { LOG = []; try { generate(p, part); return LOG; } finally { LOG = null; } }

function run(m) {
  if (m.cmd === 'fx') { const [L, R] = fx(m.L, m.R, m.rate, m.semi, m.clean); return { L, R }; }
  if (m.cmd === 'hum') return { notes: humNotes(m.L, m.R, m.key, STYLES[m.style].scale) };
  if (m.cmd === 'notes') { const [L, R] = notes(m.inst, m.notes, m.len); return { L, R }; }
  if (m.cmd === 'score') return { notes: score(m.p, m.part) };
  if (m.cmd === 'bank') { BANK[m.name] = m.notes; return { ok: true }; }
  if (m.cmd === 'gen') { const [L, R] = generate(m.p, m.part); return { L, R }; }
  if (m.cmd === 'master') { const r = master(m.L, m.R, m.target, m.ceil); if (!r.silent) r.spec = spectrum(r.L, r.R); return r; }
  return 'ready';
}
const need = style => [...new Set(STYLES[style].parts.map(p => STYLES[style].inst[p]))];
const API = { SYNTH, kits, TRIM, midi, GM, fx, hum: humNotes, score, notes, SR, STYLES, PARTS, INST, BANK, need, parseChart, chartKind, defaultChart, plan, generate, master, loudness, peaks4, maxOf, spectrum, run };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else if (typeof window === 'undefined') self.onmessage = ({ data: m }) => { try { const ok = run(m); postMessage({ id: m.id, ok }, ok.L ? [ok.L.buffer, ok.R.buffer] : []); } catch (e) { postMessage({ id: m.id, err: String(e && e.message || e) }); } };
else window.Engine = API;
})();
