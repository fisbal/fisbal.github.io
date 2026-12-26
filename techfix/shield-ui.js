/* ===================== TechFix — the shield panel (Security tab, installed Windows app) =====================
   Shows and controls factory/electron/shield.js: always-on protection of downloads, copied links and text,
   USB keys and start-up programs, the quarantine, the vaccines and Windows' own hardening.
   Threat descriptions are In 1 Suite's (fisbal/oi1 src/shell/shield/strings.ts), same words in both apps. */
"use strict";

const SH = { st: null, off: null, check: null };
const shHas = () => !!(window.techfixNative && typeof window.techfixNative.shield === "function");
const SH_F = {
 "program": "A program that starts by itself ({d})",
 "doubleExt": "Fake name: a program pretending to be a document",
 "disguised": "It is really a program ({d}), not a document",
 "mismatch": "The content does not match the name ({d})",
 "macro": "Contains macros (code that Word/Excel could run)",
 "macroType": "A macro-enabled file type",
 "ole": "Hidden embedded object or ActiveX control",
 "remote": "Loads something from the internet when opened ({d})",
 "dde": "DDE field that can start a program",
 "zipbomb": "Zip bomb: would fill the memory ({d})",
 "traversal": "Tries to write outside its folder ({d})",
 "broken": "Damaged or unusual file",
 "pdfJs": "PDF with JavaScript",
 "pdfLaunch": "PDF that can start a program (/Launch)",
 "pdfEmbedded": "PDF with a file hidden inside",
 "pdfAuto": "PDF that acts by itself when opened",
 "pdfRich": "PDF with interactive content (Flash/XFA)",
 "rtfObject": "RTF with an embedded object (used by attacks)",
 "legacy": "Old Office format (.doc/.xls/.ppt)",
 "htmlScript": "Web page with scripts",
 "htmlPhish": "Page asking for a password and sending it away",
 "vaccine": "Already met: blocked by a vaccine",
 "listed": "On the world list of dangerous sites",
 "scheme": "A link that runs code ({d}:)",
 "http": "Not encrypted (http)",
 "ip": "A raw number address instead of a name",
 "userinfo": "Trick with “@”: the real site is after it",
 "punycode": "Look-alike letters from another alphabet",
 "shortener": "Short link: the real address is hidden",
 "tld": "Ending often used by scams ({d})",
 "longHost": "Very long or layered address",
 "brand": "Uses a brand name but is not its site (real site: {d})",
 "lookalike": "Imitates a known site (real site: {d})",
 "lure": "Words used to trap people (login, verify, parcel…)",
 "many": "Several warning signs together",
 "textMismatch": "The text shows {d} but the link goes elsewhere",
 "urgent": "Pressure: act right now",
 "suspended": "“Your account is blocked”",
 "giftcard": "Payment by gift cards (always a scam)",
 "crypto": "Payment in crypto or by money transfer",
 "bankChange": "“New bank details” (fake invoice fraud)",
 "secret": "Asks you to keep it secret",
 "code": "Asks for a code or password (never give it)",
 "prize": "Prize, lottery or inheritance",
 "fee": "Small fee to pay first",
 "parcel": "Parcel / delivery story",
 "authority": "Uses an authority’s name",
 "techSupport": "Fake “your computer is infected”",
 "sextortion": "Blackmail with “intimate videos”",
 "remoteTool": "Asks to install remote-control software",
 "romance": "Love story that ends with money",
 "investment": "“Guaranteed” profit",
 "shared": "Antidote shared by In 1 Suite",
 "defender": "Microsoft Defender recognised it as malware",
 "sourceListed": "Downloaded from a site on the world list of dangerous sites ({d})",
 "sourceVaccine": "Downloaded from a site already caught on this PC ({d})",
 "sourceSuspicious": "Downloaded from a site that imitates another one ({d})",
 "unsigned": "Program from the internet with no valid signature (no known publisher)",
 "rtlo": "Its name uses a hidden character that reverses the letters",
 "script": "A script that Windows runs with a double-click",
 "diskImage": "Disk image: often used to slip programs past protections",
 "shortcut": "Shortcut that can start a program",
 "fakeShortcut": "A shortcut dressed up as a document. It really starts a program",
 "svgScript": "Image (SVG) with code inside",
 "autorun": "autorun.inf: tries to start something when plugged in",
 "shortcutVirus": "“Shortcut virus”: your folders are hidden and replaced by shortcuts",
 "rootPrograms": "Programs at the root of the key ({d})"
};
const SH_LAYERS = [
  ["downloads", "Downloads & desktop", "Every new file is inspected when it arrives: hidden macros, booby-trapped documents, disguised programs, where it came from, and a Microsoft Defender scan. Dangerous files go to quarantine."],
  ["clipboard", "Copied links & text", "A link you copy is checked against the world list of dangerous sites; a copied message is checked for scams; a copied crypto address is protected from being swapped."],
  ["usb", "USB keys", "Checked when plugged in: autorun, the “shortcut virus”, programs at the root, and a Defender scan."],
  ["startup", "Start-up & tampering", "Warns when a program sets itself to start with Windows, when the antivirus is switched off, or when the hosts file or the proxy is changed."]
];
const shFind = (f) => T(SH_F[f.code] || f.code, { d: f.detail || "" });
const shWhen = (t) => { try{ return new Date(t).toLocaleString(typeof tfLocale === "function" ? tfLocale() : undefined, { dateStyle:"medium", timeStyle:"short" }); }catch(_){ return new Date(t).toLocaleString(); } };
const shLoc = () => (typeof tfLocale === "function" ? tfLocale() : undefined);
const shNum = (n) => Number(n || 0).toLocaleString(shLoc());
const SH_LV = { danger: ["Danger", "bad"], warn: ["Suspicious", "warn"], info: ["Note", "info"] };

function shEventHtml(e){
  const lv = SH_LV[e.level] || SH_LV.info;
  let title = "", detail = "", btns = "";
  if(e.kind === "file"){
    title = e.action === "quarantined" ? T("Put in quarantine: {name}", { name: e.name }) : e.action === "defender" ? T("Removed by Microsoft Defender: {name}", { name: e.name }) : T("Suspicious file: {name}", { name: e.name });
    detail = (e.findings || []).map(shFind).join(" · ") + (e.source && !(e.findings || []).some(f => /^source/.test(f.code)) ? " · " + T("from {site}", { site: e.source }) : "");
    const q = e.action === "quarantined" && SH.st && SH.st.quarantine.find(x => x.hash === e.hash);
    if(q) btns = `<button class="btn sm ghost" data-sh-restore="${tfEsc(q.id)}">${tfEsc(T("Restore (I trust it)"))}</button><button class="btn sm" data-sh-delete="${tfEsc(q.id)}">${tfEsc(T("Delete for good"))}</button>`;
  } else if(e.kind === "link"){ title = T("Dangerous link copied: {site}", { site: e.host }); detail = (e.findings || []).map(shFind).join(" · "); }
  else if(e.kind === "scam"){ title = T("Copied text looks like a scam"); detail = "“" + (e.sample || "") + "…” · " + (e.findings || []).map(shFind).join(" · "); }
  else if(e.kind === "clipper"){ title = T("A program swapped the wallet address you copied — TechFix put yours back"); detail = T("Address put in its place: {a}", { a: e.theirs || "" }) + " · " + T("Run a full antivirus scan before sending any money."); }
  else if(e.kind === "usb"){ title = T("USB key {d}: {label}", { d: e.drive, label: e.label || "" }); detail = (e.findings || []).map(shFind).join(" · "); }
  else if(e.kind === "startup"){
    title = T("New at start-up: {name}", { name: (e.item || {}).name || "" }); detail = (e.item || {}).cmd || "";
    if(e.removed) detail = T("Removed from start-up.") + " " + detail;
    else btns = (e.removable ? `<button class="btn sm" data-sh-unstart="${tfEsc(e.id)}">${tfEsc(T("Remove from start-up"))}</button>` : `<button class="btn sm ghost" data-sh-startapps>${tfEsc(T("Open start-up settings"))}</button>`);
  }
  else if(e.kind === "realtime"){ title = T("Real-time antivirus protection was turned off"); detail = T("Malware often does this first. Turn it back on unless you did it yourself."); btns = `<button class="btn sm primary" data-sh-fix="realtime-on">${tfEsc(T("Turn it back on"))}</button>`; }
  else if(e.kind === "hosts"){ title = T("The hosts file was changed"); detail = (e.lines || []).join(" · "); }
  else if(e.kind === "proxy"){ title = T("A proxy now intercepts your connection"); detail = e.server || e.pac || ""; }
  return `<div class="sh-ev ${lv[1]}"><div class="sh-ev-body"><div class="sh-ev-title"><span class="fix-badge ${lv[1]}">${tfEsc(T(lv[0]))}</span> ${tfEsc(title)}</div>
    <div class="finding-meta notranslate-tf">${tfEsc(detail)}</div><div class="cx-muted" style="font-size:11.5px;">${tfEsc(shWhen(e.t))}</div></div>
    <div class="sh-ev-btns">${btns}<button class="btn sm ghost" data-sh-dismiss="${tfEsc(e.id)}" title="${tfEsc(T("Hide"))}">✕</button></div></div>`;
}

function renderShield(){
  if(window.tfPartner) window.tfPartner.render();
  const box = el("#shield-panel"); if(!box) return;
  if(!shHas()){ box.innerHTML = ""; return; }
  const s = SH.st;
  if(!s){ box.innerHTML = `<div class="panel"><div class="stat-note">${tfEsc(T("Loading the shield…"))}</div></div>`; return; }
  if(!s.supported){ box.innerHTML = ""; return; }
  const on = s.on, st = s.stats || {}, resting = s.resting || []; // resting: the parts VirusFix OS is watching right now
  const feed = s.feed ? T("{n} sites, updated {date}", { n: shNum(s.feed.count), date: new Date(s.feed.updated).toLocaleDateString(shLoc()) }) : T("Not downloaded yet (needs internet once)");
  box.innerHTML = `<div class="panel sh">
    <div class="panel-head"><div class="panel-title">${ICON.shield || ""}${tfEsc(T("TechFix shield"))}</div>
      <label class="sh-switch"><input type="checkbox" id="sh-on"${on ? " checked" : ""}><span>${tfEsc(on ? T("On") : T("Off"))}</span></label></div>
    <div class="sh-status ${on ? "ok" : "off"}">${on && resting.length === SH_LAYERS.length ? "✓ " + tfEsc(T("VirusFix OS is doing this")) : on ? "✓ " + tfEsc(T("Protection on — TechFix watches this PC all the time, even with its window closed, and starts with Windows.")) : tfEsc(T("Protection off — downloads, copied links, USB keys and start-up programs are not watched."))}</div>
    <div class="sh-tiles">
      <div class="sh-tile"><b>${shNum(st.files)}</b><span>${tfEsc(T("files checked"))}</span></div>
      <div class="sh-tile"><b>${shNum(st.links)}</b><span>${tfEsc(T("links checked"))}</span></div>
      <div class="sh-tile"><b>${shNum(st.blocked)}</b><span>${tfEsc(T("blocked"))}</span></div>
      <div class="sh-tile"><b>${shNum(st.vaccines)}</b><span>${tfEsc(T("vaccines"))}</span></div>
    </div>
    <div class="sh-row"><div><div class="sh-h">${tfEsc(T("World list of dangerous sites"))}</div><div class="stat-note">${tfEsc(feed)} — ${tfEsc(T("same list as In 1 Suite, rebuilt every day from HaGeZi Threat Intelligence, Phishing.Database and Block List Project."))}</div></div>
      <button class="btn sm ghost" id="sh-refresh">${tfEsc(T("Update now"))}</button></div>
    ${s.defender ? "" : `<div class="cx-callout warn"><div class="finding-meta">${tfEsc(T("Microsoft Defender's scanner wasn't found on this PC, so files are checked by TechFix's rules only. If another antivirus is installed, it keeps scanning files itself."))}</div></div>`}
    <div class="sh-h" style="margin-top:12px;">${tfEsc(T("What the shield watches"))}</div>
    <div class="sh-layers">${SH_LAYERS.map(([k, name, note]) => `<label class="auto-level${s.layers[k] ? " on" : ""}"><input type="checkbox" data-sh-layer="${k}"${s.layers[k] ? " checked" : ""}${on ? "" : " disabled"}>
      <span class="auto-level-body"><span class="auto-level-name">${tfEsc(T(name))}${on && resting.includes(k) ? ` <span class="fix-badge ok">${tfEsc(T("VirusFix OS is doing this"))}</span>` : ""}</span><span class="auto-level-note">${tfEsc(T(note))}</span></span></label>`).join("")}</div>
    <div class="sh-h" style="margin-top:12px;">${tfEsc(T("Make Windows' own protection stronger"))}</div>
    <div class="sh-row"><div class="stat-note">${tfEsc(T("One administrator approval: blocks dangerous sites for every app (network protection), blocks adware bundles, and makes Defender block unknown files faster."))}</div>
      <button class="btn sm primary" data-sh-fix="shield-harden">${tfEsc(T("Harden Windows"))}</button></div>
    <div class="sh-row"><div class="stat-note">${tfEsc(T("Ransomware protection for Documents, Pictures and Desktop: a program you don't know can no longer change your files. Some apps may need to be allowed in Windows Security."))}</div>
      <button class="btn sm" data-sh-fix="cfa-on">${tfEsc(T("Protect my folders"))}</button></div>
    <div class="sh-h" style="margin-top:12px;">${tfEsc(T("Check a link or a message"))}</div>
    <div class="cx-row"><textarea class="cx-select cx-grow sh-input" id="sh-text" rows="2" placeholder="${tfEsc(T("Paste a message, an email, an SMS or a link you received…"))}"></textarea><button class="btn sm primary" id="sh-check">${tfEsc(T("Check it"))}</button></div>
    <div id="sh-check-out">${SH.check || ""}</div>
    <div class="sh-h" style="margin-top:14px;">${tfEsc(T("What the shield caught"))}</div>
    ${s.events.length ? `<div class="sh-events">${s.events.map(shEventHtml).join("")}</div>` : `<div class="stat-note">${tfEsc(T("Nothing dangerous so far."))}</div>`}
    ${s.quarantine.length ? `<div class="stat-note" style="margin-top:8px;">${tfEsc(T("{n} file(s) in TechFix quarantine — they can't run there.", { n: s.quarantine.length }))}</div>` : ""}
    <p class="stat-note cx-muted" style="margin-top:12px;">${tfEsc(T("Nothing you download, copy or open leaves this PC: to check a site TechFix downloads only a small slice of the list (by the first letters of its fingerprint), never the site's name. Microsoft Defender stays the antivirus engine; the shield adds layers on top of it."))}</p>
  </div>`;
  const $ = (q) => box.querySelector(q);
  $("#sh-on").addEventListener("change", async (e) => { SH.st = await window.techfixNative.shield("set", { on: e.target.checked }); renderShield(); });
  box.querySelectorAll("[data-sh-layer]").forEach(c => c.addEventListener("change", async () => { SH.st = await window.techfixNative.shield("set", { layers: { [c.dataset.shLayer]: c.checked } }); renderShield(); }));
  $("#sh-refresh").addEventListener("click", async () => { SH.st = await window.techfixNative.shield("refresh"); renderShield(); });
  box.querySelectorAll("[data-sh-fix]").forEach(b => b.addEventListener("click", () => runFixPlan([b.dataset.shFix], b.textContent.trim())));
  box.querySelectorAll("[data-sh-restore]").forEach(b => b.addEventListener("click", async () => { const r = await window.techfixNative.shield("restore", { id: b.dataset.shRestore }); if(r && r.ok) showToast(T("Restored to {path}", { path: r.path })); shLoad(); }));
  box.querySelectorAll("[data-sh-delete]").forEach(b => b.addEventListener("click", async () => { await window.techfixNative.shield("delete", { id: b.dataset.shDelete }); shLoad(); }));
  box.querySelectorAll("[data-sh-unstart]").forEach(b => b.addEventListener("click", async () => { const r = await window.techfixNative.shield("remove-startup", { id: b.dataset.shUnstart }); showToast(r && r.ok ? T("Removed from start-up.") : T("That couldn't be changed.")); shLoad(); }));
  box.querySelectorAll("[data-sh-startapps]").forEach(b => b.addEventListener("click", () => runFixPlan(["open-startup-apps"], T("Open start-up settings"))));
  box.querySelectorAll("[data-sh-dismiss]").forEach(b => b.addEventListener("click", async () => { SH.st = await window.techfixNative.shield("dismiss", { id: b.dataset.shDismiss }); renderShield(); }));
  $("#sh-check").addEventListener("click", shCheck);
}

async function shCheck(){
  const box = el("#shield-panel"), text = (box.querySelector("#sh-text").value || "").trim();
  if(!text) return;
  const out = [];
  const urls = (text.match(/\b(?:https?:\/\/|www\.)[^\s<>"')\]]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"')\]]*)?/gi) || []).slice(0, 5);
  for(const u of urls){
    const v = await window.techfixNative.shield("check-url", { url: u });
    const lv = SH_LV[v.level] || ["Safe", "ok"];
    out.push(`<div class="sh-ev ${lv[1]}"><div class="sh-ev-body"><div class="sh-ev-title"><span class="fix-badge ${lv[1]}">${tfEsc(T(v.level === "ok" ? "Nothing suspicious" : lv[0]))}</span> <span class="notranslate-tf">${tfEsc(v.host || u)}</span></div>
      <div class="finding-meta">${tfEsc(v.findings.map(shFind).join(" · ") || T("Not on the world list, no trap sign found."))}</div></div></div>`);
  }
  if(text.length >= 30){
    const s = await window.techfixNative.shield("check-text", { text });
    if(s.level !== "ok") out.push(`<div class="sh-ev ${(SH_LV[s.level] || SH_LV.info)[1]}"><div class="sh-ev-body"><div class="sh-ev-title"><span class="fix-badge ${(SH_LV[s.level] || SH_LV.info)[1]}">${tfEsc(T((SH_LV[s.level] || SH_LV.info)[0]))}</span> ${tfEsc(T("This text looks like a scam"))}</div>
      <div class="finding-meta">${tfEsc(s.findings.map(shFind).join(" · "))}</div></div></div>`);
    else if(!urls.length) out.push(`<div class="stat-note">${tfEsc(T("Nothing suspicious found."))}</div>`);
  }
  SH.check = out.join("");
  const o = box.querySelector("#sh-check-out"); if(o) o.innerHTML = SH.check;
  SH.st = await window.techfixNative.shield("get");
}

async function shLoad(){ if(!shHas()) return; try{ SH.st = await window.techfixNative.shield("get"); }catch(_){ SH.st = null; } renderShield(); }
function shInit(){
  if(!shHas()) return;
  try{ window.techfixNative.shield("set", { lang: typeof TF_LANG !== "undefined" ? TF_LANG : "en" }); }catch(_){}
  shLoad();
  if(window.techfixNative.onShield) SH.off = window.techfixNative.onShield((kind, d) => {
    if(kind === "state"){ SH.st = d; renderShield(); }
    if(kind === "open"){ if(typeof setView === "function") setView("security"); shLoad(); setTimeout(() => { const p = el("#shield-panel"); if(p) p.scrollIntoView({ behavior: "smooth" }); }, 300); }
  });
}
document.addEventListener("DOMContentLoaded", () => setTimeout(shInit, 600));
function shRerender(){ if(SH.st) renderShield(); }
