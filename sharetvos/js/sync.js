/**
 * Same second everywhere.
 *  Clock     what time it is in the room, whatever the device's own clock says (Cristian's algorithm).
 *  Follower  keeps one player on the room's line: it decides, players.js does.
 */

export class Clock {
  constructor(now = Date.now) {
    this.now = now;
    this.offset = 0;
    this.samples = [];
  }

  room() {
    return this.now() + this.offset;
  }

  /** A question left at `t0`, was answered at room time `server`, and the answer came in at `t1`. */
  add(t0, server, t1 = this.now()) {
    const rtt = t1 - t0;
    if (!(rtt >= 0) || rtt > 5000) return;
    this.samples.push({ rtt, offset: server + rtt / 2 - t1, at: t1 });
    this.samples = this.samples.filter((s) => t1 - s.at < 60_000).slice(-20);
    // The quickest answer is the most exact one: its error is at most half its round trip.
    this.offset = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
  }

  /** After a sleep or with a new keeper, old answers no longer count; the present offset stays until a new one comes. */
  forget() {
    this.samples = [];
  }

  get rtt() {
    return this.samples.length ? Math.min(...this.samples.map((s) => s.rtt)) : null;
  }
}

export const OK_S = 0.1; // closer than this counts as together
const NEAR_S = 0.035; // a correction stops here
const RATE_MAX_S = 1.4; // up to here the speed changes a little; beyond, the player jumps
const HOLD_MAX_S = 8; // too far ahead: waiting is more exact than jumping
const SETTLE_MS = 700;

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];

export class Follower {
  constructor() {
    this.lead = 0.3; // what a jump costs on this device and line, learned as we go
    this.reset();
  }

  /** New video, or back from another app: start again from a clean slate. */
  reset() {
    this.errs = [];
    this.quietUntil = 0;
    this.holdUntil = 0;
    this.rate = 1;
    this.jumps = 0;
    this.jumpedAt = -Infinity;
    this.judge = false;
    this.err = null;
  }

  /**
   * @param now   ms (any steady clock)
   * @param want  { playing, pos, starts } where the room is; `starts` = ms until the line begins (0 when it has)
   * @param have  { state: 'playing'|'paused'|'buffering'|'idle'|'ended', pos }
   * @param soft  the player takes any speed, not just steps of a quarter
   * @returns     { do: 'none'|'play'|'pause'|'jump'|'rate', pos?, rate? }
   */
  step(now, want, have, soft = false) {
    if (!want.playing) {
      this.errs = [];
      this.holdUntil = 0;
      this.judge = false;
      this.err = have.state === 'playing' ? null : have.pos - want.pos;
      if (have.state === 'playing' || have.state === 'buffering') return { do: 'pause' };
      if (Math.abs(have.pos - want.pos) > 0.3 && now >= this.quietUntil) {
        this.quietUntil = now + 1500;
        return { do: 'jump', pos: want.pos };
      }
      return { do: 'none' };
    }

    // Everybody gets ready first, then starts together.
    if (want.starts > 0) {
      this.holdUntil = now + want.starts;
      this.errs = [];
      if (have.state === 'idle') return { do: 'play' };
      if (Math.abs(have.pos - want.pos) > 1.5 && now >= this.quietUntil && have.state !== 'buffering') {
        this.quietUntil = now + 1500;
        return { do: 'jump', pos: want.pos };
      }
      return have.state === 'playing' ? { do: 'pause' } : { do: 'none' };
    }

    if (this.holdUntil) {
      if (now < this.holdUntil) return have.state === 'playing' ? { do: 'pause' } : { do: 'none' };
      this.holdUntil = 0;
      this.quietUntil = now + SETTLE_MS;
      return { do: 'play' };
    }

    if (have.state === 'buffering') {
      this.errs = [];
      return { do: 'none' };
    }
    if (have.state !== 'playing') {
      this.errs = [];
      return { do: 'play' };
    }
    if (now < this.quietUntil) return { do: 'none' };

    this.errs.push(have.pos - want.pos);
    if (this.errs.length > 3) this.errs.shift();
    if (this.errs.length < 3) return { do: 'none' };
    const err = (this.err = median(this.errs));
    const far = Math.abs(err);

    if (this.judge) {
      // First look after a jump: did we land early or late? Aim better next time.
      this.judge = false;
      if (far < 6) this.lead = Math.min(4, Math.max(0, this.lead - err * 0.7));
    }

    if (far > RATE_MAX_S) {
      this.rate = 1;
      this.errs = [];
      if (err > 0 && err < HOLD_MAX_S) {
        this.holdUntil = now + err * 1000;
        return { do: 'pause' };
      }
      // An advert or a bad line can make jumps useless for a while: leave more and more time between them.
      const wait = Math.min(12_000, 1500 * 2 ** this.jumps);
      if (now - this.jumpedAt < wait) return { do: 'none' };
      this.jumps++;
      this.jumpedAt = now;
      this.quietUntil = now + SETTLE_MS;
      this.judge = true;
      return { do: 'jump', pos: want.pos + this.lead };
    }

    this.jumps = 0;
    if (this.rate !== 1 && (far < NEAR_S || Math.sign(err) === Math.sign(this.rate - 1))) return this.speed(1);
    if (this.rate === 1 && far > OK_S) {
      const by = soft && far < 0.4 ? 0.06 : 0.25;
      return this.speed(err > 0 ? 1 - by : 1 + by);
    }
    return { do: 'none' };
  }

  speed(rate) {
    this.rate = rate;
    this.errs = [];
    return { do: 'rate', rate };
  }
}
