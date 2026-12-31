'use strict';
/* GPS OS voice: every spoken direction is heard whole, from its first word to its last.
   Two things used to cut them:
   1. A new sentence stopped the one being said. Now sentences wait their turn. A direction goes before other news, and one
      that is no longer true when its turn comes (the street is passed, the trip is over) is left out.
   2. Phone speakers, and above all car Bluetooth, sleep between two sentences and take up to a second to wake: the start
      ("In 400 m") was lost. Now a sound too faint to hear wakes them first, and stays on until the sentence is over. */
(() => {
  const WAKE = 1000, GAP = 500, REST = 3000; // ms: head start for a sleeping speaker, pause between sentences (car Bluetooth is late: the last word is still on its way), awake after one
  const LIFE = 15000; // news older than this is not worth saying any more
  let out = null, cur = null, queue = [], upAt = 0, timer = 0, ctx = null, hiss = null, restT = 0, holdT = 0; // upAt: since when the speaker is kept awake (0 = asleep)

  /* the faint sound */
  function wake() {
    clearTimeout(restT);
    try {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        const n = ctx.sampleRate, buf = ctx.createBuffer(1, n, n), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * 0.001; // -60 dB: real samples, since some car radios sleep on pure silence
        hiss = ctx.createBufferSource(); hiss.buffer = buf; hiss.loop = true; hiss.connect(ctx.destination); hiss.start();
      }
      if (ctx.state === 'running') return Promise.resolve();
      return Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 700))]); // a browser may refuse sound before the first tap
    } catch { return Promise.resolve(); }
  }
  function rest() { clearTimeout(restT); restT = setTimeout(() => { if (cur) return; upAt = 0; try { ctx?.suspend(); } catch {} }, REST); }

  const length = t => 1200 + t.length * 75; // about how long a sentence takes, ms
  const words = m => { try { return (typeof m.text === 'function' ? m.text() : m.text) || ''; } catch { return ''; } };

  /* other news that can't be finished before the turn waits until after it (10 s at most), instead of being cut there */
  function tooLong(m) {
    const S = window.gpsS, s = S?.nav && S.toStep?.secs;
    return !!s && !m.turn && !m.force && Date.now() - m.at < 10000 && s < 25 && length({ length: m.size || 40 }) / 1000 > s - 5;
  }
  function next() {
    if (cur || !queue.length) return;
    const i = Math.max(0, queue.findIndex(m => m.turn));
    if (tooLong(queue[i])) { clearTimeout(holdT); holdT = setTimeout(next, 1000); return; }
    const m = queue.splice(i, 1)[0];
    if (!m.force && Date.now() - m.at > LIFE) return next();
    cur = m;
    wake().then(() => {
      if (cur !== m) return;
      upAt = upAt || Date.now();
      timer = setTimeout(() => {
        const t = !m.force && window.gpsS && !window.gpsS.voice ? '' : words(m); // read now, so the distance is the one left now
        if (!t) return end(m);
        m.t0 = Date.now(); m.len = length(t); m.said = t; m.started = false;
        timer = setTimeout(() => end(m), m.len * 2 + 4000); // an engine that never says it has finished
        out?.speak(t, () => end(m));
      }, Math.max(GAP, WAKE - (Date.now() - upAt)));
    });
  }
  function end(m) {
    if (cur !== m) return;
    clearTimeout(timer); cur = null;
    if (queue.length) next(); if (!cur) rest();
  }
  function halt() { clearTimeout(timer); const m = cur; cur = null; if (m?.t0) out?.stop(); rest(); }

  window.gpsVoice = {
    use(o) { out = o; },
    /* text: words, or a function giving the words at the moment they are said ('' = no longer true).
       turn: a direction; now: the turn is right here; force: the voice test, said at once even when muted */
    say(text, { turn = false, now = false, force = false, size = text.length } = {}) {
      const m = { text, turn, force, size, at: Date.now() };
      if (force) { queue = []; halt(); }
      if (turn) queue = queue.filter(q => !q.turn); // the newest direction is the one that counts
      else if (typeof text === 'string' && queue.some(q => q.text === text)) return;
      queue.push(m);
      // at the turn itself: what is not started yet gives way, and so does long news that is not about directions
      if (now && cur && !cur.force && (!cur.t0 || (!cur.turn && cur.t0 + cur.len - Date.now() > 2500))) halt();
      next();
    },
    stop() { queue = []; halt(); },
    /* the faint sound alone: keeps the page awake behind another app (away.js) */
    stir() { if (!cur) { wake(); rest(); } }
  };

  /* Android's own voice tells the page when it starts and when it is done */
  window.__mbVoice = w => {
    const m = cur; if (!m?.t0) return;
    if (w === 'start') m.started = true;
    else if (m.started) end(m);
    else if (window.MBVoice?.ready && !MBVoice.ready() && (m.tries = (m.tries || 0) + 1) <= 10) { // the voice is still loading: say it as soon as it can
      clearTimeout(timer); timer = setTimeout(() => { if (cur !== m) return; cur = null; queue.unshift(m); next(); }, 500);
    }
  };
  // Android stops the voice when the app leaves the screen, without a word to the page (not on a trip that goes on: away.js)
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.MBVoice && !window.gpsAway?.kept && cur?.t0) end(cur); });
})();
