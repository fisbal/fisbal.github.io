/* Kelali OS · say "Kelali" and the app opens (Android only, off until you turn it on).
   The listening is in the Android app (gps-os/android, WakeService.java, window.MBWake): on the phone itself, without internet, nothing kept.
   This file is the choice in the settings, the try-out, and what happens when the word has opened the app: the watch opens too.
   wake/kelali.bin = the word as our own small network knows it (made by factory/gps-wake). */
(() => {
const B = window.MBWake, S = window.gpsS; if (!B) return;
const L = (en, fr) => window.gpsL ? gpsL(en, fr) : en, lang = () => L('en', 'fr'), el = (t, c) => { const e = document.createElement(t); if (c) e.className = c; return e; };
const read = () => { try { return JSON.parse(B.state()); } catch { return {}; } };

/* ---------- the word has opened the app ---------- */
function opened() {
  if (document.hidden || !B.take()) return;
  window.gpsToast?.(L('I heard you', 'Je vous ai entendu'));
  // the apps on both watches open by themselves when a trip begins: the same call, but never over a real trip (wear.js holds that one)
  const W = window.MBWear; if (!W?.trip || S?.nav) return;
  try { W.trip('v' + Date.now().toString(36)); } catch { return; }
  setTimeout(() => { try { if (!S?.nav) W.trip(''); } catch {} }, 60000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(opened, 300); });
setTimeout(opened, 1500); // the app was closed: the word started it

/* ---------- the choice ---------- */
const at = document.getElementById('voiceBox'); if (!at) return;
const box = el('div'); box.id = 'wakeBox';
const h = el('h3'), p = el('p', 'muted'), r1 = el('label', 'row'), on = el('input'), t1 = el('span'), more = el('div'), f = el('label', 'field'), ft = el('span'), when = el('select'), note = el('p', 'muted small'),
  over = el('button', 'wide'), overNote = el('p', 'muted small'), teach = el('button', 'wide'), teachNote = el('p', 'muted small'), hide = el('button', 'ghost wide'), hideNote = el('p', 'muted small'), test = el('button', 'ghost wide'), ear = el('p');
on.type = 'checkbox'; on.id = 'optWake'; when.id = 'optWakeWhen'; hide.type = over.type = test.type = teach.type = 'button'; teach.id = 'btnWakeTeach'; hide.id = 'btnWakeHide'; over.id = 'btnWakeOver'; test.id = 'btnWakeTest'; ear.id = 'wakeEar'; ear.setAttribute('role', 'status');
for (const v of ['charge', 'always']) { const o = el('option'); o.value = v; when.append(o); }
r1.append(on, t1); f.append(ft, when); more.append(teach, teachNote, f, note, over, overNote, hide, hideNote, test, ear); box.append(h, p, r1, more); at.after(box);
let T = null;
function words(s) {
  h.textContent = L('Open by voice', 'Ouvrir à la voix');
  p.textContent = L('Say “Kelali” and the app opens, here and on your watch. Your phone listens by itself, without internet. No sound is kept or sent.', 'Dites « Kelali » et l’application s’ouvre, ici et sur votre montre. Le téléphone écoute seul, sans Internet. Aucun son n’est gardé ni envoyé.');
  t1.textContent = ' ' + L('Open when I say “Kelali”', 'Ouvrir quand je dis « Kelali »');
  const busy = T?.teach, knows = s.knows && !s.teaching;
  teach.className = knows ? 'ghost wide' : 'wide'; teach.textContent = busy ? L('Stop', 'Arrêter') : knows ? L('✓ Knows your voice. Teach it again', '✓ Connaît votre voix. Recommencer') : L('Teach it my voice', 'Lui apprendre ma voix');
  teachNote.textContent = knows ? L('It answers to your voice. If it misses you often, teach it again in the place where you use it.', 'Il répond à votre voix. S’il vous manque souvent, recommencez à l’endroit où vous l’utilisez.')
    : L('Do this first: you say “Kelali” 4 times, and it hears you much better. Only the pattern of the word stays on this phone, not the sound.', 'À faire d’abord : vous dites « Kelali » 4 fois, et il vous entend beaucoup mieux. Seule l’empreinte du mot reste sur ce téléphone, pas le son.');
  ft.textContent = L('Listen', 'Écouter'); when.options[0].textContent = L('On the charger', 'Sur le chargeur'); when.options[1].textContent = L('Always', 'Toujours');
  when.setAttribute('aria-label', ft.textContent);
  note.textContent = s.always ? L('Always uses more battery. It stops under 20%. Android shows its green microphone sign while it listens.', 'Toujours utilise plus de batterie. Cela s’arrête sous 20 %. Android affiche son signe vert du micro pendant l’écoute.')
    : L('Good for the car: it listens only while the phone is charging. Android shows its green microphone sign then.', 'Idéal en auto : l’écoute marche seulement quand le téléphone se recharge. Android affiche alors son signe vert du micro.');
  over.textContent = L('Let it open over other apps', 'Permettre d’ouvrir par-dessus les autres applis');
  overNote.textContent = L('Without this, you get a card to tap when you are using another app. On Android’s page, choose Kelali OS and turn it on. If Android says “Restricted setting”: open the phone’s settings, Apps, Kelali OS, the three dots at the top, “Allow restricted settings”, then try again.', 'Sans cela, vous aurez une carte à toucher quand vous utilisez une autre appli. Sur la page d’Android, choisissez Kelali OS et activez. Si Android dit « Paramètre restreint » : ouvrez les paramètres du téléphone, Applications, Kelali OS, les trois points en haut, « Autoriser les paramètres restreints », puis réessayez.');
  hide.textContent = L('Hide the message in my notifications', 'Masquer le message dans mes notifications');
  hideNote.textContent = L('Android’s page opens: turn off the switch for this message. It keeps listening for “Kelali”.', 'La page d’Android s’ouvre : désactivez l’interrupteur de ce message. L’écoute du mot « Kelali » continue.');
  test.textContent = T && !T.teach ? L('Stop', 'Arrêter') : L('Try it now', 'Essayer maintenant');
}
function show() {
  const s = read(), yes = !!s.on && !!s.mic; words(s);
  on.checked = yes; more.hidden = !yes; when.value = s.always ? 'always' : 'charge'; over.hidden = overNote.hidden = !!s.over; hide.hidden = hideNote.hidden = !B.hide || !!s.hidden;
  return s;
}
function stop(msg) { clearInterval(T?.i); T = null; B.test(0); if (msg != null) ear.textContent = msg; show(); }
on.addEventListener('change', () => { if (T) stop(''); B.set(on.checked, when.value === 'always', lang()); ear.textContent = ''; if (!on.checked) more.hidden = true; else setTimeout(show, 400); });
when.addEventListener('change', () => { B.set(true, when.value === 'always', lang()); show(); });
over.addEventListener('click', () => B.over());
hide.addEventListener('click', () => B.hide());
teach.addEventListener('click', () => {
  if (T) { const was = T.teach; stop(''); if (was) return; }
  teach.after(ear); ear.textContent = L('Opening the microphone…', 'Ouverture du micro…');
  const end = Date.now() + 45000; B.teach(45);
  T = { teach: true, i: setInterval(() => {
    const s = read(), n = s.learned || 0;
    if (!s.teaching && n >= 4) return stop(L('✓ Done, it knows your voice now.', '✓ C’est fait, il connaît votre voix.'));
    if (Date.now() > end) return stop(s.listening ? L('I did not hear it 4 times. Try again in a quiet place, a little louder.', 'Je ne l’ai pas entendu 4 fois. Réessayez dans un endroit calme, un peu plus fort.') : L('The microphone did not open. Another app may be using it.', 'Le micro ne s’est pas ouvert. Une autre appli l’utilise peut-être.'));
    ear.textContent = !s.listening ? L('Opening the microphone…', 'Ouverture du micro…') : L(`Say “Kelali”, then wait a second (${n} of 4)`, `Dites « Kelali », puis attendez une seconde (${n} sur 4)`);
  }, 200) };
  show();
});
test.addEventListener('click', () => {
  if (T) { const was = T.teach; stop(''); if (!was) return; }
  test.after(ear); ear.textContent = L('Opening the microphone…', 'Ouverture du micro…');
  const from = read().heard || 0, end = Date.now() + 20000; B.test(20);
  T = { i: setInterval(() => {
    const s = read();
    if ((s.heard || 0) > from) return stop(L('✓ I heard “Kelali”. It works.', '✓ J’ai entendu « Kelali ». Ça marche.'));
    if (Date.now() > end) return stop(s.listening ? L('I did not hear it. Say it a little louder, or closer to the phone.', 'Je ne l’ai pas entendu. Dites-le un peu plus fort, ou plus près du téléphone.') : L('The microphone did not open. Another app may be using it.', 'Le micro ne s’est pas ouvert. Une autre appli l’utilise peut-être.'));
    ear.textContent = s.listening ? L('Say “Kelali”…', 'Dites « Kelali »…') : L('Opening the microphone…', 'Ouverture du micro…');
  }, 250) };
  show();
});
// back from Android's question or its page
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(show, 300); else if (T) stop(''); });
window.addEventListener('focus', () => setTimeout(show, 300));
document.getElementById('btnLayers')?.addEventListener('click', show);
document.getElementById('optLang')?.addEventListener('change', () => setTimeout(() => { const s = show(); if (s.on) B.set(true, !!s.always, lang()); }, 0));
show();
})();
