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
  // Battery health: the charge it holds now (charge counter at this level, scaled to 100 %) against the
  // battery's original capacity. Shown only when the numbers are plausible.
  if(d.chargeCounterUah && d.level >= 15){
    d.fullMah = d.chargeCounterUah / 1000 / (d.level / 100);
    if(d.designMah){ const h = d.fullMah / d.designMah * 100; if(h >= 45 && h <= 115) d.healthPct = Math.min(100, h); }
  }
  // Charge cycles: the phone's own count (Android 14+), else TechFix's own tally (100 % charged = 1 cycle)
  d.cycleCount = d.cycles > 0 ? d.cycles : null;
  d.cycleTf = !d.cycleCount && d.tfCyclePct > 0 ? d.tfCyclePct / 100 : null;
  // Time to full: Android's estimate, unless it's impossible (more than 2.5 % a minute) — then our own,
  // from the real current and the charge still missing (the last 20 % is slower).
  if(d.pluggedIn && d.amps > 0.05 && d.fullMah && d.level < 100){
    const ma = d.amps * 1000, fastPct = Math.max(0, 80 - d.level), slowPct = 100 - Math.max(d.level, 80);
    const mins = (d.fullMah * fastPct / 100) / ma * 60 + (d.fullMah * slowPct / 100) / (ma * 0.5) * 60;
    const androidOk = d.fullInMs && (100 - d.level) / (d.fullInMs / 60000) <= 2.5;
    if(!androidOk && mins > 1 && mins < 48 * 60) d.fullInMs = mins * 60000;
    else if(!androidOk) d.fullInMs = null;
  } else if(d.fullInMs && d.level < 100 && (100 - d.level) / (d.fullInMs / 60000) > 2.5) d.fullInMs = null;
  return d;
}
function tfcSessionLoad(){ try{ return JSON.parse(localStorage.getItem("tf-charge-session") || "null"); }catch(_){ return null; } }
function tfcSessionSave(s){ try{ s ? localStorage.setItem("tf-charge-session", JSON.stringify(s)) : localStorage.removeItem("tf-charge-session"); }catch(_){} }

// Charge history while TechFix is open (one point a minute): spots a charge that doesn't go up.
function tfcHistPush(d){
  if(typeof d.level !== "number") return;
  let h = []; try{ h = JSON.parse(localStorage.getItem("tf-charge-hist") || "[]"); }catch(_){}
  const last = h[h.length - 1];
  if(last && Date.now() - last.t < 60000 && last.p === d.pluggedIn) return;
  h.push({ t: Date.now(), l: Math.round(d.level * 10) / 10, p: d.pluggedIn });
  h = h.filter(x => Date.now() - x.t < 24 * 3600e3).slice(-400);
  try{ localStorage.setItem("tf-charge-hist", JSON.stringify(h)); }catch(_){}
}
function tfcStuck(d){
  let h = []; try{ h = JSON.parse(localStorage.getItem("tf-charge-hist") || "[]"); }catch(_){}
  const s = TFC.session || tfcSessionLoad();
  if(s && typeof s.level === "number") h.push({ t: s.t, l: s.level, p: true });
  if(!d.pluggedIn || typeof d.level !== "number") return null;
  // oldest point of the current plugged-in stretch (gaps over 2 h end the stretch)
  h.sort((a, b) => a.t - b.t);
  let start = null;
  for(let i = h.length - 1; i >= 0; i--){ if(!h[i].p) break; if(start && start.t - h[i].t > 2 * 3600e3) break; start = h[i]; }
  if(!start) return null;
  const mins = (Date.now() - start.t) / 60000, gain = d.level - start.l;
  return mins >= 30 && gain <= 2 && d.level < 95 ? { mins, gain, from: start.l } : null;
}
// Steady numbers: the phone's current really moves every second (above 80 % it lowers it on purpose, and
// using the phone takes a share), so the display shows the middle value of the last 30 seconds.
const tfcMed = (a) => { const v = a.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
const tfcBest = () => { try{ return Number(localStorage.getItem("tf-charge-best") || 0); }catch(_){ return 0; } };
function tfcSmooth(){
  const last = TFC.samples.slice(-15);
  const ws = last.map(s => s.w).filter(x => x != null);
  return { w: tfcMed(ws), a: tfcMed(last.map(s => s.a)), f: tfcMed(last.map(s => s.f)), lo: ws.length ? Math.min(...ws) : null, hi: ws.length ? Math.max(...ws) : null, n: ws.length };
}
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
function tfcCauses(d, wSmooth){
  const out = [], set = d.settings || {};
  if(wSmooth != null && d.watts != null) d = Object.assign({}, d, { watts: wSmooth });
  const add = (cls, text, key, label) => out.push({ cls, text, key, label });
  if(!d.pluggedIn){ add("info", T("Plug the phone in: TechFix measures the real charging speed and finds what slows it down.")); return out; }
  const st = tfcStuck(d);
  if(st) add("bad", T("Plugged in for {dur} and the battery went from {a} % to {b} %: the phone is NOT charging properly. This isn't a setting — a part is at fault (port, cable or charger). Run the test below to find which one.", { dur: tfcDur(st.mins * 60000), a: tfcNum(st.from, 0), b: tfcNum(d.level, 0) }), "test", T("Find the faulty part"));
  const HEALTH = { 3: "The battery reports overheating.", 4: "The battery reports it is dead (worn out): it must be replaced.", 5: "The battery reports an over-voltage: unplug the charger — it may be faulty.", 6: "The battery reports a failure: have it checked by a repair shop.", 7: "The battery is too cold to charge — let the phone warm up to room temperature." };
  if(HEALTH[d.health]) add("bad", T(HEALTH[d.health]));
  if(d.healthPct != null && d.healthPct < 80) add("bad", T("The battery now holds only about {pct} % of its original capacity: it's worn out and drains fast. Replacing the battery gives the phone its full autonomy back.", { pct: tfcNum(d.healthPct, 0) }));
  else if((d.cycleCount || 0) >= 800) add("mid", T("{n} charge cycles: the battery is well used — expect less autonomy than when new.", { n: tfcNum(d.cycleCount, 0) }));
  if(d.plugged === 2) add("bad", T("It's plugged into a computer: computer USB ports give only 2.5 to 7.5 W. Use a wall charger."));
  if(d.plugged === 4) add("mid", T("Wireless charging is slower and heats the phone. For speed, use a cable."));
  if(d.capWatts && d.plugged === 1 && d.capWatts <= 10.5) add("bad", T("This charger or cable can give only about {w} W. For fast charging: a USB-C “PD” charger of 20 W or more (25 W for Samsung “Super fast”) and a good USB-C cable — old cubes and thin cables are the #1 cause.", { w: tfcNum(d.capWatts, 0) }));
  else if(d.watts != null && d.watts < 4.5 && d.plugged === 1 && (d.level || 0) < 80 && !st) add("bad", T("Only {w} W ({ma} mA) are reaching the battery — a normal charger gives 1,500 mA or more. Usual causes, most common first: lint packed in the phone's charging port, a worn cable, a weak or broken charger. The test below finds which one.", { w: tfcNum(d.watts), ma: tfcNum((d.amps || 0) * 1000, 0) }), "test", T("Find the faulty part"));
  if((d.tempC || 0) >= 40 || (d.thermal || 0) >= 2) add("bad", T("The phone is hot ({t} °C), so it cuts the charging speed to protect itself. Take it out of its case, off the bed or sofa, out of the sun, and stop games and videos.", { t: tfcNum(d.tempC || 0, 0) }));
  // Some phones keep the old switch at 0 while a newer one charges fast: trust the measurement first.
  if((set.adaptive_fast_charging === "0" || set.super_fast_charging === "0") && !(d.watts != null && d.watts >= 15) && tfcBest() < 15 && (d.level || 0) < 80) add("bad", T("Fast charging is turned off in the phone's settings."), "fast-charging", T("Turn on fast charging"));
  if(set.protect_battery === "1" || (set.battery_protection_mode && set.battery_protection_mode !== "0") || set.adaptive_charging_enabled === "1" || (set.charge_optimization_mode && set.charge_optimization_mode !== "0"))
    add("mid", T("Battery protection is on: the phone stops at 80–85 % or charges slowly overnight on purpose. Turn it off only when you need a full charge quickly."), "battery-protection", T("Open battery protection"));
  if((d.level || 0) >= 80) add("info", T("Above 80 % every phone slows charging on purpose to protect the battery — that's normal. 0 to 80 % is the fast part."));
  if(d.screenOn && (d.brightness || 0) >= 180 && !d.brightnessAuto) add("mid", T("The screen is very bright: part of the charger's power goes to the screen."), "display", T("Lower brightness"));
  if(d.watts != null && d.watts < 4.5 && d.pluggedIn) add("info", T("Android shows what's left for the battery after the phone takes its share: while you use the phone, an app that drains the battery can eat almost all of a weak charge."), "battery-usage", T("See what uses the battery"));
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
    const sm = tfcSmooth();
    const w = sm.w != null ? sm.w : (d && d.watts);
    const sp = tfcSpeed(d && d.pluggedIn ? w : null);
    const src = !d || !d.pluggedIn ? T("Not plugged in") : d.plugged === 2 ? T("Computer USB port") : d.plugged === 4 ? T("Wireless charger") : d.plugged === 8 ? T("Dock") : T("Wall charger");
    const stats = [];
    if(d && typeof d.level === "number") stats.push([T("Battery"), tfcNum(d.level, 0) + " %"]);
    if(d && (sm.a || d.amps)) stats.push([T("Current"), tfcNum((sm.a || d.amps) * 1000, 0) + " mA"]);
    if(d && d.voltageMv) stats.push([T("Voltage"), tfcNum(d.voltageMv / 1000, 2) + " V"]);
    if(d && typeof d.tempC === "number") stats.push([T("Temperature"), tfcNum(d.tempC, 0) + " °C"]);
    if(d && d.capWatts && d.pluggedIn) stats.push([T("Charger gives up to"), tfcNum(d.capWatts, 0) + " W"]);
    if(d && d.cycleCount) stats.push([T("Charge cycles"), tfcNum(d.cycleCount, 0)]);
    else if(d && d.cycleTf != null) stats.push([T("Charge cycles"), "≈ " + tfcNum(d.cycleTf, d.cycleTf < 10 ? 1 : 0), T("counted by TechFix since {date}", { date: new Date(d.tfCycleSince).toLocaleDateString(typeof tfLocale === "function" ? tfLocale() : undefined, { day: "numeric", month: "short" }) })]);
    if(d && d.healthPct != null) stats.push([T("Battery health"), tfcNum(d.healthPct, 0) + " %", T("{a} of {b} mAh", { a: tfcNum(d.fullMah, 0), b: tfcNum(d.designMah, 0) })]);
    const fin = sm.f || (d && d.fullInMs);
    // rounded to 5 minutes past 20 min: a steady estimate, not a ticking clock
    if(d && fin && d.pluggedIn) stats.push([T("Full in about"), tfcDur(fin > 20 * 60000 ? Math.round(fin / 300000) * 300000 : fin)]);
    const causes = d ? tfcCauses(d, d.pluggedIn ? w : null) : [];
    body = `<div class="tfc-meter ${sp.cls}">
        <div class="tfc-w">${d && d.pluggedIn && w != null ? tfcNum(w) : "—"}<span>W</span></div>
        <div class="tfc-l"><b>${tfEsc(sp.label)}</b><span>${tfEsc(src)}</span>
          ${d && d.pluggedIn && sm.n >= 4 && sm.hi - sm.lo >= 1 ? `<span>${tfEsc(T("Between {lo} and {hi} W over the last 30 seconds", { lo: tfcNum(sm.lo, 0), hi: tfcNum(sm.hi, 0) }))}</span>` : ""}</div>
      </div>
      <div class="tfc-stats">${stats.map(([k, v, n]) => `<div><span>${tfEsc(k)}</span><b>${tfEsc(v)}</b>${n ? `<small>${tfEsc(n)}</small>` : ""}</div>`).join("")}</div>
      ${causes.length ? `<div class="desc-h">${tfEsc(T("What slows it down"))}</div>${causes.map(c => `<div class="desc-check ${c.cls === "ok" ? "ok" : c.cls === "info" ? "info" : "bad"}">
        <span class="desc-ic">${c.cls === "info" ? "i" : "!"}</span><div class="desc-ct">${tfEsc(c.text)}</div>
        ${c.key ? `<div class="desc-cb"><button class="btn sm primary" data-tfc-open="${tfEsc(c.key)}">${tfEsc(c.label)}</button></div>` : ""}</div>`).join("")}`
        : (d && d.pluggedIn ? `<div class="desc-sum ok">${tfEsc(T("Nothing is slowing the charge: this is as fast as this charger can go."))}</div>` : "")}
      ${TFC.test ? tfcTestHtml() : ""}
      ${sess ? tfcSessionHtml(sess, d) : (d && d.pluggedIn ? `<button class="btn" data-tfc-session>${tfEsc(T("Lock the screen and charge — show me the result after"))}</button>` : "")}
      <div class="desc-h">${tfEsc(T("For the fastest charge"))}</div>
      <ol class="desc-steps"><li>${tfEsc(T("Use the phone's own fast charger (or a USB-C PD charger 20 W+) and a good USB-C cable."))}</li>
        <li>${tfEsc(T("Lock the screen and don't use the phone while it charges — it can charge up to twice as fast."))}</li>
        <li>${tfEsc(T("Keep it cool: no case, no pillow, no sun, no car dashboard."))}</li>
        <li>${tfEsc(T("In a hurry: airplane mode, and stop at 80 % — the last 20 % is the slow part."))}</li></ol>
      ${window.TechFixAndroid && typeof window.TechFixAndroid.chargeWatch === "function" ? `<label class="tfc-watch"><input type="checkbox" data-tfc-watch ${tfcWatchOn() ? "checked" : ""}> ${tfEsc(T("Watch the charge on its own and warn me if it doesn't go up (even when TechFix is closed)"))}</label>` : ""}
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

// ---- Guided test: measure the same thing while changing one part at a time --------------------
const TFC_STEPS = [
  { t: "As it is now", d: "Leave the phone plugged in as usual and stay on this screen." },
  { t: "Clean the charging port", d: "Unplug. With a flashlight, look into the phone's port: lint from pockets packs at the bottom and stops the plug from going in all the way. Turn the phone off, gently scrape it out with a wooden toothpick (never metal), blow, then plug back in firmly." },
  { t: "Another cable", d: "Plug in a different cable (same charger) — ideally the one that came with the phone." },
  { t: "Another charger", d: "Keep the cable that works best and plug it into a different wall charger (a USB-C charger of 20 W or more if you have one)." }
];
function tfcTestMeasure(){
  const T0 = TFC.test; if(!T0 || T0.busy) return;
  T0.busy = true; T0.left = 10; tfcRender();
  const vals = [];
  const iv = setInterval(() => {
    const d = tfcRead(); TFC.last = d;
    if(d.pluggedIn && d.amps) vals.push(d.amps * 1000);
    T0.left--; 
    if(T0.left <= 0){
      clearInterval(iv); T0.busy = false;
      vals.sort((a, b) => a - b);
      T0.res[T0.step] = vals.length ? Math.round(vals[Math.floor(vals.length / 2)]) : 0;
      T0.step++;
    }
    tfcRender();
  }, 1000);
}
function tfcTestHtml(){
  const X = TFC.test, n = TFC_STEPS.length;
  const rows = TFC_STEPS.map((s, i) => `<div class="desc-st-row${i === X.step ? "" : " off"}"><div class="desc-st-t"><b>${i + 1}. ${tfEsc(T(s.t))}</b></div>
      <b>${X.res[i] == null ? (i < X.step ? tfEsc(T("skipped")) : "—") : tfcNum(X.res[i], 0) + " mA"}</b></div>`).join("");
  let cur = "";
  if(X.step < n){
    const s = TFC_STEPS[X.step];
    cur = `<p class="stat-note"><b>${tfEsc(T(s.t))}</b> — ${tfEsc(T(s.d))}</p>
      ${X.busy ? `<div class="desc-busy"><span class="spinner"></span> ${tfEsc(T("Measuring… {s} s", { s: X.left }))}</div>`
        : `<button class="btn primary" data-tfc-measure>${tfEsc(T("Measure (10 seconds)"))}</button>${X.step ? ` <button class="btn sm ghost" data-tfc-skip>${tfEsc(T("I can't do this one"))}</button>` : ""}`}`;
  } else cur = tfcTestVerdict(X.res);
  return `<div id="tfc-test" class="desc-h">${tfEsc(T("Find the faulty part"))}</div>
    <p class="stat-note">${tfEsc(T("Change one thing at a time; TechFix measures the current each time. Keep the screen on this page while it measures."))}</p>
    <div class="desc-st">${rows}</div>${cur}
    <button class="btn sm ghost" data-tfc-endtest>${tfEsc(T("Close the test"))}</button>`;
}
function tfcTestVerdict(res){
  const base = res[0] || 0;
  const parts = [null, T("the charging port (it was blocked with lint)"), T("the cable (it's worn inside — throw it away)"), T("the charger (it's weak or failing — replace it)")];
  let best = 0;
  res.forEach(v => { if(v != null && v > best) best = v; });
  // The culprit is the FIRST change after which the current became normal (later steps keep that change).
  const bi = res.findIndex((v, i) => i > 0 && v != null && v >= 700 && v >= base * 1.8);
  if(bi > 0)
    return `<div class="desc-sum ok">${tfEsc(T("Found it: {part}. The current went from {a} mA to {b} mA.", { part: parts[bi], a: tfcNum(base, 0), b: tfcNum(res[bi], 0) }))}</div>`;
  if(best >= 1200) return `<div class="desc-sum ok">${tfEsc(T("The charge current is good now ({b} mA). If it stops going up again, run this test once more.", { b: tfcNum(best, 0) }))}</div>`;
  return `<div class="desc-sum bad">${tfEsc(T("Every cable and charger gives the same weak current ({b} mA at best): the fault is on the phone's side — charging port, charging chip or battery.", { b: tfcNum(best, 0) }))}</div>
    <ol class="desc-steps"><li>${tfEsc(T("Turn the phone off and charge it 30 minutes. If it gains more than 10 %, the hardware is fine: an app or setting drains it while it's on — check Battery usage."))}</li>
    <li>${tfEsc(T("Samsung: open the Samsung Members app › Support › Phone diagnostics › Cable charging, for the manufacturer's own test."))}</li>
    <li>${tfEsc(T("If it still doesn't charge: a repair shop. Replacing a charging port is usually quick and inexpensive; a battery that no longer charges must be replaced."))}</li></ol>
    <button class="btn sm primary" data-tfc-open="battery-usage">${tfEsc(T("See what uses the battery"))}</button>`;
}

function tfcTick(){
  if(!tfcHas()) return;
  const d = tfcRead();
  TFC.last = d;
  TFC.samples.push({ t: Date.now(), w: d.watts, a: d.amps, f: d.fullInMs || null });
  if(d.pluggedIn && d.watts != null && d.watts > tfcBest()) try{ localStorage.setItem("tf-charge-best", String(Math.round(d.watts * 10) / 10)); }catch(_){}
  tfcHistPush(d);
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
  if(tfcWatchOn() && TFC.watchLang && TFC.watchLang !== tfcLang()) tfcWatch(true); // notifications follow the app's language
  box.innerHTML = tfcHtml();
  box.querySelectorAll("[data-tfc-start]").forEach(b => b.addEventListener("click", tfcStart));
  box.querySelectorAll("[data-tfc-stop]").forEach(b => b.addEventListener("click", () => TFC.live ? tfcStop() : tfcStart()));
  box.querySelectorAll("[data-tfc-open]").forEach(b => b.addEventListener("click", () => {
    const k = b.dataset.tfcOpen;
    if(k === "test"){ TFC.test = { step: 0, res: [] }; tfcRender(); setTimeout(() => { const t = document.getElementById("tfc-test"); if(t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50); return; }
    try{ window.TechFixAndroid.openSettings(k === "battery-usage" ? "battery" : k); }catch(_){} }));
  box.querySelectorAll("[data-tfc-watch]").forEach(c => c.addEventListener("change", () => { tfcWatch(c.checked); if(typeof showToast === "function") showToast(c.checked ? T("TechFix will warn you if the phone stops charging.") : T("Charge watch turned off.")); }));
    box.querySelectorAll("[data-tfc-measure]").forEach(b => b.addEventListener("click", () => tfcTestMeasure()));
  box.querySelectorAll("[data-tfc-skip]").forEach(b => b.addEventListener("click", () => { TFC.test.res[TFC.test.step] = null; TFC.test.step++; tfcRender(); }));
  box.querySelectorAll("[data-tfc-endtest]").forEach(b => b.addEventListener("click", () => { TFC.test = null; tfcRender(); }));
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
// ---- TechFix acts on its own -----------------------------------------------------------------
// • the background watch (TechFixJob) is on by default: it warns when a plugged-in phone doesn't charge
// • a tapped TechFix notification opens straight on the right test
// • opening TechFix with the phone plugged in starts the measurement without waiting for a tap
function tfcLang(){ try{ return (typeof TF_LANG === "string" && TF_LANG) || "en"; }catch(_){ return "en"; } }
function tfcWatch(on){
  if(!window.TechFixAndroid || typeof window.TechFixAndroid.chargeWatch !== "function") return null;
  try{ localStorage.setItem("tf-charge-watch", on ? "1" : "0"); }catch(_){}
  TFC.watchLang = tfcLang();
  try{ return JSON.parse(window.TechFixAndroid.chargeWatch(!!on, tfcLang()) || "{}"); }catch(_){ return null; }
}
const tfcWatchOn = () => { try{ return localStorage.getItem("tf-charge-watch") !== "0"; }catch(_){ return true; } };
function tfcPending(){
  if(!window.TechFixAndroid || typeof window.TechFixAndroid.pendingOpen !== "function") return;
  let v = ""; try{ v = window.TechFixAndroid.pendingOpen() || ""; }catch(_){}
  if(!v) return;
  tfcOpen();
  if(v === "charge-test"){ TFC.test = { step: 0, res: [] }; tfcRender(); setTimeout(() => { const t = document.getElementById("tfc-test"); if(t) t.scrollIntoView({ behavior: "smooth", block: "start" }); }, 120); }
}
function tfcAuto(){
  if(!tfcHas()) return;
  if(tfcWatchOn()) tfcWatch(true);
  tfcPending();
  const d = tfcRead();
  if(d.pluggedIn && !TFC.live) tfcStart(); else tfcRender();
}
// Coming back to the app (after locking the screen, or from a notification): refresh at once.
document.addEventListener("visibilitychange", () => {
  if(document.hidden || !tfcHas()) return;
  tfcPending();
  if(TFC.live || tfcSessionLoad()){ TFC.session = tfcSessionLoad(); tfcTick(); }
  else if(tfcRead().pluggedIn) tfcStart();
});
document.addEventListener("DOMContentLoaded", () => { TFC.session = tfcSessionLoad(); tfcAuto(); });
