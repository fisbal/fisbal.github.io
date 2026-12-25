// After a failed Android test: what the page itself says, through the WebView's developer door (open on test phones
// only).   adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>, then node --experimental-websocket this
const list = await (await fetch("http://127.0.0.1:9333/json", { signal: AbortSignal.timeout(8000) })).json();
for (const t of list) {
  console.log("page", t.url, "|", t.title, "|", t.description);
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error("no socket")); }); let id = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) wait.get(d.id)?.(d); else if (/paused|exception|entryAdded|consoleAPI/i.test(d.method)) console.log(d.method, JSON.stringify(d.params, (k, v) => (["scopeChain", "this", "functionLocation"].includes(k) ? undefined : v)).slice(0, 3000)); };
  const call = (method, params = {}) => new Promise((r) => { const n = ++id; wait.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); setTimeout(() => r({ timeout: method }), 6000); });
  await call("Log.enable"); await call("Runtime.enable");
  for (const e of ["document.readyState + ' ' + document.visibilityState + ' ' + innerWidth + 'x' + innerHeight", "document.body && document.body.innerText.slice(0, 600)", "document.scripts.length + ' scripts, app: ' + typeof VIEWS + ', account: ' + typeof VFAccount", "JSON.stringify(performance.getEntriesByType('resource').map((r) => [r.name.split('/').pop(), Math.round(r.startTime), Math.round(r.duration), r.transferSize]))"]) console.log(e.slice(0, 40), "=>", JSON.stringify(await call("Runtime.evaluate", { expression: e, returnByValue: true })).slice(0, 2500));
  await call("Debugger.enable"); await call("Debugger.pause"); await new Promise((r) => setTimeout(r, 2000)); ws.close();
}
process.exit(0);
