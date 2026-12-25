"use strict";
// Small helpers shared by the VirusFix modules (Windows and Mac).
const { execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const WIN = process.platform === "win32", MAC = process.platform === "darwin";

function run(file, args, timeout, onChild) {
  return new Promise((resolve) => {
    const c = execFile(file, args, { timeout: timeout || 120000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, out, e) => resolve({ code: err ? (typeof err.code === "number" ? err.code : -1) : 0, out: String(out || ""), err: String(e || "") }));
    if (onChild) onChild(c);
  });
}
const encodePS = (script) => Buffer.from("$ProgressPreference='SilentlyContinue';$ErrorActionPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + script, "utf16le").toString("base64");
const psArgs = (script) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePS(script)];
const ps = (script, timeout) => run("powershell.exe", psArgs(script), timeout);
const psq = (s) => "'" + String(s).replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&") + "'"; // PowerShell also closes a string on curly quotes
function sha256File(p) {
  return new Promise((resolve) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(p).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", () => resolve(null));
  });
}
function writeAtomic(file, data) { const t = file + ".new"; fs.writeFileSync(t, data); fs.renameSync(t, file); }
const inside = (p, dir) => { if (!dir) return false; const r = path.relative(dir, p); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };

// Microsoft Defender's own command-line scanner, when it is there.
function defenderExe() {
  if (!WIN) return null;
  const pf = process.env.ProgramFiles || "C:\\Program Files", cand = [path.join(pf, "Windows Defender", "MpCmdRun.exe")];
  try { const plat = path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows Defender", "Platform"); for (const v of fs.readdirSync(plat).sort()) cand.unshift(path.join(plat, v, "MpCmdRun.exe")); } catch (_) {}
  return cand.find((c) => fs.existsSync(c)) || null;
}
// Exit codes: 0 = clean, 2 = threat found. Defender also answers 2 when it could not scan, so a "threat"
// counts only when its text says one was found.
function readDefender(r) { return r.code === 0 ? "clean" : r.code === 2 && /found\s+[1-9]\d*\s+threat|threat\s+information|<=+ ?LIST OF DETECTED THREATS/i.test(r.out) ? "threat" : null; }
async function defenderScan(target, type, onChild) {
  const exe = defenderExe(); if (!exe) return null;
  return readDefender(await run(exe, type ? ["-Scan", "-ScanType", String(type)] : ["-Scan", "-ScanType", "3", "-File", target], type === 2 ? 6 * 3600000 : type ? 45 * 60000 : 10 * 60000, onChild));
}
/** Who signed a program: { valid, who }. */
async function signer(p) {
  if (WIN) {
    const r = await ps(`$s = Get-AuthenticodeSignature -LiteralPath ${psq(p)}; '' + $s.Status + '|' + $s.SignerCertificate.GetNameInfo('SimpleName', $false)`, 40000);
    const [status, who] = r.out.trim().split("|");
    return { known: !!status, valid: status === "Valid", who: status === "Valid" ? (who || "").trim() : "" };
  }
  if (MAC) {
    const r = await run("/usr/bin/codesign", ["-dv", "--verbose=2", p], 20000), v = await run("/usr/bin/codesign", ["--verify", p], 40000);
    const who = (r.err.match(/^Authority=(.+)$/m) || [])[1] || "";
    return { known: true, valid: v.code === 0 && !!who, who: v.code === 0 ? who : "" };
  }
  return { known: false, valid: false, who: "" };
}
module.exports = { WIN, MAC, run, ps, psArgs, psq, sha256File, writeAtomic, inside, defenderExe, defenderScan, readDefender, signer };
