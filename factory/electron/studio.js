// Native side of the studio's singer (see studio-preload.js). Loaded only when mb-config.json has studio:true.
// The page may use one folder, <home>/StudioManager, and start a fixed list of programs with checked arguments.
const { app, ipcMain } = require("electron");
const path = require("path");
const os = require("os");
const fs = require("fs");
const { spawn } = require("child_process");

const WIN = process.platform === "win32";
const HOME = os.homedir();
const ROOT = path.join(HOME, "StudioManager");
const MAX_READ = 400e6;
const kids = new Map();

const fold = (p) => (WIN ? p.toLowerCase() : p);
function inside(p) {
  if (typeof p !== "string" || !path.isAbsolute(p) || p.includes("\0")) throw new Error("That file is outside the studio folder.");
  const full = path.resolve(p);
  if (fold(full) !== fold(ROOT) && !fold(full).startsWith(fold(ROOT + path.sep))) throw new Error("That file is outside the studio folder.");
  // Windows alternate data streams ("file.txt:hidden") have no place here.
  if (WIN && full.slice(2).includes(":")) throw new Error("That file name is not valid.");
  return full;
}

const no = (why) => { throw new Error("The studio may not do this: " + why); };

function okUrl(u) {
  let x;
  try { x = new URL(u); } catch (_) { no("address"); }
  if (x.username || x.password) no("address");
  if (x.protocol === "https:") return u;
  if (x.protocol === "http:" && /^(127\.0\.0\.1|localhost)$/.test(x.hostname)) return u;
  if (x.protocol === "file:" && !x.hostname) { inside(path.normalize(decodeURIComponent(x.pathname).replace(WIN ? /^\// : /^$/, ""))); return u; }
  return no("address");
}

// curl flags the page uses: value = how its argument is checked (null: the flag has none).
const plain = (re) => (v) => (re.test(v) ? v : no("curl option"));
const CURL = {
  "-sS": null, "-f": null, "-L": null, "--fail-with-body": null,
  "-m": plain(/^\d+$/), "--retry": plain(/^\d+$/), "--retry-delay": plain(/^\d+$/), "-C": plain(/^-$/), "-K": plain(/^-$/),
  "-r": plain(/^\d+-\d+$/), "-H": plain(/^Content-Type: [\w/+.-]+$/),
  "-o": inside, "--data-binary": (v) => (v[0] === "@" ? "@" + inside(v.slice(1)) : no("curl data"))
};
function curlArgs(args) {
  // "-q" first: a personal curl settings file is never read. Redirects stay on https.
  const out = ["-q", "--proto", "=https,http,file", "--proto-redir", "=https"];
  let urls = 0;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (Object.prototype.hasOwnProperty.call(CURL, a)) {
      out.push(a);
      if (CURL[a]) { if (i + 1 >= args.length) no("curl option"); out.push(CURL[a](args[++i])); }
    } else if (a.startsWith("-")) no("curl option");
    else { out.push("--url", okUrl(a)); urls++; }
  }
  if (urls !== 1) no("curl address");
  return out;
}

// The two key commands, word for word: they lock and unlock a key with the Windows account (text comes through standard input).
const PS = new Set([
  "$s=[Console]::In.ReadLine(); ConvertFrom-SecureString (ConvertTo-SecureString $s -AsPlainText -Force)",
  "$s=ConvertTo-SecureString ([Console]::In.ReadLine()); [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))"
]);

const SYS = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
const PROGRAMS = {
  curl: (a) => [WIN ? path.join(SYS, "curl.exe") : "/usr/bin/curl", curlArgs(a)],
  certutil: (a) => (WIN && a.length === 3 && a[0] === "-hashfile" && a[2] === "SHA256" ? [path.join(SYS, "certutil.exe"), ["-hashfile", inside(a[1]), "SHA256"]] : no("certutil")),
  tar: (a) => (WIN && a.length === 4 && a[0] === "-xf" && a[2] === "-C" ? [path.join(SYS, "tar.exe"), ["-xf", inside(a[1]), "-C", inside(a[3])]] : no("tar")),
  powershell: (a) => (WIN && a.length === 4 && a[0] === "-NoProfile" && a[1] === "-NonInteractive" && a[2] === "-Command" && PS.has(a[3])
    ? [path.join(SYS, "WindowsPowerShell", "v1.0", "powershell.exe"), a] : no("powershell"))
};
function singer(cmd, args) {
  const exe = inside(cmd);
  if (fold(exe) !== fold(path.join(ROOT, "engine", WIN ? "ace-server.exe" : "ace-server"))) no("program");
  const files = new Set(["--lm", "--embedding", "--dit", "--vae"]), words = { "--host": /^127\.0\.0\.1$/, "--port": /^\d{4,5}$/, "--mp3-bitrate": /^\d+$/, "--sleep": /^\d+$/ };
  const ranges = { "--vae-chunk": [64, 1024], "--vae-overlap": [8, 64] }; // how the last step cuts the song: smaller overlap, less to compute
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--no-fa") out.push(a);
    else if (files.has(a)) out.push(a, inside(String(args[++i])));
    else if (words[a] && words[a].test(String(args[i + 1]))) out.push(a, args[++i]);
    else if (ranges[a] && /^\d{1,4}$/.test(String(args[i + 1])) && +args[i + 1] >= ranges[a][0] && +args[i + 1] <= ranges[a][1]) out.push(a, args[++i]);
    else no("singer option");
  }
  if (!out.includes("--host")) no("singer option"); // it must only listen on this computer
  return [exe, out];
}
function resolve(cmd, args) {
  const name = cmd.toLowerCase().replace(/\.exe$/, "");
  return Object.prototype.hasOwnProperty.call(PROGRAMS, name) ? PROGRAMS[name](args) : singer(cmd, args);
}

const OPS = {
  home: () => HOME,
  async read(_s, p, enc) {
    const f = inside(p), { size } = await fs.promises.stat(f);
    if (size > MAX_READ) throw new Error("EFBIG: file too large");
    const b = await fs.promises.readFile(f);
    return enc ? b.toString("utf8") : new Uint8Array(b);
  },
  async write(_s, p, d) { await fs.promises.writeFile(inside(p), typeof d === "string" ? d : Buffer.from(d)); },
  async mkdir(_s, p) { await fs.promises.mkdir(inside(p), { recursive: true }); },
  async rm(_s, p) { await fs.promises.unlink(inside(p)); }, // one file at a time, never a folder
  async rename(_s, a, b) { await fs.promises.rename(inside(a), inside(b)); },
  exists: (_s, p) => fs.existsSync(inside(p)),
  async stat(_s, p) { const s = await fs.promises.stat(inside(p)); return { size: s.size, mtimeMs: s.mtimeMs }; },
  spawn(send, id, cmd, args) {
    if (kids.has(id)) throw new Error("busy");
    const [exe, list] = resolve(String(cmd), Array.isArray(args) ? args.map(String) : []);
    fs.mkdirSync(ROOT, { recursive: true });
    const p = spawn(exe, list, { cwd: ROOT, windowsHide: true, shell: false });
    p.curl = /curl/i.test(path.basename(exe));
    kids.set(id, p);
    p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8");
    p.stdout.on("data", (d) => send(id, "stdout.data", d));
    p.stderr.on("data", (d) => send(id, "stderr.data", d));
    p.stdin.on("error", () => {});
    p.on("error", (e) => { kids.delete(id); send(id, "error", { message: e.message }); });
    p.on("close", (code) => { kids.delete(id); send(id, "close", code); });
  },
  stdin(_s, id, d) {
    const p = kids.get(id); if (!p) return;
    // curl reads settings from here: only header lines, so nothing can add a file or an address.
    if (p.curl && !d.split("\n").every((l) => !l || /^header = "[\x20-\x21\x23-\x5b\x5d-\x7e]*"$/.test(l))) no("curl settings");
    p.stdin.write(d);
  },
  stdinEnd(_s, id) { const p = kids.get(id); if (p) p.stdin.end(); },
  kill(_s, id) { const p = kids.get(id); if (p) p.kill(); }
};

const stopAll = () => { for (const p of kids.values()) { try { p.kill(); } catch (_) {} } kids.clear(); };

function init({ getView, home }) {
  ipcMain.handle("studio:desk", async (e, op, args) => {
    const view = getView();
    // Only the studio's own page, in its own window, in the main frame.
    if (!view || e.sender !== view.webContents || !e.senderFrame || e.senderFrame.parent || !e.senderFrame.url.startsWith(home)) return { error: "unauthorized" };
    if (!Object.prototype.hasOwnProperty.call(OPS, op)) return { error: "unknown" };
    const send = (...a) => { try { if (!e.sender.isDestroyed()) e.sender.send("studio:event", ...a); } catch (_) {} };
    try { return { value: await OPS[op](send, ...(Array.isArray(args) ? args : [])) }; } catch (err) { return { error: String(err.message || err) }; }
  });
  app.on("before-quit", stopAll);
  app.on("will-quit", stopAll);
}

module.exports = { init, stopAll, resolve, ROOT };
