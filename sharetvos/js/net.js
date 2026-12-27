/**
 * The table games system, for a room that must outlive any of its people: browsers talk directly to each other
 * (WebRTC, PeerJS), one of them keeps the room, and there is no server of ours to run or to pay.
 *
 * What is new compared with a games table: everybody holds a full copy of the room and the shared clock, so when the
 * keeper leaves, sleeps or loses the network, the next person in line carries the room on. The video never waits for that.
 *
 *   A room has three doors (peer ids <code>-0, -1, -2). The keeper stands behind one of them. A new keeper opens the
 *   next one, because the signalling server can hold on to a vanished device's door for more than a minute.
 *   Two keepers for one room (a line that came back): the one with more people wins, then the more recent one.
 */
import { Room, freshState, idOf, fit, positionAt } from './room.js';
import { Clock } from './sync.js';

const PREFIX = 'sharetvos-';
const DOORS = 3;
const PING_MS = 1500;
const DEAD_MS = 7000;
const SEARCH_MS = 8000;

const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.relay.metered.ca:80' }];
/** The relay of Table Games OS: only for devices that cannot reach each other directly, and only for the room's small messages. */
const plain = (hex) => {
  const k = 'tgos-relay';
  return hex.match(/../g).map((h, i) => String.fromCharCode(parseInt(h, 16) ^ k.charCodeAt(i % k.length))).join('');
};
const RELAY = {
  urls: [
    'turn:global.relay.metered.ca:80',
    'turn:global.relay.metered.ca:80?transport=tcp',
    'turn:global.relay.metered.ca:443',
    'turns:global.relay.metered.ca:443?transport=tcp',
  ],
  username: plain('16015e101d11005f5240475f5a171d16015a504c455f5a17'),
  credential: plain('3f520a046233220153564c252d3c4300'),
};

export const store = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem('stv.' + k));
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('stv.' + k, JSON.stringify(v));
    } catch {
      /* private window */
    }
  },
};

export function options(relay = true) {
  const o = { debug: store.get('debug') ?? 0, config: { iceServers: relay ? [...STUN, RELAY] : STUN, sdpSemantics: 'unified-plan' } };
  // Test switch: localStorage stv.peer = {"host":"127.0.0.1","port":9000,"path":"/stv","secure":false}
  const test = store.get('peer');
  if (test) Object.assign(o, test, { config: { iceServers: [] } });
  return o;
}

/** A device that comes back quickly may be given its old line without a word: PeerJS would wait for "OPEN" for ever. */
function adoptQuietLine(p) {
  let quiet = 0;
  const id = setInterval(() => {
    if (p.destroyed) return clearInterval(id);
    if (p.open || p.disconnected || p.socket?._socket?.readyState !== 1) return void (quiet = 0);
    if (++quiet >= 3) {
      quiet = 0;
      p._handleMessage?.({ type: 'OPEN' });
    }
  }, 1000);
}

const secret = () => {
  let s = store.get('me');
  if (!s) store.set('me', (s = crypto.randomUUID()));
  return s;
};

/**
 * @param ev { state(s), status('connecting'|'open'|'reconnecting'), error(key), dm(m), ask(m), prog(m), rtc(m), closed(key) }
 */
export function enterRoom({ code, name, create = false }, ev) {
  const clock = new Clock();
  const { Peer } = window.peerjs;
  let peer = null; // our line to the signalling server
  let myId = null;
  let state = null; // our copy of the room
  let room = null; // set while this device keeps the room
  let up = null; // guest: { c, seen } the line to the keeper
  let door = 0;
  const guests = new Map(); // keeper: personId -> { c, seen }
  let closed = false;
  let search = null;
  let timers = [];
  let lastTick = Date.now();

  const later = (fn, ms) => {
    const id = setTimeout(() => !closed && fn(), ms);
    timers.push(id);
    return id;
  };
  const tell = (c, m) => {
    try {
      if (c?.open) c.send(fit(m));
    } catch {
      /* the line just broke: the heartbeat notices */
    }
  };
  /** How strong our claim to the room is: people really connected first, then the more recent keeper. */
  const score = () => (1 + [...guests.values()].filter((g) => g.c?.open).length) * 1e6 + state.epoch * 10 + door;

  const save = () => state && store.set('room.' + code, { ...state, now: positionAt(state, clock.room()) });
  const saved = () => store.get('room.' + code);

  const got = (s) => {
    state = s;
    save();
    ev.state(s, myId);
  };

  /* ------------------------------------------------------------ keeping the room */

  /** @param before the keeper we carry on from: the others are on their way to us, so nobody is announced as gone or back. */
  function keep(s, wantedDoor, before = null, tries = 0) {
    if (closed) return;
    stopSearch();
    dropUp();
    peer?.destroy();
    const d = wantedDoor % DOORS;
    const p = (peer = new Peer(PREFIX + code + '-' + d, options()));
    adoptQuietLine(p);
    let met = false;
    p.on('open', () => {
      if (met || closed || p !== peer) return;
      met = true;
      door = d;
      state = s;
      for (const x of s.people) {
        if (!before) x.on = false;
        else if (x.on && x.id !== myId && x.id !== before) guests.set(x.id, { c: null, seen: Date.now() + 10_000 });
      }
      room = new Room(s, deliver, () => clock.room());
      room.onChange = () => save();
      const err = room.join(myId, name);
      if (err) return leave(err);
      if (before) room.away(before);
      ev.status('open');
      // Is there another keeper? Ask now, then now and again.
      for (const ms of [500, 6000, 15000, 30000, 60000]) later(() => p === peer && probe(), ms);
    });
    p.on('connection', (c) => p === peer && hear(c));
    p.on('disconnected', () => {
      // Only the introductions stop; people already here stay connected.
      if (p === peer && met) later(() => !p.destroyed && p.disconnected && p.reconnect(), 2000);
    });
    p.on('error', (e) => {
      if (closed || p !== peer) return;
      if (e.type === 'peer-unavailable') return;
      if (met) return; // 'disconnected' follows and reconnects
      p.destroy();
      if (e.type === 'unavailable-id' && tries < DOORS - 1) return keep(s, d + 1, before, tries + 1);
      ev.status('reconnecting');
      later(() => find(), 1500);
    });
  }

  function deliver(id, m) {
    if (id === myId) {
      // A copy, so that the page never shares objects with the room itself.
      const copy = structuredClone(m);
      queueMicrotask(() => !closed && mine(copy));
    } else tell(guests.get(id)?.c, m);
  }

  function mine(m) {
    if (m.t === 'state') ev.state(m.s, myId);
    else if (m.t === 'error') ev.error(m.key);
    else if (m.t === 'dm') ev.dm(m);
    else if (m.t === 'ask') ev.ask(m);
    else if (m.t === 'prog') ev.prog(m);
    else if (m.t === 'rtc') ev.rtc(m);
  }

  /** The keeper hears from somebody. */
  function hear(c) {
    let id = null;
    let busy = false;
    c.on('data', async (m) => {
      if (closed || !room || !m) return;
      if (m.t === 'who') {
        if (m.score > score()) return stepDown();
        return tell(c, { t: 'keeper', score: score() });
      }
      if (m.t === 'hi') {
        if (busy || id) return;
        busy = true;
        const who = await idOf(String(m.secret), code);
        if (!room || closed || !c.open) return;
        const old = guests.get(who);
        if (who === myId) return tell(c, { t: 'no', key: 'err.twice' });
        guests.set(who, { c, seen: Date.now() });
        tell(c, { t: 'welcome', id: who, door, now: clock.room() });
        const err = room.join(who, m.name);
        if (err) {
          guests.delete(who);
          tell(c, { t: 'no', key: err });
          return;
        }
        id = who;
        if (old?.c && old.c !== c) {
          tell(old.c, { t: 'no', key: 'err.twice' }); // the same person opened the room in a second tab
          setTimeout(() => old.c.close(), 300);
        }
        return;
      }
      const g = guests.get(id);
      if (!id || g?.c !== c) return;
      g.seen = Date.now();
      if (m.t === 'ping') return tell(c, { t: 'pong', t0: m.t0, now: clock.room() });
      if (m.t === 'bye') {
        guests.delete(id);
        room.away(id);
        return;
      }
      room.handle(id, m);
    });
    const gone = () => {
      if (id && guests.get(id)?.c === c) {
        guests.delete(id);
        room?.away(id);
      }
    };
    c.on('close', gone);
    c.on('error', gone);
  }

  /** Looks behind the two other doors. A weaker keeper there steps down when it hears our score. */
  function probe() {
    if (!room || !peer || peer.disconnected || peer.destroyed) return;
    for (let d = 0; d < DOORS; d++) {
      if (d === door) continue;
      const c = peer.connect(PREFIX + code + '-' + d, { reliable: true, serialization: 'json' });
      if (!c) continue;
      const end = setTimeout(() => c.close(), SEARCH_MS);
      c.on('open', () => room && tell(c, { t: 'who', score: score() }));
      c.on('data', (m) => {
        clearTimeout(end);
        if (m?.t === 'keeper' && room && m.score > score()) stepDown();
        c.close();
      });
    }
  }

  /** Somebody else keeps this room with more people: join them, with whoever is here. */
  function stepDown() {
    if (!room) return;
    for (const g of guests.values()) tell(g.c, { t: 'moved' });
    room = null;
    guests.clear();
    const p = peer;
    peer = null;
    setTimeout(() => p?.destroy(), 300);
    ev.status('reconnecting');
    later(find, 350);
  }

  /* ------------------------------------------------------------ being a guest */

  function dropUp() {
    const u = up;
    up = null;
    u?.c.close();
  }

  function stopSearch() {
    if (!search) return;
    clearTimeout(search.timer);
    for (const c of search.lines) if (c !== search.won) c.close();
    search = null;
  }

  /** Knocks at the three doors at once and goes in where the strongest keeper answers. */
  function find() {
    if (closed || room) return;
    stopSearch();
    dropUp();
    if (!peer || peer.destroyed) {
      const p = (peer = new Peer(options()));
      adoptQuietLine(p);
      p.on('open', () => p === peer && !room && !up && find());
      p.on('disconnected', () => p === peer && later(() => !p.destroyed && p.disconnected && p.reconnect(), 1500));
      p.on('error', (e) => {
        if (p !== peer || closed) return;
        if (e.type === 'peer-unavailable') {
          const d = Number(String(e.message).match(/-(\d)$/)?.[1]);
          if (search) {
            search.no.add(d);
            if (search.no.size === DOORS && !search.best) nobody();
          }
          return;
        }
        if (!p.open && !up) {
          p.destroy();
          later(find, 2000);
        }
      });
      return;
    }
    if (!peer.open) {
      if (peer.disconnected) peer.reconnect(); // 'open' comes back here
      return;
    }
    const s = (search = { lines: [], no: new Set(), best: null, won: null, timer: later(() => (search?.best ? choose() : nobody()), SEARCH_MS) });
    for (let d = 0; d < DOORS; d++) {
      const c = peer.connect(PREFIX + code + '-' + d, { reliable: true, serialization: 'json' });
      if (!c) continue;
      s.lines.push(c);
      c.on('open', () => tell(c, { t: 'who', score: 0 }));
      c.on('data', (m) => {
        if (closed || !m) return;
        if (search === s && m.t === 'keeper') {
          if (!s.best) {
            clearTimeout(s.timer);
            s.timer = later(choose, 350); // is there a stronger one?
          }
          if (!s.best || m.score > s.best.score) s.best = { c, d, score: m.score };
        } else if (up?.c === c) listen(m);
      });
      const lost = () => up?.c === c && missing(false);
      c.on('close', lost);
      c.on('error', lost);
    }
  }

  function choose() {
    if (!search?.best) return;
    const { c, d } = search.best;
    search.won = c;
    stopSearch();
    door = d;
    up = { c, seen: Date.now(), in: false };
    tell(c, { t: 'hi', secret: secret(), name });
  }

  function listen(m) {
    up.seen = Date.now();
    switch (m.t) {
      case 'welcome':
        myId = m.id;
        up.in = true;
        clock.forget();
        if (!state) clock.offset = m.now - Date.now(); // a first guess, until the pings are back
        for (const ms of [0, 120, 240, 400, 600, 900]) later(ping, ms);
        ev.status('open');
        break;
      case 'state':
        if (up.in) got(m.s);
        break;
      case 'pong':
        clock.add(m.t0, m.now);
        break;
      case 'no':
        leave(m.key);
        break;
      case 'bye':
        missing(true);
        break;
      case 'moved':
        dropUp();
        ev.status('reconnecting');
        later(find, 700);
        break;
      default:
        mine(m);
    }
  }

  function ping() {
    if (up?.in) tell(up.c, { t: 'ping', t0: Date.now() });
  }

  /** Our place among the people who could carry the room on, in the order they came in, without the keeper that left. */
  const place = () => {
    const line = state.people.filter((p) => p.on && p.id !== state.keeper);
    const i = line.findIndex((p) => p.id === myId);
    return i < 0 ? line.length : i;
  };

  /** The keeper is gone. `sure`: it said goodbye. */
  function missing(sure) {
    if (closed) return;
    dropUp();
    ev.status('reconnecting');
    empty = 0;
    if (sure && state && place() === 0) return takeOver();
    if (sure) return void later(find, 1200);
    find();
  }

  function takeOver() {
    const s = structuredClone(state);
    const before = s.keeper === myId ? null : s.keeper;
    s.epoch++;
    s.keeper = myId;
    keep(s, door + 1, before);
  }

  let empty = 0;
  /** All three doors are closed. */
  function nobody() {
    stopSearch();
    empty++;
    if (state) {
      // The room was running a moment ago: the first in line carries it on, the others leave them time to.
      const wait = place() * 4000;
      if (empty > 1 && wait < 4000 * empty) return takeOver();
      return wait === 0 ? takeOver() : void later(find, 1500);
    }
    const old = saved();
    if (!old) return leave('err.noRoom');
    // Everybody had gone home: the room opens again where this device last saw it.
    const { now, ...s } = old;
    clock.offset = 0;
    s.pos = now;
    s.at = clock.room() + 1500;
    s.epoch++;
    s.keeper = myId;
    keep(s, 0);
  }

  /* ------------------------------------------------------------ heartbeat */

  const beat = setInterval(() => {
    const now = Date.now();
    const slept = now - lastTick > 4000;
    lastTick = now;
    if (slept) wake();
    if (room) {
      if (slept) return;
      for (const [id, g] of guests)
        if (now - g.seen > DEAD_MS) {
          guests.delete(id);
          g.c?.close();
          room.away(id);
        }
      room.tick();
    } else if (up) {
      if (up.in && now - (up.asked ?? 0) >= PING_MS) {
        up.asked = now;
        ping();
      }
      if (now - up.seen > DEAD_MS) missing(false);
    }
    if (now % 5000 < 500) save();
  }, 500);

  /** Back from another app or from sleep. */
  function wake() {
    if (closed) return;
    clock.forget();
    if (room) {
      if (peer?.disconnected) peer.reconnect();
      later(probe, 300); // did the others carry on without us?
    } else if (up) {
      up.seen = Date.now() - DEAD_MS + 2500; // answer quickly, or we look for the room again
      ping();
      later(ping, 200);
      later(ping, 500);
    } else find();
  }
  const seen = () => document.visibilityState === 'visible' && wake();
  const online = () => wake();
  const bye = () => {
    save();
    for (const g of guests.values()) tell(g.c, { t: 'bye' });
    if (up) tell(up.c, { t: 'bye' });
  };
  // A page kept in the browser's back/forward memory comes back frozen: start again cleanly.
  const shown = (e) => e.persisted && location.reload();
  document.addEventListener('visibilitychange', seen);
  window.addEventListener('online', online);
  window.addEventListener('pagehide', bye);
  window.addEventListener('pageshow', shown);

  function leave(key) {
    if (closed) return;
    bye();
    closed = true;
    clearInterval(beat);
    timers.forEach(clearTimeout);
    document.removeEventListener('visibilitychange', seen);
    window.removeEventListener('online', online);
    window.removeEventListener('pagehide', bye);
    window.removeEventListener('pageshow', shown);
    const p = peer;
    setTimeout(() => p?.destroy(), 400); // let the goodbye go out
    ev.closed(key);
  }

  idOf(secret(), code).then((id) => {
    if (closed) return;
    myId = id;
    if (create) {
      const s = freshState(code);
      s.keeper = myId;
      keep(s, 0);
    } else find();
  });

  return {
    code,
    clock,
    get id() {
      return myId;
    },
    get keeping() {
      return !!room;
    },
    send(m) {
      if (room) room.handle(myId, m);
      else if (up?.in && up.c.open) tell(up.c, m);
      else ev.error('err.offline');
    },
    leave: () => leave(null),
  };
}
