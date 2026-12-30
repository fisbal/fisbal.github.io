/** Ties this device's player to the room: the right video, at the right second, with sound whenever the browser allows it. */
import { currentVideo, positionAt } from './room.js';
import { Follower } from './sync.js';
import { isOwn } from './files.js';
import { makePlayer } from './players.js';

const BLOCKED_MS = 1800;
const STUCK_MS = 2500; // an empty buffer this long counts as a stuck connection
const WEAK_FOR_MS = 5 * 60e3;

export class Screen {
  /** @param on { meta(m), net(m), over(key), sound(mode), sync(info), error(key) }  sound: 'on' | 'tap' (muted by the browser) | 'start' (nothing plays without a tap) */
  constructor(box, clock, files, on) {
    Object.assign(this, { box, clock, files, on });
    this.f = new Follower();
    this.vol = 100;
    this.muted = false; // the person's own choice
    this.forced = false; // the browser's choice
    this.sound = 'on';
    this.timer = setInterval(() => this.step(), 200);
    this.back = () => document.visibilityState === 'visible' && this.again();
    document.addEventListener('visibilitychange', this.back);
    // Any touch is enough for the browser to allow sound.
    this.touch = () => this.forced && this.allow();
    document.addEventListener('pointerup', this.touch);
    document.addEventListener('keyup', this.touch);
  }

  set(s) {
    this.s = s;
    const v = currentVideo(s);
    if (v?.key !== this.key) this.open(v);
    this.step();
  }

  open(v) {
    this.player?.remove();
    this.player = null;
    this.box.replaceChildren();
    this.key = v?.key;
    this.f.reset();
    this.since = null;
    this.failed = false;
    this.told = '';
    this.box.classList.remove('light');
    this.overFor = null;
    this.dry = null;
    this.on.sync(null);
    if (!v) return;
    const mine = (fn) => (...a) => v.key === this.key && fn(...a);
    this.player = makePlayer(v.kind, this.box, isOwn(v) ? this.files.url(v) : v.src, positionAt(this.s, this.clock.room()), this.muted || this.forced, {
      ready: mine(() => {
        this.volume(this.vol);
        this.player.mute(this.muted || this.forced);
        this.step();
      }),
      blocked: mine(() => this.quiet()),
      error: mine((key) => {
        this.failed = true;
        this.on.error(key);
      }),
    });
  }

  /** The browser refuses sound without a touch: show the picture at once, and ask for that one touch. */
  quiet() {
    if (this.forced) return this.say('start');
    this.forced = true;
    this.player.mute(true);
    this.player.play();
    this.since = Date.now();
    this.say(this.muted ? 'on' : 'tap');
  }

  /** Called from a real tap. */
  allow() {
    this.forced = false;
    this.since = null;
    this.say('on');
    if (!this.player?.info()) return;
    this.player.mute(this.muted);
    if (this.s.playing && !this.f.holdUntil) this.player.play();
  }

  say(mode) {
    if (mode !== this.sound) this.on.sound((this.sound = mode));
  }

  /** Back in front: phones stop the video of a page that is out of sight. */
  again() {
    this.f.reset();
    this.since = null;
    this.step();
  }

  step() {
    this.files.pos = positionAt(this.s, this.clock.room());
    const p = this.player;
    const s = this.s;
    const have = p?.info();
    if (!have || this.failed) return;
    const now = performance.now();

    const news = `${Math.round(have.dur)}|${have.title}|${have.live}`;
    if (news !== this.told && (have.dur || have.title || have.live)) {
      this.told = news;
      this.on.meta({ t: 'meta', key: this.key, dur: have.dur, title: have.title, live: have.live });
    }

    // The film is over a little before or after the clock says so, depending on the player.
    if (have.state === 'ended') {
      const left = (s.dur || have.dur) - positionAt(s, this.clock.room());
      if (left < 1.5) {
        if (s.playing && this.overFor !== s.rev) {
          this.overFor = s.rev;
          this.on.over(this.key);
        }
        return;
      }
    }

    this.line(have);

    const want = { playing: s.playing, pos: positionAt(s, this.clock.room()), starts: s.playing ? Math.max(0, s.at - this.clock.room()) : 0 };
    if (s.live) {
      // A live broadcast has no position to share: everybody watches its newest moment.
      if (s.playing && have.state !== 'playing' && have.state !== 'buffering') p.play();
      if (!s.playing && have.state === 'playing') p.pause();
      this.watchdog(have);
      return;
    }
    const a = this.f.step(now, want, have, p.soft);
    if (a.do === 'jump') {
      p.rate(1);
      p.jump(a.pos);
    } else if (a.do === 'rate') p.rate(a.rate);
    else if (a.do === 'play') p.play();
    else if (a.do === 'pause') p.pause();
    this.watchdog(have);
    this.on.sync({ playing: s.playing, moving: have.state === 'playing', err: this.f.err });
  }

  /** A weak line never stops the room: this person gets a lighter picture, and the follower brings them back to the room's second. */
  line(have) {
    const now = Date.now();
    if (this.weak) this.box.style.setProperty('--k', Math.max(1, this.box.clientWidth / 426).toFixed(3));
    if (this.weak && now - this.weak > WEAK_FOR_MS) this.light(false);
    if (!this.s.playing || have.state !== 'buffering') return void (this.dry = null);
    this.dry ??= now;
    if (now - this.dry < STUCK_MS) return;
    this.dry = null;
    this.light(true);
  }

  /**
   * YouTube no longer lets a page choose the quality: it goes by the line and by the size of its player. So on a weak
   * line the player is made small and shown enlarged, and YouTube sends the light picture by itself.
   */
  light(on) {
    const was = !!this.weak;
    this.weak = on ? Date.now() : 0;
    this.box.classList.toggle('light', on && currentVideo(this.s)?.kind === 'yt');
    if (was !== on) this.on.net({ t: 'net', weak: on });
  }

  /** Some browsers block without saying so: the player simply never starts. */
  watchdog(have) {
    const should = this.s.playing && !this.f.holdUntil && document.visibilityState === 'visible';
    if (!should || have.state === 'playing' || have.state === 'buffering') {
      this.since = null;
      if (have.state === 'playing' && this.sound === 'start') this.say('tap');
      return;
    }
    this.since ??= Date.now();
    if (Date.now() - this.since > BLOCKED_MS) {
      this.since = Date.now();
      this.quiet();
    }
  }

  volume(v) {
    this.vol = v;
    if (this.player?.info()) this.player.volume(v);
  }

  mute(m) {
    this.muted = m;
    if (this.player?.info()) this.player.mute(m || this.forced);
  }

  close() {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.back);
    document.removeEventListener('pointerup', this.touch);
    document.removeEventListener('keyup', this.touch);
    this.player?.remove();
  }
}
