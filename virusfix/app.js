"use strict";
/* VirusFix OS, the screens. One page for three places:
     pc       the installed Windows / Mac app   (window.VFNative, native/main.js)
     android  the installed Android app         (window.VirusFixAndroid + window.TechFixAndroid)
     web      any browser, iPhone included      (checks what you give it, says plainly what it cannot do) */
const PC = window.VFNative || null, AND = window.VirusFixAndroid || null, PHONE = window.TechFixAndroid || null;
const P = PC ? "pc" : AND ? "android" : "web";
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem("vf:" + k)); return v == null ? d : v; } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem("vf:" + k, JSON.stringify(v)); } catch (_) {} } };
let L = store.get("lang", /^fr/i.test(navigator.language) ? "fr" : "en");
const t = (en, fr) => (L === "fr" ? fr : en);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const say = (f) => esc(((VF_WORDS[f.code] || [f.code, f.code])[L === "fr" ? 1 : 0]).replace("{d}", f.detail || "").replace(/ \(\)/, ""));
const num = (n) => Number(n || 0).toLocaleString(L === "fr" ? "fr-CA" : "en-CA");
const when = (d) => new Date(d).toLocaleString(L === "fr" ? "fr-CA" : "en-CA", { dateStyle: "medium", timeStyle: "short" }).replace(/\.$/, "");
const day = (d) => new Date(d).toLocaleDateString(L === "fr" ? "fr-CA" : "en-CA", { dateStyle: "medium" });
const $ = (q, r) => (r || document).querySelector(q), main = $("#main");
const REL = "https://github.com/fisbal/fisbal.github.io/releases/download/virusfix-latest/VirusFixOS";

let view = "home", ST = null, A = null, checkHtml = "", toastT = null;
function toast(m) { const e = $("#toast"); e.textContent = m; e.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove("on"), 3500); }
const call = (op, p) => PC.call(op, p);

/* ------------------------------ frame ------------------------------ */
const I = {
  home: '<path d="M12 3l7.5 3.3V12c0 4.4-3 7.6-7.5 9-4.5-1.4-7.5-4.6-7.5-9V6.300z"/>', scan: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', check: '<path d="M10 14a4 4 0 005.7 0l3-3A4 4 0 0013 5.300l-1 1M14 10a4 4 0 00-5.7 0l-3 3A4 4 0 0011 18.700l1-1"/>',
  activity: '<path d="M4 7h16M4 12h16M4 17h10"/>',  clean: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5"/>', vpn: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>', settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'
};
function tabs() {
  const x = [["home", t("Home", "Accueil")]];
  if (P !== "web") x.push(["scan", t("Scan", "Analyse")]);
  if (P === "android") x.push(["clean", t("Clean up", "Ménage")]);
  x.push(["check", t("Check", "Vérifier")]);
  if (P === "pc") x.push(["activity", t("Activity", "Activité")]);
  if (window.VFVpn) x.push(["vpn", "VPN"]);
  if (P !== "web") x.push(["settings", t("Settings", "Réglages")]);
  return x;
}
function frame() {
  document.documentElement.lang = L; $("#lang").textContent = L === "fr" ? "EN" : "FR"; $("#lang").setAttribute("aria-label", L === "fr" ? "English" : "Français");
  const n = threats().length;
  $("#nav").innerHTML = tabs().map(([k, name]) => `<button type="button" data-go="${k}"${k === view ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg><span>${name}</span>${k === "scan" && n ? `<span class="n">${n}</span>` : ""}</button>`).join("");
}
function render() { frame(); main.innerHTML = VIEWS[view](); if (view === "vpn" && window.VFVpn) window.VFVpn.mount($("#vpn"), { lang: L, owner: AND ? owner : null }); if (view === "account") window.VFAccount.mount($("#account")); if (view === "check") wireDrop(); }
function go(v) { if (!VIEWS[v]) return; if (view === "vpn" && v !== "vpn" && window.VFVpn) window.VFVpn.unmount(); if (v === "clean") C = null; view = v; render(); main.focus({ preventScroll: true }); scrollTo(0, 0); }
const seal = (state, pct, spin) => `<div class="seal ${state}${spin ? " spin" : ""}"><svg viewBox="0 0 200 200" fill="none" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle class="t" cx="100" cy="100" r="92"/><circle class="r" cx="100" cy="100" r="92" stroke-dasharray="578" stroke-dashoffset="${578 * (1 - pct)}"/><path class="s" stroke-width="5" d="M100 42l44 18v38c0 28-18 48-44 58-26-10-44-30-44-58V60z"/><path class="m" d="${state === "" ? "M80 100l14 14 27-30" : "M100 78v26M100 122v1"}"/></svg></div>`;

/* ------------------------------ what needs attention ------------------------------ */
function threats() {
  if (P === "pc") return ((ST && ST.scan && ST.scan.threats) || []).filter((x) => !["quarantined", "gone"].includes(x.action));
  if (P === "android") return A ? A.items.filter((x) => x.level !== "info") : [];
  return [];
}
const age = (ms) => (Date.now() - ms) / 86400000;

/* ------------------------------ home ------------------------------ */
const VIEWS = {};
/* VirusFix's own new version. It is downloaded by itself; the version it moves to is shown before anything is installed. */

const appUpd = () => { if (P === "pc") return (ST && ST.app) || {}; if (!AND.appUpdate) return {}; return JSON.parse(AND.appUpdate()); };
function updateCard() {
  if (P === "web") return ""; const u = appUpd(); if (!u.phase) return "";
  const v = esc(u.next), stop = P === "pc" && ST.scan && ST.scan.running ? " " + t("The scan in progress will stop.", "L'analyse en cours s'arrêtera.") : "";
  const why = { offline: t("The new version could not be downloaded. Check your connection, then try again.", "La nouvelle version n'a pas pu être téléchargée. Vérifie ta connexion, puis réessaie."), unverified: t("Refused: this update is not signed by VirusFix. Nothing was installed.", "Refusée : cette mise à jour n'est pas signée par VirusFix. Rien n'a été installé."), disk: t("The new version could not be saved. Free some space, then try again.", "La nouvelle version n'a pas pu être enregistrée. Libère de la place, puis réessaie."), install: t("The installation did not start. Try again.", "L'installation n'a pas démarré. Réessaie."),
    blocked: t("Android blocked the installation. On a Samsung: Settings, Security and privacy, Auto Blocker, turn it off, then try again.", "Android a bloqué l'installation. Sur un Samsung : Paramètres, Sécurité et confidentialité, Blocage automatique, désactive-le, puis réessaie."), space: t("Not enough space on the phone.", "Pas assez de place sur le téléphone."), unanswered: t("Not finished. Tap Update, then accept Android's question.", "Pas terminée. Touche Mettre à jour, puis accepte la question d'Android."), refused: t("Android could not install it. Try again in a moment.", "Android n'a pas pu l'installer. Réessaie dans un moment.") }[u.why] || "";
  const look = [t("Check for updates", "Chercher une mise à jour"), "appcheck", ""];
  const [title, text, b] = {
    checking: [t("Looking for a new version…", "Recherche d'une nouvelle version…"), ""], current: [t("VirusFix is up to date", "VirusFix est à jour"), t(`Checked ${when(u.at)}.`, `Vérifié ${when(u.at)}.`), look],
    downloading: [t(`Version ${v} found`, `Version ${v} trouvée`), t(`Downloading… ${u.pct || 0} %`, `Téléchargement… ${u.pct || 0} %`)],
    ready: [t(`Version ${v} is ready`, `La version ${v} est prête`), why || (P === "pc" ? t("VirusFix closes, updates and opens again. Your settings and quarantine are kept.", "VirusFix se ferme, se met à jour et se rouvre. Tes réglages et ta quarantaine sont gardés.") : u.silent ? t("VirusFix closes to update. Open it again after.", "VirusFix se ferme pour la mise à jour. Rouvre-le après.") : t("Android may ask you to confirm. VirusFix then closes; open it again after.", "Android peut te demander de confirmer. VirusFix se ferme ensuite ; rouvre-le après.")) + stop, [t(`Update to ${v}`, `Passer à la ${v}`), "appinstall", "pri "]],
    installing: [t(`Installing version ${v}…`, `Installation de la version ${v}…`), P === "pc" ? t("VirusFix opens again by itself.", "VirusFix se rouvre tout seul.") : t("Open VirusFix again when it closes.", "Rouvre VirusFix quand il se ferme.")],
    failed: [u.why === "unverified" ? t("Update refused", "Mise à jour refusée") : t("Update not finished", "Mise à jour pas terminée"), why, look], readonly: [t("VirusFix cannot update from here", "VirusFix ne peut pas se mettre à jour d'ici"), t("Drag VirusFix into the Applications folder, then open it from there.", "Glisse VirusFix dans le dossier Applications, puis ouvre-le de là.")]
  }[u.phase] || [t("VirusFix updates itself", "VirusFix se met à jour tout seul"), "", look];
  return `<div class="list update"><div class="item"><span class="dot ${u.phase === "ready" ? "warn" : u.phase === "current" ? "ok" : u.why === "unverified" ? "danger" : ""}"></span><div><b>${title}</b><br><span class="mute">${text ? text + " " : ""}${t(`You have ${esc(u.version)}.`, `Tu as la ${esc(u.version)}.`)}</span></div>${b ? `<div class="row"><button class="${b[2]}sm" data-do="${b[1]}">${b[0]}</button></div>` : ""}</div></div>`;
}
VIEWS.home = () => {
  if (P === "web") return homeWeb();
  const th = threats(), bad = th.some((x) => x.level === "danger");
  let state = "", title, text;
  if (P === "pc") {
    if (!ST) return `<p>${t("Starting…", "Démarrage…")}</p>`;
    const run = ST.scan && ST.scan.running;
    if (run) return scanning();
    if (th.length) { state = bad ? "bad" : "warn"; title = t(`${th.length} item(s) need your decision`, `${th.length} élément(s) attendent ta décision`); text = t("Open the scan to see each one.", "Ouvre l'analyse pour voir chacun."); }
    else if (!ST.on) { state = "bad"; title = t("Protection is off", "La protection est coupée"); text = t("Downloads, links, USB keys and programs are not watched.", "Les téléchargements, liens, clés USB et programmes ne sont pas surveillés."); }
    else if (!ST.lastScan) { state = "warn"; title = t("Protected, first scan to do", "Protégé, première analyse à faire"); text = t("Live protection is on. Run a quick scan to check what is already here.", "La protection en direct est active. Lance une analyse rapide pour vérifier ce qui est déjà là."); }
    else { title = t("This computer is protected", "Cet ordinateur est protégé"); text = t(`Last scan ${when(ST.lastScan.at)}: ${num(ST.lastScan.files)} files checked.`, `Dernière analyse ${when(ST.lastScan.at)} : ${num(ST.lastScan.files)} fichiers vérifiés.`); }
    return `<div class="hero">${seal(state, 1)}<div><h2>${title}</h2><p class="mute">${text}</p><div class="row">${th.length ? `<button class="pri" data-go="scan">${t("See them", "Les voir")}</button>` : !ST.on ? `<button class="pri" data-do="on">${t("Turn protection on", "Activer la protection")}</button>` : `<button class="pri" data-scan="quick">${t("Quick scan", "Analyse rapide")}</button>`}<button data-go="scan">${t("Other scans", "Autres analyses")}</button></div></div></div>
    ${updateCard()}${acc()}<h3>🕷 ${t("Spider: the warning web", "Araignée : la toile d'alerte")}</h3>${layers()}
    <h3>🦁 ${t("Lion: the defence", "Lion : la défense")}</h3><div class="list"><div class="item"><div><b>${t("Stops and locks away known viruses by itself", "Arrête et enferme les virus connus tout seul")}</b><br><span class="mute">${lion()}</span></div><div class="row"><button class="sm" data-go="activity">${t("Quarantine", "Quarantaine")}${ST.quarantine.length ? ` (${ST.quarantine.length})` : ""}</button></div></div></div>
    ${team()}<p class="mute" style="margin-top:14px">${t(`${num(ST.stats.files)} files and ${num(ST.stats.links)} links checked, ${num(ST.stats.blocked)} threats stopped, ${num(ST.stats.vaccines)} vaccines made. The virus list holds ${num(ST.signatures.count)} entries, dated ${day(ST.signatures.date)}.`, `${num(ST.stats.files)} fichiers et ${num(ST.stats.links)} liens vérifiés, ${num(ST.stats.blocked)} menaces arrêtées, ${num(ST.stats.vaccines)} vaccins créés. La liste de virus contient ${num(ST.signatures.count)} entrées, datée du ${day(ST.signatures.date)}.`)}</p>${legal()}`;
  }
  const s = aState();
  if (A && A.running) return scanning();
  if (th.length) { state = bad ? "bad" : "warn"; title = t(`${th.length} app(s) to look at`, `${th.length} appli(s) à regarder`); text = t("Open the scan to see why and remove them.", "Ouvre l'analyse pour voir pourquoi et les enlever."); }
  else if (!A || !A.at) { state = "warn"; title = t("First scan to do", "Première analyse à faire"); text = t("VirusFix checks every app you installed. It takes about a minute.", "VirusFix vérifie chaque appli installée. Il faut environ une minute."); }
  else if (age(A.at) > 14) { state = "warn"; title = t("Time for a new scan", "Une nouvelle analyse serait bien"); text = t(`Last one: ${when(A.at)}.`, `La dernière : ${when(A.at)}.`); }
  else { title = t("No threat found on this phone", "Aucune menace trouvée sur ce téléphone"); text = t(`${num(A.total)} apps checked ${when(A.at)}.`, `${num(A.total)} applis vérifiées ${when(A.at)}.`); }
  return `<div class="hero">${seal(state, 1)}<div><h2>${title}</h2><p class="mute">${text}</p><div class="row"><button class="pri" data-scan="phone">${t("Scan my apps", "Analyser mes applis")}</button>${th.length ? `<button data-go="scan">${t("See them", "Les voir")}</button>` : ""}</div></div></div>
  ${s.notifications ? "" : `<div class="note"><p><b>${t("Let VirusFix warn you", "Laisse VirusFix t'avertir")}</b><br>${t("Without notifications, it cannot tell you when a dangerous app is installed.", "Sans notifications, il ne peut pas te dire qu'une appli dangereuse a été installée.")}</p><button class="sm" data-do="notif">${t("Allow notifications", "Autoriser les notifications")}</button></div>`}
  ${updateCard()}${acc()}<h3>🕷 ${t("Spider: the warning web", "Araignée : la toile d'alerte")}</h3>${aLayers(s)}
  ${team()}<p class="mute" style="margin-top:14px">${t(`The virus list holds ${num(s.count)} entries, dated ${day(s.date)}.`, `La liste de virus contient ${num(s.count)} entrées, datée du ${day(s.date)}.`)}</p>${legal()}`;
};
function homeWeb() {
  return `<div class="hero">${seal("", 1)}<div><h2>${t("Is this link, message or file safe?", "Ce lien, ce message ou ce fichier est-il sûr ?")}</h2><p class="mute">${t("Paste it or drop it here before you open it. The check happens in this page: your file and your message are never sent anywhere.", "Colle-le ou dépose-le ici avant de l'ouvrir. La vérification se fait dans cette page : ton fichier et ton message ne sont envoyés nulle part.")}</p><button class="pri" data-go="check">${t("Check something", "Vérifier quelque chose")}</button></div></div>
  <h3>${IOS ? t("On iPhone and iPad", "Sur iPhone et iPad") : t("Full protection needs the app", "La protection complète demande l'application")}</h3>
  ${IOS ? `<p>${t("Apple does not let any app, from any company, scan an iPhone for viruses. What protects you here is checking links and messages, and keeping iOS up to date. Add this page to your Home Screen from the Share menu to keep it at hand.", "Apple ne laisse aucune appli, d'aucune entreprise, analyser un iPhone à la recherche de virus. Ce qui te protège ici : vérifier les liens et les messages, et garder iOS à jour. Ajoute cette page à l'écran d'accueil depuis le menu Partager pour l'avoir sous la main.")}</p>`
    : `<p>${t("A web page cannot look at the rest of your device. The installed app scans your files and apps, and keeps watching.", "Une page web ne peut pas regarder le reste de ton appareil. L'application installée analyse tes fichiers et tes applis, et continue de surveiller.")}</p><div class="row"><a class="btn" href="${REL}-Setup.exe">Windows</a><a class="btn" href="${REL}.apk">Android</a><a class="btn" href="${REL}.dmg">Mac</a></div>`}${team()}${legal()}`;
}
// Only a time measured on this computer is ever shown.
const secs = (ms) => (ms / 1000).toLocaleString(L === "fr" ? "fr-CA" : "en-CA", { maximumFractionDigits: ms < 1000 ? 2 : 1 }) + " s";
const lion = () => { const e = ST.events.find((x) => x.ms && x.action === "quarantined"); return e ? t(`Last time, checked and locked away in ${secs(e.ms)}. You can restore anything.`, `La dernière fois, vérifié et enfermé en ${secs(e.ms)}. Tu peux tout restaurer.`) : t("When something only looks suspicious, you decide. You can restore anything.", "Quand quelque chose semble seulement suspect, tu décides. Tu peux tout restaurer."); };
const LAY = {
  programs: [["Programs that start", "Compared with the virus list as they start. Also warns when a remote-control program opens, the tool of fake support calls."], ["Programmes qui démarrent", "Comparés à la liste de virus dès qu'ils démarrent. Avertit aussi quand un programme de contrôle à distance s'ouvre, l'outil des faux appels de soutien."]],
  downloads: [["Downloads and desktop", "Every new file is checked as it arrives. Dangerous ones are isolated."], ["Téléchargements et bureau", "Chaque nouveau fichier est vérifié à son arrivée. Les dangereux sont isolés."]],
  clipboard: [["Links and messages you copy", "Warns about dangerous sites and scams, removes trap commands a fake page asks you to paste, and protects crypto addresses."], ["Liens et messages copiés", "Avertit des sites dangereux et des arnaques, retire les commandes piégées qu'une fausse page te demande de coller, et protège les adresses crypto."]],
  trap: [["Ransomware trap", "Decoy documents that only VirusFix knows. A program that rewrites them is stopped, locked away and remembered."], ["Piège à rançongiciel", "Des documents leurres que seul VirusFix connaît. Un programme qui les réécrit est arrêté, enfermé et mémorisé."]],
  usb: [["USB keys", "Every program on the key is checked when you plug it in."], ["Clés USB", "Chaque programme de la clé est vérifié quand tu la branches."]],
  startup: [["Start-up and tampering", "Warns when something sets itself to start with Windows, or switches off your protection."], ["Démarrage et sabotage", "Avertit quand quelque chose se règle pour démarrer avec Windows, ou coupe ta protection."]]
};
const layers = () => `<div class="list">${ST.available.slice().sort((a, b) => Object.keys(LAY).indexOf(a) - Object.keys(LAY).indexOf(b)).map((k) => { const [n, d] = LAY[k][L === "fr" ? 1 : 0]; return `<label class="item"><div><b>${n}</b><br><span class="mute">${d}</span></div><input type="checkbox" data-layer="${k}"${ST.layers[k] && ST.on ? " checked" : ""}${ST.on ? "" : " disabled"}></label>`; }).join("")}</div>`;

/* ------------------------------ scans ------------------------------ */
const STAGE = { prepare: ["Getting ready", "Préparation"], programs: ["Programs running now", "Programmes en cours"], files: ["Files", "Fichiers"], defender: ["Second opinion from Microsoft Defender", "Deuxième avis de Microsoft Defender"] };
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)), p = (n) => String(n).padStart(2, "0"), h = Math.floor(s / 3600); return `${h ? h + ":" + p(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${p(s % 60)}`; };
const scanStart = () => (P === "pc" ? ST && ST.scan && ST.scan.running && ST.scan.started : A && A.running && A.started) || 0;
setInterval(() => { const e = $("#sc-t"), s = scanStart(); if (e && s) e.textContent = clock(Date.now() - s); }, 1000);
/** Three figures under the ring, all counted during this scan. [value, label, id, colour] */
const tiles = (list) => `<div class="tiles">${list.map(([v, l, id, c]) => `<div><b${id ? ` id="${id}"` : ""}${c ? ` class="${c}"` : ""}>${v}</b><span>${l}</span></div>`).join("")}</div>`;
/** The steps of this scan: done, now, next. */
function steps(s) {
  const k = [...(s.kind === "quick" ? ["programs"] : []), "files", ...(ST.defender ? ["defender"] : [])], at = k.indexOf(s.stage);
  return `<h3>${t("Steps", "Étapes")}</h3><div class="list steps">${k.map((x, i) => `<div class="item ${i === at ? "now" : i < at ? "" : "next"}"><span class="dot${i < at ? " ok" : i === at ? " warn" : ""}"></span><div><b>${STAGE[x][L === "fr" ? 1 : 0]}</b></div><div class="state">${i < at ? t("Done", "Terminé") : i > at ? t("Next", "À venir") : s.paused ? t("Paused", "En pause") : t("In progress", "En cours")}</div></div>`).join("")}</div>`;
}
const listNote = (n, d) => `<p class="mute" style="margin-top:16px">${t(`Compared with a list of ${num(n)} known viruses, dated ${day(d)}.`, `Comparé à une liste de ${num(n)} virus connus, datée du ${day(d)}.`)}</p>`;
function scanning() {
  if (P === "pc") {
    const s = ST.scan;
    return `<div class="hero">${seal(s.threats.length ? "bad" : "", .25, !s.paused)}<div><h2 class="num" id="sc-n">${t(`${num(s.files)} files checked`, `${num(s.files)} fichiers vérifiés`)}</h2><p class="mute" id="sc-s">${scanStage(s)}</p><p class="cur" id="sc-c">${esc(s.current)}</p><div class="row">${s.stage === "defender" ? "" : `<button data-do="pause">${s.paused ? t("Resume", "Reprendre") : t("Pause", "Pause")}</button>`}<button data-do="cancel">${t("Stop", "Arrêter")}</button></div></div></div>
    ${tiles([[num(s.threats.length), t("found so far", "trouvé jusqu'ici"), "", s.threats.some((x) => x.level === "danger") ? "bad" : s.threats.length ? "warn" : ""], [clock(Date.now() - s.started), t("elapsed", "écoulé"), "sc-t"], [num(s.skipped), t("not readable or only online", "illisibles ou seulement en ligne"), "sc-k"]])}
    ${s.threats.length ? `<h3>${t("Found so far", "Trouvé jusqu'ici")}</h3>${threatList(s.threats, true)}` : ""}${steps(s)}${ST.signatures && ST.signatures.count ? listNote(ST.signatures.count, ST.signatures.date) : ""}`;
  }
  return `<div class="hero">${seal(A.items.some((x) => x.level === "danger") ? "bad" : "", A.total ? Math.max(.03, A.n / A.total) : .05)}<div><h2 class="num">${t(`${A.n} of ${A.total || "…"} apps`, `${A.n} applis sur ${A.total || "…"}`)}</h2><p class="cur">${esc(A.label || "")}</p><button data-do="cancel">${t("Stop", "Arrêter")}</button></div></div>
  ${tiles([[num(A.items.length), t("known viruses found", "virus connus trouvés"), "", A.items.length ? "bad" : ""], [clock(Date.now() - A.started), t("elapsed", "écoulé"), "sc-t"], [A.total ? num(A.total - A.n) : "…", t("apps left", "applis restantes")]])}${listNote(aState().count, aState().date)}`;
}
const scanStage = (s) => (s.paused ? t("Paused", "En pause") : (STAGE[s.stage] || ["", ""])[L === "fr" ? 1 : 0]) + (s.threats.length ? ` · ${t(`${s.threats.length} found`, `${s.threats.length} trouvé(s)`)}` : "");
VIEWS.scan = () => {
  if (P === "android") return aScan();
  if (!ST) return "";
  const s = ST.scan; if (s && s.running) return scanning();
  let r = "";
  if (s && !s.running) {
    const left = threats(), n = s.total || s.threats.length, sure = s.threats.filter((x) => x.certain).length + (s.defender === "threat" ? 1 : 0), look = left.filter((x) => !x.certain).length;
    const head = s.error ? t("The scan could not finish", "L'analyse n'a pas pu se terminer") : s.cancelled ? t("Scan stopped", "Analyse arrêtée") : sure ? t(`${num(sure)} threat(s) found`, `${num(sure)} menace(s) trouvée(s)`) + (look ? t(`, ${num(look)} file(s) to look at`, `, ${num(look)} fichier(s) à regarder`) : "") : look ? t(`${num(look)} file(s) to look at`, `${num(look)} fichier(s) à regarder`) : n ? t("All dealt with", "Tout est réglé") : t("No threat found", "Aucune menace trouvée");
    r = `<h2>${head}</h2><p class="mute">${t(`${num(s.files)} files in ${dur(s.ended - s.started)}.`, `${num(s.files)} fichiers en ${dur(s.ended - s.started)}.`)}${s.skipped ? " " + t(`${num(s.skipped)} could not be read or are only online.`, `${num(s.skipped)} illisibles ou seulement en ligne.`) : ""}${s.defender === "clean" ? " " + t("Microsoft Defender found nothing either.", "Microsoft Defender n'a rien trouvé non plus.") : ""}</p>${s.error ? `<p class="mute">${esc(s.error)}</p>` : ""}
    ${s.defender === "threat" ? `<div class="verdict danger"><b>${t("Microsoft Defender found a threat", "Microsoft Defender a trouvé une menace")}</b><p>${t("It has dealt with it or is waiting for your answer in Windows Security.", "Il l'a traitée ou attend ta réponse dans Sécurité Windows.")}</p><button class="sm" data-do="security">${t("Open Windows Security", "Ouvrir Sécurité Windows")}</button></div>` : ""}
    ${harmlessBar()}${undoBar()}${n ? threatList(s.threats) : ""}${left.some((x) => !x.certain) ? `<p class="mute" style="margin-top:12px">${t("“Suspicious” means it looks like malware, not that it is. If you know the program, keep it.", "« Suspect » veut dire que ça ressemble à un virus, pas que c'en est un. Si tu connais le programme, garde-le.")}</p>` : ""}`;
  } else r = `<h2>${t("Scan this computer", "Analyser cet ordinateur")}</h2>${harmlessBar()}${undoBar()}`;
  const k = (id, n, d, b) => `<div class="item"><div><b>${n}</b><br><span class="mute">${d}</span></div><div class="row"><button class="${b ? "pri " : ""}sm" data-scan="${id}">${t("Start", "Lancer")}</button></div></div>`;
  return `${r}<h3>${t("Start a scan", "Lancer une analyse")}</h3><div class="list">${k("quick", t("Quick scan", "Analyse rapide"), t("Running programs, start-up, downloads, desktop and the places malware hides.", "Programmes en cours, démarrage, téléchargements, bureau et cachettes des virus."), 1)}${k("full", t("Full scan", "Analyse complète"), t("Every disk. Can take a long time; you can keep working.", "Tous les disques. Peut être long ; tu peux continuer à travailler."))}${k("folder", t("One folder or USB key", "Un dossier ou une clé USB"), t("You choose where.", "Tu choisis où."))}</div>`;
};
const dur = (ms) => { const s = Math.max(1, Math.round(ms / 1000)); return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`; };
const ACT = { quarantined: ["Isolated", "Isolé"], system: ["In a Windows folder: not changed. Run a Microsoft Defender offline scan.", "Dans un dossier de Windows : non modifié. Lance une analyse hors connexion de Microsoft Defender."], own: ["Part of VirusFix itself: not changed. Update VirusFix, or install it again from our site.", "Fait partie de VirusFix : non modifié. Mets VirusFix à jour, ou réinstalle-le depuis notre site."], locked: ["Still in use: restart the computer, then isolate it.", "Encore utilisé : redémarre l'ordinateur, puis isole-le."], gone: ["Already removed", "Déjà supprimé"] };
const threatRow = (x, i, ro) => `<div class="item"><span class="dot ${x.level}"></span><div><b>${esc(x.name)}</b> <span class="mute">${x.certain ? t("Virus", "Virus") : t("Suspicious", "Suspect")}</span><div class="path">${esc(x.path)}</div><ul>${x.findings.slice(0, 5).map((f) => `<li>${say(f)}</li>`).join("")}</ul>${ACT[x.action] ? `<p class="mute" style="margin:6px 0 0">${ACT[x.action][L === "fr" ? 1 : 0]}</p>` : ""}</div>${ro || ["quarantined", "gone", "system", "own"].includes(x.action) ? "" : `<div class="row"><button class="sm pri" data-iso="${i}">${t("Isolate", "Isoler")}</button><button class="sm" data-ign="${i}">${t("Keep, I trust it", "Garder, je le connais")}</button></div>`}</div>`;
/* Many results at once: the same reason makes one group, with one answer for all of it (or for the ones ticked). */
const OFF = new Set(), WIDE = new Set(), QPICK = new Set(); let BUSY = false;
const open_ = (x) => !["quarantined", "gone", "system", "own"].includes(x.action), head_ = (p) => p.replace(/[\\/][^\\/]*$/, "");
const groupKey = (x) => `${x.certain ? "v" : "s"}:${(x.findings.find((f) => f.level === "danger" || f.level === "warn") || x.findings[0] || {}).code}:${x.action === "locked" ? "locked" : ""}`;
function threatList(list, ro) {
  const by = new Map(), done = []; list.forEach((x, i) => { if (!open_(x)) return done.push([x, i]); const k = groupKey(x); if (!by.has(k)) by.set(k, []); by.get(k).push([x, i]); });
  const single = [], out = []; for (const [k, a] of by) if (a.length < 3) single.push(...a); else out.push(groupCard(k, a, ro));
  const few = done.length < 4 || ro ? done : done.filter(([x]) => x.certain || ["system", "own"].includes(x.action)), rest = done.length - few.length;
  const rows = [...single, ...few].sort((a, b) => a[1] - b[1]).map(([x, i]) => threatRow(x, i, ro));
  if (rest) rows.push(`<div class="item"><span class="dot"></span><div><b>${t(`${num(rest)} isolated`, `${num(rest)} isolés`)}</b><br><span class="mute">${t("Encrypted in quarantine. You can put any of them back.", "Chiffrés en quarantaine. Tu peux remettre n'importe lequel.")}</span></div><div class="row"><button class="sm" data-go="activity">${t("Open quarantine", "Ouvrir la quarantaine")}</button></div></div>`);
  return out.join("") + (rows.length ? `<div class="list">${rows.join("")}</div>` : "");
}
function groupCard(k, a, ro) {
  const x0 = a[0][0], sure = x0.certain, why = x0.findings.find((f) => f.level === "danger" || f.level === "warn") || x0.findings[0] || {}, dirs = [...new Set(a.map(([x]) => head_(x.path)))], on = a.filter(([x]) => !OFF.has(x.path)).length, all = WIDE.has(k), kk = esc(k);
  const row = ([x]) => { const f = x.findings.find((y) => y.code === why.code); return `<label class="line">${ro ? "" : `<input type="checkbox" class="pick" data-tick="${esc(x.path)}"${OFF.has(x.path) ? "" : " checked"}>`}<span><b>${esc(x.name)}</b>${dirs.length > 1 ? `<span class="path">${esc(head_(x.path))}</span>` : ""}${f && f.detail && f.detail !== x.name ? `<span class="path">${esc(f.detail)}</span>` : ""}</span></label>`; };
  return `<section class="group"><div class="item"><span class="dot ${x0.level}"></span><div><b>${say(Object.assign({}, why, { detail: why.code === "fakeShortcut" ? "…" : "" }))}</b><br><span class="mute">${t(`${num(a.length)} files`, `${num(a.length)} fichiers`)} · ${sure ? t("Virus", "Virus") : t("Suspicious", "Suspect")}${dirs.length > 1 ? " · " + t(`in ${num(dirs.length)} folders`, `dans ${num(dirs.length)} dossiers`) : ""}</span>${dirs.length > 1 ? "" : `<div class="path">${esc(dirs[0])}</div>`}${x0.action === "locked" ? `<p class="mute" style="margin:6px 0 0">${ACT.locked[L === "fr" ? 1 : 0]}</p>` : ""}</div></div>
  <div class="lines${all ? " all" : ""}">${(all ? a : a.slice(0, 4)).map(row).join("")}</div>${a.length > 4 ? `<button class="sm wide" data-wide="${kk}" aria-expanded="${all}">${all ? t("Show fewer", "Réduire") : t(`Show all ${num(a.length)}`, `Voir les ${num(a.length)}`)}</button>` : ""}
  ${ro ? "" : `<div class="acts"><button class="sm${sure ? " pri" : ""}" data-bulk="isolate" data-k="${kk}"${on && !BUSY ? "" : " disabled"}>${t(`Isolate ${num(on)}`, `Isoler ${num(on)}`)}</button>${sure ? "" : `<button class="sm" data-bulk="ignore" data-k="${kk}"${on && !BUSY ? "" : " disabled"}>${t(`Keep ${num(on)}, I trust them`, `Garder ${num(on)}, je les connais`)}</button>`}<button class="sm plain" data-ticks="${kk}">${on ? t("Untick all", "Tout décocher") : t("Tick all", "Tout cocher")}</button>${sure ? "" : `<p class="mute">${t("Look at the names first: many files with one reason can be a false alarm. You can undo either choice for 10 minutes.", "Regarde d'abord les noms : beaucoup de fichiers pour une même raison peuvent être une fausse alerte. Tu peux annuler ce choix pendant 10 minutes.")}</p>`}</div>`}</section>`;
}
const inGroup = (k) => ST.scan.threats.filter((x) => open_(x) && groupKey(x) === k);
const undoBar = () => (ST.undo ? `<div class="note undo"><span>${ST.undo.kind === "isolate" ? t(`${num(ST.undo.n)} isolated.`, `${num(ST.undo.n)} isolé(s).`) : t(`${num(ST.undo.n)} kept. They won't be reported again.`, `${num(ST.undo.n)} gardé(s). Ils ne seront plus signalés.`)}</span><button class="sm" data-do="undo"${BUSY ? " disabled" : ""}>${t("Undo", "Annuler")}</button></div>` : "");
const harmless = () => ST.quarantine.filter((q) => q.harmless);
const harmlessBar = () => { const n = harmless().length; return n ? `<div class="verdict"><b>${t(`${num(n)} isolated file(s) were false alarms`, `${num(n)} fichier(s) isolé(s) étaient de fausses alertes`)}</b><p>${t("VirusFix checked them again: they are harmless. Putting them back is safe.", "VirusFix les a revérifiés : ils sont sans danger. Tu peux les remettre en place.")}</p><button class="sm pri" data-do="putback"${BUSY ? " disabled" : ""}>${t(n > 1 ? "Put them all back" : "Put it back", n > 1 ? "Tout remettre en place" : "Le remettre en place")}</button></div>` : ""; };
const failNote = (r) => (r.failed ? " " + t(`${num(r.failed)} could not be changed.`, `${num(r.failed)} n'ont pas pu être changés.`) : "");
async function busy(f) { if (BUSY) return; BUSY = true; render(); try { await f(); } finally { BUSY = false; await refresh(); } }

/* ------------------------------ Android ------------------------------ */
const aState = () => { try { return JSON.parse(AND.state()); } catch (_) { return { count: 0, date: 0 }; } };
const aLayers = (s) => `<div class="list"><label class="item"><div><b>${t("Newly installed apps", "Nouvelles applis installées")}</b><br><span class="mute">${t("Checked in the background within about 15 minutes, later if the phone sleeps.", "Vérifiées en arrière-plan en 15 minutes environ, plus tard si le téléphone dort.")}</span></div><input type="checkbox" data-do="bg"${s.background ? " checked" : ""}></label></div>`;
function aStart() {
  if (A && A.running) return;
  A = { running: true, started: Date.now(), n: 0, total: 0, label: "", apps: {}, items: [], at: 0 };
  if (!AND.scan()) { A.running = false; toast(t("A scan is already running.", "Une analyse est déjà en cours.")); }
  render();
}
/** The three opinions on each app put together: virus list, TechFix's spy and adware check, permission profile. */
function aMerge(raw, ioc) {
  const old = raw ? TFThreats.analyze(raw, ioc) : { flagged: [], protectOff: false }, by = {};
  for (const f of old.flagged) by[f.pkg] = { pkg: f.pkg, level: f.level, findings: f.reasons.map((code) => ({ code })) };
  for (const a of Object.values(A.apps)) {
    const x = by[a.pkg] || { pkg: a.pkg, level: "ok", findings: [] }, up = (lv, f) => { x.findings.unshift(f); if (lv === "danger" || x.level !== "danger") x.level = lv; };
    if (!a.store && a.perms) for (const f of VFEngine.permissionRisk(a.perms)) if (f.level !== "info") up(f.level === "danger" ? "danger" : "warn", f);
    if (a.stalker && !x.findings.some((f) => /stalkerware|watchware/.test(f.code))) up(a.stalkerType === "watchware" ? "warn" : "danger", { code: a.stalkerType === "watchware" ? "r_watchware" : "r_stalkerware" });
    if (/anydesk|teamviewer|rustdesk|airdroid|quicksupport|alpemix/i.test(a.pkg) && x.level === "ok") { x.level = "info"; x.findings.unshift({ code: "remoteApp" }); }
    if (a.ours && !a.known && !a.stalker) { delete by[a.pkg]; continue; }
    if (a.maker) up("danger", { code: "maker" });
    if (a.fake) up("danger", { code: "fake" });
    if (a.known) { up("danger", { code: "signature" }); x.known = true; }
    x.label = a.label || (old.labels || {})[a.pkg] || a.pkg;
    if (x.level !== "ok") by[a.pkg] = x;
  }
  const rank = { danger: 0, warn: 1, info: 2 }, trusted = store.get("trusted", []);
  A.items = Object.values(by).filter((x) => x.known || !trusted.includes(x.pkg + ":" + ((A.apps[x.pkg] || {}).hash || ""))).sort((a, b) => rank[a.level] - rank[b.level]);
  A.protectOff = old.protectOff; A.unread = Object.values(A.apps).filter((a) => a.read === false).length;
}
window.VFAndroidEvent = async (kind, d) => {
  if (kind === "appupdate") { if (["home", "settings"].includes(view) && !(A && A.running)) stay(); return; }
  if (kind === "updated") { toast(d.fresh ? t("Virus list updated.", "Liste de virus mise à jour.") : t("The virus list is already the latest one available.", "La liste de virus est déjà la plus récente disponible.")); render(); return; }
  if (kind === "owner") { const f = ownerWait; ownerWait = null; if (f) f(d); return; }
  if (kind === "cleaner") { C = d; if (A && A.items && !A.running) A.items = A.items.filter((x) => AND.installed(x.pkg)); frame(); if (view === "clean") { const y = scrollY; render(); scrollTo(0, y); } return; }
  if (kind === "resumed") { if (RM) { const now = RM.now; setTimeout(() => { if (!RM || RM.now !== now) return; if (!AND.installed(now)) RM.done++; removeNext(); }, 700); } else if (view === "clean") cleanAsk(); return; }
  if (kind === "test") { TEST = d.ok ? t(`${d.mb.toFixed(1)} MB checked in ${secs(d.ms)}. A test alert was sent: if you did not see it, notifications are blocked.`, `${d.mb.toFixed(1)} Mo vérifiés en ${secs(d.ms)}. Une alerte d'essai a été envoyée : si tu ne l'as pas vue, les notifications sont bloquées.`) : t("The check did not work on this phone.", "La vérification n'a pas fonctionné sur ce téléphone."); if (view === "limits") render(); return; }
  if (!A) return;
  if (kind === "progress") { A.n = d.n; A.total = d.total; A.label = d.label; if (view === "home" || view === "scan") render(); }
  if (kind === "app") { A.apps[d.pkg] = d; if (d.known) A.items.push({ pkg: d.pkg, level: "danger" }); }
  if (kind === "done") {
    let ioc = null; try { ioc = await TFThreats.loadIoc(); } catch (_) {}
    aMerge(PHONE ? PHONE.threatScan() : "", ioc);
    A.running = false; A.n = d.n; A.total = d.total; A.cancelled = d.cancelled; A.failed = d.failed; if (!d.cancelled && !d.failed) A.at = Date.now();
    store.set("phone", { at: A.at, total: A.total, items: A.items, apps: A.items.reduce((o, x) => (o[x.pkg] = { hash: (A.apps[x.pkg] || {}).hash }, o), {}), protectOff: A.protectOff, unread: A.unread });
    if (view === "home") view = "scan"; render();
  }
};
function aScan() {
  if (A && A.running) return scanning();
  if (!A || !(A.at || A.cancelled || A.failed)) return `<h2>${t("Scan my apps", "Analyser mes applis")}</h2><p>${t("Each installed app is compared with the virus list and the list of spy apps, and VirusFix looks at what it is allowed to do.", "Chaque appli installée est comparée à la liste de virus et à celle des applis espionnes, et VirusFix regarde ce qu'elle a le droit de faire.")}</p><button class="pri" data-scan="phone">${t("Start", "Lancer")}</button>`;
  const w = threats(), info = A.items.filter((x) => x.level === "info");
  const row = (x) => `<div class="item"><span class="dot ${x.level}"></span><div><b>${esc(x.label || x.pkg)}</b><div class="path">${esc(x.pkg)}</div><ul>${x.findings.map((f) => `<li>${say(f)}</li>`).join("")}</ul></div><div class="row"><button class="sm${x.level === "danger" ? " pri" : ""}" data-un="${esc(x.pkg)}">${t("Uninstall", "Désinstaller")}</button><button class="sm" data-app="${esc(x.pkg)}">${t("Its settings", "Ses réglages")}</button>${x.known ? "" : `<button class="sm" data-trust="${esc(x.pkg)}">${t("I trust it", "Je la connais")}</button>`}</div></div>`;
  return `<h2>${A.failed ? t("The scan could not finish", "L'analyse n'a pas pu se terminer") : A.cancelled ? t("Scan stopped", "Analyse arrêtée") : w.length ? t(`${w.length} app(s) to look at`, `${w.length} appli(s) à regarder`) : t("No threat found", "Aucune menace trouvée")}</h2><p class="mute">${t(`${num(A.total)} apps`, `${num(A.total)} applis`)}${A.at ? ", " + when(A.at) : ""}.${A.unread ? " " + t(`${A.unread} could not be read.`, `${A.unread} illisibles.`) : ""}</p>
  ${A.protectOff ? `<div class="verdict warn"><b>${t("Google Play Protect is off", "Google Play Protect est désactivé")}</b><p>${t("It is Android's own antivirus. Keep it on together with VirusFix.", "C'est l'antivirus d'Android. Garde-le actif avec VirusFix.")}</p><button class="sm" data-set="play-protect">${t("Open Play Protect", "Ouvrir Play Protect")}</button></div>` : ""}
  ${w.length ? `<div class="list">${w.map(row).join("")}</div><p class="mute" style="margin-top:12px">${t("If an app refuses to uninstall, remove its administrator right first.", "Si une appli refuse d'être désinstallée, enlève d'abord son droit d'administrateur.")} <button class="sm" data-set="device-admin">${t("Open administrators", "Ouvrir les administrateurs")}</button></p>` : ""}
  ${info.length ? `<h3>${t("Good to know", "Bon à savoir")}</h3><div class="list">${info.map(row).join("")}</div>` : ""}<p style="margin-top:20px"><button data-scan="phone">${t("Scan again", "Analyser à nouveau")}</button></p>`;
}

/* ------------------------------ clean-up: pop-ups and unwanted apps (Android) ------------------------------ */
let C = null, RM = null; const picked = new Set();
const cleanAsk = () => AND.cleaner();
// Names only Google, Android or the maker of the phone uses. An app the person installed under one of them is an imitation.
const SYSTEM_NAME = /^(google( play( store| services)?| home| settings)?|play store|(android )?(system|settings|update|security)( ?(ui|update|service|webview))?|chrome|param[eè]tres|r[eé]glages|services google( play)?|mise à jour( système)?)$/i;
const MAKER = /^(com\.google\.|com\.android\.|com\.samsung\.|com\.sec\.|com\.chrome|com\.microsoft\.|com\.facebook\.|com\.whatsapp|com\.instagram|com\.discord|com\.spotify\.)/;
// The apps that most often bring pop-ups after free games, seen at repair counters. Only counts beside another sign.
const CARRIER = /scan|pdf|qr.?(code|reader)|clean|boost|flash.?light|torch|wallpaper|ringtone|emoji|junk|battery|nettoy|lecteur/i;
const NOTED = {
  known: ["Virus found", "Virus trouvé"], spy: ["Spy app found", "Appli espionne trouvée"], trojan: ["Rights of a banking trojan", "Droits d'un cheval de Troie bancaire"], maker: ["Same author as a caught virus", "Même auteur qu'un virus attrapé"], fake: ["Pretended to be VirusFix", "Se faisait passer pour VirusFix"],
  owner: ["Someone tried to weaken the protection. The owner did not confirm", "Quelqu'un a essayé d'affaiblir la protection. Le propriétaire n'a pas confirmé"], hid: ["Hid its icon", "A caché son icône"], back: ["Came back after its removal", "Revenue après sa suppression"], new: ["Newly installed", "Nouvellement installée"], over: ["Got the right to cover the screen", "A reçu le droit de couvrir l'écran"]
};
const journal = () => (C.log && C.log.length ? `<h3>🦁 ${t("Bodyguard's journal", "Journal du garde du corps")}</h3><p class="mute">${t("What VirusFix noticed and what you answered. An app you accept stays watched.", "Ce que VirusFix a remarqué et ce que tu as répondu. Une appli que tu acceptes reste surveillée.")}</p><div class="list">${C.log.slice(0, 15).map((e) => `<div class="item"><div><b>${esc(e.label || e.pkg)}</b><div class="path">${when(e.t)} · ${(NOTED[e.why] || [e.why, e.why])[L === "fr" ? 1 : 0]}</div></div><span class="mute">${e.why === "owner" ? "" : e.answer === "yes" ? t("You said it was you", "Tu as dit que c'était toi") : AND.installed(e.pkg) ? t("Still installed", "Encore installée") : t("Removed", "Enlevée")}</span></div>`).join("")}</div>` : "");
function cleanWhy(a) {
  if (a.ours) return { score: 0, why: [] };
  const w = [], name = String(a.label || "").replace(/[\s\u200b-\u200f\u2060\ufeff\u00ad\u3164\u2800]/g, "");
  if (!name) w.push([6, "c_blank"]); else if (SYSTEM_NAME.test(a.label.trim()) && !MAKER.test(a.pkg)) w.push([8, "c_fake"]);
  if (a.back) w.push(a.byLabel ? [5, "c_back", a.byLabel] : [5, "c_back0"]);
  if (a.icon === false) w.push([a.overlay || !a.store ? 5 : 2, "c_hidden"]);
  if (a.overlay && !MAKER.test(a.pkg)) w.push([a.store ? 2 : 4, "c_overlay"]);
  if (a.admin && !MAKER.test(a.pkg)) w.push([2, "c_admin"]);
  if (w.length && CARRIER.test(a.pkg + " " + a.label)) w.push([1, "c_carrier"]);
  if (!a.store && w.length) w.push([1, a.by ? "c_by" : "c_file", a.byLabel]);
  if (w.length && Date.now() - a.at < 21 * 86400000) w.push([2, "c_new", day(a.at)]);
  return { score: w.reduce((n, x) => n + x[0], 0), why: w.map(([, code, detail]) => ({ code, detail })) };
}
const mb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + (L === "fr" ? " Go" : " GB") : Math.round(n / 1e6) + (L === "fr" ? " Mo" : " MB"));
function cleanRow(a, why, extra) {
  return `<div class="item"><input type="checkbox" class="pick" data-pick="${esc(a.pkg)}" aria-label="${esc(a.label)}"${picked.has(a.pkg) ? " checked" : ""}><div><b>${esc(String(a.label).trim() || t("(no name)", "(sans nom)"))}</b><div class="path">${esc(extra || a.pkg)}</div>${why && why.length ? `<ul>${why.map((f) => `<li>${say(f)}</li>`).join("")}</ul>` : ""}</div><button class="sm" data-app="${esc(a.pkg)}">${t("Info", "Infos")}</button></div>`;
}
VIEWS.clean = () => {
  const head = `<h2>${t("Pop-ups and unwanted apps", "Pop-ups et applis indésirables")}</h2>`;
  if (!C) { cleanAsk(); return `${head}<p class="mute">${t("Looking at your apps…", "Je regarde tes applis…")}</p>`; }
  const apps = C.apps || [], seen = new Set(), judged = apps.map((a) => [a, cleanWhy(a)]).filter(([, j]) => j.score >= 2).sort((x, y) => y[1].score - x[1].score);
  const first = judged.filter(([, j]) => j.score >= 5), others = judged.filter(([, j]) => j.score < 5); judged.forEach(([a]) => seen.add(a.pkg));
  const fresh = apps.filter((a) => !seen.has(a.pkg) && Date.now() - a.at < 7 * 86400000).sort((x, y) => y.at - x.at); fresh.forEach((a) => seen.add(a.pkg));
  const idle = C.usage ? apps.filter((a) => !seen.has(a.pkg) && a.size > 5e7 && a.icon !== false && Date.now() - Math.max(a.last || 0, a.at) > 60 * 86400000).sort((x, y) => y.size - x.size).slice(0, 15) : [];
  const know = Object.fromEntries(apps.map((a) => [a.pkg, a]));
  const pop = C.usage ? (C.recent && C.recent.length ? `<div class="list">${C.recent.slice(0, 8).map((r) => `<div class="item"><div><b>${esc(r.label)}</b><div class="path">${new Date(r.t).toLocaleTimeString(L === "fr" ? "fr-CA" : "en-CA", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}${r.over ? " · " + t("appeared over ", "apparue par-dessus ") + esc(r.over) : ""}</div></div>${know[r.pkg] ? `<button class="sm" data-un="${esc(r.pkg)}">${t("Uninstall", "Désinstaller")}</button>` : `<span class="mute">${t("Part of the phone", "Fait partie du téléphone")}</span>`}</div>`).join("")}</div>` : `<p class="mute">${t("No app came to the screen in the last hour.", "Aucune appli n'est apparue à l'écran depuis une heure.")}</p>`)
    : `<div class="note"><p>${t("When a pop-up appears, VirusFix can tell you which app was on the screen. Android asks you to allow “Usage access” for that. It stays on this phone.", "Quand un pop-up apparaît, VirusFix peut te dire quelle appli était à l'écran. Pour ça, Android te demande d'autoriser « Accès aux données d'utilisation ». Ça reste sur ce téléphone.")}</p>${C.restricted ? `<ol><li>${t("Tap “Allow it” and turn the switch on. Android answers “App was denied access”: that is normal for an app that does not come from the Play Store.", "Touche « L'autoriser » et active l'interrupteur. Android répond que l'accès a été refusé : c'est normal pour une appli qui ne vient pas du Play Store.")}</li><li>${t("Open VirusFix's page below, tap the three dots at the top right, then “Allow restricted settings”.", "Ouvre la page de VirusFix ci-dessous, touche les trois points en haut à droite, puis « Autoriser les paramètres restreints ».")}</li><li>${t("Come back here and tap “Allow it” again.", "Reviens ici et touche encore « L'autoriser ».")}</li></ol><p class="mute">${t("This is the only right VirusFix needs that Android restricts this way.", "C'est le seul droit utile à VirusFix qu'Android limite ainsi.")}</p>` : ""}<div class="row"><button class="sm pri" data-do="usage">${t("Allow it", "L'autoriser")}</button>${C.restricted ? `<button class="sm" data-app="${esc(C.self)}">${t("Open VirusFix's page", "Ouvrir la page de VirusFix")}</button>` : ""}</div></div>`;
  const list = (title, note, rows) => rows.length ? `<h3>${title}</h3>${note ? `<p class="mute">${note}</p>` : ""}<div class="list">${rows.join("")}</div>` : "";
  const sel = apps.filter((a) => picked.has(a.pkg)), sum = sel.reduce((n, a) => n + (a.size || 0), 0);
  return `${head}<h3>${t("Which app was that?", "C'était quelle appli ?")}</h3>${C.usage ? `<p class="mute">${t("Just had a pop-up? The app behind it is probably near the top.", "Un pop-up vient d'apparaître ? L'appli responsable est sans doute en haut.")} <button class="sm" data-do="again">${t("Look again", "Revérifier")}</button></p>` : ""}${pop}
  ${list(t("Look at these first", "Regarde celles-ci en premier"), t("They behave like the apps that cause pop-ups. If you know one and use it, keep it.", "Elles se comportent comme les applis à pop-ups. Si tu en connais une et t'en sers, garde-la."), first.map(([a, j]) => cleanRow(a, j.why)))}
  ${list(t("Special rights", "Droits spéciaux"), t("Often normal. Check that you know them.", "Souvent normal. Vérifie que tu les connais."), others.map(([a, j]) => cleanRow(a, j.why)))}
  ${list(t("Added in the last 7 days", "Ajoutées depuis 7 jours"), "", fresh.map((a) => cleanRow(a, null, day(a.at) + (a.byLabel ? " · " + t("by ", "par ") + a.byLabel : ""))))}
  ${list(t("Big and not used for 2 months", "Grosses et pas utilisées depuis 2 mois"), "", idle.map((a) => cleanRow(a, null, mb(a.size))))}
  ${!first.length && !others.length && !fresh.length && !idle.length ? `<p>${t("Nothing unusual among your apps.", "Rien d'inhabituel parmi tes applis.")}</p>` : ""}
  ${sel.length ? `<div class="bar"><button class="pri" data-do="remove">${t(`Remove ${sel.length} app(s)`, `Enlever ${sel.length} appli(s)`)}${sum ? " · " + mb(sum) : ""}</button><span class="mute">${t("Android asks you to confirm each one.", "Android te demande de confirmer chacune.")}</span></div>` : ""}
  ${journal()}<h3>${t("Still paying?", "Tu paies encore ?")}</h3><p class="mute">${t("Removing an app does not stop its subscription.", "Enlever une appli n'arrête pas son abonnement.")}</p><a class="btn" href="https://play.google.com/store/account/subscriptions">${t("See my subscriptions", "Voir mes abonnements")}</a>`;
};
function removeNext() { const p = RM.left.shift(); if (!p) { const n = RM.done; RM = null; picked.clear(); toast(t(`${n} app(s) removed.`, `${n} appli(s) enlevée(s).`)); cleanAsk(); return; } RM.now = p; AND.ban(p); PHONE.uninstall(p); }

/* ------------------------------ check a link, a message, a file ------------------------------ */
VIEWS.check = () => `<h2>${t("Check before you open", "Vérifie avant d'ouvrir")}</h2><p class="mute">${t("A link, an email, a text message or a file. Nothing you check leaves this device.", "Un lien, un courriel, un texto ou un fichier. Rien de ce que tu vérifies ne quitte cet appareil.")}</p>
  <label for="ck" class="mute">${t("Link or message", "Lien ou message")}</label><textarea id="ck" placeholder="${t("Paste it here…", "Colle-le ici…")}"></textarea><p style="margin-top:10px"><button class="pri" data-do="check">${t("Check it", "Vérifier")}</button></p>
  <div class="drop" id="drop"><p>${t("Drop a file here, or", "Dépose un fichier ici, ou")}</p><button type="button" data-do="pick">${t("Choose a file", "Choisir un fichier")}</button><input type="file" id="file" multiple hidden></div><div id="out" aria-live="polite">${checkHtml}</div>`;
function verdict(name, v, okText) {
  const lv = v.level === "danger" ? "danger" : v.level === "warn" ? "warn" : "ok";
  const h = lv === "danger" ? t("Dangerous", "Dangereux") : lv === "warn" ? t("Be careful", "Prudence") : okText;
  return `<div class="verdict ${lv}"><b>${h}</b><div class="path">${esc(name)}</div>${v.findings.length ? `<ul>${v.findings.slice(0, 8).map((f) => `<li>${say(f)}</li>`).join("")}</ul>` : ""}${v.signer ? `<p class="mute">${t("Signed by", "Signé par")} ${esc(v.signer)}</p>` : ""}</div>`;
}
const show = (h) => { checkHtml = h; const o = $("#out"); if (o) o.innerHTML = h; };
const FEED = "https://fisbal.github.io/oi1/shield/h/";
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (b) => (crypto.subtle ? hex(await crypto.subtle.digest("SHA-256", b)) : null);
/** World list of dangerous sites: only the first two letters of the site's fingerprint are ever asked for. */
async function listed(host) {
  const keys = [host]; let cur = host; const site = VFRules.siteOf(host);
  while (cur !== site && cur.includes(".") && keys.length < 8) { cur = cur.slice(cur.indexOf(".") + 1); keys.push(cur); }
  let known = true;
  for (const k of keys) { try { const h = await sha(new TextEncoder().encode(k)), r = await fetch(FEED + h.slice(0, 2) + ".txt"); if (!r.ok) throw 0; if ((await r.text()).split("\n").includes(h.slice(2, 16))) return { hit: true, known }; } catch (_) { known = false; } }
  return { hit: false, known };
}
async function checkUrl(u) {
  if (PC) return call("check-url", { url: u });
  const v = VFRules.checkLink(u); if (!v.host) return v;
  const l = await listed(v.host); if (l.hit) { v.findings.unshift({ level: "danger", code: "listed" }); v.level = "danger"; } v.offline = !l.known; return v;
}
async function checkText() {
  const x = $("#ck").value.trim(); if (!x) return;
  show(`<p class="mute">${t("Checking…", "Vérification…")}</p>`);
  const trap = VFRules.pasteTrap(x); if (trap) { show(verdict(x.slice(0, 120), { level: trap.level, findings: [{ code: "paste" }] }, "")); return; }
  const links = VFRules.linksIn(x).slice(0, 8); if (!links.length && /^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(x)) links.push(x);
  if (!links.length && /^(javascript|data|vbscript|file|ms-[a-z-]+|search-ms):/i.test(x)) links.push(x);
  const out = []; for (const u of links) { const v = await checkUrl(u); out.push(verdict(v.host || u, v, t("No danger sign found", "Aucun signe de danger")) + (v.offline ? `<p class="mute">${t("The list of dangerous sites could not be reached: only the address itself was checked.", "La liste des sites dangereux est injoignable : seule l'adresse a été vérifiée.")}</p>` : "")); }
  const s = VFRules.checkText(x);
  if (s.level !== "ok") out.unshift(verdict(t("This message looks like a scam", "Ce message ressemble à une arnaque"), s, t("Some signs, not enough to say", "Quelques signes, pas assez pour conclure")));
  else if (!links.length) out.push(verdict(x.slice(0, 80), s, t("No scam sign found", "Aucun signe d'arnaque")));
  show(out.join("") + `<p class="mute">${t("New traps appear every day: no sign found is not a guarantee. When in doubt, contact the company yourself.", "De nouveaux pièges apparaissent chaque jour : aucun signe n'est pas une garantie. Dans le doute, contacte toi-même l'entreprise.")}</p>`);
}
let sigP = null; const sig = () => sigP || (sigP = fetch("sig/signatures.bin").then((r) => { if (!r.ok) throw new Error("list"); return r.arrayBuffer(); }).then((b) => new VFEngine.SigDB(new Uint8Array(b))).catch(() => { sigP = null; return null; }));
async function checkFiles(files) {
  const out = []; show(`<p class="mute">${t("Checking…", "Vérification…")}</p>`);
  for (const f of [...files].slice(0, 20)) {
    let v = null, full = true;
    try {
      const p = PC && PC.pathOf(f);
      if (p) { v = await call("check-path", { path: p }); if (v.error) v = null; }
      else if (f.size > 200 * 1048576) { out.push(verdict(f.name, { level: "warn", findings: [] }, "").replace(t("Be careful", "Prudence"), t("Too big to check here (over 200 MB)", "Trop gros pour être vérifié ici (plus de 200 Mo)"))); continue; }
      else { const db = await sig(); full = !!db; v = await VFEngine.inspect(f.name, new Uint8Array(await f.arrayBuffer()), { sha256: sha, sig: db }); }
    } catch (_) {}
    out.push(v ? verdict(f.name, v, t("No threat found", "Aucune menace trouvée")) + (full ? "" : `<p class="mute">${t("The virus list could not be loaded.", "La liste de virus n'a pas pu être chargée.")}</p>`) : `<div class="verdict warn"><b>${t("Could not read", "Lecture impossible")}</b><div class="path">${esc(f.name)}</div></div>`); show(out.join(""));
  }
}
function wireDrop() {
  const d = $("#drop"), f = $("#file"); f.onchange = () => { if (f.files.length) checkFiles(f.files); f.value = ""; };
  d.ondragover = (e) => { e.preventDefault(); d.classList.add("over"); }; d.ondragleave = () => d.classList.remove("over"); d.ondrop = (e) => { e.preventDefault(); d.classList.remove("over"); checkFiles(e.dataTransfer.files); };
}

/* ------------------------------ activity and quarantine (PC) ------------------------------ */
function eventRow(e) {
  const T = {
    file: () => [(e.action === "quarantined" ? t("Isolated: ", "Isolé : ") : e.action === "defender" ? t("Removed by Defender: ", "Supprimé par Defender : ") : t("Careful: ", "Prudence : ")) + e.name, e.findings], program: () => [t("Virus stopped: ", "Virus arrêté : ") + e.name, e.findings], link: () => [t("Dangerous link copied: ", "Lien dangereux copié : ") + e.host, e.findings], scam: () => [t("Copied text looks like a scam", "Le texte copié ressemble à une arnaque"), e.findings],
    clipper: () => [t("A program swapped your copied wallet address. VirusFix put it back.", "Un programme a remplacé ton adresse de portefeuille copiée. VirusFix l'a remise."), []], paste: () => [e.level === "danger" ? t("Trap command removed from your clipboard", "Commande piégée retirée du presse-papiers") : t("You copied a command that downloads and runs something", "Tu as copié une commande qui télécharge et lance quelque chose"), []], remote: () => [t("Remote control opened: ", "Contrôle à distance ouvert : ") + e.name, []], usb: () => [t("USB key ", "Clé USB ") + e.drive + " " + (e.label || ""), e.findings], startup: () => [t("New at start-up: ", "Nouveau au démarrage : ") + ((e.item || {}).name || ""), []],
    trap: () => [e.name ? t("Trap: this program was rewriting files and was stopped: ", "Piège : ce programme réécrivait des fichiers et a été arrêté : ") + e.name : t("Trap: something rewrote a decoy, and could not be identified. Run a full scan.", "Piège : quelque chose a réécrit un leurre, sans pouvoir être identifié. Lance une analyse complète."), []],
    avOff: () => [t("No antivirus is on any more. It was: ", "Plus aucun antivirus n'est actif. C'était : ") + e.name, []], avOld: () => [t("Not up to date: ", "Pas à jour : ") + e.name, []], avTwo: () => [t("Two antivirus on at the same time: ", "Deux antivirus actifs en même temps : ") + e.name, []], avSelf: () => [t(`${e.name} stopped a VirusFix file (${e.what || "?"}). Reinstall VirusFix from its official page.`, `${e.name} a arrêté un fichier de VirusFix (${e.what || "?"}). Réinstalle VirusFix depuis sa page officielle.`), []],
    owner: () => [t("Someone tried to weaken the protection. The owner did not confirm.", "Quelqu'un a essayé d'affaiblir la protection. Le propriétaire n'a pas confirmé."), []],
    realtime: () => [t("Windows' real-time protection was turned off", "La protection en temps réel de Windows a été coupée"), []], hosts: () => [t("The hosts file was changed", "Le fichier hosts a été modifié"), []], proxy: () => [t("A proxy now intercepts your connection", "Un proxy intercepte maintenant ta connexion"), []], scan: () => [t("Threats found by a scan", "Menaces trouvées par une analyse"), []]
  }, [title, f] = (T[e.kind] || (() => [e.kind, []]))();
  const more = e.kind === "startup" ? (e.item || {}).cmd : e.kind === "hosts" ? (e.lines || []).join(" · ") : e.kind === "proxy" ? e.server || e.pac : e.kind === "paste" ? (e.sample || "").slice(0, 200) : (e.path || "") + (e.ms && e.action === "quarantined" ? " · " + secs(e.ms) : "");
  const b = e.kind === "startup" && e.removable && !e.removed ? `<button class="sm" data-unstart="${e.id}">${t("Remove from start-up", "Retirer du démarrage")}</button>` : e.kind === "paste" && e.cleared ? `<button class="sm" data-recopy="${e.id}">${t("It was mine, copy it again", "C'était à moi, la recopier")}</button>` : e.kind === "realtime" ? `<button class="sm pri" data-hard="realtime">${t("Turn it back on", "La réactiver")}</button>` : "";
  return `<div class="item"><span class="dot ${e.level}"></span><div><b>${esc(title)}</b><div class="path">${when(e.t)}${more ? " · " + esc(more) : ""}</div>${f && f.length ? `<ul>${f.slice(0, 5).map((x) => `<li>${say(x)}</li>`).join("")}</ul>` : ""}${e.removed ? `<span class="mute">${t("Removed from start-up", "Retiré du démarrage")}</span>` : ""}</div><div class="row">${b}<button class="sm" data-dis="${e.id}">${t("Hide", "Masquer")}</button></div></div>`;
}
VIEWS.activity = () => !ST ? "" : `<h2>${t("Activity", "Activité")}</h2>${ST.events.length ? `<div class="list">${ST.events.map(eventRow).join("")}</div>${ST.events.length > 3 ? `<p style="margin-top:10px"><button class="sm" data-dis="all">${t("Hide all", "Tout masquer")}</button></p>` : ""}` : `<p class="mute">${t("Nothing dangerous so far. What VirusFix stops or notices appears here.", "Rien de dangereux pour l'instant. Ce que VirusFix arrête ou remarque apparaît ici.")}</p>`}
  <h3>${t("Quarantine", "Quarantaine")}</h3>${harmlessBar()}${undoBar()}${ST.quarantine.length ? `<div class="list">${(WIDE.has("q") ? ST.quarantine : ST.quarantine.slice(0, 20)).map((q) => `<div class="item">${ST.quarantine.length > 1 ? `<input type="checkbox" class="pick" data-qpick="${q.id}" aria-label="${esc(q.name)}"${QPICK.has(q.id) ? " checked" : ""}>` : ""}<div><b>${esc(q.name)}</b><div class="path">${when(q.at)} · ${esc(q.orig)}</div>${q.certain ? `<div class="mute">${t(`Vaccine kept. Destroyed for good on ${day(q.at + ST.keepDays * 86400000)}`, `Vaccin gardé. Détruit pour de bon le ${day(q.at + ST.keepDays * 86400000)}`)}</div>` : ""}<ul>${(q.codes || []).slice(0, 3).map((c) => `<li>${say({ code: c })}</li>`).join("")}</ul></div><div class="row"><button class="sm" data-res="${q.id}">${t("Restore", "Restaurer")}</button><button class="sm no" data-del="${q.id}">${t("Delete", "Supprimer")}</button></div></div>`).join("")}</div>${quarantineBar()}` : `<p class="mute">${t("Empty. Isolated files are encrypted here and cannot run.", "Vide. Les fichiers isolés y sont chiffrés et ne peuvent pas s'exécuter.")}</p>`}`;

/* ------------------------------ settings ------------------------------ */
VIEWS.settings = () => {
  if (P === "android") { const s = aState(); return `<h2>${t("Settings", "Réglages")}</h2>${updateCard()}${aLayers(s)}${acc()}<h3>${t("Virus list", "Liste de virus")}</h3><p class="mute">${t(`${num(s.count)} entries, ${day(s.date)}. Updated by itself.`, `${num(s.count)} entrées, ${day(s.date)}. Mise à jour toute seule.`)}</p><button data-do="update">${t("Update the list", "Mettre à jour la liste")}</button>${s.vaccines ? `<h3>${t("Vaccines", "Vaccins")}</h3><p class="mute">${t(`${s.vaccines} virus author(s) remembered on this phone. Any new app by them raises an alert.`, `${s.vaccines} auteur(s) de virus mémorisé(s) sur ce téléphone. Toute nouvelle appli de leur part donne l'alerte.`)}</p><button class="sm" data-do="forget">${t("Forget them", "Les oublier")}</button>` : ""}${limitsLink()}
    <h3>${t("Android's own protections", "Protections d'Android")}</h3><div class="row"><button data-set="play-protect">Play Protect</button><button data-set="system-update">${t("System update", "Mise à jour du système")}</button><button data-set="unknown-sources">${t("Unknown sources", "Sources inconnues")}</button><button data-set="accessibility">${t("Accessibility", "Accessibilité")}</button></div>${honest()}`; }
  if (!ST) return "";
  const win = ST.platform === "windows";
  return `<h2>${t("Settings", "Réglages")}</h2>${updateCard()}<div class="list"><label class="item"><div><b>${t("Live protection", "Protection en direct")}</b><br><span class="mute">${t("Keeps watching with the window closed, and starts with the computer.", "Continue fenêtre fermée, et démarre avec l'ordinateur.")}</span></div><input type="checkbox" data-do="onoff"${ST.on ? " checked" : ""}></label>
  <div class="item"><div><b>${t("Automatic quick scan", "Analyse rapide automatique")}</b><br><span class="mute">${t("Runs when you are not using the computer.", "Se lance quand tu n'utilises pas l'ordinateur.")}</span></div><select data-do="schedule" aria-label="${t("Automatic quick scan", "Analyse rapide automatique")}">${[["daily", t("Every day", "Chaque jour")], ["weekly", t("Every week", "Chaque semaine")], ["off", t("Never", "Jamais")]].map(([v, n]) => `<option value="${v}"${ST.schedule === v ? " selected" : ""}>${n}</option>`).join("")}</select></div></div>${acc()}
  <h3>${t("Lists", "Listes")}</h3><p class="mute">${t("Known malware", "Virus connus")}: ${num(ST.signatures.count)}, ${day(ST.signatures.date)}.${ST.feed ? ` ${t("Dangerous sites", "Sites dangereux")}: ${num(ST.feed.count)}, ${day(ST.feed.updated)}.` : ""} ${t("Updated by themselves.", "Mises à jour toutes seules.")}${ST.signatures.ours ? ` ${t(`${num(ST.signatures.ours)} official MartinB app files are trusted, by their exact fingerprint.`, `${num(ST.signatures.ours)} fichiers officiels des applis MartinB sont reconnus, par leur empreinte exacte.`)}` : ""}</p><button data-do="update">${t("Update the lists", "Mettre à jour les listes")}</button>
  ${win ? `<h3>${t("Make Windows stronger", "Renforcer Windows")}</h3><div class="list"><div class="item"><div><b>${t("Harden Microsoft Defender", "Renforcer Microsoft Defender")}</b><br><span class="mute">${t("Blocks dangerous sites in every program and unwanted software. One administrator approval.", "Bloque les sites dangereux dans tous les programmes et les logiciels indésirables. Une autorisation administrateur.")}</span></div><div class="row"><button class="sm" data-hard="windows">${t("Turn on", "Activer")}</button></div></div><div class="item"><div><b>${t("Protect my folders from ransomware", "Protéger mes dossiers des rançongiciels")}</b><br><span class="mute">${t("Unknown programs can no longer change your documents. Some games or apps may need your permission.", "Un programme inconnu ne peut plus modifier tes documents. Certains jeux ou applis peuvent demander ta permission.")}</span></div><div class="row"><button class="sm" data-hard="folders">${t("Turn on", "Activer")}</button><button class="sm" data-hard="folders-off">${t("Turn off", "Désactiver")}</button></div></div></div>` : ""}${ST.trapDirs.length ? `<h3>${t("Where the trap is", "Où est le piège")}</h3><p class="mute">${t("Hidden folders with decoy documents. Leave them there; switching the trap off removes them.", "Des dossiers cachés avec des documents leurres. Laisse-les ; couper le piège les enlève.")}</p>${ST.trapDirs.map((d) => `<div class="path">${esc(d)}</div>`).join("")}` : ""}${limitsLink()}${honest()}`;
};
const honest = () => `<h3>${t("What VirusFix does and does not do", "Ce que VirusFix fait et ne fait pas")}</h3><p class="mute">${P === "android" ? t("VirusFix checks apps, links and files. Android does not let any antivirus change or remove another app without you, so you confirm each removal. Keep Google Play Protect on.", "VirusFix vérifie les applis, les liens et les fichiers. Android ne laisse aucun antivirus modifier ou enlever une autre appli sans toi, donc tu confirmes chaque suppression. Garde Google Play Protect actif.")
  : ST.platform === "windows" ? t("VirusFix runs alongside Microsoft Defender and does not replace it. It has not been tested by an independent laboratory yet. No antivirus finds everything: keep a backup of what matters.", "VirusFix fonctionne à côté de Microsoft Defender et ne le remplace pas. Il n'a pas encore été testé par un laboratoire indépendant. Aucun antivirus ne trouve tout : garde une sauvegarde de ce qui compte.") : t("On a Mac, VirusFix scans, checks downloads and copied links. The USB, start-up and program guards exist on Windows only.", "Sur Mac, VirusFix analyse, et vérifie les téléchargements et les liens copiés. Les gardes USB, démarrage et programmes n'existent que sur Windows.")}</p>
  <p class="mute">${t("Virus list built from public research: ", "Liste de virus tirée de la recherche publique : ")}malicious-hash (Romain Marcoux: MalwareBazaar, URLhaus), signature-base (Florian Roth, github.com/Neo23x0/signature-base), ESET, Echap.</p>${legal()}`;
/* ------------------------------ what works on this device ------------------------------ */
const ST_WORD = { ok: ["Works", "Fonctionne"], off: ["Off", "Coupé"], wait: ["Starting", "Démarrage"], no: ["Not allowed by the system", "Interdit par le système"], ask: ["Needs your permission", "Demande ta permission"], late: ["May be late", "Peut tarder"] };
const LIM = {
  list: ["Known-virus list", "Liste des virus connus"], defender: ["Microsoft Defender active underneath", "Microsoft Defender actif en dessous"], login: ["Starts with the computer", "Démarre avec l'ordinateur"], notes: ["Can warn you with a notification", "Peut t'avertir par une notification"],
  block: ["Blocking a virus before its first second. Only a driver approved by Microsoft or Apple can; Defender does it", "Bloquer un virus avant sa première seconde. Seul un pilote approuvé par Microsoft ou Apple le peut ; Defender le fait"],
  usage: ["Finds the app behind a pop-up", "Trouve l'appli derrière un pop-up"],
  apps: ["Sees the apps you installed", "Voit les applis installées"], background: ["Checks new apps with VirusFix closed", "Vérifie les nouvelles applis, VirusFix fermé"], remove: ["Removing an app without asking you", "Enlever une appli sans te demander"], inside: ["Reading the private files of other apps", "Lire les fichiers privés des autres applis"], before: ["Stopping an app before it is installed. Play Protect does it", "Arrêter une appli avant son installation. Play Protect le fait"]
};
function limitList() {
  if (P === "pc") return LIMITS ? LIMITS.items.map(([k, s]) => [LIM[k] ? k : "", s, LIM[k] ? null : LAY[k][L === "fr" ? 1 : 0][0]]) : [];
  const a = LIMITS || {}, stale = a.jobAt && Date.now() - a.jobAt > 3 * 3600000;
  return [["list", a.list ? "ok" : "off"], ["apps", a.apps ? "ok" : "no", null, a.apps], ["usage", a.usage ? "ok" : "ask"], ["notes", a.notifications ? "ok" : "ask"], ["background", !a.background ? "off" : !a.jobAt ? "wait" : stale || a.bucket >= 40 ? "late" : "ok", null, a.jobAt ? when(a.jobAt) : ""], ["before", "no"], ["remove", "no"], ["inside", "no"]];
}
let LIMITS = null, TEST = "";
const limitName = (k, own) => own || LIM[k][L === "fr" ? 1 : 0], stWord = (s) => ST_WORD[s][L === "fr" ? 1 : 0];
const system = () => (P === "pc" ? LIMITS && LIMITS.system : LIMITS && `${LIMITS.model}, Android ${LIMITS.android} (${LIMITS.patch})`) || "";
VIEWS.limits = () => `<h2>${t("What works on this device", "Ce qui fonctionne sur cet appareil")}</h2><p class="mute">${esc(system())} · VirusFix OS ${esc((LIMITS && LIMITS.version) || "")}</p>
  <div class="list">${limitList().map(([k, s, own, d]) => `<div class="item"><span class="dot ${{ ok: "ok", off: "warn", ask: "warn", late: "warn" }[s] || "info"}"></span><div>${limitName(k, own)}${d ? ` <span class="mute">(${esc(d)})</span>` : ""}</div><span class="mute">${stWord(s)}</span></div>`).join("")}</div>
  <h3>${t("Try it for real", "L'essayer pour de vrai")}</h3><p class="mute">${P === "pc" ? t("VirusFix puts a harmless made-up virus in your Downloads and times how long it takes to lock it away.", "VirusFix met un faux virus sans danger dans tes Téléchargements et mesure le temps pour l'enfermer.") : t("VirusFix times one check and sends you a test alert.", "VirusFix chronomètre une vérification et t'envoie une alerte d'essai.")}</p>${TEST ? `<p><b>${esc(TEST)}</b></p>` : ""}
  <div class="row"><button class="pri" data-do="test">${t("Test now", "Tester")}</button><button data-do="report">${t("Copy this report", "Copier ce rapport")}</button><button data-go="settings">${t("Back", "Retour")}</button></div>
  <p class="mute">${t("The report holds only this list and the model of the device. Nothing is sent by itself.", "Le rapport contient seulement cette liste et le modèle de l'appareil. Rien n'est envoyé tout seul.")}</p>`;
const report = () => [`VirusFix OS ${(LIMITS && LIMITS.version) || ""}`, system(), ...limitList().map(([k, s, own, d]) => `- ${limitName(k, own)}${d ? ` (${d})` : ""}: ${stWord(s)}`), TEST && `${t("Test", "Essai")}: ${TEST}`].filter(Boolean).join("\n");
async function openLimits() { LIMITS = P === "pc" ? await call("limits") : JSON.parse(AND.limits()); go("limits"); }
function quarantineBar() {
  const all = ST.quarantine, n = all.filter((q) => QPICK.has(q.id)).length, dis = n && !BUSY ? "" : " disabled"; if (all.length < 2) return "";
  return `${all.length > 20 ? `<p style="margin-top:10px"><button class="sm" data-wide="q">${WIDE.has("q") ? t("Show fewer", "Réduire") : t(`Show all ${num(all.length)}`, `Voir les ${num(all.length)}`)}</button></p>` : ""}<div class="bar"><button class="sm" data-do="qall">${n === all.length ? t("Untick all", "Tout décocher") : t(`Tick all ${num(all.length)}`, `Cocher les ${num(all.length)}`)}</button><button class="sm" data-many="restore"${dis}>${t(`Restore ${num(n)}`, `Restaurer ${num(n)}`)}</button><button class="sm no" data-many="delete"${dis}>${t(`Delete ${num(n)}`, `Supprimer ${num(n)}`)}</button></div>`;
}
const limitsLink = () => `<h3>${t("Limits of this device", "Limites de cet appareil")}</h3><button data-do="limits">${t("See what works here, and test it", "Voir ce qui fonctionne ici, et tester")}</button>`;
VIEWS.vpn = () => `<div id="vpn"></div>`;
VIEWS.account = () => `<div id="account"></div>`;
const legal = () => (window.VFTeam ? window.VFTeam.legal() : "");
const team = () => (window.VFTeam ? window.VFTeam.card() : "");
const acc = () => (window.VFAccount ? window.VFAccount.card() : "");

/* ------------------------------ the owner's proof ------------------------------ */
// The device asks for the fingerprint, face, PIN or password. On a computer native/main.js asks by itself.
const DENIED = () => t("Not changed: the owner did not confirm.", "Rien changé : le propriétaire n'a pas confirmé.");
let ownerWait = null;
const owner = (why, kind, item) => new Promise((r) => { ownerWait = r; AND.owner(why); }).then((d) => { if (d.none) toast(t("This phone has no screen lock. Set one: without it, anyone can switch off your protection.", "Ce téléphone n'a pas de verrouillage. Mets-en un : sans lui, n'importe qui peut couper ta protection.")); else if (!d.ok) toast(DENIED()); if (window.VFAccount) window.VFAccount.warn(d.ok ? kind : "proof_failed", item); return d.ok; });
const setPC = async (p) => { ST = await call("set", p); if (ST.denied) toast(DENIED()); render(); };

/* ------------------------------ actions ------------------------------ */
const DO = {
  usage: () => AND.askUsage(), again: cleanAsk, remove: () => { RM = { left: [...picked].filter((p) => AND.installed(p)), done: 0 }; removeNext(); },
  limits: openLimits, forget: async () => { if (!(await owner(t("Forget the vaccines", "Oublier les vaccins"), "protection_off"))) return; AND.forget(); toast(t("Forgotten.", "Oubliés.")); render(); },
  async test(e) { e.disabled = true; TEST = t("Testing…", "Essai en cours…"); render(); if (AND) { AND.test(); return; } const r = await call("selfcheck"); TEST = r.ok ? t(`Caught and locked away in ${secs(r.ms)}.`, `Attrapé et enfermé en ${secs(r.ms)}.`) : r.why === "off" ? t("Turn on live protection and the downloads check first.", "Active d'abord la protection en direct et la vérification des téléchargements.") : t("Not caught within 20 seconds. Copy the report and send it to the maker.", "Pas attrapé en 20 secondes. Copie le rapport et envoie-le à l'auteur."); render(); },
  async report() { const x = report(); try { await navigator.clipboard.writeText(x); } catch (_) { const a = document.createElement("textarea"); a.value = x; document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); } toast(t("Report copied.", "Rapport copié.")); },
  on: async () => { ST = await call("set", { on: true }); render(); }, onoff: (e) => setPC({ on: e.checked }), schedule: async (e) => { ST = await call("set", { schedule: e.value }); },
  pause: () => call("pause", { on: !ST.scan.paused }), cancel: () => (PC ? call("cancel") : AND.cancel()), security: () => call("open-security"), check: checkText, pick: () => $("#file").click(), notif: () => AND.notifications(), bg: async (e) => { if (!e.checked && !(await owner(t("Turn off the check of new apps", "Couper la vérification des nouvelles applis"), "protection_off"))) { render(); return; } AND.background(e.checked); },
  appcheck: async (e) => { e.disabled = true; if (AND) { AND.appCheck(); return; } ST = await call("app-check"); stay(); },
  appinstall: async (e) => { e.disabled = true; if (AND) { AND.appInstall(); return; } await call("app-install"); },
  undo: () => busy(async () => { const r = await call("undo"); toast(r.denied ? DENIED() : r.ok ? t(`Undone for ${num(r.n)}.`, `Annulé pour ${num(r.n)}.`) + failNote(r) : t("Too late to undo here. Use the quarantine.", "Trop tard pour annuler ici. Passe par la quarantaine.")); }),
  putback: () => busy(async () => { const r = await call("restore-many", { harmless: true }); toast(t(`${num(r.n)} put back.`, `${num(r.n)} remis en place.`) + failNote(r)); }),
  qall: () => { const all = ST.quarantine, full = all.every((q) => QPICK.has(q.id)); QPICK.clear(); if (!full) all.forEach((q) => QPICK.add(q.id)); stay(); },
  update: async (e) => { e.disabled = true; if (AND) { AND.update(); return; } ST = await call("update"); render(); toast(ST.signatures.error ? t("The virus list could not be updated. The current one stays in use.", "La liste de virus n'a pas pu être mise à jour. L'actuelle reste utilisée.") : t("Lists are up to date.", "Les listes sont à jour.")); }
};
// Redraws without moving the page, the open list or the keyboard's place.
const stay = () => {
  const y = scrollY, box = [...document.querySelectorAll(".lines")].map((x) => x.scrollTop), a = document.activeElement, k = a && ["tick", "qpick", "wide", "ticks"].find((x) => a.dataset && a.dataset[x]), v = k && a.dataset[k];
  render(); document.querySelectorAll(".lines").forEach((x, i) => { x.scrollTop = box[i] || 0; }); if (k) { const e = [...document.querySelectorAll(`[data-${k}]`)].find((x) => x.dataset[k] === v); if (e) e.focus({ preventScroll: true }); } scrollTo(0, y);
};
async function refresh() { ST = await call("get"); stay(); }
document.addEventListener("click", async (ev) => {
  const e = ev.target.closest("button"); if (!e) return; const d = e.dataset;
  if (e.id === "lang") { L = L === "fr" ? "en" : "fr"; store.set("lang", L); checkHtml = ""; if (PC) ST = await call("set", { lang: L }); if (AND) AND.language(L); render(); return; }
  if (d.go) go(d.go); else if (d.do) DO[d.do](e);
  else if (d.scan === "phone") aStart(); else if (d.scan) { ST.scan = await call(d.scan === "folder" ? "scan-folder" : "scan", { kind: d.scan }); if (ST.scan && ST.scan.running) view = "scan"; render(); }
  else if (d.iso) { const x = ST.scan.threats[+d.iso], r = await call("isolate", { path: x.path }); toast(r.ok ? t("Isolated.", "Isolé.") : (ACT[r.action] || [t("Could not be isolated.", "Impossible à isoler."), "Impossible à isoler."])[L === "fr" ? 1 : 0]); refresh(); }
  else if (d.ign) { const r = await call("ignore", { path: ST.scan.threats[+d.ign].path }); if (r.denied) toast(DENIED()); refresh(); }
  else if (d.res) { if (!e.dataset.sure) { e.dataset.sure = 1; e.textContent = t("Really restore?", "Vraiment restaurer ?"); return; } const r = await call("restore", { id: d.res }); toast(r.ok ? t("Restored: ", "Restauré : ") + r.path : r.denied ? DENIED() : t("Could not be restored.", "Impossible à restaurer.")); refresh(); }
  else if (d.del) { if (!e.dataset.sure) { e.dataset.sure = 1; e.textContent = t("Delete for good?", "Supprimer pour de bon ?"); return; } await call("delete", { id: d.del }); refresh(); }
  else if (d.wide) { if (!WIDE.delete(d.wide)) WIDE.add(d.wide); stay(); }
  else if (d.ticks) { const a = inGroup(d.ticks), some = a.some((x) => !OFF.has(x.path)); a.forEach((x) => (some ? OFF.add(x.path) : OFF.delete(x.path))); stay(); }
  else if (d.bulk) { const paths = inGroup(d.k).map((x) => x.path).filter((p) => !OFF.has(p)); busy(async () => { const r = await call("bulk", { op: d.bulk, paths }); toast((d.bulk === "isolate" ? t(`${num(r.n)} isolated.`, `${num(r.n)} isolé(s).`) : t(`${num(r.n)} kept.`, `${num(r.n)} gardé(s).`)) + failNote(r)); }); }
  else if (d.many) { if (!e.dataset.sure) { e.dataset.sure = 1; e.textContent = d.many === "delete" ? t("Delete for good?", "Supprimer pour de bon ?") : t("Really restore?", "Vraiment restaurer ?"); return; } const ids = ST.quarantine.map((q) => q.id).filter((x) => QPICK.has(x)); busy(async () => { const r = await call(d.many + "-many", { ids }); toast(r.denied ? DENIED() : (d.many === "delete" ? t(`${num(r.n)} deleted.`, `${num(r.n)} supprimé(s).`) : t(`${num(r.n)} restored.`, `${num(r.n)} restauré(s).`)) + failNote(r)); if (!r.denied) QPICK.clear(); }); }
  else if (d.dis) { ST = await call("dismiss", { id: d.dis }); render(); }
  else if (d.recopy) { await call("recopy", { id: d.recopy }); toast(t("Copied again.", "Recopiée.")); refresh(); }
  else if (d.unstart) { const r = await call("remove-startup", { id: d.unstart }); toast(r.ok ? t("Removed from start-up.", "Retiré du démarrage.") : t("Could not be changed.", "Impossible à changer.")); refresh(); }
  else if (d.hard) { e.disabled = true; const r = await call("harden", { what: d.hard }); e.disabled = false; toast(r.ok ? t("Done and checked.", "Fait et vérifié.") : t("Not changed. Windows refused or the approval was cancelled.", "Non modifié. Windows a refusé ou l'autorisation a été annulée.")); }
  else if (d.un) PHONE.uninstall(d.un); else if (d.app) PHONE.openApp(d.app); else if (d.set) PHONE.openSettings(d.set);
  else if (d.trust) { const x = A.items.find((i) => i.pkg === d.trust); if (x && x.level === "danger" && !(await owner(t("Trust a dangerous app", "Faire confiance à une appli dangereuse"), "trusted", x.label))) return; const k = d.trust + ":" + ((A.apps[d.trust] || {}).hash || ""); store.set("trusted", [...store.get("trusted", []), k]); A.items = A.items.filter((x) => x.pkg !== d.trust); const s = store.get("phone", null); if (s) { s.items = A.items; store.set("phone", s); } render(); }
});
document.addEventListener("change", async (ev) => { const e = ev.target; if (e.dataset.tick) { if (e.checked) OFF.delete(e.dataset.tick); else OFF.add(e.dataset.tick); stay(); return; } if (e.dataset.qpick) { if (e.checked) QPICK.add(e.dataset.qpick); else QPICK.delete(e.dataset.qpick); stay(); return; } if (e.dataset.pick) { if (e.checked) picked.add(e.dataset.pick); else picked.delete(e.dataset.pick); const y = scrollY; render(); scrollTo(0, y); return; } if (e.dataset.layer) await setPC({ layers: { [e.dataset.layer]: e.checked } }); else if (e.dataset.do) DO[e.dataset.do](e); });
for (const k of ["dragover", "drop"]) document.addEventListener(k, (e) => e.preventDefault()); // a file dropped beside the box must not open

/* ------------------------------ start ------------------------------ */
if (PC) {
  PC.on((kind, d) => {
    if (kind === "open") go(d);
    if (kind === "state") { ST = d; if (!["check", "vpn", "limits", "account"].includes(view) && !(document.activeElement && document.activeElement.tagName === "SELECT") && !$("[data-sure]")) stay(); else frame(); }
    if (kind === "scan" && ST) {
      const was = ST.scan; ST.scan = d;
      const same = was && was.running && d.running && was.threats.length === d.threats.length && was.paused === d.paused && was.stage === d.stage;
      if (same && $("#sc-n")) { $("#sc-n").textContent = t(`${num(d.files)} files checked`, `${num(d.files)} fichiers vérifiés`); $("#sc-c").textContent = d.current; const k = $("#sc-k"); if (k) k.textContent = num(d.skipped); } else if (view === "home" || view === "scan") { if (!d.running && view === "home" && d.threats.length) view = "scan"; render(); }
    }
  });
  render(); refresh();
} else {
  if (AND) {
    const s = store.get("phone", null); if (s) A = Object.assign({ running: false, n: s.total, apps: {} }, s);
    AND.language(L); let left = 0;
    document.addEventListener("visibilitychange", () => { if (document.hidden) { left = Date.now(); return; } if (left && !["check", "clean", "limits", "account"].includes(view) && !(A && A.running)) render(); });
  } else if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  render();
}
