/**
 * Films and photos from somebody's own phone or computer.
 *
 * The file is cut into pieces. The owner sends them out, and everybody who has a piece passes it on, so a person with
 * a weak line, or one the owner cannot reach at all, gets help from everybody with a strong one (the idea of BitTorrent).
 * Pieces go straight from device to device, never through the relay and never to a server.
 *
 * What to fetch first: what the video is waiting for, then what comes next, then the pieces fewest people have.
 * Whom to ask: the person who will deliver it soonest.
 */
export const PIECE = 256 * 1024;
const CHUNK = 16 * 1024 - 12;
const HIGH = 512 * 1024;
const SOON = 12; // this many pieces ahead come strictly in order
const ANSWER_MAX = 4; // pieces handed to the video at once
export const FILE_MAX = 4 * 1024 ** 3;

export const pieces = (size) => Math.ceil(size / PIECE);
export const pieceSize = (size, i) => Math.min(PIECE, size - i * PIECE);
export const isOwn = (v) => v?.kind === 'own' || v?.kind === 'photo';

export const pack = (flags) => {
  const b = new Uint8Array(Math.ceil(flags.length / 8));
  flags.forEach((x, i) => x && (b[i >> 3] |= 1 << (i & 7)));
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
export const unpack = (s, n) => {
  const b = atob(s);
  return Uint8Array.from({ length: n }, (_, i) => (b.charCodeAt(i >> 3) >> (i & 7)) & 1);
};

/**
 * The order in which to fetch, best first.
 * @param have    Uint8Array, 1 = already here     @param rare  (i) => how many others have it
 * @param at      the piece being watched          @param want  pieces the video is waiting for, latest first
 */
export function* order(have, at, want, rare, max = 64) {
  for (const i of want) if (!have[i]) yield i;
  const n = have.length;
  for (let i = at; i < Math.min(n, at + SOON); i++) if (!have[i]) yield i;
  // Further on, everybody takes different pieces, so that there is something to exchange.
  const later = [];
  for (let k = SOON; k < n && later.length < max; k++) {
    const i = (at + k) % n;
    if (!have[i]) later.push(i);
  }
  yield* later.map((i) => [rare(i) + Math.random() * 0.9, i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

/** Can the whole film be watched from here without running dry? */
export function canPlay({ got, size, dur, first, speed }) {
  if (got >= size) return true;
  if (!dur) return false;
  const rate = size / dur;
  return first >= Math.min(size, Math.max(2 * PIECE, rate * 12)) && (size - got) / Math.max(speed, 1) < dur * 0.8;
}

/** Pieces on disk, so that a long film does not fill the memory and a reload does not start again. */
class Shelf {
  constructor() {
    this.mem = new Map();
    this.db = new Promise((ok) => {
      try {
        const q = indexedDB.open('sharetvos', 1);
        q.onupgradeneeded = () => q.result.createObjectStore('pieces');
        q.onsuccess = () => ok(q.result);
        q.onerror = () => ok(null);
      } catch {
        ok(null);
      }
    });
  }
  async run(mode, fn) {
    const db = await this.db;
    if (!db) return undefined;
    return new Promise((ok, no) => {
      const tx = db.transaction('pieces', mode);
      const q = fn(tx.objectStore('pieces'));
      tx.oncomplete = () => ok(q?.result);
      tx.onabort = tx.onerror = () => no(tx.error);
    });
  }
  async put(file, i, data) {
    try {
      if (await this.db) return void (await this.run('readwrite', (s) => s.put(data, [file, i])));
    } catch {
      /* the disk is full: keep it in memory */
    }
    this.mem.set(file + i, data);
  }
  async get(file, i) {
    return this.mem.get(file + i) ?? (await this.run('readonly', (s) => s.get([file, i])).catch(() => undefined));
  }
  async list(file) {
    const keys = await this.run('readonly', (s) => s.getAllKeys(IDBKeyRange.bound([file, 0], [file, Infinity]))).catch(() => []);
    return (keys ?? []).map((k) => k[1]);
  }
  /** Films of earlier evenings do not stay on people's devices. */
  async keepOnly(files) {
    const keep = new Set(files);
    await this.run('readwrite', (s) => {
      const q = s.openKeyCursor();
      q.onsuccess = () => {
        const c = q.result;
        if (!c) return;
        if (!keep.has(c.key[0])) s.delete(c.key);
        c.continue();
      };
    }).catch(() => {});
    for (const k of this.mem.keys()) if (!keep.has(k.slice(0, 16))) this.mem.delete(k);
  }
}

let worker = null;
/** The helper that lets a film play while it is still arriving. Without it (some private windows) it plays once complete. */
function helper() {
  worker ??= (async () => {
    if (!navigator.serviceWorker) return false;
    try {
      await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) await new Promise((ok, no) => {
        navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true });
        setTimeout(no, 5000);
      });
      return true;
    } catch {
      return false;
    }
  })();
  return worker;
}

export class Files {
  /** @param on { send(m), change() }   @param options PeerJS options without a relay */
  constructor(options, on) {
    Object.assign(this, { options, on });
    this.shelf = new Shelf();
    this.mine = new Map(); // file -> File, on the owner's device
    this.f = new Map(); // file -> { size, n, have, got, wait: Map(i -> [fn]), v }
    this.links = new Map(); // address -> { c, has: Map(file -> flags), asked: Map(id -> job), queue, speed }
    this.seq = 0;
    this.urls = new Map();
    this.first = true;
    this.answer = (e) => e.data?.t === 'part' && this.part(e.data, e.ports[0]);
    navigator.serviceWorker?.addEventListener('message', this.answer);
    this.timer = setInterval(() => this.beat(), 500);
  }

  /** Adds something from this device. Returns what goes into the playlist. */
  async offer(file) {
    const photo = file.type.startsWith('image/');
    if (photo) file = await lighter(file);
    else if (!file.size || file.size > FILE_MAX) throw new Error('err.big');
    const dur = photo ? 0 : await length(file);
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode([file.name, file.size, file.lastModified].join('|'))));
    const src = Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
    this.mine.set(src, file);
    const known = this.f.get(src);
    if (known) {
      // The owner reloaded the page and chose the same file again: everybody can fetch the rest.
      known.have.fill(1);
      known.got = known.size;
      this.tell(src);
    }
    return { t: 'add', kind: photo ? 'photo' : 'own', src, title: file.name.replace(/\.\w+$/, ''), size: file.size, mime: file.type, len: Math.round(dur * 10) / 10 };
  }

  /** The room changed: which files are wanted, and who is here to exchange them with. */
  update(s, me) {
    const want = s.list.filter(isOwn);
    this.list = want;
    this.cur = s.cur;
    for (const v of want) if (!this.f.has(v.src)) this.open(v);
    for (const id of this.f.keys()) if (!want.some((v) => v.src === id)) this.drop(id);
    if (this.first) {
      this.first = false;
      this.shelf.keepOnly(want.map((v) => v.src));
    }
    if (!want.length) return;
    if (!this.peer) this.start();
    const my = s.people.find((p) => p.id === me);
    if (this.address && my && my.files !== this.address) this.on.send({ t: 'net', files: this.address });
    this.others = s.people.filter((p) => p.on && p.id !== me && p.files).map((p) => p.files);
    this.meet();
  }

  async open(v) {
    const n = pieces(v.size);
    const own = this.mine.has(v.src);
    const f = { v, size: v.size, n, have: new Uint8Array(n).fill(own ? 1 : 0), got: own ? v.size : 0, wait: new Map(), speed: 0 };
    this.f.set(v.src, f);
    if (!own) for (const i of await this.shelf.list(v.src)) if (i < n && !f.have[i]) this.mark(f, i);
    this.tell(v.src);
    this.on.change();
  }

  drop(id) {
    this.f.delete(id);
    if (this.urls.has(id)) URL.revokeObjectURL(this.urls.get(id));
    this.urls.delete(id);
    this.mine.delete(id);
    this.shelf.keepOnly([...this.f.keys()]);
  }

  mark(f, i) {
    f.have[i] = 1;
    f.got += pieceSize(f.size, i);
    f.wait.get(i)?.forEach((fn) => fn());
    f.wait.delete(i);
  }

  /* ------------------------------------------------------------ links */

  start() {
    const p = (this.peer = new window.peerjs.Peer(this.options));
    p.on('open', (id) => {
      if (this.address) return;
      this.address = id;
      this.on.send({ t: 'net', files: id });
    });
    p.on('connection', (c) => this.link(c));
    p.on('disconnected', () => setTimeout(() => !p.destroyed && p.disconnected && p.reconnect(), 3000));
    p.on('error', (e) => {
      if (e.type === 'peer-unavailable' || this.address || this.peer !== p) return;
      p.destroy();
      setTimeout(() => !this.closed && this.start(), 4000);
    });
  }

  /** One link for each pair of people: the lower address calls. */
  meet() {
    if (!this.address || !this.peer.open) return;
    for (const a of this.others) if (this.address < a && !this.links.has(a)) this.link(this.peer.connect(a, { reliable: true, serialization: 'raw' }));
    for (const [a, l] of this.links) if (l.up && !this.others.includes(a) && Date.now() - l.since > 20_000) l.c.close();
  }

  link(c) {
    if (!c) return;
    this.links.get(c.peer)?.c.close();
    const l = { c, up: false, has: new Map(), asked: new Map(), queue: [], speed: 0, since: Date.now() };
    this.links.set(c.peer, l);
    const gone = () => {
      clearTimeout(slow);
      if (this.links.get(c.peer) !== l) return;
      l.up = false;
      l.asked.clear();
      // Two routers that refuse each other: the pieces come through the others. Try again now and then.
      setTimeout(() => this.links.get(c.peer) === l && this.links.delete(c.peer), 8000);
    };
    const slow = setTimeout(() => !l.up && c.close(), 20_000);
    c.on('open', () => {
      clearTimeout(slow);
      l.up = true;
      c.dataChannel.bufferedAmountLowThreshold = HIGH / 2;
      for (const id of this.f.keys()) this.tell(id, l);
    });
    c.on('data', (m) => (typeof m === 'string' ? this.hear(l, JSON.parse(m)) : this.take(l, m)));
    c.on('close', gone);
    c.on('error', gone);
  }

  say(l, m) {
    if (l.up && l.c.dataChannel?.readyState === 'open') l.c.dataChannel.send(JSON.stringify(m));
  }

  tell(id, only) {
    const f = this.f.get(id);
    if (!f) return;
    const m = { have: id, map: pack(f.have) };
    for (const l of only ? [only] : this.links.values()) this.say(l, m);
  }

  hear(l, m) {
    if (m.have) {
      const n = this.f.get(m.have)?.n ?? Math.min(20_000, m.map.length * 6);
      l.has.set(m.have, unpack(m.map, n));
      this.fetch();
    } else if (m.got) {
      const flags = l.has.get(m.got);
      if (flags && m.i < flags.length) flags[m.i] = 1;
    } else if (m.want) {
      if (l.queue.length < 32 && this.f.get(m.want)?.have[m.i]) l.queue.push(m);
      this.serve(l);
    }
  }

  /** Sends what was asked for, without ever piling up more than the line can carry. */
  async serve(l) {
    if (l.busy) return;
    l.busy = true;
    try {
      while (l.up && l.queue.length) {
        const m = l.queue.shift();
        const data = await this.read(m.want, m.i);
        const ch = l.c.dataChannel;
        if (!data) continue;
        for (let at = 0; at < data.byteLength; at += CHUNK) {
          if (ch.bufferedAmount > HIGH) await new Promise((ok) => {
            ch.addEventListener('bufferedamountlow', ok, { once: true });
            setTimeout(ok, 3000);
          });
          if (ch.readyState !== 'open') return;
          const part = new Uint8Array(data, at, Math.min(CHUNK, data.byteLength - at));
          const out = new Uint8Array(12 + part.length);
          const h = new DataView(out.buffer);
          h.setUint32(0, m.id);
          h.setUint32(4, at);
          h.setUint32(8, data.byteLength);
          out.set(part, 12);
          ch.send(out);
          this.sent = (this.sent ?? 0) + part.length;
        }
      }
    } finally {
      l.busy = false;
    }
  }

  async read(id, i) {
    const mine = this.mine.get(id);
    try {
      return mine ? await mine.slice(i * PIECE, (i + 1) * PIECE).arrayBuffer() : await this.shelf.get(id, i);
    } catch {
      return undefined; // the owner moved or deleted the file
    }
  }

  take(l, buf) {
    const h = new DataView(buf);
    const job = l.asked.get(h.getUint32(0));
    if (!job) return;
    const at = h.getUint32(4);
    const size = h.getUint32(8);
    const part = new Uint8Array(buf, 12);
    if (size !== job.size || at + part.length > size) return;
    job.data.set(part, at);
    job.got += part.length;
    job.last = Date.now();
    if (job.got < size) return;
    l.asked.delete(h.getUint32(0));
    const now = Date.now();
    const took = Math.max(20, now - Math.max(job.at, l.doneAt ?? 0));
    l.doneAt = now;
    l.speed = l.speed ? l.speed * 0.7 + (size / took) * 300 : (size / took) * 1000; // bytes a second
    this.store(job, l);
  }

  async store(job) {
    const f = this.f.get(job.file);
    if (!f || f.have[job.i]) return;
    this.came = (this.came ?? 0) + job.size;
    await this.shelf.put(job.file, job.i, job.data.buffer);
    if (this.f.get(job.file) !== f || f.have[job.i]) return;
    this.mark(f, job.i);
    for (const l of this.links.values()) this.say(l, { got: job.file, i: job.i });
    if (f.got === f.size) this.on.change();
    this.fetch();
  }

  /* ------------------------------------------------------------ what to ask, and whom */

  fetch() {
    const links = [...this.links.values()].filter((l) => l.up);
    if (!links.length || !this.list) return;
    const now = Date.now();
    const busy = new Map(); // "file:i" -> job
    for (const l of links) for (const j of l.asked.values()) busy.set(j.file + j.i, j);
    const room = (l) => Math.min(8, Math.max(2, Math.ceil((l.speed * 1.5) / PIECE))) - l.asked.size;
    // What is on now, then what comes next, then what is behind us.
    const k = this.list.findIndex((v) => v.key === this.cur);
    const files = k < 0 ? this.list : [...this.list.slice(k), ...this.list.slice(0, k)];
    for (const v of files) {
      const f = this.f.get(v.src);
      if (!f || f.got === f.size) continue;
      if (!links.some((l) => room(l) > 0)) return;
      const at = v.key === this.cur ? this.piece(f) : 0;
      const want = [...f.wait.keys()].reverse();
      const rare = (i) => links.reduce((n, l) => n + (l.has.get(v.src)?.[i] ?? 0), 0);
      for (const i of order(f.have, at, want, rare)) {
        const old = busy.get(v.src + i);
        // Asked already. If the video waits for it and it does not come, a second person may be quicker.
        if (old && !(f.wait.has(i) && now - old.at > 2000 && !old.twice)) continue;
        const from = links
          .filter((l) => room(l) > 0 && l.has.get(v.src)?.[i] && ![...l.asked.values()].some((j) => j.file === v.src && j.i === i))
          .sort((a, b) => (a.asked.size + 1) / (a.speed || 5e5) - (b.asked.size + 1) / (b.speed || 5e5))[0];
        if (!from) continue;
        if (old) old.twice = true;
        const size = pieceSize(f.size, i);
        const job = { file: v.src, i, size, data: new Uint8Array(size), got: 0, at: now, last: now, twice: !!old };
        const id = (this.seq = (this.seq + 1) >>> 0);
        from.asked.set(id, job);
        busy.set(v.src + i, job);
        this.say(from, { want: v.src, i, id });
      }
    }
  }

  /** The piece that is on screen now. */
  piece(f) {
    const dur = f.v.len;
    return dur ? Math.min(f.n - 1, Math.floor(((this.pos ?? 0) / dur) * f.n)) : 0;
  }

  beat() {
    const now = Date.now();
    for (const l of this.links.values())
      for (const [id, j] of l.asked)
        if (now - j.last > 7000) {
          l.asked.delete(id);
          l.speed = Math.max(1, l.speed / 2);
        }
    const v = this.list?.find((x) => x.key === this.cur);
    const f = v && this.f.get(v.src);
    if (this.others) this.meet();
    this.fetch();
    this.n = (this.n ?? 0) + 1;
    if (this.n % 4 || !f) return;
    // Every two seconds: how far are we?
    f.speed = f.before === undefined ? 0 : f.speed * 0.6 + Math.max(0, f.got - f.before) * 0.2;
    f.before = f.got;
    let first = 0;
    while (first < f.n && f.have[first]) first++;
    const ok = canPlay({ got: f.got, size: f.size, dur: v.len, first: Math.min(f.size, first * PIECE), speed: f.speed });
    const pct = Math.floor((f.got / f.size) * 100);
    const news = [v.key, pct, ok].join();
    // Said again now and then: a new keeper of the room has not heard it yet.
    if (news !== this.said || this.n % 20 === 0) this.on.send({ t: 'prog', key: v.key, pct, ok });
    this.said = news;
  }

  /* ------------------------------------------------------------ giving it to the screen */

  /** An address that a <video> or <img> can open. */
  async url(v) {
    const mine = this.mine.get(v.src);
    if (mine) {
      if (!this.urls.has(v.src)) this.urls.set(v.src, URL.createObjectURL(mine));
      return this.urls.get(v.src);
    }
    if (v.kind === 'own' && (await helper())) return `own/${v.src}/${v.size}/${encodeURIComponent(v.mime)}`;
    const f = this.f.get(v.src);
    if (!f) return null;
    if (!this.urls.has(v.src)) {
      const all = [];
      for (let i = 0; i < f.n; i++) all.push(new Blob([await this.whenHere(f, v.src, i)]));
      this.urls.set(v.src, URL.createObjectURL(new Blob(all, { type: v.mime })));
    }
    return this.urls.get(v.src);
  }

  async whenHere(f, id, i) {
    if (!f.have[i])
      await new Promise((ok) => {
        const fns = f.wait.get(i) ?? [];
        f.wait.delete(i); // the latest wish is the most urgent one
        f.wait.set(i, [...fns, ok]);
        this.fetch();
      });
    return this.read(id, i);
  }

  async part({ file, start, end }, port) {
    const f = this.f.get(file);
    if (!f) return port.postMessage(null);
    let i = Math.floor(start / PIECE);
    const out = [];
    let size = 0;
    do {
      const data = await this.whenHere(f, file, i);
      if (!data) break;
      const from = out.length ? 0 : start - i * PIECE;
      const part = new Uint8Array(data, from, Math.min(data.byteLength - from, end + 1 - start - size));
      out.push(part);
      size += part.length;
      i++;
    } while (start + size <= end && out.length < ANSWER_MAX && f.have[i]);
    if (!size) return port.postMessage(null);
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of out) {
      all.set(p, at);
      at += p.length;
    }
    port.postMessage(all.buffer, [all.buffer]);
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    navigator.serviceWorker?.removeEventListener('message', this.answer);
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.peer?.destroy();
  }
}

/** Photos: turned the right way up, in a format every device can show, and light enough for a weak line. */
async function lighter(file) {
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('err.photo');
  }
  const k = Math.min(1, 2560 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.86));
  return new File([blob], file.name, { type: 'image/jpeg', lastModified: file.lastModified });
}

/** How long the film is; refuses what browsers cannot play. */
function length(file) {
  return new Promise((ok, no) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    const end = (fn, x) => {
      clearTimeout(late);
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      fn(x);
    };
    const late = setTimeout(() => end(no, new Error('err.format')), 15_000);
    v.preload = 'metadata';
    v.onloadedmetadata = () => (v.videoWidth ? end(ok, Number.isFinite(v.duration) ? v.duration : 0) : end(no, new Error('err.format')));
    v.onerror = () => end(no, new Error('err.format'));
    v.src = url;
  });
}
