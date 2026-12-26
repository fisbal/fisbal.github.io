/* ============================================================================
   TechFix — "Charge faster" (phones)
   No app can push more power than the charger and cable give — "battery booster" apps are fake.
   What really makes charging slow, and what TechFix does here:
   • measures the real power going into the battery, live (current × voltage, from Android)
   • reads what the charger/cable negotiated, the source (wall, computer USB, wireless), heat,
     and the settings that slow charging on purpose (fast charging off, battery protection)
   • lists each cause with the one-tap fix (opens the exact setting) and the time to full
   • keeps a charging session: lock the screen, come back, and see how much it really charged
   ========================================================================== */
const TFC = { live: false, timer: null, samples: [], last: null, session: null };
const tfcHas = () => !!(window.TechFixAndroid && typeof window.TechFixAndroid.charging === "function");

function tfcRead(){
  let d = {}; try{ d = JSON.parse(window.TechFixAndroid.charging() || "{}"); }catch(_){}
  // Current: µA on most phones, mA on some; the sign differs by brand → size only.
  let ua = Math.abs(Number(d.currentNow || d.currentAvg || 0));
  if(ua && ua < 10000) ua *= 1000;
  const v = (d.voltageMv || 0) / 1000;
  d.amps = ua / 1e6;
  d.watts = d.amps && v ? d.amps * v : null;
  d.pluggedIn = (d.plugged || 0) > 0;
  const capA = (d.maxCurrentUa || 0) / 1e6, capV = (d.maxVoltageUv || 0) / 1e6;
  d.capWatts = capA && capV ? capA * capV : null;
  return d;
}
function tfcSessionLoad(){ try{ return JSON.parse(localStorage.getItem("tf-charge-session") || "null"); }catch(_){ return null; } }
function tfcSessionSave(s){ try{ s ? localStorage.setItem("tf-charge-session", JSON.stringify(s)) : localStorage.removeItem("tf-charge-session"); }catch(_){} }

function tfcSpeed(w){
  if(w == null) return { cls: "info", label: T("Measuring…") };
  if(w < 4.5) return { cls: "bad", label: T("Slow") };
  if(w < 9) return { cls: "mid", label: T("Normal") };
  if(w < 18) return { cls: "ok", label: T("Fast") };
  return { cls: "ok", label: T("Very fast") };
}
const tfcNum = (x, d) => Number(x).toLocaleString(typeof tfLocale === "function" ? tfLocale() : undefined, { maximumFractionDigits: d == null ? 1 : d });
function tfcDur(ms){
  const m = Math.round(ms / 60000); if(m < 60) return T("{m} min", { m });
  return T("{h} h {m} min", { h: Math.floor(m / 60), m: m % 60 });
}

// Every real cause found in one reading, with its fix.
function tfcCauses(d){
  const out = [], set = d.settings || {};
  const add = (cls, text, key, label) => out.push({ cls, text, key, label });
  if(!d.pluggedIn){ add("info", T("Plug the phone in: TechFix measures the real charging speed and finds what slows it down.")); return out; }
  if(d.plugged === 2) add("bad", T("It's plugged into a computer: computer USB ports give only 2.5 to 7.5 W. Use a wall charger."));
  if(d.plugged === 4) add("mid", T("Wireless charging is slower and heats the phone. For speed, use a cable."));
  if(d.capWatts && d.plugged === 1 && d.capWatts <= 10.5) add("bad", T("This charger or cable can give only about {w} W. For fast charging: a USB-C “PD” charger of 20 W or more (25 W for Samsung “Super fast”) and a good USB-C cable — old cubes and thin cables are the #1 cause.", { w: tfcNum(d.capWatts, 0) }));
  else if(d.watts != null && d.watts < 4.5 && d.plugged === 1 && (d.level || 0) < 80) add("bad", T("Only {w} W are reaching the battery. Try another cable first (they wear out inside), then a stronger USB-C charger.", { w: tfcNum(d.watts) }));
  if((d.tempC || 0) >= 40 || (d.thermal || 0) >= 2) add("bad", T("The phone is hot ({t} °C), so it cuts the charging speed to protect itself. Take it out of its case, off the bed or sofa, out of the sun, and stop games and videos.", { t: tfcNum(d.tempC || 0, 0) }));
  if(set.adaptive_fast_charging === "0" || set.super_fast_charging === "0") add("bad", T("Fast charging is turned off in the phone's settings."), "fast-charging", T("Turn on fast charging"));
  if(set.protect_battery === "1" || (set.battery_protection_mode && set.battery_protection_mode !== "0") || set.adaptive_charging_enabled === "1" || (set.charge_optimization_mode && set.charge_optimization_mode !== "0"))
    add("mid", T("Battery protection is on: the phone stops at 80–85 % or charges slowly overnight on purpose. Turn it off only when you need a full charge quickly."), "battery-protection", T("Open battery protection"));
  if((d.level || 0) >= 80) add("info", T("Above 80 % every phone slows charging on purpose to protect the battery — that's normal. 0 to 80 % is the fast part."));
  if(d.screenOn && (d.brightness || 0) >= 180 && !d.brightnessAuto) add("mid", T("The screen is very bright: part of the charger's power goes to the screen."), "display", T("Lower brightness"));
  if(!d.airplane && (d.watts == null || d.watts < 9)) add("info", T("Airplane mode charges a little faster (the phone stops searching for signal) — handy when you're in a hurry."), "airplane", T("Airplane mode"));
  return out;
}

function tfcHtml(){
  if(!tfcHas()) return "";
  const d = TFC.last;
  const sess = TFC.session || tfcSessionLoad();
  let body = "";
  if(!TFC.live && !d){
    body = `<p class="stat-note">${tfEsc(T("TechFix measures how fast your phone really charges and finds what slows it down: charger, cable, heat, settings. No fake “booster”: only real causes and real fixes."))}</p>
      <button class="btn primary" data-tfc-start>${tfEsc(T("Measure my charging"))}</button>`;
  } else {
    // smoothed power over the last readings
    const ws = TFC.samples.filter(s => s.w != null).slice(-5).map(s => s.w);
    const w = ws.length ? ws.reduce((a, b) => a + b, 0) / ws.length : (d && d.watts);
    const sp = tfcSpeed(d && d.pluggedIn ? w : null);
    const src = !d || !d.pluggedIn ? T("Not plugged in") : d.plugged === 2 ? T("Computer USB port") : d.plugged === 4 ? T("Wireless charger") : d.plugged === 8 ? T("Dock") : T("Wall charger");
    const stats = [];
    if(d && typeof d.level === "number") stats.push([T("Battery"), tfcNum(d.level, 0) + " %"]);
    if(d && d.amps) stats.push([T("Current"), tfcNum(d.amps * 1000, 0) + " mA"]);
    if(d && d.voltageMv) stats.push([T("Voltage"), tfcNum(d.voltageMv / 1000, 2) + " V"]);
    if(d && typeof d.tempC === "number") stats.push([T("Temperature"), tfcNum(d.tempC, 0) + " °C"]);
    if(d && d.capWatts && d.pluggedIn) stats.push([T("Charger gives up to"), tfcNum(d.capWatts, 0) + " W"]);
    if(d && d.fullInMs && d.pluggedIn) stats.push([T("Full in about"), tfcDur(d.fullInMs)]);
    const causes = d ? tfcCauses(d) : [];
    body = `<div class="tfc-meter ${sp.cls}">
        <div class="tfc-w">${d && d.pluggedIn && w != null ? tfcNum(w) : "—"}<span>W</span></div>
        <div class="tfc-l"><b>${tfEsc(sp.label)}</b><span>${tfEsc(src)}</span></div>
      </div>
      <div class="tfc-stats">${stats.map(([k, v]) => `<div><span>${tfEsc(k)}</span><b>${tfEsc(v)}</b></div>`).join("")}</div>
      ${causes.length ? `<div class="desc-h">${tfEsc(T("What slows it down"))}</div>${causes.map(c => `<div class="desc-check ${c.cls === "ok" ? "ok" : c.cls === "info" ? "info" : "bad"}">
        <span class="desc-ic">${c.cls === "info" ? "i" : "!"}</span><div class="desc-ct">${tfEsc(c.text)}</div>
        ${c.key ? `<div class="desc-cb"><button class="btn sm primary" data-tfc-open="${tfEsc(c.key)}">${tfEsc(c.label)}</button></div>` : ""}</div>`).join("")}`
        : (d && d.pluggedIn ? `<div class="desc-sum ok">${tfEsc(T("Nothing is slowing the charge: this is as fast as this charger can go."))}</div>` : "")}
      ${sess ? tfcSessionHtml(sess, d) : (d && d.pluggedIn ? `<button class="btn" data-tfc-session>${tfEsc(T("Lock the screen and charge — show me the result after"))}</button>` : "")}
      <div class="desc-h">${tfEsc(T("For the fastest charge"))}</div>
      <ol class="desc-steps"><li>${tfEsc(T("Use the phone's own fast charger (or a USB-C PD charger 20 W+) and a good USB-C cable."))}</li>
        <li>${tfEsc(T("Lock the screen and don't use the phone while it charges — it can charge up to twice as fast."))}</li>
        <li>${tfEsc(T("Keep it cool: no case, no pillow, no sun, no car dashboard."))}</li>
        <li>${tfEsc(T("In a hurry: airplane mode, and stop at 80 % — the last 20 % is the slow part."))}</li></ol>
      <button class="btn sm ghost" data-tfc-stop>${tfEsc(TFC.live ? T("Stop measuring") : T("Measure again"))}</button>`;
  }
  return `<div class="card tfc"><div class="desc-eyebrow">⚡ ${tfEsc(T("Charge faster"))}</div>${body}</div>`;
}
function tfcSessionHtml(s, d){
  if(!d || typeof d.level !== "number") return "";
  const mins = (Date.now() - s.t) / 60000, gained = d.level - s.level;
  if(mins < 2) return `<div class="desc-sum ok">${tfEsc(T("Charging session started at {pct} % — lock the screen now and come back later.", { pct: tfcNum(s.level, 0) }))}</div>`;
  const rate = gained / mins; // % per minute
  let txt = T("Since {time}: +{gain} % in {dur} ({rate} % per minute).", { time: new Date(s.t).toLocaleTimeString(typeof tfLocale === "function" ? tfLocale() : undefined, { hour: "2-digit", minute: "2-digit" }), gain: tfcNum(gained, 0), dur: tfcDur(mins * 60000), rate: tfcNum(rate, 2) });
  if(rate > 0 && d.level < 100) txt += " " + T("At this pace: 80 % in {a}, full in {b}.", { a: d.level >= 80 ? "—" : tfcDur((80 - d.level) / rate * 60000), b: tfcDur((100 - d.level) / rate * 60000 * 1.3) });
  return `<div class="desc-sum ${rate >= 1 ? "ok" : "bad"}">${tfEsc(txt)}</div><button class="btn sm ghost" data-tfc-endsession>${tfEsc(T("End this session"))}</button>`;
}

function tfcTick(){
  if(!tfcHas()) return;
  const d = tfcRead();
  TFC.last = d;
  TFC.samples.push({ t: Date.now(), w: d.watts });
  if(TFC.samples.length > 30) TFC.samples.shift();
  tfcRender();
}
function tfcStart(){
  TFC.live = true; TFC.samples = [];
  tfcTick();
  clearInterval(TFC.timer);
  TFC.timer = setInterval(() => { if(document.hidden) return; tfcTick(); }, 2000);
}
function tfcStop(){ TFC.live = false; clearInterval(TFC.timer); TFC.timer = null; tfcRender(); }

function tfcRender(){
  const box = document.getElementById("charge-panel");
  if(!box) return;
  if(!tfcHas()){ box.innerHTML = ""; return; }
  box.innerHTML = tfcHtml();
  box.querySelectorAll("[data-tfc-start]").forEach(b => b.addEventListener("click", tfcStart));
  box.querySelectorAll("[data-tfc-stop]").forEach(b => b.addEventListener("click", () => TFC.live ? tfcStop() : tfcStart()));
  box.querySelectorAll("[data-tfc-open]").forEach(b => b.addEventListener("click", () => { try{ window.TechFixAndroid.openSettings(b.dataset.tfcOpen); }catch(_){} }));
  box.querySelectorAll("[data-tfc-session]").forEach(b => b.addEventListener("click", () => {
    const d = TFC.last || tfcRead(); TFC.session = { t: Date.now(), level: d.level }; tfcSessionSave(TFC.session); tfcRender(); }));
  box.querySelectorAll("[data-tfc-endsession]").forEach(b => b.addEventListener("click", () => { TFC.session = null; tfcSessionSave(null); tfcRender(); }));
}
function tfcOpen(){
  const box = document.getElementById("charge-panel");
  if(typeof setView === "function") setView("scan");
  if(!TFC.live) tfcStart();
  setTimeout(() => { const b = document.getElementById("charge-panel"); if(b) b.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
}
// Coming back to the app (after locking the screen): refresh at once.
document.addEventListener("visibilitychange", () => { if(!document.hidden && (TFC.live || tfcSessionLoad())){ TFC.session = tfcSessionLoad(); tfcTick(); } });
document.addEventListener("DOMContentLoaded", () => { TFC.session = tfcSessionLoad(); if(TFC.session && tfcHas()) tfcTick(); else tfcRender(); });
