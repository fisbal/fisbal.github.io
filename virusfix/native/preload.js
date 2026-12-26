// The only door between the VirusFix page and the computer: one call with a fixed list of operations
// (native/main.js checks each one), and the events it sends back.
const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("VFNative", {
  call: (op, payload) => ipcRenderer.invoke("vf:call", String(op), payload || {}),
  // The other half of the pair (factory/electron/partner.js): its state, opening it, and being opened by it
  // (onPartner only says that a word waits; the page takes it with partner("pending")).
  partner: (op, word) => ipcRenderer.invoke("mb:partner", String(op), word),
  onPartner: (cb) => { ipcRenderer.on("mb:partner-open", () => { try { cb(); } catch (_) {} }); },
  pathOf: (file) => { try { return webUtils.getPathForFile(file); } catch (_) { return ""; } },
  on: (cb) => { ipcRenderer.on("vf:event", (_e, kind, data) => { try { cb(kind, data); } catch (_) {} }); }
});
