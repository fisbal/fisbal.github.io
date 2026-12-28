/* From the lane-line picture to the lane number. line, road = 640 x 360 pixels (1 = paint / 1 = road we may drive on), rgb = the
   photo. All lines of a straight road meet at one far point; seen from there each line has a slope k = metres beside the
   camera / camera height, so lines one lane apart are one lane width apart in k. */
(function (root) {
  const W = 640, H = 360;
  function see(line, road, rgb) {
    const px = [], py = [], pt = [];
    for (let y = 120; y < 330; y += 2) { let x0 = -1; // the middle of each painted stretch of this row
      for (let x = 0; x <= W; x++) { const on = x < W && line[y * W + x]; if (on && x0 < 0) x0 = x; else if (!on && x0 >= 0) { if (x - x0 < 60) { px.push((x0 + x - 1) / 2); py.push(y); } x0 = -1; } } }
    const n = px.length; if (n < 25) return { why: 'few lines' };
    // 1. the far point: where most paint falls on few slopes
    const B = 0.12, N = 121; const hist = new Float32Array(N); let best = null;
    const score = (vx, vy) => { hist.fill(0); let t = 0;
      for (let i = 0; i < n; i++) { const d = py[i] - vy; if (d < 12) continue; const k = (px[i] - vx) / d, b = Math.round(k / B) + 60; if (b > 0 && b < N - 1) { hist[b] += 1; hist[b - 1] += .5; hist[b + 1] += .5; } t++; }
      let s = 0; for (let b = 0; b < N; b++) s += hist[b] * hist[b]; return t < 20 ? 0 : s / t * Math.sqrt(t / n); };
    for (let vy = 90; vy <= 230; vy += 7) for (let vx = 160; vx <= 480; vx += 10) { const s = score(vx, vy); if (!best || s > best.s) best = { s, vx, vy }; }
    for (const st of [3, 1]) { const o = best; for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { const s = score(o.vx + a * st, o.vy + b * st); if (s > best.s) best = { s, vx: o.vx + a * st, vy: o.vy + b * st }; } }
    const { vx, vy } = best; score(vx, vy);
    // 2. the lines: peaks of the slopes
    const L = []; for (let b = 1; b < N - 1; b++) if (hist[b] >= 10 && hist[b] >= hist[b - 1] && hist[b] > hist[b + 1]) L.push({ k: (b - 60) * B, n: hist[b] });
    for (const l of L) { let s = 0, w = 0, y0 = 999, y1 = 0; for (let i = 0; i < n; i++) { const d = py[i] - vy; if (d < 12) continue; const k = (px[i] - vx) / d; if (Math.abs(k - l.k) < .2) { s += k; w++; y0 = Math.min(y0, py[i]); y1 = Math.max(y1, py[i]); } } l.k = s / w; l.n = w; l.y0 = y0; l.y1 = y1; }
    for (let i = L.length - 1; i > 0; i--) if (L[i].k - L[i - 1].k < .6) L.splice(L[i].n > L[i - 1].n ? i - 1 : i, 1); // two edges of one line
    // 3. our own lane: the nearest line on each side
    const li = L.filter(l => l.k < 0).length - 1, a = L[li], z = L[li + 1]; if (!a || !z) return { why: 'one side only', vx, vy, L };
    const w = z.k - a.k; if (w < 1.7 || w > 4.2) return { why: 'odd width', w, vx, vy, L };
    if (Math.min(-a.k, z.k) < w * .15) return { why: 'on a line', w, vx, vy, L };
    // yellow paint?
    const yellow = l => { let y = 0, t = 0; for (let i = 0; i < n; i++) { const d = py[i] - vy; if (d < 12 || Math.abs((px[i] - vx) / d - l.k) > .2) continue; let bs = 0;
      for (let q = -3; q <= 3; q++) { const j = (py[i] * W + Math.max(0, Math.min(W - 1, Math.round(px[i]) + q))) * 3, r = rgb[j], g = rgb[j + 1], b = rgb[j + 2]; if (r > 70) bs = Math.max(bs, (Math.min(r, g * 1.15) - b) / r); } t++; if (bs > .3) y++; } return t ? y / t : 0; };
    // is there road for us beyond this line?
    const beyond = (l, sg) => { let on = 0, t = 0; for (let y = Math.max(vy + 25, 130); y < 320; y += 3) { const d = y - vy; for (const f of [.35, .5, .65]) { const x = Math.round(vx + (l.k + sg * f * w) * d); if (x < 4 || x > W - 5) continue; t++; on += road[y * W + x]; } } return t < 12 ? null : on / t; };
    // 4. walk outward, one lane at a time
    const walk = (i, sg) => { let c = 0, cur = L[i]; for (;;) { const b = beyond(cur, sg), ye = sg < 0 ? yellow(cur) : 0; cur.b = b; cur.ye = ye;
        if (b != null && b < .2) return { c, edge: true, ye }; if (sg < 0 && ye > .6 && (b == null || b < .5)) return { c, edge: true, ye };
        if (b == null || c > 5) return { c, edge: false, ye };
        const nx = L.find(q => Math.abs((q.k - cur.k) * sg / w - 1) < .3); if (b < .6 || !nx) return { c: c + (b >= .6 ? 1 : 0), edge: false, ye }; c++; cur = nx; } };
    return { vx, vy, w, L, left: walk(li, -1), right: walk(li + 1, 1) };
  }
  // the lane (0 = leftmost of n in our direction), only when what is seen fits the map
  function lane(s, n) {
    if (!s || !s.left) return null; const l = s.left, r = s.right;
    if (l.edge && r.edge) return l.c + r.c + 1 === n ? { i: l.c, sure: 2 } : null;
    if (l.edge && l.c < n && l.c + r.c + 1 <= n) return { i: l.c, sure: 1 }; if (r.edge && r.c < n && l.c + r.c + 1 <= n) return { i: n - 1 - r.c, sure: 1 };
    return null;
  }
  root.laneSee = { see, lane };
})(typeof self !== 'undefined' ? self : globalThis);
