// Studio Manager Producer OS only (apps.json `electron.studio`): gives the page the same small
// "desktop" interface it has inside the Claude app, so its AI singer can be set up and run here.
// Everything is checked again in studio.js; the page never gets Node, a shell or files outside its folder.
const { contextBridge, ipcRenderer } = require("electron");

const call = async (op, ...args) => {
  const r = await ipcRenderer.invoke("studio:desk", op, args);
  if (r && r.error) throw new Error(r.error);
  return r && r.value;
};

let next = 0;
const listeners = new Map(); // program id -> { "stdout.data": [fn], ... }
ipcRenderer.on("studio:event", (_e, id, name, data) => {
  const l = listeners.get(id);
  if (l) for (const f of l[name] || []) { try { f(data); } catch (_) {} }
  if (name === "close") listeners.delete(id);
});

function spawn(cmd, args) {
  const id = ++next, l = {};
  listeners.set(id, l);
  const on = (prefix) => (name, fn) => { (l[prefix + name] = l[prefix + name] || []).push(fn); };
  const started = call("spawn", id, String(cmd), (args || []).map(String));
  started.catch((e) => { for (const f of l.error || []) f({ message: e.message }); listeners.delete(id); });
  const after = (fn) => started.then(fn, () => {});
  return {
    stdout: { on: on("stdout.") },
    stderr: { on: on("stderr.") },
    on: on(""),
    stdin: { write: (d) => after(() => call("stdin", id, String(d))), end: () => after(() => call("stdinEnd", id)) },
    kill: () => after(() => call("kill", id))
  };
}

const desktop = {
  limited: true, // no YouTube sending here: it would need a wider bridge
  install: { state: async () => "installed" },
  // Pressing "Set up our own singer" is the permission; the app itself is already installed.
  permissions: { state: async () => "granted", request: async () => ({ "full-access": "granted" }), manage: async () => {} },
  app: { dock: { setIcon: async () => ({ written: false }) } },
  os: { platform: async () => process.platform, homedir: () => call("home") },
  fs: {
    readFile: (p, enc) => call("read", p, enc || ""),
    writeFile: (p, d) => call("write", p, d),
    mkdir: (p) => call("mkdir", p),
    rm: (p) => call("rm", p),
    rename: (a, b) => call("rename", a, b),
    exists: (p) => call("exists", p),
    stat: (p) => call("stat", p)
  },
  childProcess: { spawn }
};

contextBridge.exposeInMainWorld("claude", { use: async (name) => (name === "desktop" ? desktop : null) });
