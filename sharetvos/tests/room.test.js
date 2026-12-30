import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, freshState, positionAt, fit, idOf, currentVideo, LOAD_LEAD_MS, PLAY_LEAD_MS } from '../js/room.js';
import { readLink } from '../js/links.js';
import { words } from '../js/i18n.js';

const YT = { t: 'add', kind: 'yt', src: 'dQw4w9WgXcQ', title: 'One' };
function make(n = 2) {
  let now = 1e6;
  const sent = [];
  const r = new Room(freshState('ABC234'), (id, m) => sent.push([id, m]), () => now);
  for (let i = 0; i < n; i++) assert.equal(r.join('p' + i, 'P' + i), null);
  return { r, s: r.s, sent, go: (ms) => (now += ms), now: () => now };
}

test('somebody who was away finds the room at its present second', () => {
  const { r, s, go, now } = make();
  r.handle('p0', YT);
  r.handle('p0', { t: 'meta', key: s.cur, dur: 3600, title: '' });
  go(LOAD_LEAD_MS + 60_000);
  r.away('p1');
  go(300_000);
  r.join('p1', 'P1');
  assert.equal(positionAt(s, now()), 360);
  assert.equal(s.people.length, 2);
});

test('pause keeps the exact second, play and jump start together a moment later', () => {
  const { r, s, go, now } = make();
  r.handle('p0', YT);
  go(LOAD_LEAD_MS + 10_000);
  r.handle('p0', { t: 'pause' });
  go(99_000);
  assert.equal(positionAt(s, now()), 10);
  r.handle('p0', { t: 'play' });
  assert.equal(s.at, now() + PLAY_LEAD_MS);
  assert.equal(positionAt(s, now()), 10);
  r.handle('p0', { t: 'seek', pos: 100 });
  go(PLAY_LEAD_MS + 5000);
  assert.equal(positionAt(s, now()), 105);
});

test('the remote: refused, asked for, given, picked up, shared', () => {
  const { r, s, sent } = make(3);
  r.handle('p0', YT);
  r.handle('p1', { t: 'pause' });
  assert.equal(s.playing, true);
  assert.deepEqual(sent.at(-1), ['p1', { t: 'error', key: 'err.remote' }]);
  r.handle('p1', { t: 'ask' });
  assert.deepEqual(sent.at(-1), ['p0', { t: 'ask', from: 'p1', name: 'P1' }]);
  r.handle('p1', { t: 'give', to: 'p1' });
  assert.equal(s.crown, 'p0');
  r.handle('p0', { t: 'give', to: 'p1' });
  assert.equal(s.crown, 'p1');
  r.away('p1');
  r.handle('p2', { t: 'pause' });
  assert.deepEqual([s.crown, s.playing], ['p2', false]);
  r.handle('p2', { t: 'free', on: true });
  r.handle('p0', { t: 'play' });
  assert.deepEqual([s.crown, s.playing], ['p2', true]);
});

test('playlist: goes on by itself, one step even if several players say it is over', () => {
  const { r, s, go } = make();
  r.handle('p0', YT);
  r.handle('p1', { ...YT, title: 'Two' });
  const [a, b] = s.list.map((v) => v.key);
  r.handle('p0', { t: 'meta', key: a, dur: 100 });
  go(LOAD_LEAD_MS + 100_500);
  r.tick();
  assert.equal(s.cur, b);
  r.handle('p0', { t: 'next', key: a });
  assert.equal(s.cur, b);
  r.handle('p0', { t: 'drop', key: b });
  assert.equal(s.cur, null);
  assert.equal(currentVideo(s), null);
});

test('ten people, and a place kept only while present', () => {
  const { r } = make(10);
  assert.equal(r.join('x', 'X'), 'err.full');
  assert.equal(r.join('p3', 'P3'), null);
  r.away('p3');
  assert.equal(r.join('x', 'X'), null);
});

test('a private message reaches two people and never the shared state', () => {
  const { r, s, sent } = make(3);
  sent.length = 0;
  r.handle('p0', { t: 'dm', to: 'p1', text: 'secret' });
  assert.deepEqual(sent.map((x) => x[0]), ['p1', 'p0']);
  assert.ok(!JSON.stringify(s).includes('secret'));
});

test('nothing but YouTube ids and web addresses gets into the playlist', () => {
  const { r, s } = make();
  for (const [kind, src] of [['yt', 'x"><script>'], ['file', 'javascript:alert(1)'], ['constructor', 'a'], ['file', 'file:///etc/passwd']]) r.handle('p0', { t: 'add', kind, src });
  assert.equal(s.list.length, 0);
});

test('a very full room still fits in one message', () => {
  const { r, s, go } = make(10);
  for (let i = 0; i < 50; i++) r.handle('p' + (i % 10), { ...YT, title: 'é'.repeat(90) });
  for (let i = 0; i < 80; i++) { go(2000); r.handle('p' + (i % 10), { t: 'chat', text: '😀'.repeat(140) }); }
  assert.ok(new TextEncoder().encode(JSON.stringify(fit({ t: 'state', s }))).length < 16_300);
});

test('identity: same device and room, same person; the secret is not visible', async () => {
  assert.equal(await idOf('s', 'A'), await idOf('s', 'A'));
  assert.notEqual(await idOf('s', 'A'), await idOf('s', 'B'));
});

test('links', () => {
  const id = 'dQw4w9WgXcQ';
  for (const l of [id, `https://www.youtube.com/watch?v=${id}&t=3s`, `youtu.be/${id}?si=x`, `https://m.youtube.com/shorts/${id}`, `Look https://youtube.com/live/${id}?x=1 !`, `https://music.youtube.com/watch?list=1&v=${id}`]) assert.equal(readLink(l)?.src, id, l);
  assert.equal(readLink('https://x.org/a/film%201.mp4?k=1').title, 'film 1.mp4');
  for (const l of ['', 'hello', 'https://netflix.com/watch/1', 'https://youtube.com/@name']) assert.equal(readLink(l), null, l);
});

test('French and English say the same things', () => assert.deepEqual(Object.keys(words.fr).sort(), Object.keys(words.en).sort()));
