// Real run of the installed-app project: set up the singer with the page's own button, then sing a short text.
// Run: node studio-sing.js <electron executable> <project folder> <output folder>
const { _electron } = require("playwright"), fs = require("fs"), path = require("path");
const [exe, dir, out] = process.argv.slice(2);
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const a = await _electron.launch({ executablePath: exe, args: ["--no-sandbox", dir], cwd: dir });
  const js = (code) => a.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getURL().startsWith("app://")).executeJavaScript(c, true), code);
  const nap = (ms) => new Promise((r) => setTimeout(r, ms)), t0 = Date.now(), log = (...x) => console.log(Math.round((Date.now() - t0) / 1000) + "s", ...x);
  const shot = async (n) => { const b = await a.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith("app://")).capturePage()).toPNG().toString("base64")); fs.writeFileSync(path.join(out, n), Buffer.from(b, "base64")); };
  // LS and G are the page's own variables. A phase ends when G.phase is empty again.
  const wait = async (what, max) => { let last = ""; for (const end = Date.now() + max * 60000; Date.now() < end; await nap(2000)) { const s = await js("({p:G.phase,m:G.msg,f:G.frac})"); const l = `${s.m} ${Math.round(s.f * 20) * 5}%`; if (l !== last) log(what, (last = l)); if (!s.p) return; } throw new Error(what + " took too long"); };
  const toast = () => js("document.querySelector('#toast').textContent");
  await nap(6000); log("engine state", await js("inst"), "own:", await js("G.own"));
  if (process.platform === "win32") { const secret = "test-key-" + "a1b2c3"; log("key kept and read back:", await js(`(async()=>{await home();await keepKey('server','${secret}');delete keys.server;const k=await key('server');EN.server=false;saveEN();return k==='${secret}'})()`)); }
  // A made-up key must reach Anthropic and come back refused: that proves the connection without any real key.
  await js("document.querySelectorAll('#nav button')[0].click();S.make.text='My sister walked home in the rain and sang to stay warm.';draw();0"); await nap(800);
  log("make the lyrics:", await js("(()=>{const b=document.querySelector('[data-a=noWrite]');if(b)b.click();return b?b.textContent:'no button'})()")); await nap(800); await shot("0-key.png");
  await js("document.querySelector('#ck').value='sk-ant-'+'x'.repeat(30);document.querySelector('[data-a=keySave]').click();0");
  let said1 = ""; for (let i = 0; i < 40 && !/did not/.test(said1); i++) { await nap(1000); said1 = await js("document.querySelector('#ck-say').textContent"); }
  log("made-up key:", said1); if (!/did not accept the key/.test(said1)) throw new Error("Claude's answer to a made-up key was not understood."); log("key file left behind:", await js("desk.fs.exists?desk.fs.exists(P2(dir(),'claude.key')):desk.fs.stat(P2(dir(),'claude.key')).then(()=>true,()=>false)"));
  await js("document.querySelector('#dlg').close();S.make.text='';draw();0");
  await js("document.querySelectorAll('#nav button')[1].click()"); await nap(1000); await shot("1-before.png");
  if (!(await js("G.own"))) { await js("document.querySelector('[data-a=enSetup]').click()"); await nap(1500); await wait("setup", 40); log(await toast()); }
  if (!(await js("G.own"))) throw new Error("The singer is not set up.");
  await shot("2-ready.png");
  await js("S.make.text='[Verse]\\nMorning finds the open road\\nI carry all I need\\n\\n[Chorus]\\nSing with me till daylight\\nwe are going home';S.make.mode='lyrics';S.make.len='short';makeSong();0"); await nap(1500);
  await wait("song", 100); const said = await toast(); log(said);
  const v = await js("(S.versions||[]).map(v=>({by:v.by,len:v.len}))"); log("versions", JSON.stringify(v)); await shot("3-song.png");
  if (!v.length) throw new Error("No song: " + said);
  // How loud each second is, in dB: silence or a stuck tone shows here without opening the file.
  const db = await js("(()=>{const b=BUF.get(S.sung),L=b.getChannelData(0),r=b.sampleRate,o=[];for(let i=0;i+r<=L.length;i+=r){let s=0;for(let j=i;j<i+r;j++)s+=L[j]*L[j];o.push(Math.round(10*Math.log10(s/r+1e-9)))}return o.join(' ')})()"); log("dB per second", db);
  log("clipboard", await js("navigator.clipboard.writeText('studio').then(()=>navigator.clipboard.readText()).then(x=>x==='studio'?'ok':'wrong',e=>e.message)"));
  const wav = await js(`(()=>{const b=BUF.get(S.sung),L=b.getChannelData(0),n=L.length,d=new DataView(new ArrayBuffer(44+n*2)),w=(o,s)=>[...s].forEach((c,i)=>d.setUint8(o+i,c.charCodeAt(0)));w(0,'RIFF');d.setUint32(4,36+n*2,true);w(8,'WAVEfmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,b.sampleRate,true);d.setUint32(28,b.sampleRate*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);w(36,'data');d.setUint32(40,n*2,true);for(let i=0;i<n;i++)d.setInt16(44+i*2,Math.max(-1,Math.min(1,L[i]))*32767,true);let s='';const u=new Uint8Array(d.buffer);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s)})()`);
  fs.writeFileSync(path.join(out, "song.wav"), Buffer.from(wav, "base64")); log("saved song.wav");
  await a.close();
})().catch((e) => { console.log("FAILED", e.message); process.exit(1); });
