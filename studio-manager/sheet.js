// A prepared page goes in as it is: track title, Bible passage, a prompt for a song maker, then the words. Each piece finds its own place. Works without Claude.
const FULL_STUDIO = 'https://github.com/fisbal/fisbal.github.io/releases/download/studio-manager-latest/StudioManager-Setup.exe'; // where lyrics are written and sung when this version cannot
const BOOKS = 'Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|Samuel|Kings|Chronicles|Ezra|Nehemiah|Esther|Job|Psalms?|Proverbs|Ecclesiastes|Song of (?:Songs|Solomon)|Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|Obadiah|Jonah|Micah|Nahum|Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|John|Acts|Romans|Corinthians|Galatians|Ephesians|Philippians|Colossians|Thessalonians|Timothy|Titus|Philemon|Hebrews|James|Peter|Jude|Revelation|Genèse|Exode|Lévitique|Nombres|Deutéronome|Josué|Juges|Rois|Chroniques|Esdras|Néhémie|Psaumes?|Proverbes|Ecclésiaste|Cantique des cantiques|[ÉE]sa[iï]e|Jérémie|Ézéchiel|Osée|Jonas|Michée|Habacuc|Zacharie|Malachie|Matthieu|Marc|Luc|Jean|Actes|Romains|Corinthiens|Galates|[ÉE]phésiens|Philippiens|Colossiens|Thessaloniciens|Timothée|Tite|Hébreux|Jacques|Pierre|Apocalypse';
const REF = new RegExp(`(?:[1-3]\\s?)?(?:${BOOKS})\\s+\\d+(?:\\s*[:.v]\\s*\\d+)?(?:\\s*[-–,]\\s*\\d+(?::\\d+)?)*`, 'i');
const PARTW = '(?:intro(?:duction)?|verse|couplet|strophe|pre-?\\s?chorus|pr[ée]-?\\s?refrain|chorus|refrain|hook|bridge|pont|outro|ending|coda|tag|vamp|interlude|instrumental|spoken(?: word)?|final chorus|last chorus|dernier refrain)';
const TAG = new RegExp(`[\\[(*]+\\s*${PARTW}[^\\])\\n]{0,60}[\\])*]+:?`, 'gi'), TAGLINE = new RegExp(`^\\s*[\\[(*#]*\\s*${PARTW}\\s*\\d*\\s*(?:x\\s?\\d)?\\s*(?:[-–—:(][^\\n]{0,50})?[\\])*]*:?\\s*$`, 'i');
const PROMPT = /(?:[*#_\s]*)(?:suno|udio|music|song|style|sound)?\s*(?:prompt|style description|style of music|description de style)\b\s*(?:\([^)]{0,80}\))?\s*[*_]*\s*[:：]?/i, WORDS = /(?:^|\n)[ \t*#_>🎵🎶🎤📝✍️⭐-]*(?:suno\s+|full\s+|song\s+|the\s+)?(?:lyrics|paroles|song text|texte de la chanson)\b[ \t]*(?:\([^)\n]{0,80}\))?[ \t*_]*[:：]?/i;
const MUSIC = /\b(bpm|tempo|drums?|piano|strings|guitar|bass|organ|choir|vocals?|voice|lead|harmon|melod|instrument|genre|style|mood|cinematic|r&b|gospel|groove|beat|pads?|reverb|production|mix|synth|percussion|key of|major|minor|chorus|bridge|verse|batterie|chœur|choeur|voix|guitare|cordes|orgue|rythme|ambiance)\b/i;
const tidy_ = s => s.replace(/\r/g, '').replace(/[\u200b\ufeff]/g, '').replace(/[ \t]+\n/g, '\n');
/* Names of singers are never sent on: only the description of the sound stays. */
function noNames(t) {
  let out = false; const NAME = "(?:[A-ZÀ-Þ][\\p{L}.'’-]*|\\bde\\b|\\bvan\\b)(?:\\s+(?:[A-ZÀ-Þ][\\p{L}.'’-]*|de|van))*", LIST = `${NAME}(?:\\s*(?:,|&|/|\\band\\b|\\bet\\b|\\bmeets\\b|\\bor\\b)\\s*${NAME})*`;
  t = t.replace(new RegExp(`\\s*[(,]?\\s*(?:inspired by|in the (?:style|spirit|vein) of|reminiscent of|similar to|sounds? like|think(?:ing)? of|(?:à la|a la)|dans le style de|inspir[ée]e? (?:de|par)|façon|like)\\s+(?:the (?:style|voice|sound) of\\s+)?${LIST}\\s*\\)?`, 'gu'), m => { out = true; return ' '; });
  return [t.replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ').replace(/\s+([,.;])/g, '$1').replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' ').trim(), out];
}
function readTrack(raw) {
  const o = { words: '', title: '', prompt: '', about: '' }; let t = raw.trim(); const flat = t.split('\n').filter(x => x.trim()).length < 4 && t.length > 200;
  if (flat) t = t.replace(TAG, m => `\n\n${m}\n`).replace(/\s+(?=(?:suno|udio)\s+(?:prompt|lyrics|style)\b)/gi, '\n\n').replace(/([.!?”"»)\]])\s+(?=(?:LYRICS|PAROLES|Lyrics|Paroles)\b)/g, '$1\n\n').replace(/\b((?:VERSE|COUPLET|CHORUS|REFRAIN|BRIDGE|PONT|OUTRO|INTRO|PRE-CHORUS)(?:\s+\d)?)\s*:?\s+(?=\S)/g, '\n\n[$1]\n'); // everything arrived on one line
  const h = /^[^\p{L}\p{N}]*(?:(?:track|piste|titre|song|chanson)\s*(?:n[°o]\s*)?#?(\d{1,3})\s*[-–—:.|]\s*)([^\n]+)/iu.exec(t) || /^[^\p{L}\p{N}]*()(?:title|titre)\s*[:：]\s*([^\n]+)/iu.exec(t);
  if (h) { if (h[1]) o.track = +h[1]; let line = h[2]; const p = PROMPT.exec(line); if (p) line = line.slice(0, p.index); const q = /^[\s*_]*[“"«„]\s*([^”"»“]{1,90}?)\s*[”"»“]/.exec(line), r = /\(([^)]*)\)/.exec(line); let used;
    if (q) { o.title = q[1]; used = q[0].length; const a = line.slice(used), par = /^\s*\(([^)]*)\)/.exec(a); if (par) { used += par[0].length; if (REF.test(par[1])) o.ref = par[1].trim(); } } else if (r) { o.title = line.slice(0, r.index); used = r.index + r[0].length; if (REF.test(r[1])) o.ref = r[1].trim(); else o.title += r[0]; } else { o.title = line; used = line.length; }
    o.title = o.title.replace(/^[\s*_“”"«»]+|[\s*_“”"«».:-]+$/g, '').trim(); t = line.slice(used) + '\n' + t.slice(h.index + h[0].length - (h[2].length - line.length)); }
  const w = WORDS.exec(t), firstTag = t.split('\n').findIndex(l => TAGLINE.test(l)), tagAt = firstTag < 0 ? -1 : t.split('\n').slice(0, firstTag).join('\n').length + (firstTag ? 1 : 0), p = PROMPT.exec(t); let start = -1;
  if (w) start = w.index + w[0].length; if (tagAt >= 0 && (start < 0 || tagAt < start && !(p && p.index > tagAt))) start = start < 0 ? tagAt : start;
  if (p && !(start >= 0 && p.index > start)) { o.about = t.slice(0, p.index); const rest = t.slice(p.index + p[0].length); if (start >= 0) { const end = w ? w.index : tagAt; o.prompt = t.slice(p.index + p[0].length, end); o.words = t.slice(start); }
    else { const ps = rest.trim().split(/\n\s*\n/); if (ps.length > 1) { let k = 1; while (k < ps.length && MUSIC.test(ps[k]) && ps[k].split('\n').length < 5 && ps[k].length < 400) k++; o.prompt = ps.slice(0, k).join(' '); o.words = ps.slice(k).join('\n\n'); } else { const ss = rest.trim().split(/(?<=[a-zà-ÿ)\d]{2}[.!])\s+/); let k = 0; while (k < ss.length && (k === 0 || MUSIC.test(ss[k]) || ss[k].length < 25)) k++; o.prompt = ss.slice(0, k).join(' '); o.words = ss.slice(k).join(' '); } } }
  else if (start >= 0) { const before = t.slice(0, w ? w.index : tagAt).trim(); if (p) { o.words = t.slice(start, p.index); o.prompt = t.slice(p.index + p[0].length); o.about = before; } else { o.words = t.slice(start); if (before && MUSIC.test(before) && before.length < 700) o.prompt = before; else if (before.length < 300) o.about = before; else if (!w) o.words = t; } }
  else o.words = t;
  const clean = s => s.replace(/^[\s*_#>|:“”"-]+|[\s*_#>|“”"-]+$/g, '').replace(/^-{3,}$/gm, '').trim(); o.about = clean(o.about.replace(/\n+/g, ' ')).slice(0, 300); o.prompt = clean(o.prompt.replace(/\n+/g, ' ')); o.words = o.words.replace(/^[\s*_#>:]+(?=[\p{L}\[(“"«])/u, '').replace(/\n\s*[-*_=]{3,}\s*(?=\n|$)/g, '\n').trim(); if (!o.ref) { const r = REF.exec(o.about); if (r) o.ref = r[0]; }
  o.sung = o.words.split('\n').some(l => TAGLINE.test(l)) || !!w && o.words.split('\n').filter(x => x.trim()).length > 5; if (flat && o.sung) o.words = o.words.split('\n').map(l => TAGLINE.test(l) ? l : unflat(l)).join('\n');
  if (!o.title && o.prompt === '' && !o.sung) return null; return o;
}
// Line breaks that were lost on the way: a capital on an ordinary word marks where a sung line began. He, His, You and names stay where they are.
const unflat = l => l.length < 34 ? l : l.replace(/([\p{Ll},;!?.”’'])\s+(?=(?:And|The|A|An|From|In|On|But|So|For|Through|By|When|Where|While|This|That|Let|No|My|Our|Oh|Now|Then|There|Not|We|They|She|All|Every|Until|With|Come|To|As|At|If|Et|Le|La|Les|Un|Une|De|Du|Des|Dans|Sur|Mais|Pour|Par|Quand|Où|Mon|Ma|Mes|Nos|Notre|Sans|Avec|Qui|Que|Je|On|Tout|Toute|Car|Puis)\s)/gu, '$1\n').replace(/(?<!\b(?:and|that|when|as|if|what|where|but|so|or|since|till|until|because|while|than|how|why|am|did|do|can|will|shall|was|have|had)|[,;:“"'‘(])\s+(?=I(?:'|’)?\w*\s)/g, m => m.includes('\n') ? m : '\n');
function readPaste(text) { // one song or a whole album
  const t = tidy_(text); if (t.trim().length < 20) return null; const heads = [...t.matchAll(/(?:^|\n|\s(?=[⭐🌟★🎵]))[^\p{L}\p{N}\n]*(?:track|piste)\s*#?\d{1,3}\s*[-–—:.|]/giu)], cuts = heads.map(m => m.index); if (cuts.length < 2) { const o = readTrack(t); return o ? [o] : null; }
  const album = /(?:^|\n)[^\p{L}\n]*(?:album|disque)\s*[:：–—-]\s*[“"«]?([^\n”"»]{2,80})/iu.exec(t.slice(0, cuts[0])); return cuts.map((a, i) => readTrack(t.slice(a, cuts[i + 1]))).filter(Boolean).map(o => ({ ...o, album: album?.[1].trim() || '', of: cuts.length }));
}
const KEYRE = /\b([A-G])\s?(?:(#|♯|-?sharp\b)|(b(?![a-z])|♭|-?flat\b))?\s*[- ]?(maj(?:or)?|min(?:or)?)\b/gi;
function readKey_(t) { // "E flat minor moving to G flat major at the chorus"
  const all = [...t.matchAll(KEYRE)], a = all[0]; S.make.keymode = ''; S.make.lift = ''; if (!a) return; const k = ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[a[1].toUpperCase()] + (a[2] ? 1 : 0) - (a[3] ? 1 : 0) + 12) % 12; S.key = k; S.make.keymode = /^min/i.test(a[4]) ? 'minor' : 'major'; if (all[1]) S.make.lift = /^maj/i.test(all[1][4]) && S.make.keymode === 'minor' ? 'dark verses that open into a bright major chorus' : 'the key lifts at the chorus';
}
function useSheet(o) { // fills the description, the release papers and the words
  const m = S.make, r = S.rel, done = []; S.sample = false; if (S.kind !== 'song') S.kind = 'song'; if (o.title) { S.title = o.title.slice(0, 90); done.push(`Title: ${S.title}`); } if (o.track) { r.track = o.track; r.tracks = Math.max(o.track, o.of || 1); done.push(`Track ${o.track}`); } if (o.album) r.album = o.album; if (o.ref) { r.passage = o.ref; done.push(o.ref); } m.about = o.about || ''; if (o.ref) { r.genreOwn = false; }
  let left = false; if (o.prompt) { const [p, cut] = noNames(o.prompt); left = cut; const w = readWish(p); applyWish({ ...w, tone: undefined, mood: undefined }); m.mood = ''; const ss = p.split(/(?<=[.!;])\s+/), isVoice = s => /\b(male|female|m[ae]n|wom[ae]n|vocals?|voice|singer|backing|voix|chanteu)/i.test(s); m.sung = ss.filter(isVoice).join(' ').replace(/[.!;]+(?=\s|$)/g, ',').replace(/,\s*$/, '').slice(0, 260); m.caption = ss.filter(s => !isVoice(s)).join(' ').replace(/,?\s*\b(?:at\s+)?\d{2,3}\s*-?\s*bpm\b/gi, '').replace(/\b(?:in )?(?:the )?(?:key of )?[A-G]\s?(?:#|b|♯|♭|-?sharp|-?flat)?\s*-?(?:major|minor|maj|min)\b(?:\s*(?:moving|modulat\w*|lifting|rising|going|changing|shifting)\s+(?:in)?to\s+[A-G]\s?(?:#|b|♯|♭|-?sharp|-?flat)?\s*-?(?:major|minor))?(?:\s*(?:at|in|on|for) (?:the )?(?:final |last )?chorus)?,?/gi, '').replace(/[.!;]+(?=\s|$)/g, ',').replace(/(^|\s),/g, '$1').replace(/\s{2,}/g, ' ').replace(/,\s*,/g, ',').replace(/,\s*$/, '').trim().slice(0, 340); readKey_(o.prompt); if (!w.lang && /\b(le|la|les|et|je|tu|dans|une)\b/i.test(o.words) && (o.words.match(/\b(le|la|les|et|je|tu|dans|une|des|du)\b/gi) || []).length > (o.words.match(/\b(the|and|you|of|in|to|my)\b/gi) || []).length) r.lang = 'French'; done.push(E.STYLES[S.style].name, S.bpm + ' BPM', VOICES[m.voice][0] + (m.choir ? ' and choir' : '')); }
  m.mode = o.sung ? 'lyrics' : 'turn'; m.words = o.words; m.names = left; m.sheet = done; m.cap0 = m.caption; if (o.ref && !r.genreOwn) { r.genre2 = r.genre === 'Christian & Gospel' ? '' : r.genre; r.genre = 'Christian & Gospel'; } const list = o.sung ? parseLyrics(o.words) : []; if (list.length) { setSections(list); if (!S.title.trim()) S.title = (textLines(S.sections.find(s => textLines(s).length) || { text: '' })[0] || '').slice(0, 60).replace(/[,.;:]$/, ''); S.craft = null; m.tips = null; S.sung = ''; S.versions = []; S.rel.ai.lyrics ||= 'me'; } return done;
}
const ALBUM = { list: [] };
function takePaste(text) {
  const list = readPaste(text), m = S.make; m.sheet = null; m.words = ''; m.names = false; m.ready = false; m.cap0 = ''; if (!list) return false; if (list.length === 1) { useSheet(list[0]); commit({ own: false }); return true; }
  ALBUM.list = list; dialog(`<h2>${list.length} songs on this page</h2><p>Each one gets its own title, track number, sound and words${list[0].album ? `, on the album ${esc(list[0].album)}` : ''}.</p>${list[0].album ? '' : '<label>Name of the album<input id="al-name" placeholder="You can add it later"></label>'}<ol class="alb">${list.map((o, i) => `<li><b>${esc(o.title || 'Song ' + (i + 1))}</b><span>${esc(o.ref || '')}</span></li>`).join('')}</ol><div class="row"><button class="gold" data-a="albumAll">Lay out all ${list.length}</button><button data-a="albumOne">Only the first</button></div>`); return true;
}
async function albumAll(only) {
  const name = $('#al-name')?.value.trim() || ALBUM.list[0].album || ''; $('#dlg').close(); const a = S.artist, w = S.rel.writer, raw = S.make.text; const list = only ? ALBUM.list.slice(0, 1) : ALBUM.list; let first = null;
  for (const o of [...list].reverse()) { S = sample(); Object.assign(S, { sample: false, title: 'New song', artist: a, tracks: [], gens: {} }); S.rel.writer = w; S.sections = [{ id: uid('s'), type: 'verse', bars: 8, text: '' }]; useSheet({ ...o, album: name, of: only ? 1 : Math.max(ALBUM.list.length, ...ALBUM.list.map(x => x.track || 0)) }); S.make.text = o.words; save(); first = S.id; await breathe(); } undo = []; redo = []; M = null; P.at = 0; last = JSON.stringify(S); after(); go('write'); toast(only ? 'The first song is laid out.' : `${list.length} songs are in My songs. You are on the first one.`);
}
/* What this version can do, said beside the text and not afterwards. */
let asked = false; const sings = () => !!engine();
const canPanel = () => { const m = S.make, w = !!ask, open = FULL_STUDIO ? `<a class="btn" href="${FULL_STUDIO}" target="_blank" rel="noopener">Get the Windows app</a>` : '', here = inst === 'app' ? `<button data-a="go" data-v="song">Set up the singer</button>` : inst === 'available' ? '<button data-a="appInstall">Install the studio app</button>' : inst === 'installed' ? '<button data-a="appOpen">Open the studio app</button>' : open;
  const rows = [[w, w ? 'Claude is here to write the lyrics' : asked ? 'Lyrics are written at claude.ai and pasted back, in two steps' : 'Looking for Claude', ''], [sings(), sings() ? `${esc(engine().name)} is ready to sing` : inst === 'app' ? 'The singer is not set up on this computer yet' : 'No singer here. You will hear the band without a voice.', sings() ? '' : here]];
  return `<ul class="can">${rows.map(([y, t, b]) => `<li class="${y ? 'y' : ''}"><i></i><span>${t}</span>${b}</li>`).join('')}</ul>`; };
const sheetPanel = () => { const m = S.make; if (!m.sheet?.length && !m.words) return ''; return `<div class="paper sheet"><h3>I read your page</h3><p>${(m.sheet || []).map(x => `<b>${esc(x)}</b>`).join('')}</p><p>${m.mode === 'lyrics' ? `The words were already lyrics. ${lyricCount()} sung lines are laid out below.` : 'The rest is a text, not lyrics yet.'}${m.names ? ' The names of famous singers were left out. Their sound is described in words, because stores and the singer refuse imitation.' : ''}</p></div>`; };
const nextStep = () => { const m = S.make, laid = m.mode === 'lyrics' && (m.sheet || m.laid && m.laid === m.text.trim()) && lyricCount(), sing = sings(), band_ = easy() && inst !== 'app'; if (!m.text.trim()) return ['toLyrics', 'Make the lyrics', '']; if (m.mode === 'turn' && ask && (sing || band_) && !m.ready) return ['makeSong', 'Make my song', sing ? 'Writes the lyrics, then sings two different songs. You keep the best one.' : 'Writes the lyrics, then the band plays. The voice needs the installed studio.']; if (m.mode === 'turn') return m.ready && S.craft && lyricCount() ? [sing ? 'another' : band_ ? 'another' : 'toSing', sing ? '2. Make two songs' : inst === 'app' ? '2. Set up the singer' : band_ ? '2. Play the music' : '2. Go to ' + ROOMS.song, 'Your lyrics are laid out below.'] : [asked && !ask ? 'byClaude' : 'toLyrics', '1. Make the lyrics', '2. Then make the song']; return laid ? [sing || band_ ? 'another' : 'toSing', sing ? 'Make two songs' : inst === 'app' ? 'Set up the singer' : band_ ? 'Play the music' : 'Next: ' + ROOMS.song, ''] : sing || band_ ? ['makeSong', sing ? 'Make two songs' : 'Play the music', ''] : ['toLyrics', 'Lay out my lyrics', '']; };
Object.assign(A, { albumAll: () => albumAll(false), albumOne: () => albumAll(true), toSing: () => go('song'), asWritten: () => { S.make.mode = 'lyrics'; $('#dlg').close(); makeSong(false, true); }, noWrite: () => dialog(`<h2>First, the lyrics</h2><p>Your text is not lyrics yet. Claude writes them. This version has no Claude inside, so the request goes to claude.ai and the answer comes back here. It is free with a Claude account.</p><div class="row"><button class="gold" data-a="byClaude">Copy the request and open Claude</button><button data-a="asWritten">Sing my text as it is</button><button data-a="close">Close</button></div>`) });
document.addEventListener('paste', e => { if (e.target.id === 'mk-text') setTimeout(() => { S.make.text = e.target.value; if (!takePaste(e.target.value)) commit({ own: false }); draw(); }, 0); });
document.addEventListener('change', e => { if (e.target.id === 'mk-text' && e.target.value !== S.make.seen) { S.make.seen = e.target.value; if (/track\s*\d|prompt|lyrics|paroles/i.test(e.target.value)) { takePaste(e.target.value); draw(); } else { S.make.sheet = null; S.make.words = ''; S.make.ready = false; S.make.cap0 = ''; } } });
/* ---------- writing through claude.ai, for versions without Claude inside. The writer is one entry here, so another can take its place. ---------- */
const requestText = () => { const m = S.make, t = (m.words || m.text).trim(); return `You are a master songwriter, trained on the great songwriters and on today's best teachers of the craft. Turn my text into a finished song.

Work like this, silently: find the heart of the text, choose one central picture, write the whole song, then read it aloud as a strict editor and rewrite every weak line. Show me only the finished song.

${CRAFT}

${wanted()}
${S.rel.passage ? `Based on: ${S.rel.passage}\n` : ''}${m.sheet?.some(x => x.startsWith('Title:')) ? `Title (keep it): ${S.title}\n` : ''}
Shape: ${m.len === 'short' ? 'verse, chorus, verse, chorus' : 'verse, chorus, verse, chorus, bridge, chorus'}, usually 4 lines in a part. Write every part out in full, also when the chorus returns.

Answer in exactly this form, with nothing before or after it:

TITLE: the title
OTHER TITLES: three more, separated by ;
ALBUMS: two album names it could belong to, separated by ;
HEART: the message in one sentence
PICTURE: the central picture in one sentence
SOURCES: the exact passages it leans on, separated by ; or none
LYRICS
[Verse 1]
one sung line per row

[Chorus]
one sung line per row

and so on for every part
END

MY TEXT:
${t.slice(0, 14000)}`; };
function readAnswer(raw) {
  const t = tidy_(raw).replace(/^```\w*$/gm, '').replace(/\*\*/g, ''), f = k => (new RegExp(`(?:^|\\n)\\s*${k}\\s*:\\s*([^\\n]+)`, 'i').exec(t)?.[1] || '').trim(), list = s => s.split(/\s*[;|]\s*/).filter(Boolean).slice(0, 6); if (/^\s*You are a master songwriter/.test(t)) return { mine: true };
  let w = /\n\s*LYRICS\s*:?\s*\n([\s\S]*)/i.exec('\n' + t)?.[1] ?? t.slice(Math.max(0, t.split('\n').findIndex(l => TAGLINE.test(l)) < 0 ? t.length : t.indexOf(t.split('\n').find(l => TAGLINE.test(l))))); w = w.replace(/\n\s*END\b[\s\S]*$/, '').trim(); const parts = parseLyrics(w).filter(x => x.text); if (parts.length < 2 || !w.split('\n').some(l => TAGLINE.test(l))) return null;
  return { title: f('TITLE').replace(/^["“«]|["”»]$/g, ''), titles: list(f('OTHER TITLES')), albums: list(f('ALBUMS')), heart: f('HEART'), picture: f('PICTURE'), bible: list(f('SOURCES')).filter(x => !/^(none|aucune?)\b/i.test(x)), parts };
}
function takeAnswer(raw) {
  const a = readAnswer(raw), m = S.make; if (a?.mine) { toast('That is the request itself. Paste it at Claude, then bring the answer here.'); return false; } if (!a) { toast('I found no lyrics in that. Copy the whole answer, from TITLE to END.'); return false; }
  const keep = m.sheet?.some(x => x.startsWith('Title:')); if (a.title && !keep) S.title = a.title.slice(0, 90); m.titles = [...new Set([a.title, ...a.titles].filter(Boolean))]; m.albums = a.albums; setSections([{ type: 'intro', text: '' }, ...a.parts.filter(p => p.text), { type: 'outro', text: '' }]); S.sample = false; S.sung = ''; S.versions = []; m.tips = null; m.answer = ''; m.hand = ''; S.rel.ai.lyrics = 'part';
  S.craft = { at: Date.now(), from: (m.words || m.text).slice(0, 12000), draft: '', done: asText(S.sections), notes: [], heart: a.heart, picture: a.picture, kept: [], bible: a.bible.map(ref => ({ ref, where: '' })) }; m.cmp = 'both'; m.ready = true; commit(); toast('Your lyrics are in. Read them, then make the song.'); return true;
}
const handPanel = () => S.make.hand ? `<div class="hand"><h3>Two small steps, free with your Claude account</h3><ol><li><b>${S.make.hand === 'copied' ? 'The request is copied.' : 'Copy the request.'}</b> <a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a> <button data-a="copyAsk">Copy again</button><span>Paste it there with Ctrl+V and send it.</span></li><li><b>Copy the whole answer and paste it here:</b><textarea id="mk-answer" data-mk="answer" rows="3" placeholder="TITLE: ...">${esc(S.make.answer)}</textarea></li></ol></div>` : '';
Object.assign(A, {
  copyAsk: async () => { S.make.hand = 'copied'; await copy(requestText(), 'The request is copied. Paste it at Claude.'); if (room !== 'write') await go('write'); draw(); },
  byClaude: async () => { if ($('#dlg').open) $('#dlg').close(); const mw = S.make; if (mw.wish.trim() && mw.wish !== mw.wished) { mw.wished = mw.wish; applyWish(readWish(mw.wish)); } await A.copyAsk(); window.open('https://claude.ai/new', '_blank', 'noopener'); setTimeout(() => $('#mk-answer')?.focus(), 100); }
});
document.addEventListener('paste', e => { if (e.target.id === 'mk-answer') setTimeout(() => { S.make.answer = e.target.value; takeAnswer(e.target.value); }, 0); });
