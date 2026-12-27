"use strict";
// What starts with Windows, for the TechFix shield and VirusFix: one look, and what is really new in it.
// The same thing coming back is not news: the same place, the same command, and the same name once the numbers Windows
// draws each time ({728dcde9-...}) are left out. The command always counts, never the name alone. A part of Windows
// itself is not announced: proved by Microsoft's signature on the exact file, or by the system package that holds it.
const WATCH_PS = String.raw`
$o = @{ run = @(); startup = @(); tasks = @(); services = @() }
foreach ($k in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Run','HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce','HKLM:\Software\Microsoft\Windows\CurrentVersion\Run','HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run')) {
  $p = Get-ItemProperty -Path $k
  if ($p) { foreach ($n in $p.PSObject.Properties) { if ($n.Name -notmatch '^PS') { $o.run += @{ key = $k; name = [string]$n.Name; cmd = [string]$n.Value } } } }
}
foreach ($d in @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup'))) {
  Get-ChildItem -LiteralPath $d -File | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object { $o.startup += @{ dir = $d; name = $_.Name; cmd = $_.FullName } }
}
Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' -and $_.State -ne 'Disabled' } | Select-Object -First 200 | ForEach-Object {
  $c = @($_.Actions | ForEach-Object { if ($_.ClassId) { 'COM ' + $_.ClassId } else { ([string]$_.Execute + ' ' + [string]$_.Arguments).Trim() } }) -join ' | '
  $o.tasks += @{ name = [string]$_.TaskName; path = [string]$_.TaskPath; cmd = $c }
}
Get-CimInstance Win32_Service | Where-Object { $_.StartMode -eq 'Auto' -and $_.PathName -and $_.PathName -notmatch '\\Windows\\(system32|SysWOW64)\\(svchost|lsass|services)' } | Select-Object -First 300 | ForEach-Object {
  $o.services += @{ name = [string]$_.Name; cmd = [string]$_.PathName }
}
$h = "$env:SystemRoot\System32\drivers\etc\hosts"
$o.hosts = @(Get-Content -LiteralPath $h | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^#' })
$is = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$o.proxy = @{ on = [int]$is.ProxyEnable; server = [string]$is.ProxyServer; pac = [string]$is.AutoConfigURL }
$m = Get-MpComputerStatus
if ($m) { $o.defender = @{ rt = [bool]$m.RealTimeProtectionEnabled; mode = [string]$m.AMRunningMode; tamper = [bool]$m.IsTamperProtected } }
'@@TF ' + ($o | ConvertTo-Json -Depth 4 -Compress)`;
const SUSPECT_CMD = /\\(appdata\\local\\temp|temp|downloads|users\\public|programdata\\[^\\]+\.exe)\\|-enc(odedcommand)?\s|frombase64string|mshta(\.exe)?\s|wscript|cscript|rundll32(\.exe)?\s+[^,]*\\(appdata|temp|users\\public)|regsvr32.*\/i:http|bitsadmin|certutil.*-urlcache|powershell.*(iwr|invoke-webrequest|downloadstring|-w(indowstyle)?\s+hidden)/i;
const KINDS = ["run", "startup", "tasks", "services"], KEPT = 3000;
const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
const itemKey = (kind, x) => kind + "|" + (x.key || x.dir || x.path || "") + "|" + x.name;

/** The computer's start-up as it is now, from what WATCH_PS printed; null when it could not be read. */
function read(out) {
  const i = String(out || "").lastIndexOf("@@TF "); if (i < 0) return null;
  let d; try { d = JSON.parse(out.slice(i + 5)); } catch (_) { return null; }
  const now = { items: {}, hosts: arr(d.hosts), proxy: d.proxy || {}, defender: d.defender || null };
  for (const kind of KINDS) for (const x of arr(d[kind])) now.items[itemKey(kind, x)] = { kind, name: x.name, cmd: x.cmd, where: x.key || x.dir || x.path || "" };
  return now;
}
/** What makes two entries the same thing. Without a command, only the exact name does. */
function sameAs(it) {
  const cmd = String(it.cmd || "").trim().toLowerCase(), name = String(it.name || "");
  return [it.kind, it.where, cmd ? name.replace(/\{?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?/gi, "#").replace(/\d{6,}/g, "#") : name, cmd].join("|");
}
/** The script that proves an entry is a part of Windows itself, or null when nothing about it could prove that. */
function proofPs(it) {
  if (it.kind !== "services" && it.kind !== "tasks") return null;
  const cmd = String(it.cmd || "").trim(), com = /^COM (\{[0-9a-f-]{36}\})$/i.exec(cmd);
  const signed = String.raw`
function Own($p) {
  $p = [Environment]::ExpandEnvironmentVariables($p)
  if ($p -match '\.\.' -or -not $p.StartsWith($env:SystemRoot + '\', 'OrdinalIgnoreCase') -or -not (Test-Path -LiteralPath $p -PathType Leaf)) { return $false }
  $s = Get-AuthenticodeSignature -LiteralPath $p
  return ($s.Status -eq 'Valid' -and $s.SignerCertificate.GetNameInfo('SimpleName', $false) -match '^Microsoft Windows( Publisher)?$')
}`;
  if (com) return signed + String.raw`
$id = '${com[1]}'; $ok = $false; $k = "HKLM:\SOFTWARE\Classes\CLSID\$id"
if ((Test-Path "HKCU:\Software\Classes\CLSID\$id") -or (Test-Path "HKCU:\Software\Classes\WOW6432Node\CLSID\$id")) { }
elseif (Test-Path $k) {
  $f = [string](Get-ItemProperty "$k\InprocServer32").'(default)'
  if (-not (Test-Path "$k\TreatAs") -and -not (Test-Path "$k\ScriptletURL") -and -not (Test-Path "$k\LocalServer32") -and $f -and $f -notmatch '(scrobj|mscoree)\.dll') { if ($f -notmatch '\\') { $f = "$env:SystemRoot\System32\$f" }; $ok = Own $f.Trim('"') }
} else {
  $in = @(Get-ChildItem 'Registry::HKEY_CLASSES_ROOT\PackagedCom\Package' | Where-Object { Test-Path ('Registry::' + $_.Name + '\Class\' + $id) } | ForEach-Object { $_.PSChildName })
  $good = @($in | Where-Object { $n = $_; Get-AppxPackage -Name ($n -split '_')[0] | Where-Object { $_.PackageFullName -eq $n -and $_.SignatureKind -eq 'System' -and $_.InstallLocation.StartsWith("$env:SystemRoot\SystemApps\", 'OrdinalIgnoreCase') } })
  $ok = $in.Count -gt 0 -and $good.Count -eq $in.Count
}
if ($ok) { '@@OWN' }`;
  // One file and nothing after it: a Windows tool given something to run proves nothing.
  const m = /^"([^"|]+\.exe)"$/i.exec(cmd) || /^([^"|\s]+\.exe)$/i.exec(cmd);
  return m ? signed + `\nif (Own '${m[1].replace(/'/g, "''")}') { '@@OWN' }` : null;
}
/**
 * What is new since the last look: [{ key, item, suspect }]. base: the last look (its "seen" is what has already been
 * there or been announced), events: earlier announcements. now gets the "seen" to keep. ps runs a script: { out }.
 */
async function news(base, now, events, ps) {
  const seen = new Set(base.seen || [...Object.values(base.items || {}), ...arr(events).filter((e) => e.kind === "startup" && e.item).map((e) => e.item)].map(sameAs)), out = [];
  for (const [key, item] of Object.entries(now.items)) {
    const was = base.items[key], suspect = SUSPECT_CMD.test(item.cmd || ""), id = sameAs(item);
    // Something suspicious is always news when it comes, comes back, or takes the place of an honest entry.
    if (was ? !suspect || was.cmd === item.cmd : !suspect && seen.has(id)) { seen.delete(id); seen.add(id); continue; }
    if (out.length >= 10) { delete now.items[key]; continue; } // the rest at the next look
    if (!suspect) { const p = proofPs(item); if (p && /@@OWN/.test((await ps(p, 60000)).out || "")) continue; } // asked again each time: nothing is trusted from memory
    seen.add(id); out.push({ key, item, suspect });
  }
  now.seen = [...seen].slice(-KEPT);
  return out;
}
module.exports = { WATCH_PS, read, sameAs, proofPs, news };
