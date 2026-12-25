"use strict";
// "Is it really the owner?" before protection is switched off or a known virus is let back in. The computer asks, not
// VirusFix: Windows Hello (face, fingerprint, PIN), or an administrator approval when Hello is not set up; on a Mac,
// Touch ID or the password window of macOS. VirusFix only learns yes or no, never the finger, face, PIN or password.
const U = require("./util.js");

const HELLO = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$name = 'IAsyncOperation' + [char]96 + '1'
$as = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq $name })[0]
function Await($op, $type) { $k = $as.MakeGenericMethod($type).Invoke($null, @($op)); $null = $k.Wait(-1); $k.Result }
$ok = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
if ('' + $ok -ne 'Available') { '@@NONE'; exit }
'@@R ' + (Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync(@@WHY@@)) ([Windows.Security.Credentials.UI.UserConsentVerificationResult]))`;

async function prove(why) {
  if (U.WIN) {
    const r = await U.ps(HELLO.replace("@@WHY@@", () => U.psq("VirusFix OS: " + why)), 180000);
    if (/@@R /.test(r.out)) return /@@R Verified/.test(r.out);
    const a = await U.ps("try { $p = Start-Process -FilePath $env:SystemRoot\\System32\\whoami.exe -Verb RunAs -WindowStyle Hidden -PassThru -Wait -ErrorAction Stop; '@@YES' } catch { '@@NO' }", 180000);
    return /@@YES/.test(a.out);
  }
  if (U.MAC) {
    const { systemPreferences } = require("electron");
    try { if (systemPreferences.canPromptTouchID()) { await systemPreferences.promptTouchID(why); return true; } } catch (_) { return false; }
    return (await U.run("/usr/bin/osascript", ["-e", 'do shell script "/usr/bin/true" with administrator privileges'], 180000)).code === 0;
  }
  return false;
}
module.exports = { prove, HELLO };
