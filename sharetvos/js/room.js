/**
 * The room: who is here, what is playing and where, the playlist and the chat.
 * Exactly one device keeps it at any moment (net.js decides which one, and moves it when that device leaves).
 * No network and no page in here: tests run it with plain functions.
 *
 * The video's position is never "sent every second". The room keeps one line: "at room time `at`, the video was at
 * `pos` and playing". Every device works out the present position from it with the shared clock (sync.js), so
 * somebody who comes back after an hour is right at once.
 */
export const MAX_PEOPLE = 10;
export const CHAT_KEEP = 60;
export const LIST_MAX = 50;
export const LOAD_LEAD_MS = 2500; // a new video starts this much later, so that every device has it ready
export const PLAY_LEAD_MS = 600; // play and jump reach every country before they happen
const KEEP_AWAY_MS = 12 * 3600e3;

export const rid = (n = 8) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

export const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');

export const cleanCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max).trim();
export const cleanName = (s) => clean(s, 18);

/** Everybody proves who they are with a secret kept on their device; the room only ever sees its fingerprint. */
export async function idOf(secret, code) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code + ':' + secret));
  return 'p' + Array.from(new Uint8Array(d).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Where the video is at room time `now`, in seconds. */
export function positionAt(s, now) {
  if (!s) return 0;
  const p = s.playing ? s.pos + Math.max(0, now - s.at) / 1000 : s.pos;
  return s.dur ? Math.min(p, s.dur) : p;
}

export const currentVideo = (s) => s?.list.find((v) => v.key === s.cur) ?? null;

/** May this person use play, pause, jump and the playlist? */
export function mayControl(s, id) {
  if (s.free || s.crown === id) return true;
  return !s.people.find((p) => p.id === s.crown)?.on; // the remote is lying around: anyone may pick it up
}

export function freshState(code) {
  return { code, epoch: 1, rev: 1, people: [], crown: null, free: false, list: [], cur: null, playing: false, pos: 0, at: 0, dur: 0, live: false, gate: false, chat: [] };
}

const SOURCES = {
  yt: (src) => /^[\w-]{11}$/.test(src),
  file: (src) => /^https?:\/\/[^\s<>"']{4,600}$/i.test(src),
  // From somebody's own device (files.js): only its fingerprint, size and type are in the room.
  own: (src, m) => /^[0-9a-f]{16}$/.test(src) && m.size > 0 && m.size <= 4 * 1024 ** 3 && /^video\/[\w.+-]{1,40}$/.test(m.mime),
  photo: (src, m) => /^[0-9a-f]{16}$/.test(src) && m.size > 0 && m.size < 30e6 && m.mime === 'image/jpeg',
};

export class Room {
  /**
   * @param state  a fresh or a carried-on state
   * @param send   (personId, message) => void
   * @param now    room time in ms
   */
  constructor(state, send, now) {
    this.s = state;
    this.send = send;
    this.now = now;
    this.talk = new Map();
    this.prog = new Map(); // how much of a shared film each person has
    this.onChange = null;
  }

  person(id) {
    return this.s.people.find((p) => p.id === id);
  }

  get count() {
    return this.s.people.filter((p) => p.on).length;
  }

  changed() {
    this.s.rev++;
    this.onChange?.(this.s);
    for (const p of this.s.people) if (p.on) this.send(p.id, { t: 'state', s: this.s });
  }

  sys(k, name, extra) {
    this.s.chat.push({ id: rid(6), k, name, x: extra, at: this.now() });
    this.s.chat.splice(0, this.s.chat.length - CHAT_KEEP);
  }

  /** Somebody arrives or comes back. Returns an error key, or null. */
  join(id, name) {
    const s = this.s;
    name = cleanName(name) || 'TV';
    const old = this.person(id);
    if (!old?.on && this.count >= MAX_PEOPLE) return 'err.full';
    if (old) {
      if (!old.on) this.sys('back', name);
      Object.assign(old, { on: true, name, seen: this.now() });
    } else {
      const used = new Set(s.people.map((p) => p.color));
      let color = 0;
      while (used.has(color)) color++;
      s.people.push({ id, name, on: true, color, seen: this.now() });
      this.sys('joined', name);
    }
    s.crown ??= id;
    this.changed();
    return null;
  }

  away(id) {
    const p = this.person(id);
    if (!p?.on) return;
    p.on = false;
    p.mic = p.cam = false;
    p.seen = this.now();
    this.sys('away', p.name);
    // The person with the remote keeps it when they come back, unless somebody picked it up meanwhile.
    this.s.people = this.s.people.filter((x) => x.on || this.now() - x.seen < KEEP_AWAY_MS).slice(-40);
    this.changed();
  }

  /** Sets the one line that everybody follows. */
  line(playing, pos, lead) {
    Object.assign(this.s, { playing, pos: Math.max(0, pos), at: this.now() + (playing ? lead : 0), gate: false });
  }

  show(key) {
    const v = this.s.list.find((x) => x.key === key);
    Object.assign(this.s, { cur: key, dur: v?.len || 0, live: false });
    this.line(!!v && v.kind !== 'photo' && v.kind !== 'own', 0, LOAD_LEAD_MS);
    // A film from somebody's device starts by itself as soon as everybody has enough of it.
    this.s.gate = v?.kind === 'own';
  }

  next() {
    const s = this.s;
    const v = s.list[s.list.findIndex((x) => x.key === s.cur) + 1];
    if (v) this.show(v.key);
    else this.line(false, s.dur || positionAt(s, this.now()), 0);
  }

  /** Called every half second by the device that keeps the room. */
  tick() {
    const s = this.s;
    const here = s.people.filter((p) => p.on);
    if (currentVideo(s)?.kind === 'own' && this.now() - (this.toldAt ?? 0) > 2000) {
      this.toldAt = this.now();
      const list = Object.fromEntries(here.map((p) => [p.id, this.prog.get(p.id)?.key === s.cur ? this.prog.get(p.id).pct : 0]));
      for (const p of here) this.send(p.id, { t: 'prog', key: s.cur, list });
    }
    if (s.gate && here.every((p) => this.prog.get(p.id)?.key === s.cur && this.prog.get(p.id).ok)) {
      this.line(true, 0, LOAD_LEAD_MS);
      return this.changed();
    }
    if (s.playing && !s.live && s.dur > 0 && s.pos + (this.now() - s.at) / 1000 > s.dur + 0.4) {
      this.next();
      this.changed();
    }
  }

  handle(id, m) {
    const s = this.s;
    const me = this.person(id);
    if (!me?.on || !m) return;
    const say = (k) => this.send(id, { t: 'error', key: k });
    const now = this.now();
    const control = ['play', 'pause', 'seek', 'pick', 'next', 'drop'];
    if (control.includes(m.t)) {
      if (!mayControl(s, id)) return say('err.remote');
      if (!s.free) s.crown = id; // picks up a remote whose owner is away
    }

    switch (m.t) {
      case 'play':
        if (!s.cur || s.playing || currentVideo(s)?.kind === 'photo') return;
        this.line(true, s.dur && s.pos >= s.dur - 0.5 ? 0 : s.pos, PLAY_LEAD_MS);
        break;
      case 'pause':
        if (!s.playing) return;
        this.line(false, positionAt(s, now), 0);
        break;
      case 'seek': {
        const to = Number(m.pos);
        if (!s.cur || s.live || !Number.isFinite(to)) return;
        this.line(s.playing, s.dur ? Math.min(to, Math.max(0, s.dur - 1)) : to, PLAY_LEAD_MS);
        break;
      }
      case 'pick':
        if (!s.list.some((v) => v.key === m.key)) return;
        this.show(m.key);
        break;
      case 'next':
        if (m.key && m.key !== s.cur) return; // two people pressed it at once
        this.next();
        break;
      case 'over': {
        // Anybody's player may be the first to reach the end.
        if (m.key !== s.cur || !s.playing || s.live || positionAt(s, now) < (s.dur || Infinity) - 1.5) return;
        this.next();
        break;
      }
      case 'drop':
        if (m.key === s.cur) {
          this.next();
          if (s.cur === m.key) this.show(null);
        }
        s.list = s.list.filter((v) => v.key !== m.key);
        break;
      case 'add': {
        if (!Object.hasOwn(SOURCES, m.kind) || !SOURCES[m.kind](String(m.src), m)) return say('err.link');
        if (s.list.length >= LIST_MAX) return say('err.list');
        const own = m.kind === 'own' || m.kind === 'photo';
        if (own && s.list.some((x) => x.src === m.src)) return; // chosen again after a reload: files.js sends the rest
        const v = { key: rid(6), kind: m.kind, src: String(m.src), title: clean(m.title, 90), by: me.name };
        if (own) Object.assign(v, { size: Math.floor(m.size), mime: m.mime, len: Math.max(0, Number(m.len) || 0) });
        s.list.push(v);
        if (!m.quiet) this.sys('added', me.name, v.title);
        if (!s.cur || (m.now && mayControl(s, id)) || (!s.playing && s.dur && s.pos >= s.dur - 0.5)) this.show(v.key);
        break;
      }
      case 'meta': {
        // Only a player that has the video open knows its length and title.
        const v = currentVideo(s);
        if (!v || m.key !== v.key) return;
        const dur = Number(m.dur) || 0;
        const title = clean(m.title, 90);
        const live = !!m.live;
        if ((s.dur || !dur) && (v.title || !title) && s.live === live) return;
        if (!s.dur && dur > 0 && !live) s.dur = dur;
        s.live = live;
        v.title ||= title;
        break;
      }
      case 'ask': {
        if (s.crown === id) return;
        if (!this.person(s.crown)?.on) {
          s.crown = id;
          this.sys('crown', me.name);
          break;
        }
        this.send(s.crown, { t: 'ask', from: id, name: me.name });
        return;
      }
      case 'give': {
        const to = this.person(m.to);
        if (s.crown !== id || !to?.on || to.id === id) return;
        s.crown = to.id;
        this.sys('crown', to.name);
        break;
      }
      case 'free':
        if (s.crown !== id || s.free === !!m.on) return;
        s.free = !!m.on;
        this.sys(s.free ? 'freeOn' : 'freeOff', me.name);
        break;
      case 'net':
        if (typeof m.weak === 'boolean') me.weak = m.weak;
        if (/^[\w-]{8,60}$/.test(m.files)) me.files = m.files; // where this person exchanges pieces of films
        break;
      case 'av':
        if (!!me.mic === !!m.mic && !!me.cam === !!m.cam) return;
        Object.assign(me, { mic: !!m.mic, cam: !!m.cam });
        break;
      case 'rtc':
        // Sets up a direct link for voice and camera between two people of this room.
        if (m.to === id || !this.person(m.to)?.on || !m.data || JSON.stringify(m.data).length > 14_000) return;
        this.send(m.to, { t: 'rtc', from: id, data: m.data });
        return;
      case 'prog':
        this.prog.set(id, { key: String(m.key), pct: Math.min(100, Math.max(0, Math.floor(m.pct) || 0)), ok: !!m.ok });
        return;
      case 'chat': {
        const text = clean(m.text, 300);
        if (!text) return;
        if (!this.mayTalk(id)) return say('err.slow');
        s.chat.push({ id: rid(6), from: id, name: me.name, color: me.color, text, at: now });
        s.chat.splice(0, s.chat.length - CHAT_KEEP);
        break;
      }
      case 'dm': {
        const text = clean(m.text, 300);
        const to = this.person(m.to);
        if (!text || !to || to.id === id) return;
        if (!to.on) return say('err.away');
        if (!this.mayTalk(id)) return say('err.slow');
        // Never part of the room's state: it only goes to the two people concerned.
        const dm = { t: 'dm', from: id, to: to.id, text, at: now };
        this.send(to.id, dm);
        this.send(id, dm);
        return;
      }
      default:
        return;
    }
    this.changed();
  }

  mayTalk(id) {
    const now = this.now();
    const times = (this.talk.get(id) ?? []).filter((t) => now - t < 10_000);
    if (times.length >= 12) return false;
    this.talk.set(id, [...times, now]);
    return true;
  }
}

/** PeerJS silently drops a message of 16,300 bytes or more: leave out the oldest chat lines, then the far end of the list. */
export function fit(msg, limit = 15_500) {
  if (msg.t !== 'state') return msg;
  const size = (x) => new TextEncoder().encode(JSON.stringify(x)).length;
  if (size(msg) <= limit) return msg;
  const s = { ...msg.s, chat: [...msg.s.chat], people: [...msg.s.people] };
  while (s.chat.length > 5 && size({ t: 'state', s }) > limit) s.chat.shift();
  while (s.people.some((p) => !p.on) && size({ t: 'state', s }) > limit) s.people.splice(s.people.findIndex((p) => !p.on), 1);
  if (size({ t: 'state', s }) > limit) s.list = s.list.map((v) => ({ ...v, title: v.title.slice(0, 40) }));
  return { t: 'state', s };
}
