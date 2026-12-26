/* ===================== TechFix — "Tell TechFix what's wrong" =====================
   For everyone, not only tech people: the person writes the problem in their own words
   ("i get a delay typing", "l'ordi rame", "internet marche pas", "no se oye nada"), in any of the
   5 languages, with typos. TechFix — 100 % offline, nothing sent anywhere —
     1. understands it: everyday words and slang per language, typo-tolerant matching;
        if it can't tell, it shows big simple buttons ("Slow", "Internet", "Sound"…) instead of failing;
     2. checks the real causes on this device (installed Windows app: targeted probe + the scan;
        Android app: the phone's readings + the unwanted-apps check);
     3. shows what it found in plain words, with one "Fix it" per cause and "Fix everything found",
        plus safe extra steps and the matching knowledge-base articles. */
"use strict";

/* ---------- understanding ---------- */
const dNorm = (t) => " " + String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[’'`´]/g, " ").replace(/[^a-z0-9]+/g, " ").replace(/([a-z])\1{2,}/g, "$1").trim() + " ";
function dLev(a, b, max){
  if(Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for(let i = 1; i <= a.length; i++){
    const cur = [i]; let best = i;
    for(let j = 1; j <= b.length; j++){ cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, cur[j]); }
    if(best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
// Everyday words per idea, in EN / FR / ES / PT / DE. "word*" = starts with; "two words" = phrase.
const DC = {
  typing: ["typ*", "keyboard*", "key", "keys", "keystroke*", "writing", "clavier*", "tape", "taper", "tapes", "tapez", "touche*", "j ecris", "ecrire", "saisie*", "teclad*", "escrib*", "tecla", "teclas", "digit*", "tastatur*", "tipp*", "tippen", "schreib*", "taste", "tasten", "letters appear", "lettres"],
  delay: ["delay*", "lag*", "late", "behind", "latenc*", "sluggish", "stutter*", "retard*", "en retard", "decal*", "atras*", "demora*", "verzog*", "verzoger*", "verspat*", "hinterher"],
  slow: ["slow*", "lag*", "sluggish", "forever", "takes ages", "takes long", "takes too long", "eternite", "une eternite", "prend du temps", "prend des heures", "tarda*", "tarde", "ewig", "dauert", "demora", "lent", "lente", "lents", "lentement", "rame", "ramer", "rament", "lourd*", "lento", "lenta", "devagar", "lerdo", "langsam*", "trage", "zah", "hang*", "freez*", "fige*", "gele", "bloque*", "congel*", "trava*", "ruckel*", "stuck"],
  broken: ["not working", "doesn t work", "don t work", "won t", "can t", "cannot", "no longer", "stopped", "broken", "dead", "marche pas", "marche plus", "fonctionne pas", "fonctionne plus", "ne va pas", "plus de", "pas de", "aucun", "no funciona", "no va", "no anda", "nao funciona", "nao liga", "parou", "geht nicht", "funktioniert nicht", "kaputt", "kein", "keine", "nothing", "rien"],
  mouse: ["mouse", "souris", "raton", "rato", "maus", "pointer", "pointeur", "cursor", "curseur", "touchpad", "trackpad", "pave tactile", "zeiger"],
  internet: ["internet", "wifi", "wi fi", "wlan", "web", "online", "network*", "reseau*", "connexion*", "connection*", "connect*", "conexion*", "conectar", "rede", "netz*", "verbindung*", "site*", "website*", "page*", "navigat*", "browser*", "navegador*", "router", "routeur", "box", "modem"],
  sound: ["sound", "audio", "speaker*", "volume", "hear", "pas de son", "plus de son", "le son", "du son", "aucun son", "haut parleur*", "j entends", "entend rien", "sonido", "altavoz*", "no se oye", "no oigo", "som", "nao ouco", "sem som", "kein ton", "keinen ton", "lautsprech*", "hore nichts", "music", "musique", "musica", "musik", "mute*", "muet"],
  mic: ["mic", "mics", "micro", "microphone*", "microfono*", "microfone*", "mikro*", "hear me", "m entend pas", "m entendent pas", "no me oyen", "nao me ouvem", "horen mich nicht"],
  camera: ["camera*", "webcam*", "cam", "camara*", "kamera*"],
  bluetooth: ["bluetooth", "airpod*", "earbud*", "headphone*", "headset*", "ecouteur*", "casque*", "auricular*", "audifono*", "fone*", "kopfhor*"],
  printer: ["print*", "imprim*", "impresor*", "impresso*", "drucker*", "drucken", "druckt"],
  storage: ["storage", "space", "disk full", "drive full", "no space", "stockage", "espace", "est plein", "est pleine", "c est plein", "disque plein", "stockage plein", "plus de place", "pas de place", "manque de place", "disque", "memoire pleine", "almacenamiento", "espacio", "lleno", "armazenamento", "cheio", "sem espaco", "speicher voll", "kein speicher", "speicherplatz", "full"],
  memory: ["ram", "memory", "memoire", "memoria", "arbeitsspeicher"],
  heat: ["hot", "heat*", "overheat*", "fan", "fans", "noisy", "loud", "chaud*", "chauffe*", "surchauffe*", "ventil*", "bruit*", "bruyant*", "caliente*", "calienta*", "calor", "quente", "esquent*", "barulho", "heiss*", "warm", "lufter*", "laut"],
  battery: ["battery", "batterie*", "bateria*", "akku*", "drain*", "dies fast", "se vide", "se decharge", "descarga*", "descarrega*", "entlad*", "charge*", "charging", "carga*", "carrega*", "lade*"],
  popup: ["pop up*", "popup*", "ads", "advert*", "pub", "pubs", "publicit*", "anuncio*", "propaganda*", "werbung*", "reklame*", "spam"],
  virus: ["virus*", "malware*", "hack*", "pirat*", "infect*", "spy*", "espion*", "spyware*", "trojan*", "troyano*", "ransom*", "rancon*", "viren", "gehackt", "strange", "weird", "bizarre", "estranho", "raro"],
  update: ["update*", "mise a jour", "mises a jour", "maj", "actualiza*", "atualiza*", "aktualis*", "upgrade*"],
  crash: ["crash*", "blue screen", "bsod", "ecran bleu", "pantalla azul", "tela azul", "bluescreen", "plante", "plantage*", "se ferme", "ferme tout seul", "closes", "shuts down", "turns off", "s eteint", "se apaga", "desliga", "sturzt ab", "absturz*", "schaltet sich aus", "restart*", "redemarre*", "reboot*", "reinicia*", "neustart*", "startet neu"],
  start: ["start*", "boot*", "demarr*", "allum*", "turn on", "arranca*", "encender", "ligar", "iniciar", "hochfahr*", "einschalt*"],
  screen: ["screen", "display", "monitor", "ecran*", "pantalla*", "tela", "bildschirm*", "flicker*", "clignot*", "scintill*", "parpade*", "pisca*", "flacker*", "flimmer*"],
  usb: ["usb", "cle usb", "clef usb", "pendrive", "pen drive", "flash drive", "memoria usb", "usb stick", "stick"],
  chargeslow: ["charge lentement", "charge lent", "charge pas vite", "charge plus vite", "charger plus vite", "charge rapide", "recharge lent", "charge slow", "charges slow", "charging slow", "slow charging", "charge faster", "charge my phone faster", "charge it faster", "charge pu", "charge plus", "charge pas", "fast charge", "fast charging", "charge quickly", "takes forever to charge", "carga lento", "carga lenta", "carga despacio", "cargar mas rapido", "carga rapida", "carrega devagar", "carregando devagar", "carregamento lento", "carregar mais rapido", "carga muito lenta", "ladt langsam", "laedt langsam", "langsam laden", "schneller laden", "schnellladen"],
  grow: ["de plus en plus", "plus en plus", "more and more", "slower and slower", "getting slower", "gets slower", "keeps getting", "over time", "avec le temps", "au fil du temps", "devient", "deviennent", "becoming", "cada vez", "immer langsamer", "immer mehr", "mit der zeit", "depuis quelques", "depuis des mois", "depuis des semaines", "for months", "for weeks", "desde hace", "ha meses", "seit monaten", "seit wochen", "worse", "pire", "empire*", "peor", "pior", "schlimmer", "slower", "plus lent", "plus lente", "mas lento", "mas lenta", "mais lento", "mais lenta", "langsamer"],
  phone: ["phone", "cell", "cellphone", "mobile", "smartphone", "telephone", "cellulaire", "celular", "telefono", "telemovel", "handy", "samsung", "iphone", "galaxy", "pixel"]
};
function dHit(norm, tokens, words){
  for(const w of words){
    if(w.includes(" ")){ if(norm.includes(" " + w + " ") || norm.includes(" " + w)) return w; continue; }
    if(w.endsWith("*")){
      const stem = w.slice(0, -1);
      for(const t of tokens){ if(t.startsWith(stem)) return w; if(stem.length >= 5 && ((t.length >= stem.length && dLev(t.slice(0, stem.length), stem, 1) <= 1) || dLev(t, stem, 1) <= 1)) return w; }
      continue;
    }
    for(const t of tokens){ if(t === w) return w; if(w.length >= 6 && dLev(t, w, 1) <= 1) return w; }
  }
  return null;
}
// What each problem needs to be recognised (every group must be present) and how specific it is.
const D_INTENTS = [
  { id: "typing",    need: [["typing"]], weight: 6, title: "Typing is slow, late or keys don't respond" },
  { id: "mouse",     need: [["mouse"]], weight: 6, title: "The mouse or touchpad lags or doesn't respond" },
  { id: "internet",  need: [["internet"]], weight: 5, title: "Internet or Wi-Fi doesn't work well" },
  { id: "mic",       need: [["mic"]], weight: 7, title: "The microphone doesn't work" },
  { id: "sound",     need: [["sound"]], weight: 5, title: "No sound or bad sound" },
  { id: "camera",    need: [["camera"]], weight: 6, title: "The camera doesn't work" },
  { id: "bluetooth", need: [["bluetooth"]], weight: 6, title: "Bluetooth or wireless headphones don't connect" },
  { id: "printer",   need: [["printer"]], weight: 6, title: "The printer doesn't print" },
  { id: "storage",   need: [["storage"]], weight: 5, title: "Storage is full" },
  { id: "memory",    need: [["memory"]], weight: 4, title: "Memory (RAM) runs out" },
  { id: "heat",      need: [["heat"]], weight: 5, title: "It gets hot or the fan is loud" },
  { id: "charge",    need: [["chargeslow"]], weight: 7, title: "The phone charges slowly" },
  { id: "battery",   need: [["battery"]], weight: 5, title: "The battery drains fast or won't charge" },
  { id: "popups",    need: [["popup"]], weight: 6, title: "Pop-ups and ads appear everywhere" },
  { id: "virus",     need: [["virus"]], weight: 5, title: "Virus, hacking or strange behaviour" },
  { id: "update",    need: [["update"]], weight: 5, title: "Updates fail or get stuck" },
  { id: "crash",     need: [["crash"]], weight: 5, title: "It crashes, closes by itself or restarts" },
  { id: "bootslow",  need: [["start"], ["slow", "delay"]], weight: 7, title: "Starting up takes too long" },
  { id: "screen",    need: [["screen"]], weight: 4, title: "The screen flickers, goes black or looks wrong" },
  { id: "usb",       need: [["usb"]], weight: 6, title: "A USB key or device isn't recognised" },
  { id: "slow",      need: [["slow", "delay"]], weight: 1, title: "Everything is slow" }
];
function understand(text){
  const norm = dNorm(text), tokens = norm.trim().split(" ").filter(Boolean);
  if(!tokens.length) return { norm, hits: {}, intents: [] };
  const hits = {};
  for(const [k, words] of Object.entries(DC)){ const h = dHit(norm, tokens, words); if(h) hits[k] = h; }
  const out = [];
  for(const it of D_INTENTS){
    if(!it.need.every(group => group.some(c => hits[c]))) continue;
    let score = it.need.length * 10 + it.weight;
    if(hits.delay || hits.slow || hits.broken) score += 1;
    out.push({ id: it.id, title: it.title, score });
  }
  if(hits.mic && hits.sound) { const s = out.find(x => x.id === "sound"); if(s) s.score -= 3; }
  if(hits.storage && hits.memory) { const m = out.find(x => x.id === "memory"); if(m) m.score -= 3; }
  // "It's getting slower and slower": same checks, plus what piled up over time.
  const sl = out.find(x => x.id === "slow"); if(sl && hits.grow){ sl.title = "It's getting slower and slower"; sl.score += 2; }
  out.sort((a, b) => b.score - a.score);
  return { norm, hits, phone: !!hits.phone, intents: out.filter((x, i) => i === 0 || x.score >= out[0].score - 2).slice(0, 2) };
}
// Looks like a person describing a problem (not a keyword search)?
const looksLikeSentence = (q) => String(q || "").trim().split(/\s+/).length >= 3 || /[?!]$/.test(String(q || "").trim());

/* ---------- checking (what TechFix looks at for each problem) ---------- */
const DK = (s) => s; // marks an English text that T() translates
// Windows: problems found in the scan that belong to each complaint.
const D_WIN_CODES = {
  typing: ["cpu_high", "mem_high", "startup_many", "pup_found"], mouse: ["cpu_high", "mem_high", "driver_errors"],
  internet: ["no_internet", "dns_fail", "proxy_set", "winhttp_proxy", "wifi_weak", "hosts_hijack"],
  sound: ["services_stopped", "driver_errors"], mic: ["driver_errors"], camera: ["driver_errors"], bluetooth: ["services_stopped", "driver_errors"],
  printer: ["printer_offline", "services_stopped"], storage: ["disk_low"], memory: ["mem_high", "mem_low_events", "commit_high", "pagefile_off", "mem_small"],
  heat: ["cpu_hot", "disk_hot", "cpu_high"], battery: ["battery_worn", "cpu_high"], popups: ["pup_found", "pua_threats", "bundled_extras", "proxy_set", "hosts_hijack"],
  virus: ["threat_active", "recent_detections", "rtp_off", "defender_off", "no_antivirus", "process_suspicious", "startup_suspicious", "task_suspicious", "pup_found", "hosts_hijack", "proxy_set"],
  update: ["wu_failures", "update_stale", "disk_low", "pending_reboot"], crash: ["bsod", "app_crash", "stability_low", "kernel_power", "gpu_tdr", "driver_errors", "mem_bsod", "whea"],
  bootslow: ["startup_many", "disk_health", "disk_low", "pending_reboot", "pup_found"], screen: ["gpu_tdr", "gpu_driver_old", "driver_errors"], usb: ["driver_errors"],
  slow: ["cpu_high", "mem_high", "disk_low", "startup_many", "pup_found", "disk_health", "pagefile_high", "uptime_long", "pending_reboot"]
};
// Safe things worth trying even when nothing looks wrong.
const D_WIN_TRIES = {
  typing: ["restart-text-input", "keyboard-fast", "open-keyboard"], mouse: ["open-mouse", "rescan-devices"], internet: ["flush-dns", "release-renew-ip", "reset-proxy", "open-network"],
  sound: ["restart-audio", "open-sound"], mic: ["open-mic-privacy", "open-sound"], camera: ["open-camera-privacy", "rescan-devices"], bluetooth: ["restart-bluetooth", "open-bluetooth"],
  printer: ["restart-spooler"], storage: ["space-report", "clear-temp", "empty-recycle-bin"], memory: ["memory-report"], heat: ["open-power"], battery: ["open-power"],
  popups: ["pua-sweep", "open-apps"], virus: ["defender-quick", "pua-sweep"], update: ["restart-wuauserv", "reset-windows-update"], crash: ["sfc-scan", "dism-restore"],
  bootslow: ["optimize-drive", "open-startup-apps"], screen: ["open-display", "rescan-devices"], usb: ["rescan-devices", "open-device-manager"], slow: ["clear-windows-temp", "pua-sweep", "sfc-scan", "open-apps"]
};
// What a busy program is, in everyday words (people don't know "MsMpEng" or "TiWorker").
const D_PROC_PLAIN = [
  [/^(msmpeng|mpdefendercoreservice|nissrv)$/i, "the Windows antivirus (scanning)"], [/^(searchindexer|searchprotocolhost|searchfilterhost)$/i, "Windows search (indexing your files)"],
  [/^(tiworker|trustedinstaller|wuauclt|usocoreworker|musnotification|mousocoreworker)$/i, "Windows Update (installing)"], [/^(memcompression|memory compression)$/i, "Windows memory compression (memory is full)"],
  [/^onedrive/i, "OneDrive (syncing files)"], [/^(chrome)$/i, "Google Chrome (tabs and extensions)"], [/^(msedge)$/i, "Microsoft Edge (tabs and extensions)"], [/^(firefox)$/i, "Firefox (tabs)"],
  [/^(opera|brave)$/i, "the web browser (tabs)"], [/^(ms-teams|teams)$/i, "Microsoft Teams"], [/^(steam|steamwebhelper)$/i, "Steam (games)"], [/^(epicgameslauncher|epicwebhelper)$/i, "Epic Games"],
  [/^discord/i, "Discord"], [/^spotify/i, "Spotify"], [/^dropbox/i, "Dropbox (syncing)"], [/^googledrivefs/i, "Google Drive (syncing)"], [/^(zoom|cpthost)$/i, "Zoom"],
  [/^(system)$/i, "Windows itself (drivers, disk)"], [/^(dwm)$/i, "the Windows display"], [/^(explorer)$/i, "the Windows desktop and folders"], [/^(svchost)$/i, "Windows background services"],
  [/^(antimalware service executable)$/i, "the Windows antivirus (scanning)"], [/^(adobe|acrobat|ccxprocess|creative cloud|adobeipcbroker)/i, "Adobe (background helpers)"]
];
function dPlain(name){ for(const [re, t] of D_PROC_PLAIN) if(re.test(String(name))) return T(t); return String(name); }
// Programs that start with Windows and should stay on: security, drivers, sync, password managers.
const D_ST_KEEP = /securityhealth|windows ?defender|realtek|rtk|synaptics|syntp|\belan|alps|intel|igfx|nvidia|nvcpl|amd|radeon|hotkey|touchpad|audio|waves|maxx|dolby|bluetooth|logi|techfix|onedrive|dropbox|google ?drive|icloud|vpn|antivir|norton|mcafee|avast|\bavg\b|bitdefender|kaspersky|eset|malwarebytes|sophos|trend ?micro|1password|bitwarden|lastpass|keepass|dashlane|ctfmon|windows/i;
const dStKeep = (x) => D_ST_KEEP.test([x.name, x.desc, x.company, x.path].join(" "));
const dStLabel = (x) => (x.desc && x.desc.length < 60 ? x.desc : String(x.name || "").replace(/\.lnk$/i, ""));
// Earlier readings on this PC, to show what piled up over time ("de plus en plus lent").
function dHist(snap){
  let h = []; try{ h = JSON.parse(localStorage.getItem("tf-slow-hist") || "[]"); }catch(_){}
  const old = h.slice().reverse().find(x => Date.now() - x.t >= 7 * 864e5) || null;
  if(snap){ if(h.length && snap.t - h[h.length - 1].t < 864e5) h[h.length - 1] = snap; else h.push(snap); try{ localStorage.setItem("tf-slow-hist", JSON.stringify(h.slice(-20))); }catch(_){} }
  return old;
}
function dSlowChecks(id, p, scan, bad, ok, info){
  const sl = p.slow; if(!sl) return;
  const loc = typeof tfLocale === "function" ? tfLocale() : undefined;
  const gb = (mb) => T("{n} GB", { n: (mb / 1024).toLocaleString(loc, { maximumFractionDigits: 1 }) });
  // 1. What changed since TechFix last looked (the "more and more" part)
  const on = (sl.startup || []).filter(x => x.on);
  const boots = (sl.boots || []).filter(b => b.s > 0);
  const bootNow = boots.length ? Math.round(boots.slice(0, 3).reduce((a, b) => a + b.s, 0) / Math.min(3, boots.length)) : null;
  const old = dHist({ t: Date.now(), freeGB: sl.freeGB, startOn: on.length, installed: sl.installed, boot: bootNow });
  if(old){
    const ch = [];
    if(old.freeGB - sl.freeGB >= 5) ch.push(T("free space went from {a} GB to {b} GB", { a: Math.round(old.freeGB), b: Math.round(sl.freeGB) }));
    if(on.length > old.startOn) ch.push(T("{n} more program(s) now start by themselves", { n: on.length - old.startOn }));
    if(sl.installed > old.installed) ch.push(T("{n} program(s) were added", { n: sl.installed - old.installed }));
    if(bootNow && old.boot && bootNow > old.boot * 1.25) ch.push(T("start-up went from {a} to {b} seconds", { a: old.boot, b: bootNow }));
    if(ch.length) info(T("Since TechFix last checked ({date}): {list}.", { date: new Date(old.t).toLocaleDateString(loc, { day: "numeric", month: "long" }), list: ch.join(" · ") }));
  }
  // 2. Start-up time measured by Windows itself, oldest vs newest
  if(boots.length >= 4){
    const then = boots.slice(-3), thenS = Math.round(then.reduce((a, b) => a + b.s, 0) / then.length);
    if(bootNow > thenS * 1.4 && bootNow >= 45) bad(T("Windows now takes {now} seconds to start — it took {then} seconds on {date}", { now: bootNow, then: thenS, date: new Date(then[then.length - 1].t + "T12:00:00").toLocaleDateString(loc, { day: "numeric", month: "long", year: "numeric" }) }), [], { startup: true });
    else ok(T("Start-up time: about {s} seconds", { s: bootNow }));
  }
  if((sl.bootSlowApps || []).length) bad(T("Windows recorded that these programs slow down start-up: {names}", { names: sl.bootSlowApps.map(x => x.name).slice(0, 4).join(", ") }), [], { startup: true });
  // 3. Programs that open by themselves and keep running
  const sugg = on.filter(x => !dStKeep(x));
  if(sugg.length >= 3 || on.length >= 10) bad(T("{n} programs open by themselves every time the PC starts and keep running in the background. TechFix suggests turning off {k} of them.", { n: on.length, k: sugg.length }), [], { startup: true });
  else if((sl.startup || []).length) ok(T("Only {n} program(s) start by themselves — that's fine", { n: on.length }));
  // 4. Never really restarted (Fast Startup: "Shut down" doesn't clear Windows' memory)
  const days = Math.floor((sl.uptimeH || 0) / 24);
  if(days >= 7 || (days >= 3 && sl.fastStartup)) bad(sl.fastStartup
      ? T("Windows hasn't really restarted for {d} days. “Shut down” doesn't clear it (Fast Startup is on) — only “Restart” does, and slowdowns pile up in between.", { d: days })
      : T("The PC hasn't restarted for {d} days — slowdowns and stuck updates pile up in between.", { d: days }), ["restart-pc"]);
  else if(sl.uptimeH != null) ok(T("Restarted recently ({h} hours ago)", { h: sl.uptimeH }));
  // 5. The drive: old spinning disk, working flat out, full, or full of junk
  const hdd = sl.sysMedia === "HDD" || sl.sysSpin > 0;
  if(hdd) bad(T("Windows is on an old spinning hard drive (HDD). It's the #1 reason a PC feels slower with time. Replacing it with an SSD makes start-up and programs 3 to 5 times faster — a store or technician copies your files over. Meanwhile, optimizing the drive helps a little."), ["optimize-drive"]);
  else if(sl.sysMedia === "SSD" || /nvme/i.test(sl.sysBus || "")) ok(T("Windows is on a fast SSD drive"));
  if(typeof sl.diskBusy === "number"){
    if(sl.diskBusy >= 80) bad(T("The drive is working flat out ({pct}% busy) — every program has to wait for it", { pct: sl.diskBusy }), hdd ? ["optimize-drive"] : [], { procs: true });
    else ok(T("The drive isn't overloaded ({pct}% busy)", { pct: sl.diskBusy }));
  }
  if(sl.sizeGB){
    const pct = Math.round(sl.freeGB / sl.sizeGB * 100);
    if(pct < 15) bad(T("Only {free} GB free on the system drive ({pct}%). Windows needs free room to work quickly.", { free: Math.round(sl.freeGB), pct }), ["clear-windows-temp", "free-update-space", "space-report"]);
    else ok(T("Free space is fine ({free} GB, {pct}%)", { free: Math.round(sl.freeGB), pct }));
  }
  const junk = (sl.tempMB || 0) + (sl.wuCacheMB || 0) + (sl.recycleMB || 0);
  if(junk >= 1024) bad(T("{size} of leftover files can be deleted safely: temporary files, old update downloads and the Recycle Bin", { size: gb(junk) }), ["clear-windows-temp", "free-update-space", "empty-recycle-bin"]);
  // 6. Memory too small for today's apps
  const memPct = typeof p.memPct === "number" ? p.memPct : null;
  if(sl.ramGB && sl.ramGB < 7.5 && ((memPct || 0) >= 75 || (sl.commitPct || 0) >= 85))
    bad(T("This PC has only {gb} GB of memory and {pct}% is in use. Today's browsers and apps need 8 GB or more: closing programs helps now, adding memory is the lasting fix.", { gb: Math.round(sl.ramGB), pct: memPct || sl.commitPct }), ["memory-report"], { procs: true });
  if((memPct || 0) >= 75 && (sl.memTop || []).length) info(T("Using the most memory right now: {names}", { names: sl.memTop.filter(x => !/^(idle|system)$/i.test(x.name)).slice(0, 4).map(x => dPlain(x.name) + " " + gb(x.mb)).join(", ") }));
  // 7. Processor slowing itself down because it's too hot (dust, blocked vents)
  if(typeof sl.cpuPerf === "number" && sl.cpuPerf > 0 && sl.cpuPerf < 60 && (p.cpuNow || 0) >= 25 && !sl.onBattery && !p.powerSaver)
    bad(T("The processor is running at only {pct}% of its speed while it's busy — it slows itself down to cool off. Usually dust in the fan or blocked vents: blow the vents with compressed air and keep a laptop on a hard, flat surface.", { pct: sl.cpuPerf }));
  // 8. Programs piling up
  const rec = sl.recentInstalls || [];
  if(rec.length >= 6) info(T("{n} programs were installed or updated in the last 2 months ({names}…). Uninstall the ones you don't use: each adds background work.", { n: rec.length, names: rec.slice(0, 4).map(x => x.name).join(", ") }));
}
function dWinChecks(id, ctx){
  const p = ctx.probe || {}, scan = ctx.scan || {}, out = [];
  const bad = (text, fixes, extra) => out.push(Object.assign({ state: "bad", text, fixes: fixes || [] }, extra));
  const ok = (text) => out.push({ state: "ok", text });
  const info = (text, extra) => out.push(Object.assign({ state: "info", text }, extra));
  const cpuNames = (p.cpuTop || []).filter(x => x.pct >= 5 && !/^(Idle|powershell|TechFix)$/i.test(x.name)).slice(0, 3).map(x => dPlain(x.name) + " " + Math.round(x.pct) + "%").join(", ");
  const busy = () => {
    if(typeof p.cpuNow === "number"){
      if(p.cpuNow >= 70) bad(T("The processor is very busy right now ({pct}%). Mostly: {names}", { pct: Math.round(p.cpuNow), names: cpuNames || "?" }), [], { procs: true });
      else ok(T("The processor isn't overloaded ({pct}%)", { pct: Math.round(p.cpuNow) }));
    }
    if(typeof p.memPct === "number"){
      if(p.slow && p.slow.ramGB && p.slow.ramGB < 7.5 && p.memPct >= 75){ /* explained below with the amount of memory */ }
      else if(p.memPct >= 90) bad(T("Memory is almost full ({pct}%)", { pct: p.memPct }), ["memory-report"], { procs: true });
      else ok(T("Memory is fine ({pct}% used)", { pct: p.memPct }));
    }
  };
  const power = () => { if(p.powerSaver) bad(T("The PC is on the Power saver plan, which slows everything down"), ["power-balanced"]); else if(p.powerPlan) ok(T("Power plan: {plan}", { plan: p.powerPlan })); };
  if(id === "typing"){
    if(p.filterOn === true) bad(T("“Filter Keys” is on: Windows waits before accepting each key, or ignores quick presses"), ["filterkeys-off"]);
    else if(p.filterOn === false) ok(T("Filter Keys is off"));
    if(typeof p.kbDelay === "number" && (p.kbDelay > 1 || p.kbSpeed < 20)) bad(T("The keyboard is set to react slowly"), ["keyboard-fast"]);
    else if(typeof p.kbDelay === "number") ok(T("Keyboard speed settings are normal"));
    if(p.textInputPct >= 5) bad(T("Windows' typing service is stuck and using the processor ({pct}%)", { pct: p.textInputPct }), ["restart-text-input"]);
    busy(); power();
    if((p.btInput || []).length) info(T("Wireless keyboard or mouse ({names}): a weak battery or distance makes typing lag — charge it and keep it close", { names: p.btInput.join(", ") }));
  }
  if(id === "mouse"){
    if(p.mouseTrails > 1) bad(T("Mouse trails are on: the pointer looks like it's dragging behind"), ["open-mouse"]);
    busy(); power();
    if((p.btInput || []).length) info(T("Wireless keyboard or mouse ({names}): a weak battery or distance makes typing lag — charge it and keep it close", { names: p.btInput.join(", ") }));
  }
  if(id === "slow" || id === "heat" || id === "battery" || id === "bootslow"){ busy(); power(); }
  if((id === "slow" || id === "bootslow") && p.slow) dSlowChecks(id, p, scan, bad, ok, info);
  if(id === "sound"){
    if(p.audioSvc && p.audioSvc !== "Running") bad(T("The Windows sound service is stopped"), ["restart-audio"]);
    else if(p.audioSvc) ok(T("The Windows sound service is running"));
    const outs = p.audioOut || [];
    if(outs.length && !outs.some(o => o.ok)) bad(T("No speaker or headphones are working"), ["rescan-devices", "open-sound"]);
    else if(outs.length) ok(T("Sound output found: {names}", { names: outs.filter(o => o.ok).map(o => o.name).slice(0, 2).join(", ") }));
  }
  if(id === "camera" || id === "mic"){
    const c = id === "camera" ? p.webcam : p.microphone;
    if(c && (c.user === "Deny" || c.system === "Deny")) bad(id === "camera" ? T("Apps are not allowed to use the camera (privacy setting)") : T("Apps are not allowed to use the microphone (privacy setting)"), [id === "camera" ? "open-camera-privacy" : "open-mic-privacy"]);
    else if(c && (c.user || c.system)) ok(id === "camera" ? T("Apps are allowed to use the camera") : T("Apps are allowed to use the microphone"));
    if(id === "camera"){
      const cams = p.cameras || [];
      if(!cams.length) bad(T("Windows doesn't see any camera — check it's plugged in, or a privacy switch/cover on the laptop"), ["rescan-devices"]);
      else if(!cams.some(x => x.ok)) bad(T("The camera has a driver problem"), ["rescan-devices", "open-device-manager"]);
      else ok(T("Camera found: {names}", { names: cams.filter(x => x.ok).map(x => x.name).join(", ") }));
    }
  }
  if(id === "bluetooth"){ if(p.btSvc && p.btSvc !== "Running") bad(T("The Bluetooth service is stopped"), ["restart-bluetooth"]); else if(p.btSvc) ok(T("The Bluetooth service is running")); }
  // Problems the full scan found that explain this complaint.
  for(const f of (scan.findings || [])){
    if(!(D_WIN_CODES[id] || []).includes(f.code)) continue;
    if(f.code === "cpu_high" && typeof p.cpuNow === "number") continue;
    if(f.code === "mem_high" && typeof p.memPct === "number") continue;
    if(p.slow && ["uptime_long", "startup_many", "disk_low"].includes(f.code)) continue; // measured above, in more detail
    if(f.code === "pending_reboot"){ bad(T("Windows is waiting for a restart to finish installing updates — until then, things run slower"), ["restart-pc"]); continue; }
    const kb = f.kbId && typeof KB !== "undefined" ? KB.find(k => k.id === f.kbId) : null;
    bad((kb ? kbL(kb).title + " — " : "") + nativeDetail(f), [f.safeFixId, f.riskyFixId].flat().filter(Boolean), { procs: ["mem_high", "cpu_high", "mem_low_events", "commit_high"].includes(f.code) });
  }
  return out;
}
// Android (the TechFix app on the phone): readings + unwanted apps.
const D_AND_KEYS = { typing: ["apps", "storage"], mouse: ["display"], internet: ["wifi", "mobile-network", "airplane"], sound: ["sound"], mic: ["privacy", "apps"], camera: ["privacy", "apps"],
  bluetooth: ["bluetooth"], printer: ["apps"], storage: ["storage"], memory: ["apps"], heat: ["battery", "apps"], battery: ["battery", "battery-saver"], charge: ["fast-charging", "battery-protection"], popups: ["apps", "play-protect"],
  virus: ["play-protect", "device-admin", "accessibility"], update: ["system-update", "storage"], crash: ["apps", "system-update", "storage"], bootslow: ["apps", "storage"], screen: ["display"], usb: ["apps"], slow: ["storage", "apps"] };
function dAndroidChecks(id, ctx){
  const d = ctx.phone || {}, out = [];
  const sto = d.storage || {}, mem = d.memory || {}, b = d.battery || {};
  const freePct = sto.totalBytes ? Math.round(sto.freeBytes / sto.totalBytes * 100) : null;
  if(["storage", "slow", "update", "crash", "bootslow", "typing"].includes(id) && freePct != null){
    if(freePct < 10) out.push({ state: "bad", text: T("Storage is almost full ({pct}% free) — the phone slows down and apps crash", { pct: freePct }), keys: ["storage"] });
    else out.push({ state: "ok", text: T("Storage is fine ({pct}% free)", { pct: freePct }) });
  }
  if(["slow", "memory", "typing", "crash", "heat"].includes(id) && mem.totalBytes){
    const used = Math.round((1 - mem.availBytes / mem.totalBytes) * 100);
    if(mem.low || used >= 90) out.push({ state: "bad", text: T("Memory is almost full ({pct}%)", { pct: used }), keys: ["apps"] });
    else out.push({ state: "ok", text: T("Memory is fine ({pct}% used)", { pct: used }) });
  }
  if(["heat", "battery", "slow"].includes(id) && typeof b.tempC === "number"){
    if(b.tempC >= 42) out.push({ state: "bad", text: T("The phone is hot ({t} °C): close apps, remove the case, don't charge it in the sun", { t: b.tempC }), keys: ["battery"] });
    else out.push({ state: "ok", text: T("Temperature is normal ({t} °C)", { t: b.tempC }) });
  }
  if(id === "battery" && typeof b.level === "number") out.push({ state: b.level < 15 ? "bad" : "ok", text: T("Battery: {pct}%", { pct: b.level }), keys: b.level < 15 ? ["battery-saver"] : [] });
  // Charging: a live reading of the real power going in, and each cause with its fix
  if((id === "charge" || id === "battery") && typeof tfcRead === "function" && typeof tfcHas === "function" && tfcHas()){
    const c = tfcRead();
    if(c.pluggedIn && c.watts != null) out.push({ state: c.watts < 4.5 && (c.level || 0) < 80 ? "bad" : "ok", text: T("Charging right now at {w} W ({speed})", { w: tfcNum(c.watts), speed: tfcSpeed(c.watts).label }), charge: true });
    for(const k of tfcCauses(c)) out.push({ state: k.cls === "info" ? "info" : "bad", text: k.text, keys: k.key ? [k.key] : [], charge: !c.pluggedIn });
  }
  const th = ctx.threats;
  if(th && ["popups", "virus", "slow", "battery", "heat", "memory", "typing"].includes(id)){
    const n = th.flagged.filter(a => a.level === "danger").length;
    if(n) out.push({ state: "bad", text: T("{n} unwanted or spy app(s) on this phone — they cause ads, slowness and battery drain", { n }), threats: true });
    else out.push({ state: "ok", text: T("No spy app or adware found among the {n} apps installed on this phone.", { n: th.total }) });
  }
  return out;
}
// Plain steps anyone can follow (browser version, or nothing found).
const D_STEPS = {
  typing: ["Restart the computer (Start › Power › Restart) — it clears most typing lag.", "Close programs you don't use, especially games and browser tabs.", "Wireless keyboard? Charge it or change the batteries, and move it closer."],
  mouse: ["Wireless mouse? Charge it or change the battery, and use a mouse pad.", "Restart the computer.", "Clean the bottom of the mouse."],
  internet: ["Turn the Wi-Fi off and on again.", "Unplug the internet box/router for 30 seconds, then plug it back in.", "Move closer to the router."],
  sound: ["Check the volume isn't at zero or muted (speaker icon near the clock).", "Unplug and plug back the headphones or speakers.", "Restart the device."],
  mic: ["Check the app is allowed to use the microphone.", "Unplug and plug back the headset.", "Check the mute button on the headset."],
  camera: ["Check the little cover or switch on the camera isn't closed.", "Close other apps that might use the camera (Teams, Zoom…).", "Restart the device."],
  bluetooth: ["Turn Bluetooth off and on again.", "Forget the device, then pair it again.", "Charge the headphones and keep them close."],
  printer: ["Check the printer is on, has paper and ink, and no error light.", "Turn the printer off and on.", "Make sure it's on the same Wi-Fi as the computer."],
  storage: ["Delete big videos and files you no longer need, or move them to a USB key or the cloud.", "Uninstall apps and games you don't use.", "Empty the Recycle Bin / trash."],
  memory: ["Close programs and browser tabs you don't use.", "Restart the device.", "Uninstall programs that start with it and you don't need."],
  heat: ["Put the laptop on a hard, flat surface (not a bed or sofa).", "Close heavy programs and games.", "Clean the air vents (dust)."],
  charge: ["Use the phone's own fast charger (or a USB-C PD charger 20 W+) and a good USB-C cable.", "Lock the screen and don't use the phone while it charges — it can charge up to twice as fast.", "Keep it cool: no case, no pillow, no sun, no car dashboard.", "In a hurry: airplane mode, and stop at 80 % — the last 20 % is the slow part."],
  battery: ["Lower the screen brightness.", "Turn on battery saver.", "Uninstall apps you don't use — some run all the time."],
  popups: ["Don't click the ads, and never call a number shown in a pop-up.", "Uninstall apps or programs you don't remember installing.", "Reset the web browser's settings."],
  virus: ["Don't enter passwords or bank details until it's checked.", "Run a full antivirus scan.", "Change your important passwords from another device."],
  update: ["Restart, then try the update again.", "Free some storage space.", "Leave the device plugged in and connected to Wi-Fi."],
  crash: ["Restart the device.", "Install the latest updates.", "Uninstall the last program or app you added before it started."],
  bootslow: ["Turn off programs that open by themselves (TechFix shows them above).", "Use “Restart” instead of “Shut down” once in a while.", "Free some storage space.", "On an old PC, replacing the hard drive with an SSD makes start-up several times faster."],
  screen: ["Check the cable between the screen and the computer.", "Restart the device.", "Install the latest updates (graphics driver)."],
  usb: ["Try another USB port, then another cable.", "Restart the computer with the device unplugged, then plug it in.", "Try the key on another computer."],
  slow: ["Use “Restart”, not “Shut down”, at least once a week — only Restart really clears Windows.", "Turn off programs that open by themselves (TechFix shows them above).", "Close browser tabs you don't use and uninstall programs you no longer need.", "Keep at least 15 % of the drive free.", "Still slow on an old PC? An SSD drive (and 8 GB of memory) is the upgrade that really makes it fast again."]
};
const D_KB_TAGS = { typing: ["keyboard", "input", "lag"], mouse: ["mouse", "touchpad"], internet: ["wifi", "network", "internet", "dns"], sound: ["audio", "sound"], mic: ["microphone", "audio"], camera: ["camera", "webcam"],
  bluetooth: ["bluetooth"], printer: ["printer", "print"], storage: ["storage", "disk", "space"], memory: ["memory", "ram"], heat: ["overheating", "thermal", "fan"], battery: ["battery"], charge: ["battery", "charging", "charger"], popups: ["adware", "popups"],
  virus: ["malware", "security", "virus"], update: ["update", "windows-update"], crash: ["bsod", "crash"], bootslow: ["boot", "startup"], screen: ["display", "gpu", "screen"], usb: ["usb"], slow: ["performance", "slow"] };
function dKbFor(id, text){
  if(typeof KB === "undefined") return [];
  const tags = new Set(D_KB_TAGS[id] || []);
  // On the installed app, only articles for this kind of device (no iPhone articles for a Windows PC).
  const plat = window.TechFixAndroid ? "android" : window.techfixNative ? "win" : null;
  const fits = (k) => !plat || k.platform === plat || k.platform === "gen";
  const byTag = KB.filter(k => fits(k) && (k.tags || []).some(t => tags.has(String(t).toLowerCase()))).sort((a, b) => (a.platform === plat ? -1 : 0) - (b.platform === plat ? -1 : 0));
  const fuzzy = typeof fuzzyKbMatches === "function" ? fuzzyKbMatches(text, { max: 8, minScore: 2 }).map(x => x.entry).filter(fits).slice(0, 4) : [];
  const seen = new Set(), out = [];
  for(const e of byTag.slice(0, 3).concat(fuzzy, byTag)) if(!seen.has(e.id)){ seen.add(e.id); out.push(e); }
  return out.slice(0, 5);
}

/* ---------- running a check ---------- */
const DS = { text: "", u: null, chosen: null, busy: false, result: null };
async function dRun(id){
  DS.busy = true; DS.chosen = id; DS.result = null; dRenderAll();
  const res = { id, checks: [], kind: "web" };
  try{
    if(window.techfixNative && typeof window.techfixNative.probe === "function"){
      res.kind = "windows";
      if(typeof tfEnsureFixes === "function") await tfEnsureFixes();
      const fresh = state && state.native && state.native.result && state.native.result.scannedAt && Date.now() - Date.parse(state.native.result.scannedAt) < 10 * 60000;
      const deep = id === "slow" || id === "bootslow";
      const [probe, scan] = await Promise.all([window.techfixNative.probe(deep ? { deep: "slow" } : {}).catch(() => ({})), fresh ? state.native.result : window.techfixNative.scan().catch(() => null)]);
      if(scan && !fresh && state && state.native){ state.native.result = scan; if(typeof renderNativeResults === "function") renderNativeResults(); }
      res.checks = dWinChecks(id, { probe, scan });
      if(deep && probe && probe.slow) res.startup = (probe.slow.startup || []).slice().sort((a, b) => (dStKeep(a) - dStKeep(b)) || (b.on - a.on));
    } else if(window.TechFixAndroid){
      res.kind = "android";
      let phone = {}; try{ phone = JSON.parse(window.TechFixAndroid.scan() || "{}"); }catch(_){}
      let threats = null;
      if(typeof window.TechFixAndroid.threatScan === "function" && typeof TFThreats !== "undefined"){ try{ threats = TFThreats.analyze(window.TechFixAndroid.threatScan(), await TFThreats.loadIoc()); }catch(_){} }
      res.checks = dAndroidChecks(id, { phone, threats });
    }
  }catch(_){}
  DS.result = res; DS.busy = false; dRenderAll();
}

/* ---------- display ---------- */
const D_CHIPS = ["slow", "typing", "internet", "sound", "storage", "popups", "virus", "battery", "heat", "crash", "printer", "camera", "bluetooth", "update", "screen", "usb"];
const D_CHIP_LABEL = { slow: "It's slow", typing: "Keyboard / typing", internet: "Internet / Wi-Fi", sound: "Sound", storage: "Storage full", popups: "Ads & pop-ups", virus: "Virus / hacked",
  battery: "Battery", heat: "Too hot / noisy", crash: "Crashes / closes", printer: "Printer", camera: "Camera", bluetooth: "Bluetooth", update: "Updates", screen: "Screen", usb: "USB" };
const dTitle = (id) => T(((DS.u && DS.u.intents.find(x => x.id === id)) || D_INTENTS.find(x => x.id === id) || {}).title || id);
function dHtml(compact){
  const u = DS.u, id = DS.chosen || (u && u.intents[0] && u.intents[0].id);
  const chips = (label) => `<div class="desc-chips-lead">${tfEsc(T(label))}</div><div class="desc-chips">${D_CHIPS.map(c => `<button class="chip${c === id ? " active" : ""}" data-desc-pick="${c}">${tfEsc(T(D_CHIP_LABEL[c]))}</button>`).join("")}</div>`;
  if(!DS.text.trim()) return compact ? "" : chips("Or tap what looks like your problem:");
  if(!id) return `<div class="desc-unsure">${tfEsc(T("TechFix isn't sure what the problem is. Tap the one that looks like it:"))}</div>${chips("")}`;
  const other = u && u.intents.find(x => x.id !== id);
  let body = `<div class="desc-understood"><span class="desc-eyebrow">${tfEsc(T("TechFix understood"))}</span><div class="desc-title">${tfEsc(dTitle(id))}</div>
    ${other ? `<div class="stat-note">${tfEsc(T("Or did you mean:"))} <button class="linklike" data-desc-pick="${other.id}">${tfEsc(dTitle(other.id))}</button></div>` : ""}
    <details class="desc-notthis"><summary>${tfEsc(T("Not this?"))}</summary>${chips("")}</details></div>`;
  const native = !!((window.techfixNative && window.techfixNative.probe) || window.TechFixAndroid);
  const r = DS.result && DS.result.id === id ? DS.result : null;
  if(DS.busy) body += `<div class="desc-busy"><span class="spinner"></span> ${tfEsc(id === "slow" || id === "bootslow" ? T("Measuring what slows this PC down… (about 40 seconds)") : T("Checking this device… (about 20 seconds)"))}</div>`;
  else if(native && !r) body += `<button class="btn primary" data-desc-run="${id}">${TF_ICON_WRENCH}<span>${tfEsc(window.TechFixAndroid ? T("Check my phone") : T("Check my computer"))}</span></button>`;
  if(r){
    const bad = r.checks.filter(c => c.state === "bad"), okc = r.checks.filter(c => c.state === "ok"), info = r.checks.filter(c => c.state === "info");
    const allFix = [...new Set(bad.flatMap(c => c.fixes || []))];
    body += bad.length ? `<div class="desc-sum bad">${tfEsc(T("TechFix found {n} thing(s) that can cause this:", { n: bad.length }))}</div>` : `<div class="desc-sum ok">${tfEsc(T("TechFix found nothing wrong that explains this on this device. Try the simple steps below."))}</div>`;
    body += bad.map((c, i) => `<div class="desc-check bad"><span class="desc-ic">!</span><div class="desc-ct">${tfEsc(c.text)}</div><div class="desc-cb">
        ${(c.fixes || []).length ? `<button class="btn sm primary" data-desc-fix="${i}">${TF_ICON_WRENCH}<span>${tfEsc(T("Fix it"))}</span></button>` : ""}
        ${c.procs && typeof tfProcBtn === "function" ? tfProcBtn("") : ""}
        ${(c.keys || []).length ? `<button class="btn sm primary" data-desc-keys="${i}">${tfEsc(T("Show me where"))}</button>` : ""}
        ${c.threats ? `<button class="btn sm primary" data-desc-threats>${tfEsc(T("See the apps"))}</button>` : ""}
        ${c.charge ? `<button class="btn sm primary" data-desc-charge>${tfEsc(T("Live charging meter"))}</button>` : ""}
        ${c.startup && (r.startup || []).length ? `<button class="btn sm primary" data-desc-stjump>${tfEsc(T("Choose which ones"))}</button>` : ""}</div></div>`).join("");
    if(allFix.length > 1) body += `<button class="btn primary" data-desc-fixall>${TF_ICON_WRENCH}<span>${tfEsc(T("Fix everything found"))}</span></button>`;
    body += info.map(c => `<div class="desc-check info"><span class="desc-ic">i</span><div class="desc-ct">${tfEsc(c.text)}</div></div>`).join("");
    if(okc.length) body += `<details class="desc-oks"><summary>✓ ${tfEsc(T("{n} thing(s) checked and fine", { n: okc.length }))}</summary>${okc.map(c => `<div class="desc-check ok"><span class="desc-ic">✓</span><div class="desc-ct">${tfEsc(c.text)}</div></div>`).join("")}</details>`;
    if((r.startup || []).length) body += dStartupHtml(r.startup);
    const tries = r.kind === "windows" ? (D_WIN_TRIES[id] || []).filter(x => !allFix.includes(x)) : [];
    if(tries.length && typeof tfFixById === "function") body += `<div class="desc-h">${tfEsc(T("Still not fixed? TechFix can also try:"))}</div><div class="desc-tries">${tries.map(t => `<button class="btn sm" data-desc-try="${tfEsc(t)}">${tfEsc(T((tfFixById(t) || {}).label || t))}</button>`).join("")}</div>`;
  }
  body += `<div class="desc-h">${tfEsc(T("Simple steps anyone can do"))}</div><ol class="desc-steps">${(D_STEPS[id] || []).map(s => `<li>${tfEsc(T(s))}</li>`).join("")}</ol>`;
  const kb = dKbFor(id, DS.text);
  if(kb.length) body += `<div class="desc-h">${tfEsc(T("Related articles"))}</div><div class="desc-kb">${kb.map(k => `<button class="linklike" data-desc-kb="${tfEsc(k.id)}">${tfEsc(kbL(k).title)}</button>`).join("")}</div>`;
  return body;
}
function dStartupHtml(list){
  const on = list.filter(x => x.on), sugg = on.filter(x => !dStKeep(x));
  return `<div class="desc-h" id="desc-startup">${tfEsc(T("Programs that open by themselves ({n} on)", { n: on.length }))}</div>
    <p class="stat-note">${tfEsc(T("Turning one off doesn't uninstall it: it just stops opening by itself when the PC starts. You can still open it yourself, and turn it back on here."))}</p>
    ${sugg.length ? `<button class="btn primary" data-desc-stall>${TF_ICON_WRENCH}<span>${tfEsc(T("Turn off the {n} TechFix suggests", { n: sugg.length }))}</span></button>` : ""}
    <div class="desc-st">${list.map(x => { const keep = dStKeep(x); return `<div class="desc-st-row${x.on ? "" : " off"}">
      <div class="desc-st-t"><b>${tfEsc(dStLabel(x))}</b>${x.company ? `<span>${tfEsc(x.company)}</span>` : ""}
        <span class="desc-st-tag ${keep ? "keep" : "can"}">${tfEsc(keep ? T("Useful — keep it on") : T("Can be turned off"))}</span></div>
      <button class="btn sm${x.on && !keep ? " primary" : ""}" data-desc-st="${tfEsc(x.id)}" data-on="${x.on ? 0 : 1}">${tfEsc(x.on ? T("Turn off") : T("Turn back on"))}</button></div>`; }).join("")}</div>`;
}
async function dStartupSet(ids, on){
  const r = DS.result; if(!r || !window.techfixNative || !window.techfixNative.procs) return;
  let res = null; try{ res = await window.techfixNative.procs("startup-set", { ids, on }); }catch(_){}
  const results = (res && res.results) || {};
  let changed = 0, failed = 0;
  for(const x of r.startup){ if(!ids.includes(x.id)) continue; if(typeof results[x.id] === "boolean"){ if(results[x.id] === on) changed++; else failed++; x.on = results[x.id]; } else failed++; }
  if(typeof showToast === "function") showToast(res && res.cancelled && !changed ? T("Cancelled — Windows needs your permission (answer Yes) for programs installed for all users.")
    : failed ? T("{n} changed, {f} couldn't be changed (Windows refused).", { n: changed, f: failed }) : on ? T("Turned back on — it will open by itself at the next start.") : T("{n} turned off — the PC will start faster next time.", { n: changed }));
  dRenderAll();
}
function dWire(box){
  box.querySelectorAll("[data-desc-pick]").forEach(b => b.addEventListener("click", () => { DS.chosen = b.dataset.descPick; DS.result = null; if(!DS.text.trim()) DS.text = T(D_CHIP_LABEL[DS.chosen] || ""); dRenderAll(); }));
  box.querySelectorAll("[data-desc-run]").forEach(b => b.addEventListener("click", () => dRun(b.dataset.descRun)));
  const r = DS.result, bad = r ? r.checks.filter(c => c.state === "bad") : [];
  const after = () => { if(DS.chosen) dRun(DS.chosen); };
  box.querySelectorAll("[data-desc-fix]").forEach(b => b.addEventListener("click", async () => { const c = bad[Number(b.dataset.descFix)]; await runFixPlan(c.fixes, c.text); after(); }));
  box.querySelectorAll("[data-desc-fixall]").forEach(b => b.addEventListener("click", async () => { await runFixPlan([...new Set(bad.flatMap(c => c.fixes || []))], dTitle(DS.chosen)); after(); }));
  box.querySelectorAll("[data-desc-try]").forEach(b => b.addEventListener("click", async () => { await runFixPlan([b.dataset.descTry], b.textContent.trim()); after(); }));
  box.querySelectorAll("[data-desc-keys]").forEach(b => b.addEventListener("click", () => { const c = bad[Number(b.dataset.descKeys)]; if(window.TechFixAndroid && c.keys[0]) window.TechFixAndroid.openSettings(c.keys[0]); }));
  box.querySelectorAll("[data-desc-threats]").forEach(b => b.addEventListener("click", () => { const t = el("#android-threats"); if(t){ setView("scan"); setTimeout(() => t.scrollIntoView({ behavior: "smooth" }), 200); } }));
  box.querySelectorAll("[data-desc-charge]").forEach(b => b.addEventListener("click", () => { if(typeof tfcOpen === "function") tfcOpen(); }));
  box.querySelectorAll("[data-desc-st]").forEach(b => b.addEventListener("click", () => { b.disabled = true; dStartupSet([b.dataset.descSt], b.dataset.on === "1"); }));
  box.querySelectorAll("[data-desc-stall]").forEach(b => b.addEventListener("click", () => { b.disabled = true; dStartupSet((DS.result.startup || []).filter(x => x.on && !dStKeep(x)).map(x => x.id), false); }));
  box.querySelectorAll("[data-desc-stjump]").forEach(b => b.addEventListener("click", () => { const t = box.querySelector("#desc-startup"); if(t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }));
  box.querySelectorAll("[data-desc-kb]").forEach(b => b.addEventListener("click", () => openKbEntry(b.dataset.descKb)));
}
function dRenderAll(){
  const p = el("#desc-panel");
  if(p){
    const keep = p.querySelector("#desc-input"), val = keep ? keep.value : DS.text, focus = keep && document.activeElement === keep;
    p.innerHTML = `<div class="panel desc"><div class="panel-head"><div class="panel-title">${ICON.activity}${tfEsc(T("Tell TechFix what's wrong"))}</div></div>
      <div class="cx-row"><input class="cx-select cx-grow desc-input" id="desc-input" placeholder="${tfEsc(T("In your own words, e.g. “my computer is slow”, “no sound”, “I get a delay typing”"))}"><button class="btn primary" id="desc-go">${tfEsc(T("Go"))}</button></div>
      <div id="desc-body">${dHtml(false)}</div></div>`;
    const i = p.querySelector("#desc-input"); i.value = val; if(focus) i.focus();
    const go = () => { DS.text = i.value; DS.u = understand(DS.text); DS.chosen = null; DS.result = null; dRenderAll(); };
    p.querySelector("#desc-go").addEventListener("click", go);
    i.addEventListener("keydown", (e) => { if(e.key === "Enter") go(); });
    dWire(p);
  }
  const k = el("#kb-desc");
  if(k){
    const q = state.kbQuery || "";
    if(looksLikeSentence(q) || (DS.text && DS.text === q)){
      if(DS.text !== q){ DS.text = q; DS.u = understand(q); DS.chosen = null; DS.result = null; }
      k.innerHTML = `<div class="panel desc">${dHtml(true)}</div>`;
      dWire(k);
    } else k.innerHTML = "";
  }
}
document.addEventListener("DOMContentLoaded", () => setTimeout(dRenderAll, 350));
