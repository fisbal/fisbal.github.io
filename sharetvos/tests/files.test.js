import test from 'node:test';
import assert from 'node:assert/strict';
import { order, canPlay, pack, unpack, pieces, pieceSize, PIECE } from '../js/files.js';
import { Room, freshState } from '../js/room.js';

test('pieces cover the file exactly', () => {
  for (const size of [1, PIECE, PIECE + 1, 5 * PIECE - 3]) assert.equal(Array.from({ length: pieces(size) }, (_, i) => pieceSize(size, i)).reduce((a, b) => a + b), size);
});
test('who has what survives the trip', () => {
  const f = Uint8Array.from({ length: 77 }, (_, i) => +(i % 3 === 0));
  assert.deepEqual(unpack(pack(f), 77), f);
});
test('first what the video waits for, then what comes next, then the rare pieces', () => {
  const have = new Uint8Array(100);
  have[11] = 1;
  const o = [...order(have, 10, [99], (i) => (i === 50 ? 0 : 3))];
  assert.deepEqual(o.slice(0, 4), [99, 10, 12, 13]);
  assert.equal(o[o.indexOf(21) + 1], 50);
  assert.ok(!o.includes(11));
});
test('a film may start when it will not run dry', () => {
  const f = { size: 600e6, dur: 6000, first: 5e6, got: 5e6 };
  assert.equal(canPlay({ ...f, speed: 200e3 }), true);
  assert.equal(canPlay({ ...f, speed: 50e3 }), false);
  assert.equal(canPlay({ ...f, first: 100e3, speed: 200e3 }), false);
});
test('a film from a device starts by itself once everybody present is ready; never waits again after that', () => {
  let now = 1e6;
  const r = new Room(freshState('ABC234'), () => {}, () => now);
  r.join('a', 'A');
  r.join('b', 'B');
  r.handle('a', { t: 'add', kind: 'own', src: '0123456789abcdef', title: 'x', size: 1e6, mime: 'video/mp4', len: 60 });
  const key = r.s.cur;
  r.handle('a', { t: 'prog', key, pct: 100, ok: true });
  r.tick();
  assert.equal(r.s.playing, false);
  r.handle('b', { t: 'prog', key, pct: 30, ok: true });
  r.tick();
  assert.deepEqual([r.s.playing, r.s.gate], [true, false]);
  now += 9000;
  r.handle('b', { t: 'prog', key, pct: 31, ok: false });
  r.tick();
  assert.equal(r.s.playing, true);
  r.handle('a', { t: 'add', kind: 'photo', src: '0123456789abcdee', size: 1e6, mime: 'image/jpeg' });
  r.handle('a', { t: 'add', kind: 'photo', src: '0123456789abcded', size: 1e6, mime: 'text/html' });
  assert.equal(r.s.list.length, 2);
  r.handle('a', { t: 'next', key });
  assert.equal(r.s.playing, false);
});
