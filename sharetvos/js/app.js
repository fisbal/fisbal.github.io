import { cleanCode, cleanName, currentVideo, mayControl, newCode, positionAt } from './room.js';
import { enterRoom, options, store } from './net.js';
import { Screen } from './screen.js';
import { Files, isOwn } from './files.js';
import { Call } from './call.js';
import { readLink } from './links.js';
import { getLang, langs, setLang, t } from './i18n.js';

const COLORS = ['#e8b84b', '#5fb0e8', '#e87f6f', '#6fce9a', '#c493ee', '#f0a35e', '#6fd3d0', '#ee8fb8', '#b7cf62', '#9fa8f5'];
const EMOJI = '😂😍🥰😭😅🤣😊😎🥳🤩👏🙌💪🤦🤷👀🫶❤️🔥💯😱🤯😴🤔😮🫣🙈😬😤🤗🎉🎬🍿⭐💀👍👎😏🙃✨';
const emojis = [...new Intl.Segmenter().segment(EMOJI)].map((x) => x.segment);

const app = document.getElementById('app');
const $ = (id) => document.getElementById(id);

/** Small page builder: el('button.btn#id', { onclick }, 'text', child…). Text is always text, never markup. */
function el(what, props, ...kids) {
  const [head, ...cls] = what.split('.');
  const [tag, id] = head.split('#');
  const e = document.createElement(tag || 'div');
  if (id) e.id = id;
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k in e && !k.startsWith('aria')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return e;
}
const ICONS = {
  play: 'M7 4.5v15l13-7.5z', pause: 'M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z', next: 'M5 4.5v15l10-7.5zM16.5 4.5H19v15h-2.5z',
  full: 'M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z',
  sound: 'M4 9.2v5.6h3.6L13 19V5L7.6 9.2zM15.5 8.3a5 5 0 0 1 0 7.4M18 5.8a8.6 8.6 0 0 1 0 12.4', mute: 'M4 9.2v5.6h3.6L13 19V5L7.6 9.2zM16 9.5l5 5M21 9.5l-5 5',
  send: 'M12 4l7 7-1.6 1.6-4.3-4.3V20h-2.2V8.3l-4.3 4.3L5 11z', x: 'M6 6l12 12M18 6L6 18', remote: 'M8.5 2.5h7a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 20V4a1.5 1.5 0 0 1 1.5-1.5zM12 5.4a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4z',
  mic: 'M12 3.5a2.7 2.7 0 0 1 2.7 2.7v5a2.7 2.7 0 0 1-5.4 0v-5A2.7 2.7 0 0 1 12 3.5zM6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6', cam: 'M3.5 7h11v10h-11zM14.5 10.8l6-3.3v9l-6-3.3', photo: 'M4 5h16v14H4zM4 16l4.6-4.6 4 4 2.8-2.6L20 17M15.6 8.4v.1',
  message: 'M4 5h16v11H9.5L5 19.5V16H4z',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', ICONS[name]);
  if (['x', 'mute', 'sound', 'mic', 'cam', 'photo'].includes(name)) s.classList.add('stroke');
  if (name === 'remote') p.setAttribute('fill-rule', 'evenodd');
  s.append(p);
  return s;
}
const clock = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
};
function toast(text) {
  const box = $('toasts');
  if ([...box.children].some((c) => c.textContent === text)) return;
  const e = el('div.toast', null, text);
  box.append(e);
  setTimeout(() => e.remove(), 4000);
}
async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    prompt('', text);
  }
}
const face = (p) => el('span.face', { style: `--c:${COLORS[p.color % COLORS.length]}` }, [...p.name][0]?.toUpperCase() ?? '?');

/* ------------------------------------------------------------------ home */

const brand = (small) => el('div.brand' + (small ? '.small' : ''), null, el('img', { src: 'icon-192.png', alt: '' }), el('span', null, 'ShareTV', el('b', null, 'OS')));
const langSwitch = (redraw) =>
  el('div.lang', { role: 'group' }, langs.map((l) => el('button', { type: 'button', className: l === getLang() ? 'on' : '', 'aria-pressed': String(l === getLang()), onclick: () => (setLang(l), store.set('lang', l), redraw()) }, l.toUpperCase())));

function home(err) {
  document.title = 'ShareTVOS';
  document.body.className = 'at-home';
  const invited = cleanCode(new URLSearchParams(location.search).get('r'));
  const last = store.get('last');
  const go = (code, create) => {
    const name = cleanName($('name').value);
    if (!name) return fail('err.name', 'name');
    if (code.length !== 6) return fail('err.code', 'code');
    store.set('name', name);
    enter(code, name, create);
  };
  const fail = (key, field) => {
    $('homeErr').textContent = t(key);
    $(field)?.focus();
  };
  const code = el('input#code.input.code', { placeholder: 'ABC234', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, value: invited, enterKeyHint: 'go', 'aria-describedby': 'codeHint' });
  // People paste the whole invitation: find the code in it.
  code.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text') ?? '';
    const found = text.match(/[?&]r=([A-Za-z0-9]{6})\b/)?.[1] ?? text.match(/:\s*([A-Z0-9]{6})\b/)?.[1];
    if (!found) return;
    e.preventDefault();
    code.value = cleanCode(found);
  });
  code.addEventListener('input', () => (code.value = cleanCode(code.value)));

  const again = last && last !== invited && store.get('room.' + last);
  app.replaceChildren(
    el('main.home', null,
      el('header', null, brand(), langSwitch(() => { const n = $('name').value; const c = code.value; home(); $('name').value = n; $('code').value = c; })),
      el('p.tagline', null, t('tagline')),
      el('form.panel', { onsubmit: (e) => { e.preventDefault(); go(cleanCode(code.value), false); } },
        el('label', { htmlFor: 'name' }, t('name')),
        el('input#name.input', { placeholder: t('namePh'), maxLength: 18, value: store.get('name') ?? '', autocomplete: 'nickname' }),
        again && el('button#again.btn.wide', { type: 'button', onclick: () => go(last, false) }, t('back', last)),
        !invited && el('button#create.btn.gold.wide', { type: 'button', onclick: () => go(newCode(), true) }, t('create')),
        !invited && el('div.or', null, t('or')),
        el('label', { htmlFor: 'code' }, t('code')),
        code,
        el('p#codeHint.hint', null, t('codeHint')),
        el('button#join.btn.wide' + (invited ? '.gold' : ''), { type: 'submit' }, invited ? t('codeTell', invited) : t('join')),
        invited && el('button#create.link', { type: 'button', onclick: () => go(newCode(), true) }, t('create')),
        el('p#homeErr.err', { role: 'alert' }, err ? t(err) : ''),
      ),
    ),
  );
}

/* ------------------------------------------------------------------ room */

function enter(code, name, create) {
  let s = null;
  let me = null;
  let tab = 'people';
  let dmWith = null;
  let drag = null;
  let link = 'connecting';
  let asking = null;
  let picker = false;
  let left = false;
  let prog = null; // how much of the film each person has
  const dms = new Map(); // personId -> { list, unread }

  history.replaceState(null, '', '?r=' + code);
  store.set('last', code);
  sessionStorage.setItem('stv.in', code);
  document.title = code + ' · ShareTVOS';
  document.body.className = 'at-room';

  const net = enterRoom({ code, name, create }, {
    state(next, id) {
      s = next;
      me = id;
      files.update(s, me);
      call.update(s, me);
      screen.set(s);
      draw();
    },
    status(x) {
      link = x;
      draw();
    },
    error: (k) => toast(t(k)),
    dm(m) {
      const who = m.from === me ? m.to : m.from;
      const d = dms.get(who) ?? { list: [], unread: 0 };
      d.list.push(m);
      if (dmWith !== who) d.unread++;
      dms.set(who, d);
      if (d.unread && m.from !== me) toast(`${s.people.find((p) => p.id === who)?.name ?? '?'} : ${m.text.slice(0, 60)}`);
      draw();
    },
    prog(m) {
      prog = m;
      draw();
    },
    rtc: (m) => call.signal(m.from, m.data),
    ask(m) {
      asking = m;
      draw();
    },
    closed(key) {
      left = true;
      screen.close();
      files.close();
      call.close();
      cinema(false);
      clearInterval(timer);
      lock?.release?.();
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('fullscreenchange', outOfFull);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('blur', lost);
      sessionStorage.removeItem('stv.in');
      history.replaceState(null, '', location.pathname);
      home(key);
    },
  });
  const send = (m) => net.send(m);
  const files = new Files(options(false), { send: (m) => link === 'open' && send(m), change: () => draw() });
  const call = new Call(options(false).config.iceServers, { send: (m) => link === 'open' && send(m), change: () => draw(), error: (k) => toast(t(k)) });
  const jump = (by) => s.dur && send({ t: 'seek', pos: Math.max(0, positionAt(s, net.clock.room()) + by) });
  const skip = (by) => el(`button#skip${by}.icon.skip`, { type: 'button', onclick: () => jump(by), title: t(by < 0 ? 'backBy' : 'forthBy', String(Math.abs(by))), 'aria-label': t(by < 0 ? 'backBy' : 'forthBy', String(Math.abs(by))) }, (by < 0 ? '−' : '+') + Math.abs(by));

  /* --- the fixed parts: the video must never be rebuilt */
  const button = (id, ic, key, onclick, cls = '') => el(`button#${id}.icon${cls}`, { type: 'button', onclick, title: t(key), 'aria-label': t(key) }, icon(ic));
  const box = el('div#player');
  const cover = el('div#cover', null);
  const tap = el('button#tap', { type: 'button', hidden: true, onclick: () => screen.allow() });
  const bar = el('input#seek', { type: 'range', min: 0, max: 1000, value: 0, step: 1, 'aria-label': t('position') });
  const vol = el('input#vol', { type: 'range', min: 0, max: 100, value: store.get('vol') ?? 100, 'aria-label': t('volume') });
  const stage = el('div#stage', null,
    el('div#frame', null, box, cover),
    tap,
    el('div#cams', { hidden: true }),
    el('div#controls', null,
      el('div.seekRow', null, el('span#now.time', null, '0:00'), bar, el('span#dur.time', null, '0:00')),
      button('mic', 'mic', 'micOn', () => call.toggle('mic')), button('cam', 'cam', 'camOn', () => call.toggle('cam')),
      el('span.grow'), skip(-30), skip(-10),
      button('play', 'play', 'play', () => send({ t: s.playing ? 'pause' : 'play' }), '.gold'),
      skip(10), skip(30),
      button('next', 'next', 'next', () => send({ t: 'next', key: s.cur })),
      el('span.grow'),
      button('mute', 'sound', 'mute', () => { if (screen.forced) return screen.allow(); screen.mute(!screen.muted); draw(); }), vol,
      button('fullscreen', 'full', 'full', () => cinema(!stage.classList.contains('full'))),
    ),
    el('button#handle', { type: 'button', 'aria-label': t('showControls'), onclick: () => wakeControls() }),
  );
  /* --- full screen. Some places (the Android app, iPhone) do not let a page take the whole screen: then the video fills
     the app's window, and turns on its side while the phone is held upright. */
  let idle = 0;
  function wakeControls() {
    stage.classList.remove('quiet');
    clearTimeout(idle);
    if (stage.classList.contains('full')) idle = setTimeout(() => stage.classList.add('quiet'), 4000);
  }
  async function cinema(on) {
    if (on === stage.classList.contains('full')) return;
    stage.classList.toggle('full', on);
    wakeControls();
    draw();
    try {
      if (!on) {
        screenTurn('unlock');
        if (document.fullscreenElement) await document.exitFullscreen();
      } else {
        await stage.requestFullscreen();
        if (!stage.classList.contains('full')) return void document.exitFullscreen();
        await window.screen.orientation?.lock?.('landscape');
      }
    } catch {
      /* the page's own full screen is enough */
    }
  }
  const screenTurn = (f) => {
    try {
      window.screen.orientation?.[f]?.();
    } catch {
      /* not on this device */
    }
  };
  const outOfFull = () => !document.fullscreenElement && cinema(false);
  const escape = (e) => e.key === 'Escape' && cinema(false);
  // A tap on YouTube's own player never reaches this page, but the page notices that it lost the focus.
  const lost = () => setTimeout(() => {
    if (document.activeElement?.tagName !== 'IFRAME') return;
    wakeControls();
    document.activeElement.blur();
  }, 0);
  document.addEventListener('fullscreenchange', outOfFull);
  document.addEventListener('keydown', escape);
  window.addEventListener('blur', lost);
  for (const x of ['pointermove', 'pointerdown', 'keydown']) stage.addEventListener(x, () => wakeControls());
  const codeBox = el('button#roomCode', { type: 'button', title: t('copy'), onclick: () => copy(code, t('copied')) }, el('span', null, t('room')), el('b', null, code));
  const invite = async () => {
    const url = location.origin + location.pathname + '?r=' + code;
    const text = t('shareText', code);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) navigator.share({ title: 'ShareTVOS', text, url }).catch((e) => e.name !== 'AbortError' && copy(text + '\n' + url, t('linkCopied')));
    else copy(text + '\n' + url, t('linkCopied'));
  };
  const tabs = el('div#tabs', { role: 'tablist' });
  const body = el('div#body');
  const say = el('form#say', { onsubmit: (e) => { e.preventDefault(); talk(); } });
  app.replaceChildren(
    el('div.room', null,
      el('header', null, brand(true), codeBox, el('span#sync', { role: 'status' }), el('span.grow'),
        el('button#invite.btn', { type: 'button', onclick: invite }, t('share')),
        el('button#add.btn', { type: 'button', onclick: () => addVideo() }, t('add')),
        el('button#photos.btn', { type: 'button', onclick: () => addVideo(true) }, icon('photo'), t('photos')),
        el('button#leave.btn', { type: 'button', onclick: () => net.leave() }, t('leave'))),
      el('div#net', { role: 'status', hidden: true }),
      stage,
      el('aside', null, tabs, el('div#ask', { hidden: true }), body, say),
    ),
  );

    const screen = new Screen(box, net.clock, files, {
    meta: send,
    net: send,
    over: (key) => send({ t: 'over', key }),
    sound(mode) {
      tap.hidden = mode === 'on';
      tap.textContent = t(mode === 'start' ? 'tapStart' : 'tapSound');
      drawSound();
    },
    sync(info) {
      const e = $('sync');
      if (!e || !s) return;
      const off = info?.err;
      const good = info?.playing && info.moving && off !== null && Math.abs(off) < 0.15;
      e.className = good ? 'good' : '';
      e.dataset.err = off ?? '';
      e.textContent = !s.cur || s.gate || currentVideo(s)?.kind === 'photo' ? '' : s.live ? t('live') : !s.playing ? t('paused') : good ? t('sync') : t('syncing');
    },
    error: (k) => toast(t(k)),
  });
  window.stv = { files, screen, call }; // for tests/live.mjs
  screen.vol = Number(vol.value);
  vol.addEventListener('input', () => {
    store.set('vol', Number(vol.value));
    screen.volume(Number(vol.value));
    if (screen.muted) screen.mute(false);
    drawSound();
  });
  bar.addEventListener('input', () => (drag = Number(bar.value) / 1000));
  bar.addEventListener('change', () => {
    if (s.dur) send({ t: 'seek', pos: (Number(bar.value) / 1000) * s.dur });
    setTimeout(() => (drag = null), 300);
  });

  let lock = null;
  const wake = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      lock = await navigator.wakeLock?.request('screen');
    } catch {
      /* low battery */
    }
  };
  wake();
  document.addEventListener('visibilitychange', wake);

  const timer = setInterval(() => {
    if (!s) return;
    const pos = drag !== null ? drag * s.dur : positionAt(s, net.clock.room());
    $('now').textContent = clock(pos);
    $('dur').textContent = s.live ? t('live') : clock(s.dur);
    if (drag === null) bar.value = s.dur ? (pos / s.dur) * 1000 : 0;
    bar.style.setProperty('--p', (s.dur ? (pos / s.dur) * 100 : 0) + '%');
  }, 250);

  /* --- the parts that change */
  function drawSound() {
    const off = screen.muted || screen.forced;
    $('mute').replaceChildren(icon(off ? 'mute' : 'sound'));
    const label = t(off ? 'unmute' : 'mute');
    $('mute').title = label;
    $('mute').setAttribute('aria-label', label);
  }

  function addVideo(device = false) {
    const input = el('input#link.input', { placeholder: t('addPh'), autocomplete: 'off', inputMode: 'url', 'aria-label': t('addPh') });
    const err = el('p.err', { role: 'alert' });
    const pick = el('input#pick', { type: 'file', multiple: true, accept: 'video/*,image/*', hidden: true, onchange: async () => {
      const chosen = [...pick.files];
      err.textContent = '';
      go.disabled = own.disabled = true;
      let n = 0;
      for (const f of chosen) {
        try {
          send({ ...(await files.offer(f)), quiet: n++ > 0 });
        } catch (e) {
          n = -1000;
          err.textContent = f.name + ' : ' + t(e.message);
        }
      }
      go.disabled = own.disabled = false;
      pick.value = '';
      if (n > 0) d.close();
    } });
    const own = el('button#own.btn.wide', { type: 'button', onclick: () => pick.click() }, t('own'));
    const go = el('button#addGo.btn.gold', { type: 'submit' }, t('add'));
    const d = el('dialog', { onclose: () => d.remove() },
      el('form', { onsubmit: async (e) => {
        e.preventDefault();
        const v = readLink(input.value);
        if (!v) return void (err.textContent = t('err.link'));
        d.close();
        if (v.kind === 'yt') v.title = await titleOf(v.src);
        send({ t: 'add', ...v });
      } },
      el('h2', null, t('addTitle')), input, el('p.hint', null, t('addHint')), el('div.or', null, t('or')), own, pick, el('p.hint', null, t('ownHint')), err,
      el('div.row', null, el('button.btn', { type: 'button', onclick: () => d.close() }, t('cancel')), go)));
    document.body.append(d);
    d.showModal();
    if (device) pick.click();
    else input.focus();
  }

  function talk() {
    const input = $('text');
    const text = input?.value.trim();
    if (!text) return;
    if (link !== 'open') return toast(t('err.offline'));
    send(dmWith ? { t: 'dm', to: dmWith, text } : { t: 'chat', text });
    input.value = '';
    input.focus();
  }

  const unreadDm = () => [...dms.values()].reduce((n, d) => n + d.unread, 0);

  function draw() {
    if (left) return; // news that was still on its way when we left
    const net_ = $('net');
    net_.hidden = link === 'open';
    net_.textContent = link === 'open' ? '' : t(link === 'connecting' ? 'connecting' : 'reconnecting');
    if (!s) return;
    const can = mayControl(s, me);
    const v = currentVideo(s);
    const f = isOwn(v) ? files.f.get(v.src) : null;
    const coming = v?.kind === 'photo' ? f && f.got < f.size : s.gate;
    cover.hidden = !!v && !coming;
    if (coming) {
      const pct = (p) => (prog?.key === s.cur ? prog.list[p.id] ?? 0 : 0);
      cover.replaceChildren(el('div', null, el('h2', null, t(v.kind === 'photo' ? 'photoComes' : 'filmComes')), v.kind === 'own' && el('p', null, t('filmText')),
        v.kind === 'own' && el('ul.load', null, s.people.filter((p) => p.on).map((p) => el('li', null, el('span', null, p.name), el('progress', { max: 100, value: pct(p), 'aria-label': p.name }), el('b', null, pct(p) + ' %'))))));
    } else if (!v) cover.replaceChildren(el('div', null, el('h2', null, t('emptyTitle')), el('p', null, t('emptyText')), el('div.row.mid', null, el('button#firstAdd.btn.gold', { type: 'button', onclick: () => addVideo() }, t('add')), el('button#firstPhotos.btn', { type: 'button', onclick: () => addVideo(true) }, icon('photo'), t('photos')))));
    const on = s.playing;
    $('play').replaceChildren(icon(on ? 'pause' : 'play'));
    $('play').title = t(on ? 'pause' : 'play');
    $('play').setAttribute('aria-label', $('play').title);
    $('play').disabled = !v || !can || v.kind === 'photo';
    $('next').disabled = !can || s.list.at(-1)?.key === s.cur || !v;
    bar.disabled = !can || !s.dur || s.live;
    for (const b of stage.querySelectorAll('.skip')) b.disabled = bar.disabled;
    for (const [id, key, on] of [['mic', call.mic ? 'micOff' : 'micOn', call.mic], ['cam', call.cam ? 'camOff' : 'camOn', call.cam], ['fullscreen', stage.classList.contains('full') ? 'unfull' : 'full', false]]) {
      $(id).classList.toggle('live', !!on);
      $(id).title = t(key);
      $(id).setAttribute('aria-label', t(key));
    }
    drawCams();

    if (dmWith && dms.has(dmWith)) dms.get(dmWith).unread = 0;
    const heard = new Set((tab === 'chat' ? s.chat : s.chat.filter((c) => seenChat.has(c.id) || c.from === me || c.k)).map((c) => c.id));
    for (const id of heard) seenChat.add(id);
    const newChat = s.chat.filter((c) => !seenChat.has(c.id)).length;
    const here = s.people.filter((p) => p.on);
    const tabBtn = (id, n, hot) => el(`button#tab-${id}`, { type: 'button', role: 'tab', 'aria-selected': String(tab === id), onclick: () => { tab = id; dmWith = null; picker = false; sayFor = ''; draw(); } }, t(id), n ? el('span.n' + (hot ? '.hot' : ''), null, n) : null);
    tabs.replaceChildren(tabBtn('people', unreadDm() || here.length, unreadDm()), tabBtn('playlist', s.list.length), tabBtn('chat', newChat, true));

    const a = $('ask');
    a.hidden = !asking || s.crown !== me;
    if (!a.hidden) a.replaceChildren(el('span', null, t('askGot', asking.name)), el('button#giveIt.btn.gold', { type: 'button', onclick: () => { send({ t: 'give', to: asking.from }); asking = null; draw(); } }, t('give')), el('button.btn', { type: 'button', onclick: () => { asking = null; draw(); } }, t('notNow')));

    const down = body.scrollHeight - body.scrollTop - body.clientHeight < 60;
    if (dmWith) drawDm();
    else if (tab === 'people') drawPeople(here);
    else if (tab === 'playlist') drawList(can);
    else drawChat();
    if ((tab === 'chat' || dmWith) && down) body.scrollTop = body.scrollHeight;
    drawSay();
  }
  const seenChat = new Set();

  function drawCams() {
    const cams = $('cams');
    const on = s.people.filter((p) => p.on && p.cam && call.view(p.id));
    cams.hidden = !on.length;
    const now = on.map((p) => call.view(p.id));
    // Moving a picture on the page would make it blink: only touch the row when it changes.
    if (now.length === cams.children.length && now.every((v, i) => cams.children[i].firstChild === v)) return;
    cams.replaceChildren(...on.map((p, i) => el('figure', { 'data-id': p.id }, now[i], el('figcaption', null, p.name))));
    for (const v of now) v.play().catch(() => {});
  }

  function drawPeople(here) {
    const crownOn = here.some((p) => p.id === s.crown);
    const rows = [...here, ...s.people.filter((p) => !p.on)].map((p) =>
      el('li' + (p.on ? '' : '.away'), { 'data-person': p.name, 'data-id': p.id },
        face(p),
        el('div.who', null, el('b', null, p.name), p.id === me && el('i', null, ` (${t('you')})`), el('small', null, !p.on ? t('away') : [p.id === s.crown && t('remote'), p.weak && t('weak'), p.mic && t('micIsOn'), (p.mic || p.cam) && call.links.get(p.id)?.state === 'blocked' && t('noLink'), currentVideo(s)?.kind === 'own' && prog?.key === s.cur && prog.list[p.id] < 100 && prog.list[p.id] + ' %'].filter(Boolean).join(' · '))),
        p.on && s.crown === me && p.id !== me && el('button.icon', { type: 'button', title: t('giveTo', p.name), 'aria-label': t('giveTo', p.name), onclick: () => send({ t: 'give', to: p.id }) }, icon('remote')),
        p.on && p.id === s.crown && el('span.crown', { title: t('remote') }, icon('remote')),
        p.on && p.id !== me && el('button.icon.msg', { type: 'button', title: t('message', p.name), 'aria-label': t('message', p.name), onclick: () => { dmWith = p.id; draw(); $('text')?.focus(); } }, icon('message'), dms.get(p.id)?.unread ? el('span.n.hot', null, dms.get(p.id).unread) : null)));
    const boss = s.people.find((p) => p.id === s.crown);
    const option = (id, key, on) => el('label.check', null, el(`input#${id}`, { type: 'checkbox', checked: on, disabled: s.crown !== me, onchange: (e) => send({ t: id, on: e.target.checked }) }), t(key));
    body.replaceChildren(
      el('ul.people', null, rows),
      s.crown !== me && el('button#askRemote.btn.wide', { type: 'button', onclick: () => { send({ t: 'ask' }); if (crownOn) toast(t('askSent', boss.name)); } }, t(crownOn ? 'askRemote' : 'takeRemote')) || '',
      option('free', 'free', s.free));
  }

  function drawList(can) {
    body.replaceChildren(
      s.list.length ? el('ol.list', null, s.list.map((v) =>
        el('li' + (v.key === s.cur ? '.on' : ''), null,
          el('button.pick', { type: 'button', disabled: !can, onclick: () => send({ t: 'pick', key: v.key }) }, el('b', null, (v.kind === 'photo' ? '🖼 ' : '') + (v.title || t('video'))), el('small', null, t('by', v.by))),
          can && el('button.icon', { type: 'button', title: t('drop'), 'aria-label': t('drop'), onclick: () => send({ t: 'drop', key: v.key }) }, icon('x'))))) : el('p.empty', null, t('listEmpty')),
      el('button.btn.wide', { type: 'button', onclick: () => addVideo() }, t('add')),
      el('button.btn.wide.gap', { type: 'button', onclick: () => addVideo(true) }, icon('photo'), t('photos')));
  }

  function drawChat() {
    body.replaceChildren(...(s.chat.length ? s.chat.map((c) =>
      c.k ? el('p.sys', null, t('sys.' + c.k, { n: c.name, x: c.x || t('aVideo') }))
        : el('p.line' + (c.from === me ? '.mine' : ''), { style: `--c:${COLORS[c.color % COLORS.length]}` }, el('b', null, c.name), ' ', c.text)) : [el('p.empty', null, t('chatEmpty'))]));
  }

  function drawDm() {
    const p = s.people.find((x) => x.id === dmWith);
    const name = p?.name ?? '?';
    const list = dms.get(dmWith)?.list ?? [];
    body.replaceChildren(
      el('div.dmHead', null, el('button.link', { type: 'button', onclick: () => { dmWith = null; draw(); } }, '← ' + t('backTo')), el('b', null, name), el('span.tag', null, t('private'))),
      ...(list.length ? list.map((m) => el('p.line' + (m.from === me ? '.mine' : ''), { style: `--c:${COLORS[(s.people.find((x) => x.id === m.from)?.color ?? 0) % COLORS.length]}` }, el('b', null, m.from === me ? t('you') : name), ' ', m.text)) : [el('p.empty', null, t('dmEmpty', name))]));
  }

  // The writing line is only rebuilt when it changes place, so that nobody loses what they are typing.
  let sayFor = '';
  function drawSay() {
    const want = dmWith ?? (tab === 'chat' ? 'all' : '');
    say.hidden = !want;
    if (want === sayFor) return;
    sayFor = want;
    picker = false;
    if (!want) return say.replaceChildren();
    const input = el('input#text.input', { maxLength: 300, autocomplete: 'off', enterKeyHint: 'send', placeholder: dmWith ? t('message', s.people.find((x) => x.id === dmWith)?.name ?? '') : t('chatPh') });
    input.setAttribute('aria-label', input.placeholder);
    const grid = el('div.emojis', { hidden: true }, emojis.map((e) => el('button', { type: 'button', onclick: () => { input.setRangeText(e, input.selectionStart, input.selectionEnd, 'end'); input.focus(); } }, e)));
    say.replaceChildren(grid, el('button#emoji.icon', { type: 'button', title: t('emoji'), 'aria-label': t('emoji'), onclick: () => (grid.hidden = picker, picker = !picker) }, '😊'), input, el('button#send.icon.gold', { type: 'submit', title: t('send'), 'aria-label': t('send') }, icon('send')));
  }

  drawSound();
  draw();
}

/** The title, so that the playlist says more than "YouTube video". Without it the player gives it later. */
async function titleOf(id) {
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id), { signal: AbortSignal.timeout(2500) });
    return (await r.json()).title ?? '';
  } catch {
    return '';
  }
}

setLang(store.get('lang') ?? (navigator.language?.startsWith('fr') ? 'fr' : 'en'));
const back = sessionStorage.getItem('stv.in');
const myName = store.get('name');
// A reload in the middle of a video goes straight back into the room.
if (back && myName && back === cleanCode(new URLSearchParams(location.search).get('r'))) enter(back, myName, false);
else home();
