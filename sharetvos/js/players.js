/**
 * One face for every kind of video. A player only does what it is told and says where it is:
 *   play() pause() jump(s) rate(r) mute(bool) volume(0..100) remove()   info() -> { state, pos, dur, title, live }
 * state: 'idle' (never started) | 'playing' | 'paused' | 'buffering' | 'ended'
 */
let api = null;
function youtube() {
  api ??= new Promise((ok, no) => {
    if (window.YT?.Player) return ok(window.YT);
    window.onYouTubeIframeAPIReady = () => ok(window.YT);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      api = null;
      no(new Error('blocked'));
    };
    document.head.append(s);
  });
  return api;
}

const YT_STATE = { '-1': 'idle', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'idle' };

class YouTube {
  soft = false; // YouTube only knows speeds in steps of a quarter

  constructor(box, src, start, muted, on) {
    const el = document.createElement('div');
    box.append(el);
    this.gone = false;
    youtube().then(
      (YT) => {
        if (this.gone) return;
        this.p = new YT.Player(el, {
          width: '100%',
          height: '100%',
          videoId: src,
          playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, iv_load_policy: 3, mute: muted ? 1 : 0, start: Math.floor(start), origin: location.origin },
          events: {
            onReady: () => {
              if (this.gone) return;
              this.ready = true;
              on.ready();
            },
            onError: (e) => on.error([101, 150, 153].includes(e.data) ? 'err.embed' : 'err.video'),
            onAutoplayBlocked: () => on.blocked(),
          },
        });
      },
      () => on.error('err.youtube'),
    );
  }

  info() {
    if (!this.ready) return null;
    const d = this.p.getVideoData?.() ?? {};
    return { state: YT_STATE[this.p.getPlayerState()] ?? 'idle', pos: this.p.getCurrentTime() || 0, dur: this.p.getDuration() || 0, title: d.title || '', live: !!d.isLive };
  }
  play() {
    this.p.playVideo();
  }
  pause() {
    this.p.pauseVideo();
  }
  jump(s) {
    this.p.seekTo(s, true);
  }
  rate(r) {
    this.p.setPlaybackRate(r);
  }
  mute(m) {
    m ? this.p.mute() : this.p.unMute();
  }
  volume(v) {
    this.p.setVolume(v);
  }
  remove() {
    this.gone = true;
    this.p?.destroy?.();
  }
}

class File {
  soft = true;

  constructor(box, src, start, muted, on) {
    const v = (this.v = document.createElement('video'));
    Object.assign(v, { playsInline: true, preload: 'auto', muted });
    v.addEventListener('loadedmetadata', () => {
      if (start > 0.5) v.currentTime = start;
      this.ready = true;
      on.ready();
    });
    v.addEventListener('error', () => !this.gone && on.error('err.video'));
    this.on = on;
    if (src) v.src = src;
    box.append(v);
  }

  info() {
    if (!this.ready) return null;
    const v = this.v;
    const state = v.ended ? 'ended' : v.seeking || (!v.paused && v.readyState < 3) ? 'buffering' : v.paused ? 'paused' : 'playing';
    return { state, pos: v.currentTime, dur: Number.isFinite(v.duration) ? v.duration : 0, title: '', live: v.duration === Infinity };
  }
  play() {
    this.v.play().catch((e) => e.name === 'NotAllowedError' && this.on.blocked());
  }
  pause() {
    this.v.pause();
  }
  jump(s) {
    this.v.currentTime = s;
  }
  rate(r) {
    this.v.playbackRate = r;
  }
  mute(m) {
    this.v.muted = m;
  }
  volume(n) {
    this.v.volume = n / 100;
  }
  remove() {
    this.gone = true;
    this.v.pause();
    this.v.removeAttribute('src');
    this.v.load();
    this.v.remove();
  }
}

/** Something from a person's own device: `src` is a promise, because the first pieces may still be on their way. */
class Own extends File {
  constructor(box, src, ...a) {
    super(box, '', ...a);
    src.then((url) => !this.gone && url && (this.v.src = url));
  }
}

class Photo {
  constructor(box, src, start, muted, on) {
    const i = document.createElement('img');
    i.alt = '';
    src.then((url) => url && (i.src = url));
    i.onload = () => {
      this.ready = true;
      on.ready();
    };
    box.append(i);
  }
  info() {
    return this.ready ? { state: 'paused', pos: 0, dur: 0, title: '', live: false } : null;
  }
  play() {}
  pause() {}
  jump() {}
  rate() {}
  mute() {}
  volume() {}
  remove() {}
}

const KINDS = { yt: YouTube, file: File, own: Own, photo: Photo };
export const makePlayer = (kind, ...a) => new KINDS[kind](...a);
