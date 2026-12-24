// Everything that is drawn into the video and the cover. drawFrame is a pure function of time,
// so the live preview and the exported file always match.
const Picture = (() => {
  const T = Math.PI * 2, noise = (() => { const a = new Float32Array(512); let s = 7; for (let i = 0; i < 512; i++) { s = (s * 16807) % 2147483647; a[i] = s / 2147483647; } return i => a[((i % 512) + 512) % 512]; })();
  const smooth = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return noise(i) * (1 - u) + noise(i + 1) * u; };
  const LOOKS = { dawn: 'Dawn clouds', sea: 'Golden sea', night: 'Night sky', rays: 'Light breaking through' }, SCENES = Object.entries(LOOKS);
  const grad = (c, x0, y0, x1, y1, st) => { const g = c.createLinearGradient(x0, y0, x1, y1); st.forEach(([o, k]) => g.addColorStop(o, k)); return g; };
  const glow = (c, x, y, r, col, a) => { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(.4, `rgba(${col},${a * .35})`); g.addColorStop(1, `rgba(${col},0)`); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); };
  // Skies are computed on the graphics card: cloud noise lit from the sun's side, moving with time.
  const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const FS = `precision highp float;uniform vec2 r;uniform float t;uniform int s;
  float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
  float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  float F(vec2 p){float a=.5,v=0.;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<7;i++){v+=a*n(p);p=m*p+3.1;a*=.5;}return v;}
  float cl(vec2 p){vec2 w=vec2(F(p+t*.012),F(p+5.2-t*.009));return F(p+1.5*w+vec2(t*.018,0.));}
  vec3 clouds(vec3 sky,vec2 q,vec2 sun,vec3 lit,vec3 shade,float cover){
    float d=cl(q),e=cl(q+normalize(sun-q+1e-3)*.11),a=smoothstep(cover,cover+.3,d);
    float l=clamp((d-e)*3.4+.42,0.,1.),nr=exp(-1.5*length(q-sun));
    vec3 c=mix(shade,lit,l*(.45+.75*nr));c+=lit*pow(1.-a,3.)*nr*.7;return mix(sky,c,a*.94);}
  void main(){vec2 u=gl_FragCoord.xy/r,q=(gl_FragCoord.xy-.5*r)/min(r.x,r.y)*2.;vec3 c;
  if(s==0){vec2 sun=vec2(.35,-.42);float d=length(q-sun);
    c=mix(vec3(.96,.62,.34),vec3(.16,.24,.42),smoothstep(-.9,1.1,q.y));c+=vec3(1.,.72,.36)*exp(-2.2*d)*.8;
    c=clouds(c,q*vec2(.8,1.25)+vec2(0.,.1),sun*vec2(.8,1.25),vec3(1.,.84,.6),vec3(.27,.2,.27),.42);
    c+=vec3(1.,.6,.24)*exp(-4.5*d)*.55;c=mix(c,vec3(1.35,1.12,.8),smoothstep(.12,.03,d)*.8);}
  else if(s==1){float hz=-.12;vec2 sun=vec2(0.,hz+.15);float d=length((q-sun)*vec2(1.,1.1));
    vec3 sky=mix(vec3(1.,.66,.32),vec3(.2,.2,.34),smoothstep(hz,1.15,q.y))+vec3(1.,.75,.4)*exp(-3.*d)*.75;
    sky=clouds(sky,vec2(q.x*.6,q.y*2.1),vec2(sun.x*.6,sun.y*2.1),vec3(1.,.77,.47),vec3(.32,.2,.24),.5);sky+=vec3(1.,.93,.75)*smoothstep(.105,.085,d);
    if(q.y>hz)c=sky;else{float z=1./(hz-q.y+.02);vec2 w=vec2(q.x*z*.9,z*2.2);
      float a=F(w*vec2(1.,2.)+vec2(0.,t*.35)),b=F(w*vec2(2.7,6.)-vec2(t*.2,-t*.5));float k=(a-.5)+.6*(b-.5);
      float dep=hz-q.y;c=mix(vec3(.72,.42,.24),vec3(.045,.07,.12),smoothstep(0.,.75,dep));
      float path=exp(-pow(abs(q.x-sun.x+k*.25)/(.09+dep*.38),2.));c+=vec3(1.,.72,.36)*path*(.28+1.7*smoothstep(.02,.3,k));c+=vec3(.5,.34,.24)*smoothstep(.08,.32,k)*.35;}}
  else if(s==2){c=mix(vec3(.10,.12,.2),vec3(.012,.018,.05),smoothstep(-.9,.9,q.y));
    float band=exp(-pow((q.y-.35*q.x-.15)*1.9,2.)),m=F(q*2.4+4.);c+=vec3(.33,.27,.36)*band*pow(m,1.6)*1.1+vec3(.5,.36,.24)*band*band*pow(F(q*3.7+9.),3.);
    for(int i=0;i<3;i++){float k=60.+float(i)*55.;vec2 g=q*k,id=floor(g);float z=h(id+float(i)*17.);if(z>.955-band*.03){vec2 o=fract(g)-.5-(vec2(h(id+3.),h(id+8.))-.5)*.5;
      c+=mix(vec3(.75,.85,1.),vec3(1.,.86,.68),h(id+2.))*exp(-dot(o,o)*32.)*(z-.94)*18.*(.75+.25*sin(t*1.3+z*900.));}}
    float ridge=-.62+.2*F(vec2(q.x*1.3+2.,1.))+.05*F(vec2(q.x*7.,4.));c+=vec3(.55,.33,.16)*exp(-7.*max(0.,q.y-ridge))*.45;
    c=mix(c,vec3(.012,.013,.022),smoothstep(.006,-.006,q.y-ridge));}
  else{vec2 sun=vec2(-.1,1.15);vec2 v=q-sun;float an=atan(v.x,-v.y);
    c=mix(vec3(.09,.075,.075),vec3(.32,.24,.19),smoothstep(-1.,1.,q.y));c=clouds(c,q*vec2(.7,1.2)+3.,sun*vec2(.7,1.2)+3.,vec3(1.,.8,.5),vec3(.1,.085,.09),.36);
    float ray=F(vec2(an*4.,t*.05))*.65+F(vec2(an*9.+3.,t*.07))*.35;ray=smoothstep(.42,.74,ray)*exp(-.75*length(v))*smoothstep(1.15,.2,abs(an));
    c+=vec3(1.,.78,.45)*ray*1.25+vec3(1.,.82,.55)*exp(-2.2*length(v))*.9;}
  c*=1.-.28*pow(length(u-.5)*1.25,2.5);c=c/(1.+.16*c);c+=(h(gl_FragCoord.xy+fract(t)*61.)-.5)*.018;gl_FragColor=vec4(c,1.);}`;
  function sky() {
    const cv = document.createElement('canvas'), gl = cv.getContext('webgl', { preserveDrawingBuffer: true, antialias: false }); if (!gl) return null;
    const pr = gl.createProgram();
    for (const [k, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const o = gl.createShader(k); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(o)); return null; } gl.attachShader(pr, o); }
    gl.linkProgram(pr); gl.useProgram(pr); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(pr, 'p'), 2, gl.FLOAT, false, 0, 0);
    const U = k => gl.getUniformLocation(pr, k), r = U('r'), t = U('t'), s = U('s');
    return (id, time, w, h) => { w = Math.round(w); h = Math.round(h); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } gl.viewport(0, 0, w, h); gl.uniform2f(r, w, h); gl.uniform1f(t, time + 20); gl.uniform1i(s, Math.max(0, SCENES.findIndex(x => x[0] === id))); gl.drawArrays(gl.TRIANGLES, 0, 3); return cv; };
  }
  let paint;
  function look(c, w, h, id, t, bass) {
    if (paint === undefined) paint = sky();
    const q = id === 'night' ? 1 : Math.min(1, Math.max(.6, 640 / Math.max(w, h))), s = paint && paint(LOOKS[id] ? id : 'dawn', t, w * q, h * q);
    if (s) c.drawImage(s, 0, 0, w, h); else { c.fillStyle = grad(c, 0, 0, 0, h, [[0, '#23334f'], [.6, '#c98657'], [1, '#3a241a']]); c.fillRect(0, 0, w, h); }
    if (bass > .02) { c.save(); c.globalCompositeOperation = 'lighter'; const [x, y] = { dawn: [.6, .68], sea: [.5, .5], night: [.5, .85], rays: [.45, 0] }[id] || [.5, .5]; glow(c, w * x, h * y, Math.max(w, h) * .45, '255,190,110', bass * .16); c.restore(); }
  }
  function cover(c, w, h, el, iw, ih, z, px, py) { const s = Math.max(w / iw, h / ih) * z, dw = iw * s, dh = ih * s; c.drawImage(el, (w - dw) * px, (h - dh) * py, dw, dh); }
  const TINT = { warm: 'sepia(.28) saturate(1.25) brightness(1.04)', cool: 'saturate(.8) hue-rotate(-12deg) brightness(.95)', mono: 'grayscale(1) contrast(1.14)', film: 'sepia(.5) contrast(1.08) saturate(.8)', vivid: 'saturate(1.5) contrast(1.08)' };
  function scene(c, w, h, sc, media, t, u, bass) {
    if (TINT[sc.fil]) { c.save(); c.filter = TINT[sc.fil]; } shot(c, w, h, sc, media, t, u, bass); if (TINT[sc.fil]) c.restore();
    if (sc.fil === 'cool') { c.fillStyle = 'rgba(20,60,120,.16)'; c.fillRect(0, 0, w, h); }
    if (sc.fil === 'film') { const f = Math.floor(t * 12), n = i => noise(f * 7 + i); c.fillStyle = `rgba(255,240,210,${.03 * n(1)})`; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(255,250,235,.35)'; for (let i = 0; i < 5; i++) c.fillRect(n(i + 2) * w, n(i + 9) * h, h * .002 * (1 + 2 * n(i + 20)), h * .002 * (1 + 2 * n(i + 25))); if (n(40) > .6) { c.fillStyle = 'rgba(255,250,235,.12)'; c.fillRect(n(41) * w, 0, Math.max(1, w * .0006), h); } const v = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .35, w / 2, h / 2, Math.hypot(w, h) * .55); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.55)'); c.fillStyle = v; c.fillRect(0, 0, w, h); }
  }
  // the next scene comes in over the last moments of this one; p runs from 0 to 1
  function change(c, w, h, n, p, kind, draw) { const e = p * p * (3 - 2 * p); c.save(); if (kind === 'dark' || kind === 'flash') { const k = kind === 'dark' ? '0,0,0' : '255,248,230'; if (p > .5) draw(); c.fillStyle = `rgba(${k},${1 - Math.abs(p - .5) * 2})`; c.fillRect(0, 0, w, h); } else if (kind === 'slide') { c.beginPath(); c.rect(w * (1 - e), 0, w, h); c.clip(); c.translate(w * (1 - e), 0); draw(); } else if (kind === 'zoom') { const z = 1.6 - .6 * e; c.globalAlpha = e; c.translate(w / 2, h / 2); c.scale(z, z); c.translate(-w / 2, -h / 2); draw(); } else { c.globalAlpha = p; draw(); } c.restore(); }
  function shot(c, w, h, sc, media, t, u, bass) {
    if (sc.media.startsWith('look:')) return look(c, w, h, sc.media.slice(5), t, bass);
    const m = media.get(sc.media); c.fillStyle = '#0b0c0e'; c.fillRect(0, 0, w, h); if (!m) return;
    const mv = sc.move ? 1 : 0, g = { in: [1, 0], out: [-1, 0], left: [0, 1], right: [0, -1] }[sc.mo], dir = sc.id.charCodeAt(sc.id.length - 1) % 4, z = 1 + mv * (g ? g[0] ? .02 + .16 * (g[0] > 0 ? u : 1 - u) : .12 : .04 + .1 * (dir % 2 ? 1 - u : u)), px = .5 + mv * (g ? g[1] : dir < 2 ? 1 : -1) * (u - .5) * (g ? .9 : .3);
    if (m.kind === 'video') { if (m.el.readyState >= 2) cover(c, w, h, m.el, m.el.videoWidth, m.el.videoHeight, 1, .5, .5); } else cover(c, w, h, m.el, m.el.width, m.el.height, z, px, .5);
  }
  function wrap(c, s, max) { const o = []; let l = ''; for (const w of s.split(/\s+/)) { const n = l ? l + ' ' + w : w; if (c.measureText(n).width > max && l) { o.push(l); l = w; } else l = n; } if (l) o.push(l); return o; }
  const text = (c, s, x, y, col) => { c.save(); c.shadowColor = 'rgba(0,0,0,.75)'; c.shadowBlur = c._m * .025; c.fillStyle = col || '#fff'; c.fillText(s, x, y); c.restore(); c.fillStyle = col || '#fff'; c.fillText(s, x, y); };
  const FONTS = { clean: ['700', 'Saira, "Segoe UI", sans-serif'], classic: ['400', 'Marcellus, Georgia, serif'], soft: ['600', 'Barlow, "Segoe UI", sans-serif'] };
  // o: {scenes:[{media,start,end,move,id}], media, lines:[{text,start,end}], title, artist, vis, cap, font, spec, introEnd}
  function drawFrame(c, w, h, t, o) {
    const m = Math.min(w, h); c._m = m; const F = Math.min(o.spec ? o.spec.frames - 1 : 0, Math.max(0, Math.round(t * 30))), B = o.spec ? i => o.spec.data[F * 40 + i] / 255 : () => 0, bass = (B(1) + B(2) + B(3) + B(4)) / 4;
    const sc = o.scenes, i = Math.max(0, sc.findIndex((s, k) => t < s.end || k === sc.length - 1)), s = sc[i], u = Math.min(1, Math.max(0, (t - s.start) / (s.end - s.start)));
    scene(c, w, h, s, o.media, t, u, bass * bass); const n = sc[i + 1], fd = Math.min(1, (s.end - s.start) / 3); if (n && n.tr !== 'cut' && s.end - t < fd && (n.media !== s.media || n.tr)) change(c, w, h, n, 1 - (s.end - t) / fd, n.tr, () => scene(c, w, h, n, o.media, t, 0, bass * bass));
    const tall = h > w; c.textAlign = 'center'; c.textBaseline = 'middle'; const [fw, ff] = FONTS[o.font] || FONTS.clean;
    c.fillStyle = grad(c, 0, h * .45, 0, h, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,.62)']]); c.fillRect(0, h * .45, w, h * .55);
    if (o.vis === 'bars' && o.spec) { const N = 40, W = w * (tall ? .84 : .6), g = W / N, by = h * (tall ? .87 : .93); for (let k = 0; k < N; k++) { const v = B(k), bh = Math.max(m * .004, v * v * m * .16), x = (w - W) / 2 + k * g; c.fillStyle = grad(c, 0, by - m * .16, 0, by, [[0, '#25d3e6'], [1, '#f0bb4b']]); c.beginPath(); c.roundRect(x + g * .16, by - bh, g * .68, bh, g * .3); c.fill(); } }
    if (o.vis === 'ring' && o.spec) { const cy = h * (tall ? .36 : .42), r0 = m * .25; c.lineCap = 'round'; c.lineWidth = m * .007; for (let k = 0; k < 80; k++) { const v = B(k < 40 ? k : 79 - k), a = T * (k / 80) + T / 4, r1 = r0 + m * .008 + v * v * m * .12; c.strokeStyle = k % 2 ? '#f0bb4b' : '#25d3e6'; c.beginPath(); c.moveTo(Math.cos(a) * r0 + w / 2, Math.sin(a) * r0 + cy); c.lineTo(Math.cos(a) * r1 + w / 2, Math.sin(a) * r1 + cy); c.stroke(); } }
    const te = Math.max(3.5, Math.min(o.introEnd || 6, 9)); if (t < te) { c.save(); c.globalAlpha = Math.min(1, t / .8 + (t === 0 ? .001 : 0), (te - t) / .8); const y = h * (tall ? .36 : .42); let fs = m * .115; c.font = `${fw} ${fs}px ${ff}`; let L = wrap(c, o.title, w * .84); if (L.length > 2) { fs *= .7; c.font = `${fw} ${fs}px ${ff}`; L = wrap(c, o.title, w * .84); } L.forEach((l, k) => text(c, l, w / 2, y + (k - (L.length - 1) / 2) * fs * 1.1)); c.font = `600 ${m * .042}px Barlow, sans-serif`; text(c, o.artist, w / 2, y + (L.length / 2) * fs * 1.1 + m * .045, '#f6cd72'); c.restore(); }
    for (const x of o.texts || []) if (t >= x.start && t < x.start + x.dur) { c.save(); c.globalAlpha = Math.max(0, Math.min(1, (t - x.start) / .35 + .001, (x.start + x.dur - t) / .35)); const fs = m * { s: .042, m: .062, l: .1 }[x.size]; c.font = `${fw} ${fs}px ${ff}`; const f = wrap(c, x.text, w * .84), y = h * { top: tall ? .13 : .12, mid: .5, low: tall ? .8 : .86 }[x.pos]; f.forEach((l, k) => text(c, l, w / 2, y + (k - (f.length - 1) / 2) * fs * 1.15)); c.restore(); }
    if (o.cap !== 'none') {
      const a = o.lines.findIndex(l => t >= l.start && t < l.end), base = m * (tall ? .078 : .07);
      if (o.cap === 'scroll') { let k = a >= 0 ? a : o.lines.findIndex(l => l.start > t); if (k >= 0 && t >= te - .4) for (let d = -1; d <= 2; d++) { const l = o.lines[k + d]; if (!l) continue; const on = d === 0 && a >= 0; c.font = `${fw} ${base * (on ? .95 : .66)}px ${ff}`; c.globalAlpha = on ? 1 : .5; const f = wrap(c, l.text, w * .86); f.forEach((x, q) => text(c, x, w / 2, h * (tall ? .56 : .58) + d * base * 1.55 + (q - (f.length - 1) / 2) * base * .9, on ? '#ffd87e' : '#fff')); c.globalAlpha = 1; } }
      else if (a >= 0) { const l = o.lines[a], q = Math.min(1, (t - l.start) / .28, (l.end - t) / .22); c.save(); c.globalAlpha = Math.max(0, q); const big = o.cap === 'big', fs = base * (big ? 1.25 : .82); c.font = `${fw} ${fs}px ${ff}`; const f = wrap(c, l.text, w * (tall ? .86 : .78)), y = h * (big ? .5 : tall ? .7 : .77) + (1 - q) * m * .012; f.forEach((x, k) => text(c, x, w / 2, y + (k - (f.length - 1) / 2) * fs * 1.15)); c.restore(); }
    }
  }
  function drawCover(c, S, o) { // square release cover
    c._m = S; if (o.coverMedia && o.media.get(o.coverMedia)) { const m = o.media.get(o.coverMedia); cover(c, S, S, m.el, m.el.width, m.el.height, 1, .5, .5); if (!o.coverText) return; } else scene(c, S, S, o.scenes[0], o.media, 20, .3, .4);
    c.fillStyle = grad(c, 0, S * .5, 0, S, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,.7)']]); c.fillRect(0, S * .5, S, S * .5); const [fw, ff] = FONTS[o.font] || FONTS.clean; c.textAlign = 'center'; c.textBaseline = 'middle'; let fs = S * .125; c.font = `${fw} ${fs}px ${ff}`; let L = wrap(c, o.title, S * .86); if (L.length > 2) { fs *= .7; c.font = `${fw} ${fs}px ${ff}`; L = wrap(c, o.title, S * .86); } const y0 = S * .87 - L.length * fs * 1.08; L.forEach((l, k) => text(c, l, S / 2, y0 + (k + .5) * fs * 1.08)); c.font = `600 ${S * .048}px Barlow, sans-serif`; text(c, o.artist, S / 2, S * .92, '#f6cd72');
  }
  return { LOOKS, drawFrame, drawCover, look };
})();
