// The only door between the VirusFix page and the computer: one call with a fixed list of operations
// (native/main.js checks each one), and the events it sends back.
const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("VFNative", {
  call: (op, payload) => ipcRenderer.invoke("vf:call", String(op), payload || {}),
  pathOf: (file) => { try { return webUtils.getPathForFile(file); } catch (_) { return ""; } },
  on: (cb) => { ipcRenderer.on("vf:event", (_e, kind, data) => { try { cb(kind, data); } catch (_) {} }); }
});
