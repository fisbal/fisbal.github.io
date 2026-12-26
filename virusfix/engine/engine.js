"use strict";
// ============================================================================================
// VirusFix engine, part 2: known malware (signatures) and traits of unknown malware (heuristics).
// The same file runs in the Windows / Mac app (Node), the Android app and the web page.
//
//   Signatures  a sorted list of the first 8 bytes of the SHA-256 of known malware (tools/build_signatures.py).
//               A match by chance is about one in a hundred trillion per file checked.
//   Heuristics  Windows programs (how they are packed, what they import), scripts (what they try to do),
//               Android packages (what they ask for), and what is inside zip archives.
//
// Two kinds of result, and the difference matters:
//   certain: true   known malware, or the harmless EICAR test file. May be isolated without asking.
//   everything else is a reasoned suspicion. In a scan it is shown to the person, never removed for them.
// Nothing here runs a file or goes on the network.
// ============================================================================================
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(require("./rules.js"));
  else root.VFEngine = make(root.VFRules);
})(typeof self !== "undefined" ? self : this, function (R) {

const MAGIC = "VFSG1\n\0\0";
/** Signature list: 8 magic bytes, uint32 count, uint32 date (seconds), then count sorted 8-byte prefixes. */
class SigDB {
  constructor(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b.length < 16 || [...MAGIC].some((c, i) => b[i] !== c.charCodeAt(0))) throw new Error("not a signature list");
    const v = new DataView(b.buffer, b.byteOffset, b.length);
    this.count = v.getUint32(8, true); this.date = v.getUint32(12, true) * 1000;
    if (b.length !== 16 + this.count * 8) throw new Error("signature list is incomplete");
    this.v = v;
  }
  has(hex) {
    if (!/^[0-9a-f]{64}$/i.test(hex || "")) return false;
    const hi = parseInt(hex.slice(0, 8), 16), lo = parseInt(hex.slice(8, 16), 16);
    let a = 0, z = this.count - 1;
    while (a <= z) {
      const m = (a + z) >>> 1, h = this.v.getUint32(16 + m * 8), l = this.v.getUint32(20 + m * 8);
      if (h === hi && l === lo) return true;
      if (h < hi || (h === hi && l < lo)) a = m + 1; else z = m - 1;
    }
    return false;
  }
}

// The industry's harmless test file (eicar.org). Written in pieces so this source is not itself detected.
const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].join("");
function isEicar(b) {
  if (b.length < 68 || b.length > 128) return false;
  for (let i = 0; i < 68; i++) if (b[i] !== EICAR.charCodeAt(i)) return false;
  for (let i = 68; i < b.length; i++) if (![9, 10, 13, 26, 32].includes(b[i])) return false;
  return true;
}

function entropy(b) {
  if (!b.length) return 0;
  const n = new Uint32Array(256); for (let i = 0; i < b.length; i++) n[b[i]]++;
  let h = 0; for (const c of n) if (c) { const p = c / b.length; h -= p * Math.log2(p); }
  return h;
}

/* ------------------------------ Windows programs ------------------------------ */
const PACKERS = /^(upx\d|\.aspack|\.adata|\.themida|\.winlice|\.vmp\d|\.enigma\d|\.mpress\d|petite|\.petite|\.nsp\d|\.boom|pec\d|\.perplex)/i;
const cstr = (b, o, max) => { let s = ""; for (let i = o; i < b.length && i < o + (max || 200) && b[i]; i++) s += String.fromCharCode(b[i]); return s; };
function parsePE(b) {
  try {
    if (b.readUInt16LE(0) !== 0x5a4d) return null;
    const pe = b.readUInt32LE(0x3c); if (b.readUInt32LE(pe) !== 0x4550) return null;
    const nsec = Math.min(96, b.readUInt16LE(pe + 6)), optSize = b.readUInt16LE(pe + 20), opt = pe + 24, plus = b.readUInt16LE(opt) === 0x20b;
    const dirs = opt + (plus ? 112 : 96), dir = (i) => (dirs + i * 8 + 8 <= opt + optSize ? { rva: b.readUInt32LE(dirs + i * 8), size: b.readUInt32LE(dirs + i * 8 + 4) } : { rva: 0, size: 0 });
    const sections = [];
    for (let i = 0; i < nsec; i++) { const o = opt + optSize + i * 40; sections.push({ name: cstr(b, o, 8), vsize: b.readUInt32LE(o + 8), rva: b.readUInt32LE(o + 12), size: b.readUInt32LE(o + 16), off: b.readUInt32LE(o + 20), flags: b.readUInt32LE(o + 36) }); }
    const at = (rva) => { for (const s of sections) if (rva >= s.rva && rva < s.rva + Math.max(s.vsize, s.size) && rva - s.rva < s.size) return s.off + rva - s.rva; return -1; };
    const imports = new Set(), dlls = new Set();
    let d = at(dir(1).rva);
    if (dir(1).rva && d >= 0) for (let i = 0; i < 300; i++, d += 20) {
      if (d + 20 > b.length) break;
      const nameRva = b.readUInt32LE(d + 12); if (!nameRva) break;
      const no = at(nameRva); if (no >= 0) dlls.add(cstr(b, no, 80).toLowerCase());
      let t = at(b.readUInt32LE(d) || b.readUInt32LE(d + 16)); if (t < 0) continue;
      for (let k = 0; k < 4000; k++, t += plus ? 8 : 4) {
        if (t + 8 > b.length) break;
        const lo = b.readUInt32LE(t), hi = plus ? b.readUInt32LE(t + 4) : lo;
        if (!lo && (!plus || !hi)) break;
        if (hi & 0x80000000) continue; // by number
        const f = at(lo); if (f >= 0) imports.add(cstr(b, f + 2, 120).replace(/(A|W|ExA|ExW)$/, ""));
      }
    }
    return { sections, imports, dlls, signed: dir(4).size > 0, dotnet: dir(14).size > 0, resources: dir(2).size > 0, native: b.readUInt16LE(opt + 68) === 1 };
  } catch (_) { return null; }
}
// What ransomware runs before encrypting (CISA #StopRansomware guides, MITRE ATT&CK T1490).
const RANSOM = [/vssadmin(\.exe)?["\s]+delete\s+shadows/i, /wmic(\.exe)?["\s]+shadowcopy\s+delete/i, /wbadmin(\.exe)?["\s]+delete\s+(catalog|systemstatebackup)/i, /bcdedit(\.exe)?["\s]+\/set\s+\{?default\}?\s+(recoveryenabled\s+no|bootstatuspolicy\s+ignoreallfailures)/i, /(your|all)\s+(\w+\s+)?files\s+(have\s+been|are|were)\s+(\w+\s+)?encrypted/i];
function text16(b, max) { // ASCII view that also makes UTF-16 text readable
  const s = b.subarray(0, Math.min(b.length, max)).toString("latin1");
  return s + "\n" + s.replace(/([\x20-\x7e])\0/g, "$1");
}
/** The part of a program that is its code, when it can serve as a "vaccine": the same virus renamed or padded keeps it.
 *  Installers are left out (thousands of honest ones share the same code, and carry their files behind it). */
function codeOf(b) {
  const p = parsePE(b); if (!p || p.dotnet) return null;
  const end = Math.max(0, ...p.sections.map((s) => s.off + s.size)); if (b.length - end > b.length / 2) return null;
  const c = p.sections.filter((s) => s.flags & 0x20000000 && s.size >= 16384 && s.off + s.size <= b.length).sort((x, y) => y.size - x.size)[0];
  return c ? b.subarray(c.off, c.off + c.size) : null;
}
function scanPE(b, out) {
  const p = parsePE(b);
  if (!p) { out.push({ level: "info", code: "peBroken" }); return null; }
  const has = (...n) => n.every((x) => p.imports.has(x)), any = (...n) => n.some((x) => p.imports.has(x));
  let score = 0; const note = (w, code, detail) => { score += w; out.push({ level: "info", code, detail }); };
  const packer = p.sections.find((s) => PACKERS.test(s.name));
  const code = p.sections.filter((s) => s.flags & 0x20000000 && s.size > 4096 && s.off + s.size <= b.length);
  const dense = code.find((s) => entropy(b.subarray(s.off, s.off + Math.min(s.size, 4 * 1048576))) > 7.2);
  if (packer) note(1, "packed", packer.name); else if (dense) note(2, "packed", dense.name);
  if (p.sections.some((s) => (s.flags & 0xa0000000) >>> 0 === 0xa0000000 && s.size)) note(1, "selfModify");
  if (!p.dotnet && !p.native && p.imports.size && p.imports.size < 8 && (packer || dense)) note(1, "hiddenImports");
  if (has("WriteProcessMemory", "CreateRemoteThread") || (any("NtUnmapViewOfSection", "ZwUnmapViewOfSection") && has("WriteProcessMemory")) || (has("QueueUserAPC", "WriteProcessMemory"))) note(3, "injection");
  if (has("GetAsyncKeyState", "SetWindowsHook") || (has("GetAsyncKeyState") && any("InternetOpen", "send", "HttpSendRequest"))) note(2, "keylogger");
  if (has("URLDownloadToFile") && any("WinExec", "ShellExecute", "CreateProcess")) note(3, "dropper");
  const t = text16(b, 12 * 1048576), hits = RANSOM.filter((re) => re.test(t)).length;
  if (hits) note(hits > 1 ? 6 : 3, "ransom");
  if (score >= 5) out.push({ level: "warn", code: "traits" });
  return p;
}

/* ------------------------------ scripts and shortcuts ------------------------------ */
// Weights: one everyday action never raises an alarm (administrators download and run things too).
const j = (...a) => new RegExp(a.join(""), "i"); // joined at run time, so other antivirus engines don't flag this list
const SCRIPT = [
  [7, "sAmsi", j("am", "si(utils|initfailed)")], [5, "sAmsi", j("am", "si(scanbuffer|context)")], // the first two have no use but to blind Windows
  [5, "sDefender", j("(set|add)-mppreference[^\\n]{0,120}(-disable(realtime|behavior|ioav|script)|-excl", "usion(path|process|extension))|sc(\\.exe)?\\s+(stop|delete|config)\\s+win", "defend")],
  [5, "ransom", RANSOM[0]], [5, "ransom", RANSOM[1]], [4, "ransom", RANSOM[3]],
  // Decoding base64 is ordinary (keys, web services); a long code written in the script, or decoded to be run, is not.
  [3, "sEncoded", j("-e(nc|ncodedcommand|c)?\\s+[A-Za-z0-9+/=]{60,}|frombase", "64string\\s*\\(\\s*['\"][A-Za-z0-9+/=]{40,}|(\\biex\\b|invoke-expression|assembly\\]::load)[^\\n]{0,200}frombase", "64string")],
  [1, "sEncoded", j("frombase", "64string\\s*\\(")],
  [2, "sHidden", /-w(in(dowstyle)?)?\s+(hidden|1)\b|\.run\s*\(?[^\n]{1,300},\s*0\b/i],
  [2, "sDownload", /\b(invoke-webrequest|iwr|irm|invoke-restmethod|curl|wget)\b[^\n]{0,20}(https?:|-uri|\$)|download(string|file|data)\s*\(|start-bitstransfer|msxml2\.(server)?xmlhttp|winhttprequest|bitsadmin[^\n]*\/transfer|certutil[^\n]*-urlcache/i],
  [2, "sRun", /\biex\b|invoke-expression|\[reflection\.assembly\]::load|\beval\s*\(|execute(global)?\s*\(|shell\.application|wscript\.shell/i],
  [4, "sMshta", /\b(mshta|regsvr32|rundll32)(\.exe)?["\s]+[^\n]{0,60}(https?:|javascript:|vbscript:|\/i:http)/i],
  [2, "sPersist", /currentversion\\run\b|schtasks[^\n]*\/create|register-scheduledtask|\\start menu\\programs\\startup/i],
  [4, "sSteal", /\\(google\\chrome|microsoft\\edge|bravesoftware)[^\n]{0,60}(login data|cookies|local state)|\\discord\\local storage|wallet\.dat/i],
  // A script that copies itself somewhere: a program that installs itself has an installer, a virus has this.
  [3, "sSelfCopy", /\b(copy-item|copy|xcopy|robocopy|cp|copyfile)\b[^\n]{0,80}(\$pscommandpath|\$myinvocation|%~(f|dpnx)?0|scriptfullname)/i],
];
/** What an encoded command really says: base64 of UTF-16 or plain text, up to two layers deep. */
function decoded(t, depth) {
  let out = "", n = 0;
  for (const m of t.matchAll(/(?:-e(?:nc|ncodedcommand|c)?\s+["']?|frombase64string\s*\(\s*["'])([A-Za-z0-9+/]{24,}={0,2})/gi)) {
    if (++n > 20) break;
    let raw; try { raw = atob(m[1].slice(0, Math.min(m[1].length, 400000)).replace(/=+$/, "")); } catch (_) { continue; }
    const s = raw.replace(/([\x09\x0a\x0d\x20-\x7e])\0/g, "$1"); if (/[^\x09\x0a\x0d\x20-\x7e]/.test(s.slice(0, 200))) continue; // a picture or a program, not text
    out += "\n" + s + (depth ? decoded(s, depth - 1) : "");
  }
  return out;
}
// Only the Windows script host has these. Without them a .js file belongs to a web page or to Node, where
// "eval(" and ".run(x, 0)" are ordinary: minified editors used to be called attacks.
const WSH = /\bactivexobject\b|\bwscript\s*\.|\bgetobject\s*\(/i;
function scanScript(b, out, e) {
  let t = text16(b, 2 * 1048576);
  const web = (e === "js") && !WSH.test(t);
  // "i`e`x" and "po^wer^shell": characters the shells ignore, used only to hide words.
  const ticks = (t.match(/[a-z][`^][a-z]/gi) || []).length, joins = (t.match(/['"]\s*\+\s*['"]/g) || []).length, chars = (t.match(/\bchrw?\s*\(\s*\d+|\[char\]\s*(0x)?\d+|fromcharcode/gi) || []).length;
  t = t.replace(/[`^](?=[a-z])/gi, "").replace(/['"]\s*\+\s*['"]/g, "");
  t += decoded(t, 1);
  const seen = new Set(), garbled = ticks > 12 || joins > 40 || chars > 25;
  const weigh = (x, has) => {
    let n = 0; for (const [w, code, re] of SCRIPT) if (!has.has(code) && !(web && (code === "sHidden" || code === "sRun")) && re.test(x)) { has.add(code); n += w; }
    // Fetched from the internet, run at once, in a window nobody sees. Each alone is ordinary, the three together are not.
    if (has.has("sHidden") && has.has("sDownload") && has.has("sRun")) n += 1;
    if (e === "js" && !web && has.has("sDownload") && has.has("sRun")) n += 3; // a "document" in JScript that downloads and runs
    return n + (garbled ? 3 : 0);
  };
  let score = weigh(t, seen);
  for (const code of seen) out.push({ level: "info", code });
  if (garbled) out.push({ level: "info", code: "sObfuscated" });
  // A long installer or administration script does many things, far apart. An attack does them together: in a long
  // script the worst passage of 60 lines decides whether it is called an attack, the whole only whether to warn.
  const lines = t.split("\n");
  if (score >= 4 && lines.length > 120) {
    let top = 0; for (let i = 0; i < lines.length && i < 60000; i += 30) top = Math.max(top, weigh(lines.slice(i, i + 60).join("\n"), new Set()));
    score = top >= 7 ? top : top >= 4 ? Math.min(score, 6) : score >= 7 ? 4 : 3;
  }
  if (score >= 7) out.push({ level: "danger", code: "sMalicious" }); else if (score >= 4) out.push({ level: "warn", code: "sRisky" });
  return score;
}

/* ------------------------------ the "antibiotic" for scripts ------------------------------ */
// One changed letter gives a script a new fingerprint. This print describes what the script says instead: comments,
// addresses, numbers and long codes are left out, every run of three words is hashed, and the 64 smallest hashes are
// kept (MinHash, A. Broder 1997). Two scripts that say nearly the same thing keep nearly the same 64.
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return h >>> 0; };
function scriptPrint(b) {
  const t = text16(b, 262144).split("\n").slice(0, 20000).join("\n").toLowerCase()
    .replace(/<#[\s\S]*?#>|\/\*[\s\S]*?\*\//g, " ").replace(/^\s*(#|rem\b|::|'|\/\/).*$/gm, " ").replace(/\s#\s.*$/gm, " ")
    .replace(/[`^]/g, "").replace(/['"]\s*\+\s*['"]/g, "").replace(/\bhttps?:[^\s'")]+/g, " url ").replace(/[a-z0-9+/=]{40,}/g, " blob ").replace(/\b(0x[0-9a-f]+|\d[\d.]*)\b/g, " ");
  const w = t.match(/[a-z_][\w-]*/g) || [], set = new Set(); for (let i = 0; i + 2 < w.length; i++) set.add(fnv(w[i] + " " + w[i + 1] + " " + w[i + 2]));
  if (set.size < 8) return null; // too short to tell two scripts apart
  return "s:" + [...set].sort((x, y) => x - y).slice(0, 64).map((x) => x.toString(16).padStart(8, "0")).join("");
}
/** How much of a caught code print (a) is found in another (b), 0 to 1. A program's print must be the same; a script's
 *  may differ a little. Short scripts are compared whole: what counts is that the caught one is still in there. */
function sameCode(a, b) {
  if (a === b) return 1; if (!a || !b || a.slice(0, 2) !== "s:" || b.slice(0, 2) !== "s:") return 0;
  const cut = (x) => x.slice(2).match(/.{8}/g) || [], A = new Set(cut(a)), B = new Set(cut(b));
  if (A.size < 64 && B.size < 64) return [...A].filter((x) => B.has(x)).length / A.size;
  const all = [...new Set([...A, ...B])].sort().slice(0, Math.max(A.size, B.size));
  return all.filter((x) => A.has(x) && B.has(x)).length / all.length;
}

/* ------------------------------ Android packages ------------------------------ */
/** Strings of a compiled AndroidManifest.xml (its string pool). */
function axmlStrings(b) {
  const out = [];
  try {
    if (b.readUInt16LE(0) !== 3 || b.readUInt16LE(8) !== 1) return out;
    const p = 8, n = Math.min(20000, b.readUInt32LE(p + 8)), utf8 = !!(b.readUInt32LE(p + 16) & 256), start = p + b.readUInt32LE(p + 20);
    for (let i = 0; i < n; i++) {
      let o = start + b.readUInt32LE(p + 28 + i * 4);
      if (utf8) { o += b[o] & 128 ? 2 : 1; let len = b[o++]; if (len & 128) len = ((len & 127) << 8) | b[o++]; out.push(b.toString("utf8", o, o + len)); }
      else { let len = b.readUInt16LE(o); o += 2; if (len & 0x8000) { len = ((len & 0x7fff) << 16) | b.readUInt16LE(o); o += 2; } out.push(b.subarray(o, o + len * 2).toString("utf16le")); }
    }
  } catch (_) {}
  return out;
}
/** What a set of Android permissions allows together (ThreatFabric, ESET and Google reports on banking trojans). */
function permissionRisk(perms) {
  const s = new Set(perms.map((x) => String(x).split(".").pop())), out = [];
  const acc = s.has("BIND_ACCESSIBILITY_SERVICE"), sms = s.has("RECEIVE_SMS") || s.has("READ_SMS"), over = s.has("SYSTEM_ALERT_WINDOW"), inst = s.has("REQUEST_INSTALL_PACKAGES"), nl = s.has("BIND_NOTIFICATION_LISTENER_SERVICE"), admin = s.has("BIND_DEVICE_ADMIN");
  if (acc && (sms || nl) && (over || inst || admin)) out.push({ level: "danger", code: "aBanker" });
  else if (acc && (sms || over || inst || admin)) out.push({ level: "warn", code: "aControl" });
  const spy = ["RECORD_AUDIO", "ACCESS_BACKGROUND_LOCATION", "READ_CALL_LOG", "READ_CONTACTS", "READ_SMS", "PROCESS_OUTGOING_CALLS", "CAMERA"].filter((x) => s.has(x));
  if (spy.length >= 5) out.push({ level: "warn", code: "aSpy", detail: spy.length + "/7" });
  if (inst) out.push({ level: "info", code: "aInstall" });
  if (sms) out.push({ level: "info", code: "aSms" });
  return out;
}

/* ------------------------------ the whole verdict ------------------------------ */
const MB = 1048576;
/** name, bytes, { sha256: async (bytes) => hex, sig: SigDB|null, model: VFModel.Model|null } -> { level, certain, findings, kind, hash, program } */
async function inspect(name, bytes, o, depth) {
  o = o || {}; depth = depth || 0;
  const b = R.wrap(bytes), e = R.ext(name), hash = o.hash || (o.sha256 ? await o.sha256(b) : null);
  const base = R.scanFile(name, b), f = [...base.findings];
  let certain = false, signedPE = false;
  if (isEicar(b)) { certain = true; f.unshift({ level: "danger", code: "eicar" }); }
  if (hash && o.sig && o.sig.has(hash)) { certain = true; f.unshift({ level: "danger", code: "signature" }); }
  if (base.kind === "exe") {
    const p = scanPE(b, f); signedPE = !!(p && p.signed);
    // model.js: how the program is built, compared with a great many viruses and clean programs. A suspicion, never a certainty.
    let m = null; if (o.model && !certain && b.length <= 40 * MB) try { m = o.model.judge(b); } catch (_) {}
    if (m && m.level !== "ok") f.unshift({ level: m.level, code: "built" });
  }
  else if (["ps1", "bat", "cmd", "vbs", "vbe", "js", "jse", "wsf", "hta", "lnk", "psm1"].includes(e) || base.kind === "script") scanScript(b, f, e);
  let isApk = false;
  if (base.kind === "zip") {
    const entries = R.zipEntries(b) || [], man = entries.find((x) => x.name === "AndroidManifest.xml");
    if (man) {
      isApk = true;
      for (let i = f.length - 1; i >= 0; i--) if (f[i].code === "program") f.splice(i, 1); // code inside an app is normal
      const xml = R.zipBytes(b, man, 8 * MB);
      if (xml) f.push(...permissionRisk(axmlStrings(xml).filter((s) => /^[\w.]*permission\.[A-Z_]+$/.test(s))));
    } else if (depth < 2) {
      let budget = 96 * MB, left = 300;
      for (const x of entries) {
        if (left-- <= 0 || budget <= 0) break;
        if (!x.usize || x.usize > 32 * MB || x.name.endsWith("/")) continue;
        const inner = R.zipBytes(b, x, Math.min(budget, 32 * MB)); if (!inner) continue;
        budget -= inner.length;
        const r = await inspect(x.name.split(/[\\/]/).pop(), inner, { sha256: o.sha256, sig: o.sig, model: o.model }, depth + 1);
        if (r.certain) { certain = true; f.unshift({ level: "danger", code: "insideZip", detail: x.name.slice(-100) }); break; }
        if (r.level === "danger") f.push({ level: "warn", code: "insideRisk", detail: x.name.slice(-100) });
      }
    }
  }
  return { level: R.worst(f), certain, findings: f.slice(0, 30), kind: isApk ? "apk" : base.kind, hash, program: base.program || isApk, signedPE };
}

return { SigDB, inspect, codeOf, scriptPrint, sameCode, isEicar, parsePE, scanPE, scanScript, axmlStrings, permissionRisk, entropy, eicarText: () => EICAR };
});
