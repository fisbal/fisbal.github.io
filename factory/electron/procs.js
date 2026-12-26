"use strict";
// ============================================================================================
// TechFix — "Close a program" (Windows). Lists the programs of the signed-in user that use the
// most memory and closes one on request:
//   1) a normal close (the same as clicking ✕ — the program can ask to save its work),
//   2) only if it's still running AND the person confirms: a forced stop (Stop-Process -Force).
// Windows' own processes, security software, shared runtimes and TechFix itself are never
// listed or closed. Only names from the latest list can be closed (no free-form input).
// ============================================================================================
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const WIN = process.platform === "win32";
// Never offered: Windows itself, security, drivers/runtimes other apps depend on, shells, TechFix.
const PROTECTED = new Set(["idle", "system", "registry", "secure system", "memory compression", "memcompression", "smss", "csrss", "wininit",
  "winlogon", "services", "lsass", "lsaiso", "svchost", "fontdrvhost", "dwm", "explorer", "sihost", "ctfmon", "taskhostw", "runtimebroker",
  "startmenuexperiencehost", "shellexperiencehost", "searchhost", "searchapp", "searchindexer", "textinputhost", "lockapp",
  "applicationframehost", "msmpeng", "nissrv", "mpdefendercoreservice", "securityhealthservice", "securityhealthsystray", "smartscreen",
  "audiodg", "spoolsv", "wmiprvse", "conhost", "dllhost", "wudfhost", "useroobebroker", "msedgewebview2", "vmmem", "vmmemwsl", "vmcompute",
  "powershell", "pwsh", "cmd", "windowsterminal", "openconsole", "techfix", "virusfix os", "electron", "widgets", "widgetservice", "phoneexperiencehost",
  "crossdeviceresume", "igfxem", "nvcontainer", "nvdisplay.container", "amdrsserv", "atiesrxx", "rtkauduservice64", "dashost"]);
const NAME_RE = /^[\w .+\-()]{1,80}$/;
let LAST = new Set();

function runPS(script, timeoutMs) {
  return new Promise((resolve) => {
    if (!WIN) return resolve({ ok: false, out: "", err: "not Windows" });
    const file = path.join(os.tmpdir(), "techfix-proc-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".ps1");
    fs.writeFile(file, "﻿" + script, "utf8", (werr) => {
      if (werr) return resolve({ ok: false, out: "", err: String(werr.message || werr) });
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file],
        { timeout: timeoutMs || 60000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
          fs.unlink(file, () => {});
          resolve({ ok: !err, out: stdout || "", err: err ? String(err.message || err) : "" });
        });
    });
  });
}
const tail = (out) => { const s = String(out || ""), i = s.lastIndexOf("@@TF "); if (i < 0) return null; try { return JSON.parse(s.slice(i + 5).trim()); } catch (_) { return null; } };

const LIST_PS = String.raw`$ErrorActionPreference = 'SilentlyContinue'
$sid = (Get-Process -Id $PID).SessionId
$g = Get-Process | Where-Object { $_.SessionId -eq $sid -and $_.Id -ne $PID } | Group-Object ProcessName
$out = @(foreach ($x in $g) {
  $p = $x.Group | Sort-Object PrivateMemorySize64 -Descending | Select-Object -First 1
  $w = ($x.Group | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle
  @{ name = [string]$x.Name; n = $x.Count; mb = [int](($x.Group | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB);
     title = [string]$w; desc = [string]$p.Description; company = [string]$p.Company;
     responding = -not (@($x.Group | Where-Object { $_.MainWindowHandle -ne 0 -and -not $_.Responding }).Count) }
})
$totalMB = [int]((Get-CimInstance Win32_OperatingSystem).TotalVisibleMemorySize / 1KB)
$freeMB = [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1KB)
"@@TF " + (@{ items = $out; totalMB = $totalMB; freeMB = $freeMB } | ConvertTo-Json -Compress -Depth 4)`;

async function list() {
  if (!WIN) return { supported: false };
  const r = await runPS(LIST_PS, 60000);
  const d = tail(r.out);
  if (!d) return { supported: true, error: r.err || "no data" };
  const items = (Array.isArray(d.items) ? d.items : [d.items]).filter((x) => x && x.name && !PROTECTED.has(String(x.name).toLowerCase()) && NAME_RE.test(x.name))
    .sort((a, b) => b.mb - a.mb).filter((x) => x.mb >= 40).slice(0, 14);
  LAST = new Set(items.map((x) => x.name.toLowerCase()));
  return { supported: true, items, totalMB: d.totalMB, freeMB: d.freeMB };
}

const CLOSE_PS = (name, force) => String.raw`$ErrorActionPreference = 'SilentlyContinue'
$sid = (Get-Process -Id $PID).SessionId
$n = '${name.replace(/'/g, "''")}'
function Mine { @(Get-Process -Name $n | Where-Object { $_.SessionId -eq $sid }) }
$before = Mine; $mb0 = [int](($before | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB)
if (-not $before.Count) { "@@TF " + (@{ was = 0; left = 0; freedMB = 0 } | ConvertTo-Json -Compress); exit }
${force
  ? "$before | Stop-Process -Force -ErrorAction SilentlyContinue"
  : "foreach ($p in $before) { if ($p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow() } }"}
$deadline = (Get-Date).AddSeconds(${force ? 6 : 10})
do { Start-Sleep -Milliseconds 500; $left = Mine } while ($left.Count -and (Get-Date) -lt $deadline)
$mb1 = [int](($left | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB)
"@@TF " + (@{ was = $before.Count; left = $left.Count; freedMB = [math]::Max(0, $mb0 - $mb1); hadWindow = [bool](@($before | Where-Object { $_.MainWindowHandle -ne 0 }).Count) } | ConvertTo-Json -Compress)`;

// Verdicts in the same vocabulary as the repairs: closed / partly / still running / not allowed.
async function close(name, force) {
  if (!WIN) return { state: "failed", code: "not_windows" };
  name = String(name || "");
  if (!NAME_RE.test(name) || PROTECTED.has(name.toLowerCase()) || !LAST.has(name.toLowerCase())) return { state: "failed", code: "proc_not_allowed", params: { name } };
  const r = await runPS(CLOSE_PS(name, !!force), 30000);
  const d = tail(r.out);
  if (!d) return { state: "failed", code: "proc_no_result", params: { name } };
  const freed = d.freedMB >= 1024 ? (d.freedMB / 1024).toFixed(1) + " GB" : d.freedMB + " MB";
  if (d.was && d.left < d.was) { try { require("./fixlog").mark("proc-close"); } catch (_) { } }
  if (!d.was || !d.left) return { state: "fixed", code: force ? "proc_forced" : "proc_closed", params: { name, freed } };
  if (d.left < d.was) return { state: "partial", code: "proc_partly", params: { name, left: d.left, freed }, canForce: !force };
  // Still running: a program with no window can't be asked nicely; an elevated one can't be stopped from here.
  return { state: "failed", code: force ? "proc_refused" : (d.hadWindow ? "proc_still_running" : "proc_no_window"), params: { name }, canForce: !force };
}

// ---------------------------------------------------------------------------------------------
// Programs that start by themselves: turned off/on with the very same switch as Task Manager's
// "Startup apps" (Explorer\StartupApproved: first byte 02 = on, 03 = off). Nothing is deleted:
// the program stays installed and can still be opened by hand, and the change can be undone.
// Only entries from the latest list (diagnostics.lastStartup) can be switched. Entries for all
// users (HKLM) need administrator rights → one UAC prompt. The result is read back, not assumed.
// ---------------------------------------------------------------------------------------------
const AP = { HKCU: "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved", HKLM: "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved" };
const SUBS = new Set(["Run", "Run32", "StartupFolder"]);
const q = (x) => "'" + String(x).replace(/'/g, "''") + "'";
function setLines(e, on) {
  const key = AP[e.root] + "\\" + e.sub;
  return String.raw`try {
  $k = ${q(key)}; if (-not (Test-Path -LiteralPath $k)) { New-Item -Path $k -Force | Out-Null }
  $b = New-Object byte[] 12; $b[0] = ${on ? "0x02" : "0x03"}
  ${on ? "" : "[Array]::Copy([BitConverter]::GetBytes((Get-Date).ToFileTime()), 0, $b, 4, 8)"}
  New-ItemProperty -LiteralPath $k -Name ${q(e.name)} -Value $b -PropertyType Binary -Force | Out-Null
} catch { }
`;
}
const startupScript = (list, on) => "$ErrorActionPreference = 'Stop'\n" + list.map((e) => setLines(e, on)).join("");
const READ_STATE = (list) => "$res = @{}\n" + list.map((e) => String.raw`$v = $null; try { $v = (Get-ItemProperty -LiteralPath ${q(AP[e.root] + "\\" + e.sub)} -ErrorAction Stop).PSObject.Properties[${q(e.name)}].Value } catch { }
$res[${q(e.id)}] = -not ($v -is [byte[]] -and $v.Length -and ($v[0] -band 1))
`).join("") + "'@@TF ' + ($res | ConvertTo-Json -Compress)";
// ids → { results: { id: on|null }, cancelled }. One UAC prompt at most, whatever the number.
async function startupSet(ids, on) {
  if (!WIN) return { ok: false, error: "not Windows" };
  let entries = [];
  try { entries = require("./diagnostics").lastStartup(); } catch (_) { }
  const want = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  const list = entries.filter((x) => want.has(x.id) && AP[x.root] && SUBS.has(x.sub) && x.name && x.name.length <= 260);
  if (!list.length) return { ok: false, error: "unknown entry" };
  const user = list.filter((e) => e.root === "HKCU"), all = list.filter((e) => e.root === "HKLM");
  let cancelled = false;
  if (user.length) await runPS(startupScript(user, on), 60000);
  if (all.length) {
    const script = path.join(os.tmpdir(), "techfix-st-" + Date.now() + ".ps1");
    fs.writeFileSync(script, "\uFEFF" + startupScript(all, on), "utf8");
    const r = await runPS(String.raw`try { Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',${q('"' + script + '"')} -ErrorAction Stop; 'done' } catch { 'cancelled' }`, 120000);
    fs.unlink(script, () => {});
    if (/cancelled/.test(r.out || "")) cancelled = true;
  }
  const st = tail((await runPS(READ_STATE(list), 60000)).out) || {};
  const results = {};
  for (const e of list) results[e.id] = typeof st[e.id] === "boolean" ? st[e.id] : null;
  const okAll = list.every((e) => results[e.id] === on);
  try { if (!on && Object.values(results).some((v) => v === false)) require("./fixlog").mark("startup-off"); } catch (_) { }
  return { ok: okAll, results, cancelled };
}

module.exports = { list, close, startupSet, _test: { LIST_PS, CLOSE_PS, PROTECTED, startupScript, READ_STATE } };
