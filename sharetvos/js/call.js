/**
 * Microphones and cameras: every two people have their own direct link; the room only passes on the messages that set
 * it up. As in Table Games OS, never through the relay (its small allowance is what lets people join at all).
 * Everybody hears and sees whoever switches theirs on, without having to switch on anything.
 */
const LINK_MS = 15_000;
const LOUD = 0.02;

export class Call {
  /** @param on { send(m), change(), error(key) } */
  constructor(servers, on) {
    Object.assign(this, { servers, on, me: null, mic: null, cam: null });
    this.links = new Map(); // person -> { c, pc, audio, video, a, v, fails, state }
    this.jobs = Promise.resolve();
    this.loud = new Map();
    this.timer = setInterval(() => this.listen(), 200);
  }

  async toggle(what) {
    if (this[what]) {
      this[what].stop();
      this[what] = null;
    } else {
      if (this.asking) return;
      this.asking = true;
      try {
        const s = await navigator.mediaDevices.getUserMedia(
          what === 'mic'
            ? { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }
            : { video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 20 }, facingMode: 'user' } },
        );
        const track = s.getTracks()[0];
        if (this.closed) return track.stop();
        this[what] = track;
        track.onended = () => this[what] === track && this.toggle(what); // unplugged, or taken by a phone call
      } catch (e) {
        return this.on.error(e.name === 'NotFoundError' ? `err.no${what}` : `err.${what}`);
      } finally {
        this.asking = false;
      }
    }
    for (const l of this.links.values()) this.give(l);
    this.tell();
    this.on.change();
  }

  tell() {
    this.on.send({ t: 'av', mic: !!this.mic, cam: !!this.cam });
  }

  /** The room changed: link with everybody who shows or says something, or to whom we do. */
  update(s, me) {
    this.me = me;
    const my = s.people.find((p) => p.id === me);
    // After a lost connection the room may have forgotten us.
    if (my && (!!my.mic !== !!this.mic || !!my.cam !== !!this.cam)) this.tell();
    const active = !!this.mic || !!this.cam;
    const want = new Set(s.people.filter((p) => p.on && p.id !== me && (active || p.mic || p.cam)).map((p) => p.id));
    for (const id of this.links.keys()) if (!want.has(id)) this.drop(id);
    // One side calls, always the same one, so that two calls never cross.
    for (const id of want) if (!this.links.has(id) && me < id) this.job(() => this.call(id));
  }

  job(f) {
    this.jobs = this.jobs.then(() => !this.closed && f()).catch((e) => console.warn('call', e));
  }

  open(id, c, fails = 0) {
    this.drop(id);
    const pc = new RTCPeerConnection({ iceServers: this.servers });
    const audio = new Audio();
    audio.autoplay = true;
    const video = document.createElement('video');
    Object.assign(video, { autoplay: true, muted: true, playsInline: true });
    const l = { id, c, pc, audio, video, fails, state: 'linking' };
    this.links.set(id, l);
    const failed = () => {
      if (this.links.get(id) !== l) return;
      l.state = 'blocked';
      pc.close();
      this.on.change();
      if (this.me < id) l.retry = setTimeout(() => this.links.get(id) === l && this.job(() => this.call(id, l.fails + 1)), Math.min(45_000, 1500 * 2 ** l.fails));
    };
    l.late = setTimeout(failed, LINK_MS);
    pc.onicecandidate = (e) => e.candidate && this.on.send({ t: 'rtc', to: id, data: { k: 'ice', c, cand: e.candidate.toJSON() } });
    pc.ontrack = (e) => {
      const el = e.track.kind === 'audio' ? audio : video;
      el.srcObject = new MediaStream([e.track]);
      const play = () => el.play().catch(() => addEventListener('pointerup', play, { once: true }));
      play();
    };
    pc.onconnectionstatechange = () => {
      clearTimeout(l.late);
      if (pc.connectionState === 'connected') {
        l.state = 'live';
        l.fails = 0;
        this.light(l);
        this.on.change();
      } else if (pc.connectionState === 'failed') failed();
      else l.late = setTimeout(failed, pc.connectionState === 'disconnected' ? 6000 : LINK_MS);
    };
    return l;
  }

  give(l) {
    return Promise.all([l.a?.sender.replaceTrack(this.mic), l.v?.sender.replaceTrack(this.cam)]).catch(() => {});
  }

  /** Small pictures: the film needs the line more than the faces do. */
  light(l) {
    const p = l.v?.sender.getParameters();
    if (!p?.encodings?.length) return;
    p.encodings[0].maxBitrate = 150_000;
    l.v.sender.setParameters(p).catch(() => {});
  }

  async call(id, fails = 0) {
    const l = this.open(id, Math.random().toString(36).slice(2, 10), fails);
    l.a = l.pc.addTransceiver('audio', { direction: 'sendrecv' });
    l.v = l.pc.addTransceiver('video', { direction: 'sendrecv' });
    await this.give(l);
    await l.pc.setLocalDescription();
    this.on.send({ t: 'rtc', to: id, data: { k: 'offer', c: l.c, sdp: l.pc.localDescription.sdp } });
  }

  signal(from, d) {
    this.job(async () => {
      if (d.k === 'offer') {
        const l = this.open(from, d.c);
        await l.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
        [l.a, l.v] = l.pc.getTransceivers();
        l.a.direction = l.v.direction = 'sendrecv';
        await this.give(l);
        await l.pc.setLocalDescription();
        return this.on.send({ t: 'rtc', to: from, data: { k: 'answer', c: d.c, sdp: l.pc.localDescription.sdp } });
      }
      const l = this.links.get(from);
      if (l?.c !== d.c || l.pc.signalingState === 'closed') return; // from an earlier attempt
      if (d.k === 'ice') await l.pc.addIceCandidate(d.cand).catch(() => {});
      else await l.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
    });
  }

  drop(id) {
    const l = this.links.get(id);
    if (!l) return;
    this.links.delete(id);
    clearTimeout(l.late);
    clearTimeout(l.retry);
    l.pc.onconnectionstatechange = null;
    l.pc.close();
    l.audio.srcObject = l.video.srcObject = null;
  }

  /** The picture of somebody's camera, ours included. */
  view(id) {
    if (id !== this.me) return this.links.get(id)?.video ?? null;
    if (!this.cam) return null;
    if (this.mirror?.track !== this.cam) {
      const v = document.createElement('video');
      Object.assign(v, { autoplay: true, muted: true, playsInline: true, className: 'mirror', srcObject: new MediaStream([this.cam]) });
      this.mirror = { track: this.cam, v };
    }
    return this.mirror.v;
  }

  /** Who is speaking: a ring around their face. */
  listen() {
    const now = Date.now();
    for (const [id, l] of this.links) if ((l.a?.receiver.getSynchronizationSources?.()[0]?.audioLevel ?? 0) > LOUD) this.loud.set(id, now);
    for (const e of document.querySelectorAll('[data-id]')) e.classList.toggle('speaks', now - (this.loud.get(e.dataset.id) ?? 0) < 500);
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const id of [...this.links.keys()]) this.drop(id);
    this.mic?.stop();
    this.cam?.stop();
  }
}
