"use strict";
// What native/vpn.js accepts, refuses and concludes. Runs anywhere; with "windows" as argument (GitHub's Windows
// machine only: it changes the network settings and puts them back) it also turns the real Guard on and off.
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const V = require("../native/vpn.js"), T = V._test;
const key = (n) => Buffer.alloc(32, n).toString("base64");
const CONF = `[Interface]\r\nPrivateKey = ${key(1)}\r\nAddress = 10.2.0.2/32\r\nDNS = 10.2.0.1\r\n\r\n[Peer]\r\n# CH#1\r\nPublicKey = ${key(2)}\r\nAllowedIPs = 0.0.0.0/0, ::/0\r\nEndpoint = 192.0.2.1:51820\r\n`;
(async () => {
  const c = T.cleanConf(CONF);
  assert(c && T.everything(c));
  assert(T.withSafeDns(c).includes("DNS = 9.9.9.9") && !T.withSafeDns(c).includes("10.2.0.1"));
  assert.equal(T.cleanConf(CONF.replace("DNS = 10.2.0.1", "PostUp = calc.exe")), null, "commands are refused");
  assert.equal(T.cleanConf(CONF.replace(key(1), "abc")), null);
  assert.equal(T.cleanConf(CONF.split("[Peer]")[0]), null);
  assert.equal(T.everything("AllowedIPs = 10.0.0.0/8"), false);

  T.setState({ upAt: 1000 });
  assert.equal(T.tunnelState({ service: "" }, 5000), "off");
  assert.equal(T.tunnelState({ service: "Running", rx: 0, tx: 148 }, 5000), "connecting");
  assert.equal(T.tunnelState({ service: "Running", rx: 0, tx: 900 }, 60000), "lost", "never 'on' without an answer");
  assert.equal(T.tunnelState({ service: "Running", rx: 92, tx: 900 }, 61000), "on");
  assert.equal(T.tunnelState({ service: "Running", rx: 92, tx: 5000 }, 61000 + 200000), "lost");

  T.setState({ allowed: ["fine.example.com"] });
  const d = { cache: [{ n: "evil.example.com", d: "203.0.113.9" }, { n: "good.example.com", d: "203.0.113.8" }, { n: "fine.example.com", d: "" }], tcp: [{ a: "203.0.113.9", p: 7 }], procs: { p: 7, n: "updater", f: "C:\\x\\updater.exe" } };
  const hits = await T.judge(d, async (n) => /evil|fine/.test(n));
  assert.deepEqual(hits.map((h) => [h.name, h.app, h.connected]), [["evil.example.com", "updater", true]]);
  console.log("rules: ok");

  if (process.argv[2] !== "windows") return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vf-")), notes = [];
  const enc = (s) => Buffer.from(s).toString("base64"), dec = (s) => Buffer.from(s, "base64").toString();
  V.init({ dir, hostListed: async (n) => n === "example.com", notify: (h) => notes.push(h.name), encrypt: enc, decrypt: dec });
  let s = await V.handle("vpn-get");
  console.log("before", JSON.stringify(s));
  assert(s.guard.readable && !s.guard.on && s.tunnel.state === "off");
  assert.equal((await V.handle("vpn-guard-on")).error, "consent");
  await V.handle("vpn-consent");
  s = await V.handle("vpn-guard-on");
  console.log("guard on", JSON.stringify(s));
  assert(s.guard.on && !s.error, "guard really on");
  const { execFileSync } = require("child_process");
  const run = (x) => execFileSync("powershell.exe", ["-NoProfile", "-Command", x], { encoding: "utf8" });
  console.log(run("Get-DnsClientServerAddress | Format-Table -Auto | Out-String; Resolve-DnsName example.com -Type A | Out-String; try { Resolve-DnsName isitblocked.org -ErrorAction Stop | Out-String; 'NOT BLOCKED' } catch { 'refused: ' + $_ }"));
  console.log(run("ping -n 1 example.com | Out-String; Get-DnsClientCache | Select-Object -First 12 Entry,Name,Type,Status,Data | Format-Table -Auto | Out-String"));
  const raw = await T.ps(T.LOOK); console.log("look", raw.length, raw.slice(0, 600));
  await T.look(); await T.look(); // the first may be the one the Guard started before the look-up
  s = await V.handle("vpn-get");
  console.log("spider", JSON.stringify(s.events), notes);
  assert(s.events.some((e) => e.name === "example.com"), "the Spider sees a listed name");
  s = await V.handle("vpn-guard-off");
  console.log("guard off", JSON.stringify(s));
  assert(!s.guard.on && !s.guard.part && !s.error, "old settings are back");
  console.log(run("Get-DnsClientServerAddress | Format-Table -Auto | Out-String; Resolve-DnsName example.com -Type A | Out-String"));

  // A tunnel whose server never answers must never be shown as on.
  s = await V.handle("vpn-install");
  console.log("wireguard", s.tunnel.installed, s.error);
  if (!s.tunnel.installed) throw new Error("WireGuard not installed");
  await V.handle("vpn-tunnel-save", { conf: CONF.replace("0.0.0.0/0, ::/0", "192.0.2.128/25") }); // a small route: GitHub's machine must stay online
  s = await V.handle("vpn-tunnel-on");
  console.log("tunnel", JSON.stringify(s));
  if (s.error) console.log(run("$ErrorActionPreference='Continue'; $f='C:/Program Files/VirusFix Tunnel/VirusFix.conf'.Replace('/','\\\\'); $p = Start-Process 'C:/Program Files/WireGuard/wireguard.exe' -ArgumentList '/installtunnelservice',('\"' + $f + '\"') -PassThru; if (-not $p.WaitForExit(20000)) { 'still open: ' + (Get-Process wireguard | ForEach-Object { $_.MainWindowTitle }) } else { 'exit ' + $p.ExitCode }; Get-Service *WireGuard* | Out-String; Start-Sleep 3; Get-Service *WireGuard* | Out-String; Get-ChildItem 'C:/Program Files/WireGuard' -Recurse | Out-String; Get-WinEvent -LogName System -MaxEvents 6 | Format-List TimeCreated,Message | Out-String"));
  assert(!s.error && s.tunnel.state === "connecting");
  await new Promise((r) => setTimeout(r, 16000));
  s = await V.handle("vpn-get");
  assert.equal(s.tunnel.state, "lost");
  s = await V.handle("vpn-tunnel-off");
  assert(!s.error && s.tunnel.state === "off");
  V.stop();
  console.log("windows: ok");
})().catch((e) => { console.error(e); process.exit(1); });
