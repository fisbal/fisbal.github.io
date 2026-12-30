/* Reads the bus positions of a GTFS-realtime feed (protocol buffers), only the few fields needed here. */
export function positions(buf) {
  const d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), txt = new TextDecoder();
  function* fields(i, end) {
    const num = () => { let r = 0n, k = 0n, b; do { b = buf[i++]; r |= BigInt(b & 127) << k; k += 7n; } while (b & 128); return Number(r); };
    while (i < end) {
      const tag = num(), f = tag >>> 3, w = tag & 7;
      if (w === 0) yield [f, num()]; else if (w === 5) { yield [f, d.getFloat32(i, true)]; i += 4; } else if (w === 1) { yield [f, null]; i += 8; }
      else if (w === 2) { const n = num(); yield [f, [i, i + n]]; i += n; } else throw new Error('not a GTFS-realtime feed');
    }
  }
  const str = r => txt.decode(buf.subarray(r[0], r[1])), out = []; let made = 0;
  for (const [f, v] of fields(0, buf.length)) {
    if (f === 1) { for (const [g, x] of fields(...v)) if (g === 3) made = x; continue; }
    if (f !== 2) continue;
    for (const [g, x] of fields(...v)) {
      if (g !== 4) continue; const o = {};
      for (const [h, y] of fields(...x)) {
        if (h === 1) for (const [q, z] of fields(...y)) { if (q === 1) o.trip = str(z); else if (q === 5) o.route = str(z); }
        else if (h === 2) for (const [q, z] of fields(...y)) { if (q === 1) o.y = z; else if (q === 2) o.x = z; else if (q === 3) o.brg = z; else if (q === 5) o.spd = z; }
        else if (h === 3) o.seq = y; else if (h === 4) o.status = y; else if (h === 5) o.t = y; else if (h === 7) o.stop = str(y); else if (h === 8) for (const [q, z] of fields(...y)) if (q === 1) o.id = str(z);
      }
      if (o.x && o.y) out.push(o);
    }
  }
  return { made, list: out };
}
