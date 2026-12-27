import test from 'node:test';
import assert from 'node:assert/strict';
import { Clock, Follower } from '../js/sync.js';

/** A player as they really are: slow to start and to jump, a clock that is a little off, and a line that can dry up. */
function sim({ soft = false, begin = 0, jumpCost = 0.8, startCost = 0.15, skew = 1, dry = [], start = 'idle', wantPos = (t) => t / 1000, starts = () => 0, ms = 60_000 }) {
  const f = new Follower();
  const p = { state: start, pos: begin, rate: 1, busy: 0, then: null };
  const log = [];
  let jumps = 0;
  for (let t = 0; t < ms; t += 20) {
    const isDry = dry.some(([a, b]) => t >= a && t < b);
    if (p.then && t >= p.busy && !isDry) { p.state = p.then; p.then = null; }
    if (isDry && p.state === 'playing') { p.state = 'buffering'; p.then = 'playing'; }
    if (p.state === 'playing') p.pos += 0.02 * p.rate * skew;
    if (t % 200 === 0) {
      const a = f.step(t, { playing: true, pos: wantPos(t), starts: starts(t) }, { state: p.state, pos: p.pos }, soft);
      if (a.do === 'rate') p.rate = a.rate;
      if (a.do === 'pause') { p.state = 'paused'; p.then = null; }
      if (a.do === 'play' && !p.then) { p.busy = t + startCost * 1000; p.then = 'playing'; }
      if (a.do === 'jump') { jumps++; p.rate = 1; p.pos = a.pos; p.state = 'buffering'; p.busy = t + jumpCost * 1000; p.then = 'playing'; }
      log.push({ t, err: p.pos - wantPos(t), state: p.state });
    }
  }
  return { log, jumps, worst: (from, to = ms) => Math.max(...log.filter((x) => x.t >= from && x.t < to).map((x) => Math.abs(x.err))) };
}

test('clock: far away and with a wrong watch, still the right time', () => {
  let t = 5_000_000;
  const c = new Clock(() => t);
  const real = () => t + 7_200_000; // two hours off
  for (const [out, home] of [[400, 90], [80, 85], [300, 60], [81, 79]]) {
    const t0 = t;
    t += out;
    const server = real();
    t += home;
    c.add(t0, server);
  }
  assert.ok(Math.abs(c.room() - real()) <= 3, String(c.room() - real()));
});

test('coming back in the middle lands on the second within 12 s', () => {
  for (const jumpCost of [0.2, 0.8, 2.5]) {
    const r = sim({ jumpCost, wantPos: (t) => 1800 + t / 1000 });
    assert.ok(r.worst(12_000) < 0.15, `cost ${jumpCost}: ${r.worst(12_000)}`);
    assert.ok(r.jumps <= 3, 'jumps ' + r.jumps);
  }
});

test('small gaps are closed without a jump, on YouTube and on files', () => {
  for (const soft of [false, true]) for (const gap of [0.4, -0.4, 1.2, -1.2]) {
    const r = sim({ soft, begin: 10 + gap, start: 'playing', wantPos: (t) => 10 + t / 1000 });
    assert.equal(r.jumps, 0);
    assert.ok(r.worst(15_000) < 0.15, `${soft} ${gap}: ${r.worst(15_000)}`);
  }
});

test('too far ahead: waits instead of jumping', () => {
  const r = sim({ begin: 14, start: 'playing', wantPos: (t) => 10 + t / 1000 });
  assert.equal(r.jumps, 0);
  assert.ok(r.worst(9000) < 0.15, String(r.worst(9000)));
});

test('a line that dries up: the person catches up alone, every time', () => {
  const r = sim({ dry: [[20_000, 26_000], [50_000, 53_000]], begin: 0, ms: 80_000 });
  assert.ok(r.worst(38_000, 50_000) < 0.15, String(r.worst(38_000, 50_000)));
  assert.ok(r.worst(66_000) < 0.15, String(r.worst(66_000)));
});

test('a player that runs a little fast or slow stays together for an hour', () => {
  for (const skew of [0.999, 1.001]) assert.ok(sim({ skew, ms: 3_600_000 }).worst(10_000) < 0.2);
});

test('everybody starts at the agreed moment, not before', () => {
  const r = sim({ wantPos: (t) => Math.max(0, (t - 2500) / 1000), starts: (t) => Math.max(0, 2500 - t) });
  assert.ok(r.worst(600, 2500) < 0.25 && r.worst(6000) < 0.15, `${r.worst(600, 2500)} ${r.worst(6000)}`);
});

test('during an advert it does not hammer the player with jumps', () => {
  const f = new Follower();
  let jumps = 0;
  for (let t = 0; t < 30_000; t += 200) if (f.step(t, { playing: true, pos: 500 + t / 1000, starts: 0 }, { state: 'playing', pos: 0 }).do === 'jump') jumps++;
  assert.ok(jumps <= 6, String(jumps));
});

test('paused: stops, and shows the same picture', () => {
  const f = new Follower();
  assert.equal(f.step(0, { playing: false, pos: 50 }, { state: 'playing', pos: 51 }).do, 'pause');
  assert.deepEqual(f.step(200, { playing: false, pos: 50 }, { state: 'paused', pos: 51 }), { do: 'jump', pos: 50 });
  assert.equal(f.step(2000, { playing: false, pos: 50 }, { state: 'paused', pos: 50.02 }).do, 'none');
});
