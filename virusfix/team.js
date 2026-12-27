"use strict";
/* The other guards of this device, on the Home screen: Microsoft Defender and the antivirus registered in Windows
   (native/antivirus.js), Google Play Protect and known antivirus apps on Android, and TechFix, which repairs.
   VirusFix looks at them and works beside them; it never switches one off or takes its place.
   Uses app.js at call time (t, esc, num, when, render, go, call, P, PC, AND, PHONE, ST, A). */
window.VFTeam = (() => {
  const LINK = window.MBPartner || null; // TechFix on Android (PartnerBridge.java); on a computer PC.partner
  const TECHFIX = "https://github.com/fisbal/fisbal.github.io/releases/tag/techfix-latest";
  // Known antivirus apps on Android. Only their presence is shown: Android lets no app see what another one caught.
  const APPS = { "com.bitdefender.security": "Bitdefender", "com.bitdefender.antivirus": "Bitdefender", "com.eset.ems2.gp": "ESET", "com.avast.android.mobilesecurity": "Avast", "com.antivirus": "AVG", "com.avira.android": "Avira", "com.kms.free": "Kaspersky", "com.symantec.mobilesecurity": "Norton", "com.wsandroid.suite": "McAfee", "org.malwarebytes.antimalware": "Malwarebytes", "com.sophos.smsec": "Sophos", "com.trendmicro.tmmspersonal": "Trend Micro" };
  let av = null, tf = null, asked = 0;

  async function load() {
    const before = JSON.stringify([av, tf]);
    try { if (PC) [av, tf] = await Promise.all([ST && ST.platform === "windows" ? call("antivirus") : null, PC.partner("state")]); else if (LINK) tf = JSON.parse(LINK.state()); } catch (_) {}
    if (JSON.stringify([av, tf]) !== before && view === "home" && !(ST && ST.scan && ST.scan.running) && !(A && A.running)) { const y = scrollY; render(); scrollTo(0, y); }
  }
  const row = (dot, name, text, btn) => `<div class="item"><span class="dot ${dot}"></span><div><b>${esc(name)}</b><br><span class="mute">${text}</span></div>${btn ? `<div class="row">${btn}</div>` : ""}</div>`;
  const security = (main) => `<button class="sm${main ? " pri" : ""}" data-do="security">${t("Open Windows Security", "Ouvrir Sécurité Windows")}</button>`;

  function guard(g) {
    const n = av.caught.length, c = av.caught[0];
    const caught = !g.defender ? "" : n ? " " + t(`Caught ${num(n)} thing(s) in 30 days, the last one ${when(c.t)}${c.name ? ": " + esc(c.name) : ""}.`, `A attrapé ${num(n)} chose(s) en 30 jours, la dernière ${when(c.t)}${c.name ? " : " + esc(c.name) : ""}.`) : g.on ? " " + t("Caught nothing in the last 30 days.", "N'a rien attrapé dans les 30 derniers jours.") : "";
    if (g.state === "resting") return row("info", g.name, t("Resting, because another antivirus is on. Windows does this by itself.", "Au repos, car un autre antivirus est actif. Windows le fait tout seul.") + caught);
    if (g.on) return row(g.old ? "warn" : "ok", g.name, (g.old ? t("On, but not up to date.", "Actif, mais pas à jour.") : t("On and up to date.", "Actif et à jour.")) + (g.defender && g.tamper === false ? " " + t("Its tamper protection is off.", "Sa protection contre les modifications est coupée.") : "") + caught, g.defender && (g.old || g.tamper === false) ? security() : "");
    return row(av.none ? "danger" : "info", g.name, (g.state === "expired" ? t("Expired: it no longer protects.", "Expiré : il ne protège plus.") : g.state === "paused" ? t("Paused.", "En pause.") : t("Off.", "Coupé.")) + caught, g.defender && av.none ? security(true) : "");
  }
  // Something a virus may have left broken, seen in the last week: the moment to hand over to TechFix.
  const damage = () => PC && ST && ST.events.some((e) => Date.now() - e.t < 7 * 86400000 && (["hosts", "proxy", "realtime", "trap", "program"].includes(e.kind) || (e.kind === "file" && e.action === "quarantined")));
  function techfix() {
    if (P === "web") return row("info", "TechFix", t("The repair app that goes with VirusFix: slow device, crashes, updates, settings.", "L'appli de réparation qui va avec VirusFix : appareil lent, plantages, mises à jour, réglages."), `<a class="btn sm" href="../techfix/">${t("Open TechFix", "Ouvrir TechFix")}</a>`);
    if (!tf) return "";
    if (!tf.installed) return row("info", "TechFix", t("Not installed. It repairs what a virus leaves behind: settings, updates, slow device.", "Pas installé. Il répare ce qu'un virus laisse derrière lui : réglages, mises à jour, appareil lent."), `<a class="btn sm" href="${TECHFIX}" target="_blank" rel="noopener">${t("Get TechFix", "Obtenir TechFix")}</a>`);
    return damage() ? row("warn", "TechFix", t("Something was stopped or changed here in the last 7 days. TechFix can check whether it left damage, and repair it.", "Quelque chose a été arrêté ou modifié ici ces 7 derniers jours. TechFix peut vérifier s'il reste des dégâts, et les réparer."), `<button class="sm pri" data-team="security">${t("Check for damage", "Vérifier les dégâts")}</button>`)
      : row("ok", "TechFix", t("Ready to repair. VirusFix handles threats, TechFix handles the rest.", "Prêt à réparer. VirusFix s'occupe des menaces, TechFix du reste."), `<button class="sm" data-team="home">${t("Open TechFix", "Ouvrir TechFix")}</button>`);
  }
  function phone() {
    const names = [...new Set(Object.keys(APPS).filter((p) => { try { return AND.installed(p); } catch (_) { return false; } }).map((p) => APPS[p]))];
    const off = A && A.at && A.protectOff;
    return row(off ? "danger" : "info", "Google Play Protect", off ? t("Off. It is Android's own antivirus: turn it back on.", "Coupé. C'est l'antivirus d'Android : réactive-le.") : t("Android's own antivirus. Keep it on together with VirusFix.", "L'antivirus d'Android. Garde-le actif avec VirusFix."), `<button class="sm${off ? " pri" : ""}" data-set="play-protect">${t("Open", "Ouvrir")}</button>`)
      + names.map((n) => row("info", n, t("Installed. Android does not let apps see what another antivirus caught.", "Installé. Android ne laisse aucune appli voir ce qu'un autre antivirus a attrapé."))).join("");
  }
  function card() {
    if (Date.now() - asked > 30000 && (P !== "pc" || ST)) { asked = Date.now(); setTimeout(load, 0); }
    const guards = P === "android" ? phone() : av && av.known ? av.guards.map(guard).join("") : "", tech = techfix();
    if (!guards && !tech) return "";
    return `<h3>${t("Running alongside", "À côté de VirusFix")}</h3>${av && av.two ? `<div class="note"><p>${t("Two other antivirus are on at the same time. They can block each other and slow the PC: keep one of them, with VirusFix beside it.", "Deux autres antivirus sont actifs en même temps. Ils peuvent se bloquer et ralentir le PC : gardes-en un, avec VirusFix à côté.")}</p></div>` : ""}${av && av.none ? `<div class="note"><p><b>${t("No main antivirus is on.", "Aucun antivirus principal n'est actif.")}</b> ${t("VirusFix adds to one, it does not replace it. Turn Microsoft Defender back on.", "VirusFix s'ajoute à un antivirus, il ne le remplace pas. Réactive Microsoft Defender.")}</p></div>` : ""}<div class="list">${guards}${tech}</div>`;
  }

  /** Whose names these are. VirusFix names other makers' products only to say what is on: no logo, and no word that sounds like a partnership or an approval. */
  const legal = () => `<p class="legal">${P === "android" ? t("Android and Google Play Protect are trademarks of Google LLC. VirusFix OS is not affiliated with or endorsed by Google.", "Android et Google Play Protect sont des marques de Google LLC. VirusFix OS n'est ni affilié à Google, ni approuvé par Google.")
    : t("Microsoft, Microsoft Defender and Windows are trademarks of the Microsoft group of companies. VirusFix OS is not affiliated with or endorsed by Microsoft.", "Microsoft, Microsoft Defender et Windows sont des marques du groupe Microsoft. VirusFix OS n'est ni affilié à Microsoft, ni approuvé par Microsoft.")} ${t("Other product names belong to their owners.", "Les autres noms de produits appartiennent à leurs propriétaires.")}</p>`;

  /** Opened by TechFix: "scan" starts the quick scan (the phone's app scan on Android), anything else shows Home. */
  function opened(w) {
    if (w !== "scan") { if (w) go("home"); return; }
    // On a computer the scan is asked first: it never waits for the screen.
    if (PC) { call("scan", { kind: "quick" }).then((s) => { if (ST) { ST.scan = s; render(); } }); go("scan"); } else if (AND) { go("scan"); aStart(); }
  }
  document.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-team]"); if (!b) return;
    const ok = PC ? await PC.partner("open", b.dataset.team) : LINK && LINK.open(b.dataset.team);
    if (!ok) { toast(t("TechFix could not be opened.", "TechFix n'a pas pu s'ouvrir.")); asked = 0; render(); }
  });
  /** Takes the word that waits in the app, if any. It is given once, so only a page that is ready may take it.
      Android can close the window and make it again just after that, which stops the scan: a page that opens within 10 seconds of the word starts it again. */
  let ready = false;
  async function take(first) { try { const w = PC ? await PC.partner("pending") : LINK ? LINK.pending() : ""; if (typeof w === "string" && w) { if (AND && w === "scan") localStorage.vfAsked = Date.now(); opened(w); } else if (first && AND && Date.now() - localStorage.vfAsked < 10000) opened("scan"); } catch (_) {} }
  window.MBPartnerTake = () => { if (ready) take(); }; // called by the Android app
  if (window.VFNative && window.VFNative.onPartner) window.VFNative.onPartner(window.MBPartnerTake);
  window.addEventListener("load", () => setTimeout(() => { ready = true; take(true); }, 400));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { asked = 0; if (view === "home") setTimeout(load, 300); } });
  return { card, legal, _set: (a, b) => { av = a; tf = b; asked = Date.now(); } };
})();
