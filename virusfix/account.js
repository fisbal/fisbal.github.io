"use strict";
/* VirusFix OS, the account: sign in with email and password, and get an email when someone weakens the protection.
   Everything else in VirusFix works without it. The server side is in server/.

     VFAccount.ready              false while no server is set in account-config.js, or on a plain web page
     VFAccount.warn(kind, item)   something the owner should know: protection_off, restored, trusted, quit, proof_failed.
                                  Never throws; does nothing when signed out; waits here while the device is offline
     VFAccount.card()             the line shown in Home and Settings
     VFAccount.mount(el)          the account screen */
window.VFAccount = (() => {
  const C = window.VF_ACCOUNT || {}, app = !!(window.VFNative || window.VirusFixAndroid), ready = !!(C.url && C.key && C.officer && C.contact && app);
  const KEY = "vf:account", WAIT = "vf:warnings", WEEK = 7 * 86400000, MIN = 12;
  const get = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } }, put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const fr = () => document.documentElement.lang === "fr", t = (en, f) => (fr() ? f : en), esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  let S = ready ? get(KEY, null) : null; // { email, access, refresh, until, on, lost, device }
  let el = null, step = "in", mailTo = "", msg = "", bad = false, busy = false, down = false; // down: this device is online, the server does not answer (stopped or paused)
  const save = () => put(KEY, S);

  /* ------------------------------ the server ------------------------------ */
  async function http(path, body, token, method) {
    let r; const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 25000);
    try { r = await fetch(C.url + path, { method: method || "POST", signal: stop.signal, credentials: "omit", referrerPolicy: "no-referrer", headers: { apikey: C.key, "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: JSON.stringify(body || {}) }); const d = await r.json().catch(() => ({})); return { status: r.status, ok: r.ok, d: d || {} }; }
    catch (_) { return { status: 0, ok: false, d: {} }; } finally { clearTimeout(timer); }
  }
  const session = (d) => ({ access: d.access_token, refresh: d.refresh_token, until: Date.now() + (d.expires_in || 3600) * 1000 });
  let renewing = null;
  /** A valid session token, renewed when needed. One renewal at a time: each renewal code works once. */
  async function token(force) {
    if (!S || S.lost) return null;
    if (!force && S.until - Date.now() > 60000) return S.access;
    if (!renewing) renewing = (async () => {
      const was = S, r = await http("/auth/v1/token?grant_type=refresh_token", { refresh_token: S.refresh });
      if (S !== was) return null; // signed out meanwhile
      if (r.ok && r.d.access_token) { Object.assign(S, session(r.d)); save(); return S.access; }
      if (r.status === 400 || r.status === 401 || r.status === 403) { S.lost = true; save(); paint(); }
      return null;
    })().finally(() => { renewing = null; });
    return renewing;
  }
  const lang = () => (fr() ? "fr" : "en"), zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (_) { return ""; } };
  async function ask(op, more, tok) {
    const send = (k) => http("/functions/v1/account", { op, lang: lang(), zone: zone(), device: S && S.device, ...more }, k);
    const k = tok || (await token()); if (!k) return reach({ status: S && S.lost ? 401 : 0, ok: false, d: {} });
    let r = await send(k); if (r.status === 401 && !tok) { const n = await token(true); if (n) r = await send(n); }
    return reach(r);
  }
  /** Says it on the screen when the server stops answering, and when it is back: "full protection" must stay true. */
  function reach(r) {
    const d = r.status ? r.status >= 500 && r.d.error !== "mail" : navigator.onLine !== false;
    if (d !== down) { down = d; for (const e of document.querySelectorAll(".acc-card")) e.outerHTML = card(); if (mode() === "home" && !busy && !(el && el.contains(document.activeElement))) paint(); }
    return r;
  }

  /* ------------------------------ warnings ------------------------------ */
  let sending = null; const recent = new Map();
  function warn(kind, item) {
    try {
      if (!S || !S.on) return Promise.resolve(false);
      const id = kind + "|" + (item || ""), now = Date.now(); if (now - (recent.get(id) || 0) < 600000) return Promise.resolve(false); recent.set(id, now); // ten switches in a row make one email
      put(WAIT, [...get(WAIT, []), { kind, item: String(item || "").split(/[\\/]/).pop().slice(0, 80), at: now }].slice(-20));
      return flush();
    } catch (_) { return Promise.resolve(false); }
  }
  function flush() {
    if (!sending) sending = (async () => {
      for (let w; S && !S.lost && (w = get(WAIT, []).find(() => true)); ) {
        if (Date.now() - w.at < WEEK) { const r = await ask("warn", w); if (r.status === 0 || r.status === 401 || r.status >= 500) return false; if (r.ok && r.d.enabled === false && S) { S.on = false; save(); paint(); } }
        put(WAIT, get(WAIT, []).slice(1));
      }
      return true;
    })().catch(() => false).finally(() => { sending = null; });
    return sending;
  }

  /* ------------------------------ words ------------------------------ */
  const DOWN = () => t("The VirusFix server is not answering, so email warnings cannot leave. They wait on this device for up to 7 days. Everything else keeps protecting it.", "Le serveur VirusFix ne répond pas, donc les avertissements par courriel ne peuvent pas partir. Ils attendent sur cet appareil jusqu'à 7 jours. Tout le reste continue de le protéger.");
  const OFFLINE = () => t("No connection to the VirusFix server. Try again in a moment.", "Pas de connexion au serveur VirusFix. Réessaie dans un instant.");
  function why(r) {
    const c = r.d.error_code || r.d.code || r.d.error || "";
    if (!r.status || r.status >= 500) return c === "mail" ? t("The email could not be sent. Try again later.", "Le courriel n'a pas pu être envoyé. Réessaie plus tard.") : OFFLINE();
    if (r.status === 429) return t("Too many tries. Wait a few minutes.", "Trop d'essais. Attends quelques minutes.");
    if (c === "invalid_credentials" || c === "invalid_grant") return t("Wrong email or password.", "Courriel ou mot de passe incorrect.");
    if (c === "otp_expired") return t("This code is wrong or too old. Check it, or ask for a new one.", "Ce code est faux ou trop vieux. Vérifie-le, ou demandes-en un nouveau.");
    if (c === "weak_password") return t("Choose a longer password.", "Choisis un mot de passe plus long.");
    if (c === "same_password") return t("Choose a password different from the old one.", "Choisis un mot de passe différent de l'ancien.");
    if (/email_address|validation_failed/.test(c)) return t("Check the email address.", "Vérifie l'adresse courriel.");
    if (r.status === 401) return t("Sign in again.", "Reconnecte-toi.");
    return t("That did not work. Try again.", "Ça n'a pas fonctionné. Réessaie.");
  }

  /* ------------------------------ screens ------------------------------ */
  const field = (id, name, type, auto, extra) => `<label class="fld">${name}<input id="va-${id}" type="${type}" autocomplete="${auto}" required ${extra || ""}></label>`;
  const email = () => field("email", t("Email", "Courriel"), "email", "username", `inputmode="email" autocapitalize="none" spellcheck="false" maxlength="254" value="${esc(mailTo)}"`);
  const code = () => field("code", t("6-digit code", "Code à 6 chiffres"), "text", "one-time-code", 'inputmode="numeric" pattern="\\s*(\\d\\s*){6}" maxlength="12"');
  const fresh = () => field("new", t("New password", "Nouveau mot de passe"), "password", "new-password", `minlength="${MIN}" maxlength="72"`) + `<p class="mute">${t(`At least ${MIN} characters. Three or four words you will remember work well. Don't reuse another password.`, `Au moins ${MIN} caractères. Trois ou quatre mots faciles à retenir vont bien. Ne réutilise pas un autre mot de passe.`)}</p>`;
  const show = () => `<label class="tick"><input type="checkbox" data-acc="show"> ${t("Show the password", "Afficher le mot de passe")}</label>`;
  const link = (to, name) => `<button type="button" class="sm" data-acc="go" data-to="${to}">${name}</button>`;
  const form = (go, title, text, body, more) => `<h2>${title}</h2><p class="mute">${text}</p><form class="acc" data-form>${body}<p class="say${bad ? " no" : ""}" role="alert">${esc(msg)}</p><div class="row"><button class="pri"${busy ? " disabled" : ""}>${busy ? t("One moment…", "Un instant…") : go}</button>${more || ""}</div></form>`;
  const privacy = () => `<p class="mute">${t("VirusFix keeps your email address, a scrambled form of your password, this setting, and the time and type of each warning for 30 days. Nothing about your files or apps is kept.", "VirusFix garde ton adresse courriel, une forme brouillée de ton mot de passe, ce réglage, et l'heure et le type de chaque avertissement pendant 30 jours. Rien sur tes fichiers ou tes applis n'est gardé.")} <a href="https://fisbal.github.io/virusfix/privacy.html" target="_blank" rel="noopener">${t("Privacy policy", "Politique de confidentialité")}</a></p>`;
  const mode = () => (!S ? step : S.lost ? (["in", "forgot", "reset"].includes(step) ? step : "in") : ["off", "out", "delete"].includes(step) ? step : "home");
  const SCREENS = {
    in: () => form(t("Sign in", "Me connecter"), t("Sign in", "Connexion"), S && S.lost ? t("This device was signed out. Sign in again so the email warnings can leave.", "Cet appareil a été déconnecté. Reconnecte-toi pour que les avertissements puissent partir.") : t("For full protection: an email to you when someone weakens the protection of this device, or tries to.", "Pour la protection complète : un courriel quand quelqu'un affaiblit la protection de cet appareil, ou essaie de le faire."), email() + field("pass", t("Password", "Mot de passe"), "password", "current-password") + show(), link("up", t("Create an account", "Créer un compte")) + link("forgot", t("Forgot password", "Mot de passe oublié"))),
    up: () => form(t("Create my account", "Créer mon compte"), t("Create your account", "Crée ton compte"), t("Free. We send a code to check that the address is yours.", "Gratuit. On t'envoie un code pour vérifier que l'adresse est bien à toi."), email() + fresh() + show() + `<label class="tick"><input id="va-agree" type="checkbox" required> ${t("I agree that VirusFix keeps these details to run my account.", "J'accepte que VirusFix garde ces renseignements pour faire fonctionner mon compte.")}</label>`, link("in", t("I have an account", "J'ai déjà un compte"))) + privacy(),
    code: () => form(t("Confirm", "Confirmer"), t("Check your email", "Regarde tes courriels"), t(`If ${esc(mailTo)} is new here, a code is on its way. Look in the spam folder too. No code? You may already have an account.`, `Si ${esc(mailTo)} est nouvelle ici, un code est en route. Regarde aussi dans les indésirables. Pas de code ? Tu as peut-être déjà un compte.`), code(), `<button type="button" class="sm" data-acc="resend">${t("Send a new code", "Renvoyer un code")}</button>` + link("in", t("Sign in", "Me connecter"))),
    forgot: () => form(t("Send me a code", "M'envoyer un code"), t("New password", "Nouveau mot de passe"), t("We send a code to your address.", "On envoie un code à ton adresse."), email(), link("in", t("Back", "Retour"))),
    reset: () => form(t("Change my password", "Changer mon mot de passe"), t("New password", "Nouveau mot de passe"), t(`If ${esc(mailTo)} has an account, a code is on its way.`, `Si ${esc(mailTo)} a un compte, un code est en route.`), code() + fresh() + show(), link("in", t("Back", "Retour"))),
    home: () => `<h2>${S.on && down ? t("Email warnings are waiting", "Les avertissements attendent") : S.on ? t("Full protection is on", "La protection complète est active") : t("One step left for full protection", "Encore une étape pour la protection complète")}</h2><p class="mute">${esc(S.email)}</p>${down ? `<p class="say no" role="alert">${DOWN()}</p>` : ""}
      <div class="list"><label class="item"><div><b>${t("Email warnings", "Avertissements par courriel")}</b><br><span class="mute">${t("When protection is turned off, a threat is let back in or trusted, VirusFix is closed, or someone cannot prove they are the owner.", "Quand la protection est coupée, qu'une menace est remise en place ou acceptée, que VirusFix est fermé, ou que quelqu'un ne peut pas prouver être le propriétaire.")}</span></div><input type="checkbox" data-acc="on"${S.on ? " checked" : ""}${busy ? " disabled" : ""}></label></div>
      <form class="acc" data-form><label class="fld">${t("Name of this device in the emails", "Nom de cet appareil dans les courriels")}<input id="va-device" maxlength="40" autocomplete="off" value="${esc(S.device)}"></label><p class="say${bad ? " no" : ""}" role="alert">${esc(msg)}</p><div class="row"><button class="sm">${t("Save the name", "Enregistrer le nom")}</button></div></form>
      <h3>${t("Account", "Compte")}</h3><div class="row">${link("out", t("Sign out", "Me déconnecter"))}<button type="button" class="sm no" data-acc="go" data-to="delete">${t("Delete my account", "Supprimer mon compte")}</button></div><p class="mute" style="margin-top:12px">${t("A thief who erases the device or keeps it offline can still stop a warning from leaving. Uninstalling VirusFix sends none.", "Un voleur qui efface l'appareil ou le garde hors ligne peut quand même empêcher un avertissement de partir. Désinstaller VirusFix n'en envoie aucun.")}</p>${privacy()}`,
    off: () => sure(t("Turn the warnings off", "Couper les avertissements"), t("Your password shows it is you. A last email will say it was done.", "Ton mot de passe montre que c'est toi. Un dernier courriel dira que c'est fait.")),
    out: () => sure(t("Sign out", "Me déconnecter"), t("This device will stop sending warnings. An email will say so.", "Cet appareil n'enverra plus d'avertissements. Un courriel le dira.")),
    delete: () => sure(t("Delete my account", "Supprimer mon compte"), t("Your address, password and settings are erased at once. VirusFix keeps protecting this device.", "Ton adresse, ton mot de passe et tes réglages sont effacés tout de suite. VirusFix continue de protéger cet appareil."))
  };
  const sure = (go, text) => form(go, go, text, field("pass", t("Password", "Mot de passe"), "password", "current-password") + show(), link("home", t("Cancel", "Annuler")));
  function paint() { if (el && el.isConnected) el.innerHTML = SCREENS[mode()](); }
  function say(m, isBad) { msg = m || ""; bad = !!isBad; busy = false; paint(); }
  function to(s) { step = s; say(""); const f = el && el.querySelector("input:not([type=checkbox])"); if (f && s !== "home") f.focus(); }
  const val = (id) => { const e = el.querySelector("#va-" + id); return e ? e.value : ""; };
  const device = () => { try { if (window.VirusFixAndroid) return JSON.parse(window.VirusFixAndroid.limits()).model || "Android"; } catch (_) {} return /Mac/.test(navigator.platform) ? "Mac" : /Win/.test(navigator.platform) ? t("Windows computer", "Ordinateur Windows") : t("My device", "Mon appareil"); };
  async function begin(d, address) {
    if (S && S.email !== address) put(WAIT, null); // another person's warnings are not sent to this one
    S = { email: address, device: (S && S.device) || device(), on: false, ...session(d) }; save(); recent.clear(); step = "home";
    const r = await ask("status"); if (S && r.ok) { S.on = !!r.d.enabled; save(); }
    if (S && S.on) flush();
    say("");
  }

  const DO = {
    async in() { const p = val("pass"), r = await http("/auth/v1/token?grant_type=password", { email: mailTo, password: p }); if (r.ok) return begin(r.d, mailTo); if (r.d.error_code === "email_not_confirmed") { step = "code"; await http("/auth/v1/resend", { type: "signup", email: mailTo }); return say(""); } say(why(r), true); },
    async up() { const r = await http("/auth/v1/signup", { email: mailTo, password: val("new") }); if (!r.ok) return say(why(r), true); step = "code"; say(""); },
    async code() { const r = await http("/auth/v1/verify", { type: "signup", email: mailTo, token: val("code").replace(/\s/g, "") }); if (r.ok && r.d.access_token) return begin(r.d, mailTo); say(why(r), true); },
    async forgot() { const r = await http("/auth/v1/recover", { email: mailTo }); if (!r.ok) return say(why(r), true); step = "reset"; say(""); },
    async reset() {
      const pass = val("new"); if (!DO.proof || DO.proof.email !== mailTo) { const r = await http("/auth/v1/verify", { type: "recovery", email: mailTo, token: val("code").replace(/\s/g, "") }); if (!r.ok || !r.d.access_token) return say(why(r), true); DO.proof = { email: mailTo, d: r.d }; } // a code works once: a refused password does not use it up
      const r = await http("/auth/v1/user", { password: pass }, DO.proof.d.access_token, "PUT"); if (!r.ok) { if (r.status === 401 || r.status === 403) DO.proof = null; return say(why(r), true); }
      const d = DO.proof.d; DO.proof = null; await begin(d, mailTo);
    },
    async home() { S.device = val("device").trim().slice(0, 40) || device(); save(); say(t("Saved.", "Enregistré.")); },
    off: () => withPass("off"), out: () => withPass("signout"), delete: () => withPass("delete")
  };
  async function withPass(op) {
    const r = await http("/auth/v1/token?grant_type=password", { email: S.email, password: val("pass") });
    if (!r.ok) { if (r.status === 400) warn("proof_failed"); return say(why(r), true); }
    const a = await ask(op, {}, r.d.access_token); if (!a.ok) return say(why(a), true);
    if (op === "off") { Object.assign(S, session(r.d)); S.on = false; save(); put(WAIT, null); return to("home"); }
    if (op === "signout") { await http("/auth/v1/logout?scope=local", {}, r.d.access_token); await http("/auth/v1/logout?scope=local", {}, S.access); }
    S = null; save(); put(WAIT, null); mailTo = ""; to("in");
  }
  if (ready) {
    document.addEventListener("submit", (ev) => { if (!el || !el.contains(ev.target)) return; ev.preventDefault(); if (busy) return; const m = mode(); if (el.querySelector("#va-email")) mailTo = val("email").trim().toLowerCase();
      const b = ev.target.querySelector("button:not([type=button])"); busy = true; msg = ""; if (b) { b.disabled = true; b.textContent = t("One moment…", "Un instant…"); } DO[m]().catch(() => say(OFFLINE(), true)); });
    document.addEventListener("click", async (ev) => { const b = ev.target.closest("button[data-acc]"); if (!b || busy) return; if (el && el.querySelector("#va-email")) mailTo = val("email").trim();
      if (b.dataset.acc === "go") to(b.dataset.to); if (b.dataset.acc === "resend") { b.disabled = true; const r = await http("/auth/v1/resend", { type: "signup", email: mailTo }); say(r.ok ? t("Sent.", "Envoyé.") : why(r), !r.ok); } });
    document.addEventListener("change", async (ev) => { const e = ev.target, a = e.dataset && e.dataset.acc;
      if (a === "show") for (const i of el.querySelectorAll("#va-pass,#va-new")) i.type = e.checked ? "text" : "password";
      if (a === "on") { if (!e.checked) return to("off"); busy = true; e.disabled = true; const r = await ask("on"); if (!S) return; if (r.ok) { S.on = true; save(); } say(r.ok ? t("On. A first email was sent to you.", "Activé. Un premier courriel t'a été envoyé.") : why(r), !r.ok); } });
    // On a computer the owner's proof is asked by native/main.js, which tells how it went.
    const WHY = { ownOff: "protection_off", ownBack: "restored", ownSite: "protection_off", ownQuit: "quit" };
    if (window.VFNative) window.VFNative.on((kind, d) => { if (kind === "owner") warn(d.ok ? WHY[d.why] : "proof_failed"); });
    const look = async () => { if (S && !S.lost && (await flush()) && (S && S.on || down)) await ask("status"); };
    look(); addEventListener("online", look); let turn = 0; setInterval(() => { if (!S || document.hidden && !window.VFNative) return; if (down || ++turn % 72 === 0) look(); else flush(); }, 300000); // the state again every 6 hours, or every 5 minutes while the server is down
  }
  function card() {
    if (!ready) return ""; const on = S && S.on && !S.lost && !down;
    return `<div class="list acc-card"><div class="item"><span class="dot ${on ? "ok" : "warn"}"></span><div><b>${on ? t("Full protection", "Protection complète") : t("Basic protection", "Protection de base")}</b><br><span class="mute">${on ? t("Warnings go to ", "Les avertissements vont à ") + esc(S.email) : S && S.on && !S.lost ? DOWN() : S && S.lost ? t("Signed out: email warnings cannot leave.", "Déconnecté : les avertissements ne peuvent pas partir.") : S ? t("Turn on the email warnings to complete it.", "Active les avertissements par courriel pour la compléter.") : t("Sign in to be warned by email when someone weakens the protection.", "Connecte-toi pour être averti par courriel quand quelqu'un affaiblit la protection.")}</span></div><div class="row"><button class="sm${on ? "" : " pri"}" data-go="account">${S && !S.lost ? t("Account", "Compte") : t("Sign in", "Me connecter")}</button></div></div></div>`;
  }
  return {
    ready, warn,
    full: () => !!(S && S.on && !S.lost && !down),
    card,
    mount(e) { el = e; step = S && !S.lost ? "home" : "in"; msg = ""; busy = false; paint(); if (S && !S.lost) ask("status").then((r) => { if (S && r.ok && !busy && mode() === "home" && S.on !== !!r.d.enabled) { S.on = !!r.d.enabled; save(); paint(); } }); }
  };
})();
