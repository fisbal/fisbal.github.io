// Checks what the studio's desktop bridge accepts and refuses. Run: node factory/tests/studio-guard.js
const Module = require("module"), path = require("path"), load = Module._load;
Module._load = (n, ...r) => (n === "electron" ? { app: { on() {} }, ipcMain: { handle() {} } } : load(n, ...r));
const { resolve, ROOT } = require("../electron/studio.js");
const WIN = process.platform === "win32", f = (...p) => path.join(ROOT, ...p), out = path.join(ROOT, "..", "x");
const ok = [["curl.exe", ["-sS", "-f", "-L", "--retry", "8", "--retry-delay", "3", "-C", "-", "-o", f("models", "a.part"), "https://example.com/a"]],
  ["curl", ["-sS", "--fail-with-body", "-L", "-m", "7200", "-K", "-", "-H", "Content-Type: application/json", "--data-binary", "@" + f("ask1.json"), "-o", f("b"), "http://127.0.0.1:8085/lm"]],
  ["curl", ["-sS", "-r", "0-99", "-o", f("p"), "file:///" + encodeURI(f("song.bin").replace(/\\/g, "/").replace(/^\//, ""))]],
  [f("engine", WIN ? "ace-server.exe" : "ace-server"), ["--lm", f("models", "a"), "--host", "127.0.0.1", "--port", "8085", "--vae-chunk", "256", "--vae-overlap", "16", "--no-fa"]]];
const bad = [["cmd.exe", ["/c", "dir"]], ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "calc"]], [out, []], [f("engine", "other.exe"), []],
  ["curl", ["-sS", "-o", out, "https://example.com"]], ["curl", ["-sS", "-o", f("..", "x"), "https://example.com"]], ["curl", ["-sS", "http://example.com"]], ["curl", ["-T", out, "https://example.com"]],
  ["curl", ["--data-binary", "@" + out, "https://example.com"]], ["curl", ["-K", out, "https://example.com"]], ["curl", ["file:///etc/passwd"]], ["curl", ["file:///" + encodeURI(f("..", "x").replace(/\\/g, "/"))]],
  ["curl", ["https://a.example", "https://b.example"]], ["constructor", []], ["tar.exe", ["-xf", f("a"), "-C", out]], ["certutil.exe", ["-urlcache", "-f", "https://example.com"]],
  [f("engine", WIN ? "ace-server.exe" : "ace-server"), ["--host", "0.0.0.0", "--port", "8085"]], [f("engine", WIN ? "ace-server.exe" : "ace-server"), ["--host", "127.0.0.1", "--vae-chunk", "99999"]], [f("engine", WIN ? "ace-server.exe" : "ace-server"), []]];
let wrong = 0;
for (const [c, a] of ok) try { resolve(c, a); } catch (e) { wrong++; console.log("refused but should work:", c, a, e.message); }
for (const [c, a] of bad) try { console.log("accepted but must not:", c, a, resolve(c, a)); wrong++; } catch (_) {}
console.log(wrong ? wrong + " wrong" : `ok: ${ok.length} accepted, ${bad.length} refused`); process.exit(wrong ? 1 : 0);
