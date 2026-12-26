/* ===================== TechFix — hand in hand with VirusFix OS (Security tab) =====================
   VirusFix OS handles threats, TechFix repairs. On a computer window.techfixNative.partner (factory/electron/partner.js),
   on a phone window.MBPartner (PartnerBridge.java), on the web a plain link. On Windows TechFix's own shield rests the
   parts VirusFix is watching at that moment, and takes them back when it stops (factory/electron/shield.js).
   Its own few translations are here, next to the English. */
"use strict";
(() => {
  const L10N = {
    "TechFix and VirusFix OS, hand in hand": ["TechFix et VirusFix OS, main dans la main", "TechFix y VirusFix OS, de la mano", "TechFix e VirusFix OS, de mãos dadas", "TechFix und VirusFix OS, Hand in Hand"],
    "VirusFix OS is watching this PC. TechFix's shield rests, so nothing is checked twice, and takes over again within a minute if VirusFix stops.": ["VirusFix OS surveille ce PC. Le bouclier de TechFix se repose, pour ne rien vérifier en double, et reprend la garde en moins d'une minute si VirusFix s'arrête.", "VirusFix OS vigila este PC. El escudo de TechFix descansa, para no comprobar nada dos veces, y retoma la guardia en menos de un minuto si VirusFix se detiene.", "O VirusFix OS vigia este PC. O escudo do TechFix descansa, para não verificar nada em dobro, e retoma a guarda em menos de um minuto se o VirusFix parar.", "VirusFix OS überwacht diesen PC. Der TechFix-Schutzschild ruht, damit nichts doppelt geprüft wird, und übernimmt innerhalb einer Minute wieder, wenn VirusFix stoppt."],
    "VirusFix OS and TechFix's shield are both watching. You chose to keep both on, so you may get the same warning twice.": ["VirusFix OS et le bouclier de TechFix surveillent tous les deux. Tu as choisi de garder les deux, alors tu peux recevoir deux fois la même alerte.", "VirusFix OS y el escudo de TechFix vigilan a la vez. Elegiste mantener ambos, así que puedes recibir el mismo aviso dos veces.", "O VirusFix OS e o escudo do TechFix vigiam ao mesmo tempo. Você escolheu manter os dois, então pode receber o mesmo aviso duas vezes.", "VirusFix OS und der TechFix-Schutzschild überwachen beide. Du hast beide eingeschaltet gelassen, daher kann dieselbe Warnung doppelt kommen."],
    "VirusFix OS is installed, but TechFix can't see it watching right now. Open it to check that its protection is on.": ["VirusFix OS est installé, mais TechFix ne le voit pas surveiller en ce moment. Ouvre-le pour vérifier que sa protection est active.", "VirusFix OS está instalado, pero TechFix no lo ve vigilando ahora. Ábrelo para comprobar que su protección está activa.", "O VirusFix OS está instalado, mas o TechFix não o vê vigiando agora. Abra-o para conferir se a proteção está ativa.", "VirusFix OS ist installiert, aber TechFix sieht es gerade nicht wachen. Öffne es und prüfe, ob sein Schutz an ist."],
    "VirusFix OS looks for viruses in the apps of this phone. TechFix handles the repairs.": ["VirusFix OS cherche les virus dans les applis de ce téléphone. TechFix s'occupe des réparations.", "VirusFix OS busca virus en las apps de este teléfono. TechFix se ocupa de las reparaciones.", "O VirusFix OS procura vírus nos apps deste telefone. O TechFix cuida dos reparos.", "VirusFix OS sucht in den Apps dieses Handys nach Viren. TechFix kümmert sich um die Reparaturen."],
    "Careful: the VirusFix OS on this phone is not the real one. Uninstall it, then get the official version.": ["Attention : le VirusFix OS de ce téléphone n'est pas le vrai. Désinstalle-le, puis prends la version officielle.", "Cuidado: el VirusFix OS de este teléfono no es el auténtico. Desinstálalo y obtén la versión oficial.", "Cuidado: o VirusFix OS deste telefone não é o verdadeiro. Desinstale-o e pegue a versão oficial.", "Vorsicht: Das VirusFix OS auf diesem Handy ist nicht echt. Deinstalliere es und hole dir die offizielle Version."],
    "VirusFix OS is the antivirus made to work with TechFix: it finds and removes threats, TechFix repairs the rest.": ["VirusFix OS est l'antivirus fait pour travailler avec TechFix : il trouve et enlève les menaces, TechFix répare le reste.", "VirusFix OS es el antivirus hecho para trabajar con TechFix: encuentra y elimina las amenazas, TechFix repara el resto.", "O VirusFix OS é o antivírus feito para trabalhar com o TechFix: ele encontra e remove as ameaças, o TechFix repara o resto.", "VirusFix OS ist der Virenschutz, der mit TechFix zusammenarbeitet: Er findet und entfernt Bedrohungen, TechFix repariert den Rest."],
    "Last VirusFix scan: {date}. Threats found: {n}.": ["Dernière analyse VirusFix : {date}. Menaces trouvées : {n}.", "Último análisis de VirusFix: {date}. Amenazas encontradas: {n}.", "Última verificação do VirusFix: {date}. Ameaças encontradas: {n}.", "Letzter VirusFix-Scan: {date}. Gefundene Bedrohungen: {n}."],
    "Let VirusFix OS keep watch when it is on (recommended)": ["Laisser VirusFix OS monter la garde quand il est actif (recommandé)", "Dejar que VirusFix OS vigile cuando está activo (recomendado)", "Deixar o VirusFix OS vigiar quando estiver ativo (recomendado)", "VirusFix OS wachen lassen, wenn es an ist (empfohlen)"],
    "Scan with VirusFix": ["Analyser avec VirusFix", "Analizar con VirusFix", "Verificar com o VirusFix", "Mit VirusFix scannen"],
    "Open VirusFix OS": ["Ouvrir VirusFix OS", "Abrir VirusFix OS", "Abrir o VirusFix OS", "VirusFix OS öffnen"],
    "Get VirusFix OS": ["Obtenir VirusFix OS", "Obtener VirusFix OS", "Obter o VirusFix OS", "VirusFix OS holen"],
    "VirusFix OS could not be opened.": ["VirusFix OS n'a pas pu s'ouvrir.", "No se pudo abrir VirusFix OS.", "Não foi possível abrir o VirusFix OS.", "VirusFix OS konnte nicht geöffnet werden."],
    "VirusFix OS asked TechFix to look for damage.": ["VirusFix OS a demandé à TechFix de chercher des dégâts.", "VirusFix OS pidió a TechFix que busque daños.", "O VirusFix OS pediu ao TechFix para procurar danos.", "VirusFix OS hat TechFix gebeten, nach Schäden zu suchen."],
    "VirusFix OS is doing this": ["VirusFix OS s'en occupe", "VirusFix OS se encarga", "O VirusFix OS cuida disso", "VirusFix OS übernimmt das"]
  };
  ["fr", "es", "pt", "de"].forEach((l, i) => { const o = (window.TF_STRINGS[l] = window.TF_STRINGS[l] || {}); for (const k in L10N) o[k] = L10N[k][i]; });

  const PAGE = "https://fisbal.github.io/virusfix/";
  const NAT = window.techfixNative && window.techfixNative.partner ? window.techfixNative : null, AND = window.MBPartner || null;
  let st = null, asked = false;
  async function load() {
    try { st = NAT ? await NAT.partner("state") : AND ? JSON.parse(AND.state()) : { web: true }; } catch (_) { st = null; }
    render();
  }
  function render() {
    const box = document.querySelector("#partner-panel"); if (!box) return;
    if (!st || st.error || st.platform === "other") { box.innerHTML = ""; return; }
    const sh = typeof SH !== "undefined" ? SH.st : null, share = !sh || sh.share !== false, w = st.watch, fake = st.installed && st.genuine === false;
    const text = fake ? T("Careful: the VirusFix OS on this phone is not the real one. Uninstall it, then get the official version.")
      : !st.installed ? T("VirusFix OS is the antivirus made to work with TechFix: it finds and removes threats, TechFix repairs the rest.")
      : AND ? T("VirusFix OS looks for viruses in the apps of this phone. TechFix handles the repairs.")
      : !w ? T("VirusFix OS is installed, but TechFix can't see it watching right now. Open it to check that its protection is on.")
      : share || !sh || !sh.on ? T("VirusFix OS is watching this PC. TechFix's shield rests, so nothing is checked twice, and takes over again within a minute if VirusFix stops.")
      : T("VirusFix OS and TechFix's shield are both watching. You chose to keep both on, so you may get the same warning twice.");
    const scan = w && w.lastScan ? T("Last VirusFix scan: {date}. Threats found: {n}.", { date: shWhen(w.lastScan.at), n: w.lastScan.threats }) : "";
    const open = st.installed && !fake;
    box.innerHTML = `<div class="panel"><div class="panel-head"><div class="panel-title">${ICON.shield || ""}${tfEsc(T("TechFix and VirusFix OS, hand in hand"))}</div></div>
      ${asked ? `<div class="sh-status ok notranslate-tf">${tfEsc(T("VirusFix OS asked TechFix to look for damage."))}</div>` : ""}
      <div class="sh-row notranslate-tf"><div class="${fake ? "sh-status off" : "stat-note"}">${tfEsc(text)}${scan ? "<br>" + tfEsc(scan) : ""}</div>
      ${open ? `<button class="btn sm primary" data-partner="${st.installed && (w || AND) ? "scan" : "home"}">${tfEsc(T(w || AND ? "Scan with VirusFix" : "Open VirusFix OS"))}</button>` : `<a class="btn sm primary" style="text-decoration:none" href="${st.web && location.protocol === "https:" ? "../virusfix/" : PAGE}"${st.web ? "" : ' target="_blank" rel="noopener"'}>${tfEsc(T(st.web ? "Open VirusFix OS" : "Get VirusFix OS"))}</a>`}</div>
      ${open && sh && sh.supported ? `<label class="sh-switch notranslate-tf" style="margin-top:8px;"><input type="checkbox" id="partner-share"${share ? " checked" : ""}><span>${tfEsc(T("Let VirusFix OS keep watch when it is on (recommended)"))}</span></label>` : ""}</div>`;
    const b = box.querySelector("[data-partner]"), c = box.querySelector("#partner-share");
    if (b) b.addEventListener("click", async () => { const ok = NAT ? await NAT.partner("open", b.dataset.partner) : AND.open(b.dataset.partner); if (!ok) { showToast(T("VirusFix OS could not be opened.")); load(); } });
    if (c) c.addEventListener("change", async () => { SH.st = await window.techfixNative.shield("set", { share: c.checked }); renderShield(); });
  }
  /** Opened by VirusFix OS: "security" shows this tab and checks the device again. */
  function opened(word) {
    if (word !== "security") return;
    asked = true; setView("security"); render();
    if (typeof runSecurityScan === "function") runSecurityScan(false); // does nothing when the tab already started one
  }
  window.tfPartner = { load, render, _set: (x) => { st = x; render(); } };
  /** Takes the word that waits in the app, if any. It is given once, so only a page that is ready may take it. */
  let ready = false;
  async function take() { try { const w = NAT ? await NAT.partner("pending") : AND ? AND.pending() : ""; if (typeof w === "string" && w) opened(w); } catch (_) {} }
  window.MBPartnerTake = () => { if (ready) take(); }; // called by the Android app
  if (NAT && NAT.onPartner) NAT.onPartner(window.MBPartnerTake);
  document.addEventListener("DOMContentLoaded", () => setTimeout(async () => {
    load(); setInterval(() => { if (!document.hidden && state.view === "security") load(); }, 15000);
    ready = true; take();
  }, 700));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
})();
