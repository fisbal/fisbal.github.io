/* GPS OS map pack downloader. Runs away from the page so the map and navigation stay smooth.
   Started by worldmap.js with packs.js placed in front of it. */
let stopped = 0;
onmessage = async ({ data: m }) => {
  if (m.stop) { stopped = m.stop; return; }
  const { id, kind, x, y, tpl, v, conns } = m;
  try {
    let extra = [];
    if (kind === 'world') { // keep the icons, fonts and relief that came with the app; take the newest style
      const old = await GPSPK.pack('world/0/0');
      if (old) for (const k of Object.keys(old.keys)) if (/^https:/.test(k)) extra.push([k, await GPSPK.gzip(await old.get(k)), 1]);
      if (!extra.length) throw new Error('the built-in map is not ready yet');
    }
    const r = await GPSPK.make(kind, x, y, tpl, v, { conns, extra, stop: () => stopped >= id, tick: p => postMessage({ id, p }) });
    await GPSPK.save(GPSPK.keyOf(kind, x, y), r.blob);
    postMessage({ id, ok: true, size: r.blob.size, names: r.names });
  } catch (e) { postMessage({ id, ok: false, error: e.message, full: e.name === 'QuotaExceededError' }); }
};
