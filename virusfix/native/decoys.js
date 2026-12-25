"use strict";
// ============================================================================================
// The trap (Windows). VirusFix keeps a few decoy documents where ransomware always goes: a hidden folder in
// Documents, Pictures and the home folder. Nobody has a reason to change them, so a change means a program is
// rewriting files right now. Then: find the program writing the most, stop it, lock it away, learn from it.
// - Reading or deleting a decoy is not an alarm: backup tools read, people tidy up. Only rewriting is.
// - Decoy names differ on each computer, so malware cannot skip them. The person sees where they are in Settings.
// - A stopped program is in quarantine, never destroyed at once: a mistake can be undone.
// ============================================================================================
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const U = require("./util.js");

const NAMES = ["!Archive", "!Old documents", "#Copies", "!Papers", "#Scans", "!Taxes"], FILES = [["Budget", "xlsx"], ["Contract", "docx"], ["Passport scan", "jpg"], ["Statement", "pdf"], ["Letters", "docx"]];
const HEAD = { xlsx: "504b0304", docx: "504b0304", jpg: "ffd8ffe0", pdf: "255044462d312e37" };
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
let H = null, watchers = [], timer = null, busy = false, quietUntil = 0;

function make(set) { // set: { dir, files: { name: sha256 } }
  fs.mkdirSync(set.dir, { recursive: true });
  set.files = {};
  for (const [n, e] of FILES) { const b = Buffer.concat([Buffer.from(HEAD[e], "hex"), crypto.randomBytes(18000 + crypto.randomInt(9000))]), name = `${n}.${e}`; fs.writeFileSync(path.join(set.dir, name), b); set.files[name] = sha(b); }
}
/** "ok", "gone" (deleted), or "changed" (rewritten, or replaced by e.g. Budget.xlsx.locked). */
function look(set) {
  let names; try { names = fs.readdirSync(set.dir); } catch (_) { return "gone"; }
  let gone = 0;
  for (const [n, h] of Object.entries(set.files)) {
    let b; try { b = fs.readFileSync(path.join(set.dir, n)); } catch (e) { if (e.code === "ENOENT") { gone++; continue; } return "busy"; }
    if (b.length === 0) return "busy"; // being rewritten at this moment: look again in an instant
    if (sha(b) !== h) return "changed";
  }
  if (!gone) return "ok";
  const stems = FILES.map(([n]) => n.toLowerCase());
  return names.some((n) => !set.files[n] && stems.some((s) => n.toLowerCase().startsWith(s))) ? "changed" : "gone";
}

// Who is writing the most right now? Windows' own programs are left alone, except the ones that run scripts.
const WHO = String.raw`
$hosts = 'powershell|pwsh|cscript|wscript|mshta|python|pythonw|node|cmd|rundll32|regsvr32'
function Snap { $h = @{}; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,ExecutablePath,CommandLine,WriteTransferCount | ForEach-Object { $h[[int]$_.ProcessId] = $_ }; $h }
$a = Snap; Start-Sleep -Milliseconds 350; $b = Snap
$skip = @{ $PID = 1; @@ME@@ = 1 }
foreach ($p in $b.Values) { if ($p.ParentProcessId -eq @@ME@@ -and ($p.ExecutablePath -like "$env:SystemRoot\*" -or $p.ExecutablePath -eq $b[@@ME@@].ExecutablePath)) { $skip[[int]$p.ProcessId] = 1 } }
$l = foreach ($p in $b.Values) { $id = [int]$p.ProcessId; if (-not $skip[$id] -and $p.ExecutablePath) { $w = [double]$p.WriteTransferCount; if ($a[$id]) { $w -= [double]$a[$id].WriteTransferCount }; if ($w -gt 65536) { [pscustomobject]@{ id = $id; path = $p.ExecutablePath; cmd = $p.CommandLine; w = $w } } } }
foreach ($x in ($l | Sort-Object w -Descending | Select-Object -First 6)) {
  $isHost = [IO.Path]::GetFileNameWithoutExtension($x.path) -match "^($hosts)[\d.]*$"
  if (-not $isHost) { if ($x.path -like "$env:SystemRoot\*") { continue }; if ((Get-AuthenticodeSignature -LiteralPath $x.path).Status -eq 'Valid') { continue } }
  Stop-Process -Id $x.id -Force
  '@@W ' + (@{ id = $x.id; path = $x.path; cmd = [string]$x.cmd; script = [bool]$isHost } | ConvertTo-Json -Compress)
  break
}`;
async function spring(set) {
  const t0 = Date.now(), r = await U.ps(WHO.replace(/@@ME@@/g, String(process.pid)), 30000), m = /@@W (\{.*\})/.exec(r.out);
  let who = null; try { who = m && JSON.parse(m[1]); } catch (_) {}
  const ms = Date.now() - t0;
  let action = who ? "stopped" : "unknown";
  if (who && !who.script) { const v = await H.learned(who.path); const a = await H.isolate(who.path, v, "trap"); if (a === "quarantined") action = a; }
  H.event("danger", "trap", { dir: set.dir, name: who ? path.basename(who.path) : "", path: who ? who.path : "", cmd: who && who.script ? String(who.cmd).slice(0, 300) : "", action, ms, findings: [{ level: "danger", code: "trap" }] });
  H.notify(H.tx(who ? "trapTitle" : "trapUnknown"), H.tx("trapBody"), "trap");
}
async function tick() {
  if (busy || Date.now() < quietUntil) return;
  busy = true;
  try {
    for (const set of H.S.decoys) {
      let s = look(set); for (let i = 0; s === "busy" && i < 10; i++) { await new Promise((r) => setTimeout(r, 60)); s = look(set); }
      if (s !== "changed") continue;
      await spring(set);
      quietUntil = Date.now() + 20000; // then fresh decoys, in case something is still there
      setTimeout(() => { for (const x of H.S.decoys) try { if (look(x) !== "ok") { fs.rmSync(x.dir, { recursive: true, force: true }); make(x); } } catch (_) {} H.save(); watch(); }, 19000);
      break;
    }
  } catch (_) {} finally { busy = false; }
}
function watch() {
  for (const w of watchers) try { w.close(); } catch (_) {} watchers = [];
  for (const s of H.S.decoys) try { const w = fs.watch(s.dir, { persistent: false }, () => { setTimeout(tick, 30); }); w.on("error", () => {}); watchers.push(w); } catch (_) {}
}
function start(helpers, places) {
  H = helpers; stop();
  if (!U.WIN) return;
  if (!H.S.decoys.length) { const n = NAMES[crypto.randomInt(NAMES.length)]; H.S.decoys = [...new Set(places.filter((p) => p && fs.existsSync(p)))].map((p) => ({ dir: path.join(p, n), files: {} })).filter((s) => !fs.existsSync(s.dir)); }
  for (const s of H.S.decoys) try { if (look(s) !== "ok" || !Object.keys(s.files).length) { make(s); U.run("attrib.exe", ["+h", s.dir]); } } catch (_) {}
  H.save(); watch(); timer = setInterval(tick, 5000); // the watcher is the fast path, this is the safety net
}
function stop() { clearInterval(timer); for (const w of watchers) try { w.close(); } catch (_) {} watchers = []; }
function remove(S) { stop(); for (const s of S.decoys) try { if (look(s) === "ok") fs.rmSync(s.dir, { recursive: true, force: true }); } catch (_) {} S.decoys = []; }
module.exports = { start, stop, remove, look, make };
