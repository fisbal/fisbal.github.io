"use strict";
// ============================================================================================
// TechFix — repair log. Remembers WHEN each repair last succeeded, so the scan can count the
// event-log evidence (failed updates, blue screens, low-memory alerts…) only SINCE that repair.
// Without it, a problem fixed today keeps showing for 30 days because the old failures are still
// in the Windows logs. A card comes back only if the problem really happens again after the fix.
// File: <userData>/techfix-fixlog.json  →  { "<fix id or event>": "<ISO time>" }
// ============================================================================================
const fs = require("fs");
const path = require("path");

let FILE = null;
function file() {
  if (FILE) return FILE;
  try { FILE = path.join(require("electron").app.getPath("userData"), "techfix-fixlog.json"); }
  catch (_) { FILE = path.join(require("os").tmpdir(), "techfix-fixlog.json"); }
  return FILE;
}
function load() { try { const d = JSON.parse(fs.readFileSync(file(), "utf8")); return d && typeof d === "object" ? d : {}; } catch (_) { return {}; } }
function save(d) { try { fs.writeFileSync(file(), JSON.stringify(d, null, 1)); } catch (_) {} }

// A repair counts when it actually did its job (or found nothing wrong / needs only a restart).
const OK = new Set(["fixed", "ok", "reboot", "done"]);
function record(results) {
  const d = load(); let changed = false;
  for (const r of results || []) if (r && r.id && OK.has(r.state)) { d[r.id] = new Date().toISOString(); changed = true; }
  if (changed) save(d);
}
function mark(key) { const d = load(); d[key] = new Date().toISOString(); save(d); }

// Which repairs clear which evidence. Hardware evidence (disk errors, WHEA, power loss) is never
// reset by a software repair, so it isn't listed.
const CLEARS = {
  wu:     ["reset-windows-update", "restart-wuauserv", "free-update-space", "clear-windows-temp", "dism-restore", "sfc-scan"],
  bsod:   ["sfc-scan", "dism-restore", "rescan-devices"],
  lowmem: ["pagefile-auto", "memory-compression-on", "proc-close"],
  tdr:    ["rescan-devices"]
};
// { wu: "2026-12-16T…", bsod: … } — the latest relevant repair per kind (only kinds that have one).
function since() {
  const d = load(), out = {};
  for (const [k, ids] of Object.entries(CLEARS)) {
    const t = ids.map((id) => Date.parse(d[id] || "")).filter((x) => !isNaN(x)).sort((a, b) => b - a)[0];
    if (t) out[k] = new Date(t).toISOString();
  }
  return out;
}

module.exports = { record, mark, since, CLEARS, _test: { load, file } };
