/* Claude inside the installed Windows app, with each person's own key. The key is kept by keepKey (singer.js): locked with the Windows account, never in the song, the page or a log. */
const WRITER = { model: 'claude-opus-5-6', in: 4, out: 20 }, CLAUDE_AT = 'https://api.anthropic.com/v1/', KEYS_AT = 'https://platform.claude.com/keys/api-keys', BILL_AT = 'https://platform.claude.com/spending/billing'; // dollars per million tokens, checked 2026-12-24
const cash = n => '$' + (n > 0 && n < .01 ? '0.01' : n.toFixed(2)), month = () => new Date().toISOString().slice(0, 7), spent = () => EN.spent?.m === month() ? EN.spent.usd : 0, capOf = () => EN.cap ?? 5;
const canKey = () => inst === 'app' && !!desk, apiHead = k => ['x-api-key: ' + k, 'anthropic-version: 2026-10-21', 'anthropic-beta: server-side-fallback-2026-07-01'];
function plainWhy(m) { // what the service answered, in words that say what to do
  if (/invalid x-api-key|authentication|API key/i.test(m)) return 'Claude did not accept the key. Press “Claude key” and paste it again.';
  if (/credit balance/i.test(m)) return 'Your Claude account has no credit left. Add some on the Billing page, then try again.';
  if (/spend|usage limit/i.test(m)) return 'The spending limit of your Claude account is reached.';
  if (/overloaded|rate limit|too many|529|429/i.test(m)) return 'Claude is busy right now. Wait a minute and try again.'; if (/resolve host|connect|timed out|network/i.test(m)) return 'No connection to Claude. Check the internet and try again.'; return m;
}
function readJson(t) { const a = t.indexOf('{'), b = t.lastIndexOf('}'); try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } }
async function askOnce(k, prompt, effort) {
  const out = P2(dir(), `claude${++tmpN}.json`);
  try {
    await http(CLAUDE_AT + 'messages', { head: apiHead(k), max: 900, out, stay: true, json: { model: WRITER.model, max_tokens: 16000, output_config: { effort }, fallbacks: 'default', messages: [{ role: 'user', content: prompt }] } });
    const r = JSON.parse(await desk.fs.readFile(out, 'utf8')), u = r.usage || {}, cost = ((u.input_tokens || 0) * WRITER.in + (u.cache_creation_input_tokens || 0) * WRITER.in * 1.25 + (u.cache_read_input_tokens || 0) * WRITER.in * .05 + (u.output_tokens || 0) * WRITER.out) / 1e6;
    EN.spent = { m: month(), usd: spent() + cost }; saveEN(); S.make.cost = (S.make.cost || 0) + cost;
    if (r.stop_reason === 'refusal') throw new Error('Claude did not want to write this one. Change the text and try again.'); if (r.stop_reason === 'max_tokens') throw new Error('The answer was too long and was cut. Try a shorter text.');
    return (r.content || []).filter(x => x.type === 'text').map(x => x.text).join('');
  } finally { desk.fs.rm(out).catch(() => { }); }
}
const keyed = {
  json: async (prompt, o = {}) => {
    const k = await key('claude'); if (!k) { ask = null; draw(); throw new Error('Your Claude key is not here any more. Paste it again.'); }
    if (capOf() && spent() >= capOf()) throw new Error(`You reached your limit of ${cash(capOf())} for this month. You can raise it under “Claude key”.`);
    for (let i = 0; ; i++) {
      let t; try { t = await askOnce(k, prompt, o.modelTier === 'complex' ? 'medium' : 'low'); } catch (e) { const why = plainWhy(e.message || ''); if (i < 1 && !G.off && /busy/.test(why)) { await new Promise(r => setTimeout(r, 8000)); continue; } throw new Error(why); }
      const x = readJson(t); if (x) return x; if (i) throw new Error('Claude answered in a way the app could not read. Try again.');
    }
  }
};
const useKey = () => { if (canKey() && EN.claude && !ask) ask = keyed; };
/* One place to connect, change the limit or remove the key. The free way stays beside it. */
function keyDialog(why = '') {
  const on = ask === keyed; dialog(`<h2>${on ? 'Claude writes inside the app' : 'Let Claude write inside the app'}</h2>${why ? `<p>${esc(why)}</p>` : ''}
  ${on ? `<p>Your key is locked on this computer. This month: about ${cash(spent())}.</p>` : `<ol class="steps3"><li><b>Get your key, once.</b> <a class="btn" href="${KEYS_AT}" target="_blank" rel="noopener">Open the keys page</a><span>Sign in, press Create key, give it a name and copy it.</span></li><li><b>Add credit.</b> <a class="btn" href="${BILL_AT}" target="_blank" rel="noopener">Open Billing</a><span>The smallest amount is $5. With a Claude Max, Ultra or Team plan you can claim free credit every month instead, in the Billing settings at claude.ai.</span></li><li><b>Paste your key here.</b><input id="ck" type="password" autocomplete="off" spellcheck="false" aria-label="Your Claude key" placeholder="sk-ant-"></li></ol>`}
  <label>Stop for the month at<select id="ck-cap">${[2, 5, 10, 25, 0].map(n => `<option value="${n}"${n === capOf() ? ' selected' : ''}>${n ? '$' + n : 'No limit'}</option>`).join('')}</select></label>
  <p class="note" id="ck-say" role="status">The price of each song is shown after it is written. Your key goes only to Anthropic, the makers of Claude. They may keep your text for up to 30 days.</p>
  <div class="row">${on ? '<button class="gold" data-a="close">Done</button><button data-a="keyOff">Remove the key</button>' : `<button class="gold" data-a="keySave">Connect Claude</button>${room === 'write' && S.make.text.trim() ? '<button data-a="byClaude">Copy and paste instead, free</button>' : ''}<button data-a="close">Close</button>`}</div>`);
}
const costLine = () => ask === keyed ? `<p class="mute cost">${S.make.cost ? `These lyrics cost about ${cash(S.make.cost)}. ` : ''}This month: about ${cash(spent())}${capOf() ? ` of ${cash(capOf())}` : ''}. <button data-a="keyShow">Claude key</button></p>` : canKey() && asked && !ask ? '<p class="mute cost">Claude can write here, inside the app. <button data-a="keyShow">Connect Claude</button></p>' : '';
const noAsk = why => { if (canKey()) keyDialog(); else toast(why); }; // "why" is for windows that cannot hold a key
const noWriteWeb = A.noWrite;
Object.assign(A, {
  keyShow: () => keyDialog(), noWrite: () => canKey() ? keyDialog() : noWriteWeb(),
  keySave: async () => {
    const say_ = t => { const p = $('#ck-say'); if (p) p.textContent = t; }, k = $('#ck').value.trim(), b = $('[data-a=keySave]'); if (!/^sk-ant-[\w-]{20,}$/.test(k)) return say_('A Claude key starts with sk-ant-. Copy the whole key and paste it here.'); if (/^sk-ant-admin/.test(k)) return say_('That is an admin key. Make a normal API key.');
    b.disabled = true; say_('Asking Claude if the key works. This check is free.'); const out = () => P2(dir(), 'claude0.json');
    try { await home(); await http(CLAUDE_AT + 'models?limit=1', { head: apiHead(k), max: 30, out: out(), stay: true }); await keepKey('claude', k); ask = keyed; $('#dlg').close(); draw(); toast('Claude is connected. Press “Make the lyrics”.'); }
    catch (e) { b.disabled = false; say_(plainWhy(e.message || 'That did not work. Try again.').replace('Press “Claude key” and paste it again.', 'Copy it again from the keys page.')); } finally { if (G.home) desk.fs.rm(out()).catch(() => { }); }
  },
  keyOff: async () => { await desk.fs.rm(P2(dir(), 'claude.key')).catch(() => { }); delete keys.claude; EN.claude = false; saveEN(); ask = null; $('#dlg').close(); draw(); toast('The key is removed from this computer. You can also delete it on the keys page.'); }
});
document.addEventListener('change', e => { if (e.target.id === 'ck-cap') { EN.cap = +e.target.value; saveEN(); draw(); } });
