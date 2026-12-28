/* Reads one road picture: paint and road from the TwinLiteNet model, then the lane (see.js). Runs beside the map, never in it. */
importScripts('ort.js', 'see.js');
const at = self.location.href.replace(/[^/]*$/, ''), W = 640, H = 360; let ses = null;
const open = () => ses ||= (async () => {
  ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { mjs: at + 'ort-wasm.js', wasm: at + 'ort.wasm' };
  const get = async f => { const r = await fetch(at + f); if (!r.ok) throw new Error(f + ' ' + r.status); return r.arrayBuffer(); };
  ort.env.wasm.wasmBinary = await get('ort.wasm');
  return ort.InferenceSession.create(new Uint8Array(await get('lane.onnx')), { executionProviders: ['wasm'] });
})();
onmessage = async e => { const { id, rgba } = e.data; try {
  const s = await open(), t0 = performance.now(), N = W * H, x = new Float32Array(3 * N), rgb = new Uint8Array(3 * N);
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) { const v = rgba[i * 4 + c]; rgb[i * 3 + c] = v; x[c * N + i] = v / 255; }
  const o = await s.run({ x: new ort.Tensor('float32', x, [1, 3, H, W]) }), bits = d => { const u = new Uint8Array(N); for (let i = 0; i < N; i++) u[i] = d[i] > 0 ? 1 : 0; return u; };
  const r = laneSee.see(bits(o.line.data), bits(o.road.data), rgb);
  postMessage({ id, ms: Math.round(performance.now() - t0), see: r });
} catch (err) { ses = null; postMessage({ id, err: String(err?.message || err) }); } };
