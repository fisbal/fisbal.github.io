"use strict";
// ============================================================================================
// VirusFix engine, part 1: links, scam texts and the inside of files.
//
// Base: the TechFix shield rules (factory/electron/shield-rules.js, itself the In 1 Suite shield), kept
// rule for rule. What changed here: the module also runs in a browser and an Android WebView (a small
// inflate replaces Node's zlib, a thin wrapper replaces Buffer), and the "reversed name" check no
// longer fires on the ordinary direction mark used in Arabic and Hebrew file names.
// Nothing here runs a file or goes on the network.
// ============================================================================================
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(require("zlib"));
  else root.VFRules = make(null);
})(typeof self !== "undefined" ? self : this, function (zlib) {

/* ------------------------------ bytes, everywhere ------------------------------ */
// The few Buffer methods the rules use, on a plain Uint8Array (browser, WebView).
class Bytes extends Uint8Array {
  readUInt16LE(i) { if (i < 0 || i + 2 > this.length) throw new RangeError("offset"); return this[i] | (this[i + 1] << 8); }
  readUInt32LE(i) { if (i < 0 || i + 4 > this.length) throw new RangeError("offset"); return (this[i] | (this[i + 1] << 8) | (this[i + 2] << 16) | (this[i + 3] << 24)) >>> 0; }
  toString(enc, a, b) { return new TextDecoder(enc === "latin1" ? "windows-1252" : enc === "utf16le" ? "utf-16le" : "utf-8").decode(new Uint8Array(this.buffer, this.byteOffset + (a || 0), Math.max(0, Math.min(b == null ? this.length : b, this.length) - (a || 0)))); }
}
function wrap(u8) {
  if (typeof Buffer !== "undefined" && zlib) return Buffer.isBuffer(u8) ? u8 : Buffer.from(u8.buffer, u8.byteOffset, u8.length);
  return u8 instanceof Bytes ? u8 : new Bytes(u8.buffer, u8.byteOffset, u8.length);
}
// Raw DEFLATE (RFC 1951). Node uses zlib; a page has no synchronous inflate, so this one is used there.
const LB = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258], LX = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DB = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577], DX = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
function jsInflate(src, max) {
  let pos = 0, bit = 0, nbit = 0, out = new Uint8Array(Math.min(max, Math.max(1024, src.length * 4))), n = 0;
  const need = (k) => { while (nbit < k) { if (pos >= src.length) throw new Error("truncated"); bit |= src[pos++] << nbit; nbit += 8; } };
  const bits = (k) => { if (!k) return 0; need(k); const v = bit & ((1 << k) - 1); bit >>>= k; nbit -= k; return v; };
  const room = (k) => { if (n + k > max) throw new Error("too big"); if (n + k > out.length) { const o = new Uint8Array(Math.min(max, Math.max(out.length * 2, n + k))); o.set(out); out = o; } };
  const tree = (lens) => { const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(lens.length); for (const l of lens) count[l]++; count[0] = 0; for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1]; for (let i = 0; i < lens.length; i++) if (lens[i]) sym[offs[lens[i]]++] = i; return { count, sym }; };
  const read = (t) => { let code = 0, first = 0, idx = 0; for (let l = 1; l < 16; l++) { code |= bits(1); const c = t.count[l]; if (code - c < first) return t.sym[idx + (code - first)]; idx += c; first = (first + c) << 1; code <<= 1; } throw new Error("bad code"); };
  let fl = null, fd = null, last = 0;
  while (!last) {
    last = bits(1); const type = bits(2);
    if (type === 0) { bit = 0; nbit = 0; if (pos + 4 > src.length) throw new Error("truncated"); const len = src[pos] | (src[pos + 1] << 8); pos += 4; if (pos + len > src.length) throw new Error("truncated"); room(len); out.set(src.subarray(pos, pos + len), n); n += len; pos += len; continue; }
    if (type === 3) throw new Error("bad block");
    let lt, dt;
    if (type === 1) { if (!fl) { const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280); fl = tree(l); fd = tree(new Uint8Array(30).fill(5)); } lt = fl; dt = fd; }
    else {
      const hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4, cl = new Uint8Array(19), ord = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
      for (let i = 0; i < hc; i++) cl[ord[i]] = bits(3);
      const ct = tree(cl), lens = new Uint8Array(hl + hd);
      for (let i = 0; i < hl + hd;) { const s = read(ct); if (s < 16) lens[i++] = s; else { let p = 0, r; if (s === 16) { if (!i) throw new Error("bad"); p = lens[i - 1]; r = 3 + bits(2); } else r = s === 17 ? 3 + bits(3) : 11 + bits(7); while (r-- && i < hl + hd) lens[i++] = p; } }
      lt = tree(lens.subarray(0, hl)); dt = tree(lens.subarray(hl));
    }
    for (;;) {
      const s = read(lt);
      if (s < 256) { room(1); out[n++] = s; continue; }
      if (s === 256) break;
      if (s > 285) throw new Error("bad length");
      const len = LB[s - 257] + bits(LX[s - 257]), ds = read(dt); if (ds > 29) throw new Error("bad distance");
      const dist = DB[ds] + bits(DX[ds]); if (dist > n) throw new Error("bad distance");
      room(len); for (let i = 0; i < len; i++, n++) out[n] = out[n - dist];
    }
  }
  return out.subarray(0, n);
}
const inflateRaw = (data, max) => (zlib ? zlib.inflateRawSync(data, { maxOutputLength: max }) : jsInflate(data, max));

const RANK = { ok: 0, info: 1, warn: 2, danger: 3 };
const worst = (fs) => fs.reduce((w, f) => (RANK[f.level] > RANK[w] ? f.level : w), "ok");

// Bouclier, part 2: is this link a trap? Instant, offline checks first (the tricks phishing kits use), then the
// world lists of dangerous sites, updated every day (feed.ts). Sources: APWG Phishing Activity Trends; Google Safe
// Browsing and Microsoft SmartScreen documentation; Unicode TR #39 (confusable characters, homographs);
// CISA / ANSSI / Centre canadien pour la cybersécurité advice on phishing links.


// Brands copied most often by phishing pages (APWG, Check Point brand phishing reports), with their real domains.
const BRANDS = {
  paypal: ['paypal.com', 'paypal.me'], microsoft: ['microsoft.com', 'live.com', 'office.com', 'outlook.com', 'microsoftonline.com', 'office365.com', 'azure.com', 'xbox.com', 'windows.com', 'bing.com', 'msn.com'],
  office: ['office.com', 'microsoft.com'], outlook: ['outlook.com', 'live.com', 'office.com'], apple: ['apple.com', 'icloud.com'], icloud: ['icloud.com', 'apple.com'],
  google: ['google.com', 'gmail.com', 'youtube.com', 'google.ca', 'google.fr', 'googleusercontent.com', 'goo.gl', 'g.co'], gmail: ['gmail.com', 'google.com'],
  amazon: ['amazon.com', 'amazon.ca', 'amazon.fr', 'amazon.de', 'amazon.es', 'amazon.co.uk', 'amazonaws.com', 'amzn.to'], netflix: ['netflix.com'], facebook: ['facebook.com', 'fb.com', 'fb.me', 'meta.com'],
  instagram: ['instagram.com'], whatsapp: ['whatsapp.com', 'wa.me'], linkedin: ['linkedin.com', 'lnkd.in'], dhl: ['dhl.com', 'dhl.de', 'dhl.fr', 'dhl.ca'], fedex: ['fedex.com'], ups: ['ups.com'],
  postescanada: ['canadapost-postescanada.ca', 'canadapost.ca', 'postescanada.ca'], canadapost: ['canadapost-postescanada.ca', 'canadapost.ca'], laposte: ['laposte.fr', 'laposte.net'], colissimo: ['colissimo.fr', 'laposte.fr'],
  chronopost: ['chronopost.fr'], usps: ['usps.com'], dropbox: ['dropbox.com'], docusign: ['docusign.com', 'docusign.net'], adobe: ['adobe.com'], github: ['github.com', 'github.io', 'githubusercontent.com'],
  binance: ['binance.com'], coinbase: ['coinbase.com'], metamask: ['metamask.io'], ledger: ['ledger.com'], steam: ['steampowered.com', 'steamcommunity.com'], roblox: ['roblox.com'],
  desjardins: ['desjardins.com'], rbc: ['rbc.com', 'rbcroyalbank.com'], bmo: ['bmo.com'], scotiabank: ['scotiabank.com'], tdbank: ['td.com', 'tdbank.com'], cibc: ['cibc.com'], interac: ['interac.ca'],
  canada: ['canada.ca', 'gc.ca'], arc: ['canada.ca'], cra: ['canada.ca'], ameli: ['ameli.fr'], impots: ['impots.gouv.fr', 'gouv.fr'], caf: ['caf.fr'], antai: ['antai.gouv.fr', 'gouv.fr'], franceconnect: ['franceconnect.gouv.fr', 'gouv.fr'],
  creditagricole: ['credit-agricole.fr', 'credit-agricole.com'], bnpparibas: ['bnpparibas', 'bnpparibas.com', 'mabanque.bnpparibas'], societegenerale: ['societegenerale.fr', 'societegenerale.com'], labanquepostale: ['labanquepostale.fr'],
  chase: ['chase.com'], wellsfargo: ['wellsfargo.com'], bankofamerica: ['bankofamerica.com'], santander: ['santander.com', 'santander.es', 'santander.co.uk'], ing: ['ing.com', 'ing.de', 'ing.es', 'ing.fr'],
  sparkasse: ['sparkasse.de'], postbank: ['postbank.de'], caixabank: ['caixabank.es'], bbva: ['bbva.es', 'bbva.com'], itau: ['itau.com.br'], bradesco: ['bradesco.com.br'], nubank: ['nubank.com.br'],
  mercadolibre: ['mercadolibre.com', 'mercadolivre.com.br'], correos: ['correos.es'], ctt: ['ctt.pt'], visa: ['visa.com'], mastercard: ['mastercard.com'], americanexpress: ['americanexpress.com', 'amex.com'],
  wetransfer: ['wetransfer.com'], onedrive: ['onedrive.live.com', 'live.com', 'microsoft.com'], sharepoint: ['sharepoint.com', 'microsoft.com'], yahoo: ['yahoo.com'], orange: ['orange.fr', 'orange.com'],
  free: ['free.fr'], sfr: ['sfr.fr'], bouygues: ['bouyguestelecom.fr'], bell: ['bell.ca'], rogers: ['rogers.com'], telus: ['telus.com'], vinted: ['vinted.fr', 'vinted.com'], leboncoin: ['leboncoin.fr'],
  claude: ['claude.ai', 'anthropic.com'], openai: ['openai.com', 'chatgpt.com'], chatgpt: ['chatgpt.com', 'openai.com'], officein1: ['fisbal.github.io'],
};

const SHORTENERS = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rb.gy', 'ow.ly', 'shorturl.at', 'tiny.cc', 'buff.ly', 'rebrand.ly', 'bl.ink', 't.ly', 's.id', 'v.gd', 'qrco.de', 'shorturl.gg', 'urlz.fr', 'lnkd.in', 'amzn.to'];
// Top-level domains with the highest share of abuse (Spamhaus "most abused TLDs", Interisle Phishing Landscape).
const RISKY_TLDS = ['zip', 'mov', 'top', 'xyz', 'click', 'country', 'gq', 'tk', 'ml', 'cf', 'ga', 'work', 'support', 'rest', 'cam', 'icu', 'buzz', 'monster', 'cyou', 'sbs', 'cfd', 'lol', 'quest', 'bond', 'beauty', 'hair', 'skin', 'makeup', 'boats', 'autos', 'loan', 'win', 'bid', 'kim', 'men', 'date', 'review', 'party', 'science', 'trade', 'webcam', 'stream', 'gdn', 'ru.com'];
const LURE_WORDS = /(log-?in|sign-?in|verif|secure|account|update|confirm|unlock|suspend|wallet|password|passwd|banking|billing|invoice|refund|rembours|remboll|colis|livraison|parcel|delivery|paiement|payment|factura|fatura|konto|anmeld)/i;
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'gouv', 'ac', 'edu', 'qc', 'on', 'bc']);

/** "login.secure.paypal.com" -> "paypal.com"; "a.b.co.uk" -> "b.co.uk" (enough for warnings, no full Public Suffix List). */
function siteOf(host) {
  const p = host.split('.');
  if (p.length <= 2) return host;
  const n = SECOND_LEVEL.has(p[p.length - 2]) && p[p.length - 1].length === 2 ? 3 : 2;
  return p.slice(-n).join('.');
}

const unconfuse = (s) => s.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/8/g, 'b').replace(/\$/g, 's').replace(/[-_.]/g, '');

function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

const ownedBy = (host, domains) => domains.some(d => host === d || host.endsWith(`.${d}`));
const isKnownSite = (host) => Object.values(BRANDS).some(ds => ownedBy(host, ds));

/** Instant checks, no network. */
function checkLink(raw, shownText) {
  const out = [];
  const trimmed = raw.trim();
  const scheme = trimmed.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase() ?? '';
  if (['javascript', 'vbscript', 'data', 'file', 'ms-msdt', 'search-ms', 'ms-officecmd'].includes(scheme)) {
    return { url: trimmed, host: '', level: 'danger', findings: [{ level: 'danger', code: 'scheme', detail: scheme }] };
  }
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`); } catch { return { url: trimmed, host: '', level: 'ok', findings: [] }; }
  if (!/^https?:$/.test(u.protocol)) return { url: trimmed, host: '', level: 'ok', findings: [] };
  const host = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  const site = siteOf(host);
  const known = isKnownSite(host);
  if (u.protocol === 'http:' && !/^(localhost|127\.|192\.168\.|10\.)/.test(host)) out.push({ level: 'info', code: 'http' });
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) out.push({ level: 'warn', code: 'ip' });
  if (u.username || u.password || /^https?:\/\/[^/]*@/i.test(trimmed)) out.push({ level: 'danger', code: 'userinfo' });
  if (host.split('.').some(l => l.startsWith('xn--'))) out.push({ level: 'warn', code: 'punycode' });
  if (SHORTENERS.includes(host)) out.push({ level: 'info', code: 'shortener' });
  const tld = host.split('.').pop() ?? '';
  if (RISKY_TLDS.includes(tld)) out.push({ level: 'info', code: 'tld', detail: `.${tld}` });
  if (host.split('.').length > 5 || host.length > 60) out.push({ level: 'info', code: 'longHost' });
  if (!known) {
    // A brand in the name but not the brand's own site: paypal.com.secure-login.xyz, amazon-refund.top…
    const flat = unconfuse(host);
    for (const [brand, domains] of Object.entries(BRANDS)) {
      if (brand.length < 4) continue;
      const label = unconfuse(site.split('.')[0]);
      if (flat.includes(brand) && !ownedBy(host, domains)) { out.push({ level: 'danger', code: 'brand', detail: domains[0] }); break; }
      if (label !== brand && label.length >= 5 && editDistance(label, brand) <= (brand.length > 7 ? 2 : 1)) { out.push({ level: 'danger', code: 'lookalike', detail: domains[0] }); break; }
    }
    if (LURE_WORDS.test(host) || (LURE_WORDS.test(u.pathname) && out.length)) out.push({ level: 'info', code: 'lure' });
  }
  if (shownText) {
    const m = shownText.trim().match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]|$)/i);
    if (m) {
      const shown = m[1].toLowerCase().replace(/^www\./, '');
      if (siteOf(shown) !== site) out.push({ level: 'danger', code: 'textMismatch', detail: shown });
    }
  }
  // Several small signs together are worth a warning.
  const infos = out.filter(f => f.level === 'info').length;
  if (infos >= 3 && worst(out) === 'info') out.push({ level: 'warn', code: 'many' });
  return { url: u.href, host, level: worst(out), findings: out };
}

/** Every link written in a text (http…, www.…, and bare domains with a path). */
function linksIn(text) {
  const found = text.match(/\b(?:https?:\/\/|www\.)[^\s<>"')\]]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|info|xyz|top|click|ru|cn|tk|ml|ga|cf|gq|io|co|me|ly|fr|ca|de|es|pt|br|online|site|shop|live|app)\/[^\s<>"')\]]*/gi) ?? [];
  return [...new Set(found.map(s => s.replace(/[.,;:!?]+$/, '')))].slice(0, 200);
}

// Bouclier, part 3: does this text look like a scam? Patterns of the frauds that cost people the most
// (FBI IC3 Internet Crime Report, FTC Consumer Sentinel, Centre antifraude du Canada, cybermalveillance.gouv.fr,
// Europol IOCTA): fake bank/government/parcel messages, gift-card and crypto payments, "change of bank details"
// (business email compromise), fake tech support, prizes and inheritances, sextortion, codes asked for.
// Each family needs real signs together; one word alone never raises an alarm.


const FAMILIES = [
  { code: 'urgent', weight: 1, re: /\b(urgent|immediately|within 24 ?h(ours)?|last (warning|notice)|final notice|imm[ée]diatement|sous 24 ?h|dernier (avis|rappel)|d[ée]lai de \d+ ?h|inmediatamente|en 24 ?horas|[úu]ltimo aviso|imediatamente|em 24 ?horas|[úu]ltimo aviso|sofort|innerhalb von 24 ?stunden|letzte mahnung)\b/i },
  { code: 'suspended', weight: 2, re: /\b(account (has been |will be )?(suspended|locked|blocked|disabled|closed)|unusual (sign-?in|activity)|compte (a [ée]t[ée] |sera )?(suspendu|bloqu[ée]|d[ée]sactiv[ée]|ferm[ée])|activit[ée] inhabituelle|cuenta (ha sido |ser[áa] )?(suspendida|bloqueada)|conta (foi |ser[áa] )?(suspensa|bloqueada)|konto (wurde |wird )?(gesperrt|deaktiviert|eingeschr[äa]nkt))\b/i },
  { code: 'giftcard', weight: 3, re: /\b(gift ?cards?|itunes card|google play card|steam card|amazon card|cartes?[- ]cadeaux?|carte (google play|apple|steam|amazon)|tarjetas? regalo|cart[ãa]o[- ]presente|gutschein ?karten?|paysafecard|neosurf|transcash|pcs mastercard)\b/i },
  { code: 'crypto', weight: 2, re: /\b(bitcoin|btc|usdt|ethereum|crypto ?(wallet|monnaie|moneda|moeda|w[äa]hrung)|wallet address|adresse (du |de )?portefeuille|seed phrase|phrase de r[ée]cup[ée]ration|recovery phrase|send (the )?(btc|crypto)|western union|moneygram)\b/i },
  { code: 'bankChange', weight: 3, re: /\b(new (bank|banking) details|changed? (our|my) (bank|account) details|nouveau (rib|iban)|nouvelles coordonn[ée]es bancaires|changement de (rib|banque)|nuevo (iban|n[úu]mero de cuenta)|novos dados banc[áa]rios|neue bankverbindung|ge[äa]nderte bankverbindung)\b/i },
  { code: 'secret', weight: 2, re: /\b(keep (this|it) (confidential|between us)|do not (tell|discuss) (anyone|with)|strictement confidentiel|n'en parle[sz]? [àa] personne|ne (le )?dites [àa] personne|confidencial|n[ãa]o conte a ningu[ée]m|streng vertraulich|sag es niemandem)\b/i },
  { code: 'code', weight: 3, re: /\b((send|give|share|tell) (me|us) (the |your )?(code|otp|verification code|password|pin)|(envoie|envoyez|donne[sz]?|communique[sz]?)[- ]?(moi|nous) (le |votre |ton )?(code|mot de passe)|code (re[çc]u|de v[ée]rification) par sms|c[óo]digo de verificaci[óo]n|c[óo]digo (sms|de verifica[çc][ãa]o)|best[äa]tigungscode|tan[- ]?nummer)\b/i },
  { code: 'prize', weight: 2, re: /\b(you (have )?won|winner|lottery|jackpot|inheritance|beneficiary of|vous avez gagn[ée]|gagnant|loterie|h[ée]ritage|b[ée]n[ée]ficiaire d|ha ganado|loter[íi]a|herencia|voc[êe] ganhou|heran[çc]a|sie haben gewonnen|gewinner|erbschaft)\b/i },
  { code: 'fee', weight: 2, re: /\b(processing fee|customs fee|delivery fee|small fee|frais (de (douane|livraison|dossier|traitement))|droits de douane|tasa de (aduana|env[íi]o)|taxa (alfandeg[áa]ria|de entrega)|zollgeb[üu]hr|versandgeb[üu]hr)\b/i },
  { code: 'parcel', weight: 1, re: /\b(your (parcel|package)|delivery (failed|attempt)|votre colis|livraison (a )?[ée]chou[ée]|su paquete|seu pacote|ihr paket|zustellung)\b/i },
  { code: 'authority', weight: 1, re: /\b(irs|cra|arc|hmrc|police|gendarmerie|interpol|fbi|impots|imp[ôo]ts|ameli|caf|antai|hacienda|receita federal|finanzamt|bundespolizei|agence du revenu)\b/i },
  { code: 'techSupport', weight: 2, re: /\b(your (computer|pc|device) (is|has been) (infected|hacked|blocked)|call (microsoft|apple) support|votre (ordinateur|pc|appareil) (est|a [ée]t[ée]) (infect[ée]|pirat[ée]|bloqu[ée])|appelez le support|su (ordenador|equipo) est[áa] infectado|seu computador est[áa] infectado|ihr (computer|pc) (ist|wurde) infiziert)\b/i },
  { code: 'sextortion', weight: 3, re: /\b(i (have )?recorded you|webcam|intimate (video|photos)|j'ai (enregistr[ée]|film[ée]) (ta|votre)|vid[ée]o intime|te he grabado|gravei voc[êe]|ich habe (dich|sie) aufgenommen)\b/i },
  { code: 'remoteTool', weight: 2, re: /\b(anydesk|teamviewer|ultraviewer|quick ?support|rustdesk|supremo)\b/i },
  { code: 'romance', weight: 1, re: /\b(my love|my dear|mon amour|ma ch[ée]rie|mi amor|meu amor|mein schatz)\b[\s\S]{0,200}\b(money|argent|dinero|dinheiro|geld|transfer|virement|transferencia|transfer[êe]ncia|[üu]berweisung)\b/i },
  { code: 'investment', weight: 2, re: /\b(guaranteed (returns?|profit)|double your (money|investment)|rendement garanti|doubler (votre|ton) (argent|investissement)|rentabilidad garantizada|retorno garantido|garantierte rendite)\b/i },
];


/** Scam signs in a text. */
function checkText(text) {
  const t = text.slice(0, 200_000);
  const findings = [];
  let score = 0;
  for (const f of FAMILIES) {
    const m = t.match(f.re);
    if (m) { score += f.weight; findings.push({ level: 'info', code: f.code, detail: m[0].slice(0, 60) }); }
  }
  // Signs that only mean something together: urgency/authority alone is everyday mail.
  const families = findings.length;
  const level = score >= 5 && families >= 2 ? 'danger' : score >= 3 && families >= 2 ? 'warn' : score >= 3 ? 'info' : 'ok';
  for (const f of findings) f.level = level === 'ok' ? 'info' : level;
  return { level, score, findings: level === 'ok' ? [] : findings };
}

/* ---------------------------------- files ---------------------------------- */
const ext = (name) => (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || "";
const OFFICE_ZIP = ["docx", "docm", "dotx", "dotm", "xlsx", "xlsm", "xltx", "xltm", "xlsb", "pptx", "pptm", "potx", "potm", "ppsx", "ppsm", "odt", "ods", "odp"];
const MACRO_EXT = ["docm", "dotm", "xlsm", "xltm", "xlsb", "xlam", "pptm", "potm", "ppsm", "ppam"];
const PROGRAM_EXT = ["exe", "scr", "com", "msi", "msix", "appx", "pif", "cpl", "jar"];
const SCRIPT_EXT = ["bat", "cmd", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "reg", "lnk", "url", "iso", "img", "vhd", "vhdx"];
const RUNNABLE_EXT = PROGRAM_EXT.concat(SCRIPT_EXT, ["dll"]);
const DOC_EXT = OFFICE_ZIP.concat(["doc", "xls", "ppt", "pdf", "rtf", "txt", "jpg", "jpeg", "png", "gif", "mp3", "mp4", "zip", "csv"]);

function sniff(b) {
  const s = (i, str) => [...str].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (s(0, "MZ")) return "exe";
  if (b[0] === 0x7f && s(1, "ELF")) return "elf";
  if (s(0, "#!")) return "script";
  if (s(0, "PK\x03\x04") || s(0, "PK\x05\x06")) return "zip";
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return "ole";
  if (s(0, "%PDF") || b.subarray(0, 1024).toString("latin1").includes("%PDF-")) return "pdf";
  if (s(0, "{\\rt")) return "rtf";
  if (s(0, "\x89PNG") || s(0, "GIF8") || (b[0] === 0xff && b[1] === 0xd8)) return "image";
  return "other";
}

// The zip's own table of contents (end of the file), entries read only when small.
function zipEntries(buf) {
  const min = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
  const out = [];
  let p = cdOff;
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    out.push({ name: buf.toString("utf8", p + 46, p + 46 + nl), method, csize, usize, lho });
    p += 46 + nl + xl + cl;
  }
  return out;
}
function zipRead(buf, e) {
  try {
    if (e.usize > 8 * 1024 * 1024 || buf.readUInt32LE(e.lho) !== 0x04034b50) return "";
    const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
    const data = buf.subarray(start, start + e.csize);
    return (e.method === 8 ? wrap(inflateRaw(data, 8 * 1024 * 1024)) : data).toString("utf8");
  } catch (_) { return ""; }
}
/** One entry of a zip as bytes, or null (encrypted, damaged, larger than max). */
function zipBytes(buf, e, max) {
  try {
    if (e.usize > max || e.csize > max || buf.readUInt32LE(e.lho) !== 0x04034b50 || (buf.readUInt16LE(e.lho + 6) & 1)) return null;
    const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
    const data = buf.subarray(start, start + e.csize);
    if (e.method !== 0 && e.method !== 8) return null;
    return wrap(e.method === 8 ? inflateRaw(data, max) : data);
  } catch (_) { return null; }
}
function scanZip(buf, name, out) {
  const files = zipEntries(buf);
  if (!files) { out.push({ level: "warn", code: "broken" }); return; }
  if (files.length > 20000) out.push({ level: "danger", code: "zipbomb", detail: String(files.length) });
  let total = 0;
  for (const f of files) {
    total += f.usize;
    const p = f.name.replace(/\\/g, "/"), low = p.toLowerCase();
    if (p.startsWith("/") || p.split("/").includes("..")) out.push({ level: "danger", code: "traversal", detail: p });
    if (/vbaproject\.bin$|vbadata\.xml$/.test(low)) out.push({ level: "warn", code: "macro", detail: p });
    else if (/(^|\/)(embeddings|activex)\//.test(low) || /oleobject\d*\.bin$/.test(low)) out.push({ level: "warn", code: "ole", detail: p });
    else if (RUNNABLE_EXT.includes(ext(low))) out.push({ level: OFFICE_ZIP.includes(ext(name)) ? "danger" : "warn", code: "program", detail: p });
    if (/\.rels$/.test(low)) {
      const xml = zipRead(buf, f);
      for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
        const r = m[0];
        if (!/TargetMode\s*=\s*"External"/i.test(r)) continue;
        const target = (r.match(/Target\s*=\s*"([^"]*)"/i) || [])[1] || "", type = (r.match(/Type\s*=\s*"([^"]*)"/i) || [])[1] || "";
        if (/^(mhtml|ms-msdt|ms-|search-ms|file:|\\\\)/i.test(target) || /oleObject|attachedTemplate|frame/i.test(type)) out.push({ level: "danger", code: "remote", detail: target.slice(0, 120) });
      }
    }
    if (/^(word\/(document|header\d*|footer\d*)\.xml|xl\/externallinks\/.*\.xml)$/.test(low)) {
      const xml = zipRead(buf, f);
      if (/\bDDE(AUTO)?\b/.test(xml) && /instrText|fldSimple|ddeLink/i.test(xml)) out.push({ level: "danger", code: "dde" });
    }
  }
  const ratio = buf.length ? total / buf.length : 0;
  if (total > 600 * 1048576 || (ratio > 200 && total > 50 * 1048576)) out.push({ level: "danger", code: "zipbomb", detail: Math.round(total / 1048576) + " MB" });
  if (MACRO_EXT.includes(ext(name)) && !out.some((f) => f.code === "macro")) out.push({ level: "info", code: "macroType" });
}
function scanPdf(text, out) {
  const n = (re) => (text.match(re) || []).length;
  if (n(/\/JavaScript\b|\/JS\b/g)) out.push({ level: "warn", code: "pdfJs" });
  if (n(/\/Launch\b/g)) out.push({ level: "danger", code: "pdfLaunch" });
  if (n(/\/EmbeddedFiles?\b/g)) out.push({ level: "warn", code: "pdfEmbedded" });
  if (n(/\/OpenAction\b|\/AA\b/g) && n(/\/JavaScript\b|\/JS\b|\/Launch\b|\/URI\b|\/SubmitForm\b/g)) out.push({ level: "warn", code: "pdfAuto" });
}
function scanOle(text, name, out) {
  const u16 = (s) => [...s].map((c) => c + "\0").join("");
  if (text.includes(u16("_VBA_PROJECT")) || text.includes(u16("VBA")) || text.includes(u16("Macros"))) out.push({ level: "warn", code: "macro" });
  if (text.includes(u16("ObjectPool")) || text.includes(u16("\x01Ole10Native"))) out.push({ level: "warn", code: "ole" });
}

/* ------------------------------ Windows shortcuts ------------------------------ */
// Windows itself writes "invoice.pdf.lnk" in its Recent folder each time a document is opened, so the name proves
// nothing. What counts is where the shortcut leads. Format: Microsoft's open specification [MS-SHLLINK].
// The word alone only counts as the whole name: "cmd", but not "Explorer guide.docx".
const LAUNCHER = /(?:^|[\\/"\s])(?:powershell(?:_ise)?|pwsh|cmd|mshta|wscript|cscript|rundll32|regsvr32|msiexec|conhost|bash|wsl|curl|certutil|bitsadmin|forfiles|msbuild|installutil|regasm|wmic|ftp|hh|scriptrunner|pcalua|explorer)\.exe(?=$|["\s])|(?:^|[\\/])"?(?:powershell(?:_ise)?|pwsh|cmd|mshta|wscript|cscript|rundll32|regsvr32|msiexec|conhost|bash|wsl|curl|certutil|bitsadmin|forfiles|msbuild|installutil|regasm|wmic|ftp|hh|scriptrunner|pcalua|explorer)"?$/i;
/** { targets: every place the file names as its target, args } or null when it is not a real shortcut. */
function parseLnk(b) {
  try {
    if (b.length < 76 || b.readUInt32LE(0) !== 0x4c || b.readUInt32LE(4) !== 0x00021401 || b.readUInt32LE(16) !== 0x46000000) return null;
    const flags = b.readUInt32LE(20), has = (n) => !!(flags & n), targets = [], add = (s) => { s = String(s || "").split("\0")[0].trim().replace(/[. ]+$/, ""); if (s && !targets.includes(s)) targets.push(s); };
    const z = (o, wide, end) => { let e = o; end = Math.min(end, b.length); if (wide) while (e + 1 < end && (b[e] || b[e + 1])) e += 2; else while (e < end && b[e]) e++; return b.toString(wide ? "utf16le" : "latin1", o, e); };
    let p = 76, args = "";
    if (has(1)) { // the list of folders and the file, as Explorer walks through them: the last one is the target
      const end = p + 2 + b.readUInt16LE(p); let i = p + 2, last = 0, size = 0;
      while (i + 2 <= end) { const n = b.readUInt16LE(i); if (n < 3 || i + n > end) break; last = i; size = n; i += n; }
      if (last && (b[last + 2] & 0x70) === 0x30 && size > 16) {
        add(z(last + 14, !!(b[last + 2] & 4), last + size));
        for (let k = last + 14; k + 8 < last + size; k++) if (b.readUInt32LE(k) === 0xbeef0004) { const v = b.readUInt16LE(k - 2), at = k - 4 + (v >= 9 ? 46 : v >= 8 ? 42 : v >= 7 ? 38 : 20); add(z(at, true, last + size)); break; } // its long name
      } else if (last) { const raw = b.toString("latin1", last, last + size).replace(/([\x20-\x7e])\0/g, "$1"), web = (b[last + 2] & 0x70) === 0x60 && /https?:\/\/[^\s"<>\x00-\x1f\x7f-\xff]+/i.exec(raw); let at = ""; if (web) try { at = decodeURIComponent(new URL(web[0]).pathname); } catch (_) {} // a document online: what is asked for there, not the site's ".com"
        if (at.length > 1) add(at); const m = !at && raw.match(/[\w :\\.()-]{1,200}\.(?:exe|com|scr|bat|cmd|ps1|vbs|js|hta|dll|msi|pif|cpl)\b/i); if (m) add(m[0]); }
      p = end;
    }
    if (has(2)) {
      const n = b.readUInt32LE(p), head = b.readUInt32LE(p + 4), f = b.readUInt32LE(p + 8), end = p + n, o = (k) => p + b.readUInt32LE(p + k);
      if (n < 28 || end > b.length) return null;
      const tail = z(o(24), false, end);
      if (f & 1) { add(z(o(16), false, end) + tail); if (head >= 36) add(z(o(28), true, end) + z(o(32), true, end)); }
      if (f & 2) { const c = o(20), net = z(c + b.readUInt32LE(c + 8), false, end); add(net + (tail && !net.endsWith("\\") ? "\\" : "") + tail); }
      p = end;
    }
    const wide = has(128);
    for (const bit of [4, 8, 16, 32, 64]) if (has(bit)) { const n = b.readUInt16LE(p), end = p + 2 + n * (wide ? 2 : 1); if (end > b.length) return null; const s = b.toString(wide ? "utf16le" : "latin1", p + 2, end); if (bit === 8) add(s); if (bit === 32) args = s.trim(); p = end; }
    while (p + 8 <= b.length) { const n = b.readUInt32LE(p); if (n < 8 || p + n > b.length) break; if (b.readUInt32LE(p + 4) === 0xa0000001 && n >= 788) { add(z(p + 8, false, p + 268)); add(z(p + 268, true, p + 788)); } p += n; } // a target written with %variables%
    return { targets, args };
  } catch (_) { return null; }
}
/** What to say about a shortcut. fake: its name ends like a document (or anything else that is not a program). */
function scanLnk(b, name, fake, out) {
  const l = parseLnk(b);
  if (!l) { out.push(fake ? { level: "danger", code: "doubleExt", detail: name } : { level: "warn", code: "shortcut" }); return; }
  const program = l.targets.find((x) => LAUNCHER.test(x)) || l.targets.find((x) => RUNNABLE_EXT.includes(ext(x)));
  const count = !program && l.targets.length && /^\d{1,3}$/.test(l.args); // Word adds a bare number to the shortcuts of its recovery folders: no command fits in it
  if (fake) { if (program || (l.args && !count)) out.push({ level: "danger", code: "fakeShortcut", detail: ((program || l.targets[0] || "?").split(/[\\/]/).pop() + " " + l.args.replace(/\s+/g, " ")).trim().slice(0, 90) }); return; } // leads to a document or a folder: normal
  const usual = program && !LAUNCHER.test(program) && !SCRIPT_EXT.includes(ext(program)) && l.targets.some((x) => /^(?:[a-z]:\\program files(?: \(x86\))?|[a-z]:\\users\\[^\\]+\\appdata\\local\\programs|%programfiles(?:\(x86\))?%)\\/i.test(x));
  if ((program && !usual) || l.args && !usual || !l.targets.length) out.push({ level: "warn", code: "shortcut" });
}

/* ------------------------------ icon holders ------------------------------ */
// Windows and installers keep a program's icons inside a tiny program, and Windows copies it under a picture's name
// (AppData\Local\PlaceholderTileLogoFolder). InstallShield's holder is one instruction long: it returns 0. Neither the
// folder nor the name counts: every byte that can run must be exactly that program, and the rest only icons.
const HOLDER = "1bf45ed42d92a871c3873c8374749ae27f1cedc8faca675d7e2f932517c5e254", HOLDER_ASKS = "cc9cc992dbf799ec2f735b4c8cd7b9c138d8e8ded2fc67e1fab45d3aa9a116b3"; // SHA-256 of its three sections, and of its manifest
/** SHA-256, here and now: the page and Android have no other way to get it without waiting. For small pieces only. */
function sha256(b) {
  const K = [], H = [], rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let n = 2; K.length < 64; n++) { let p = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { p = false; break; } if (p) { if (H.length < 8) H.push((Math.sqrt(n) % 1 * 4294967296) | 0); K.push((Math.cbrt(n) % 1 * 4294967296) | 0); } }
  const len = b.length, m = new Uint8Array(((len + 72) >> 6) << 6), v = new DataView(m.buffer), w = new Int32Array(64);
  m.set(b); m[len] = 128; v.setUint32(m.length - 8, Math.floor(len / 536870912)); v.setUint32(m.length - 4, (len << 3) >>> 0);
  for (let p = 0; p < m.length; p += 64) {
    for (let i = 0; i < 64; i++) w[i] = i < 16 ? v.getInt32(p + i * 4) : (w[i - 16] + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
    let [a, c, d, e, f, g, h, j] = H;
    for (let i = 0; i < 64; i++) {
      const x = (j + (rot(f, 6) ^ rot(f, 11) ^ rot(f, 25)) + ((f & g) ^ (~f & h)) + K[i] + w[i]) | 0, y = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
      j = h; h = g; g = f; f = (e + x) | 0; e = d; d = c; c = a; a = (x + y) | 0;
    }
    [a, c, d, e, f, g, h, j].forEach((x, i) => { H[i] = (H[i] + x) | 0; });
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}
function iconHolder(b, code = HOLDER, asks = HOLDER_ASKS) {
  try {
    if (b.length < 40960 || b.length > 8 * 1048576 || b.readUInt16LE(0) !== 0x5a4d) return false;
    const pe = b.readUInt32LE(60), o = pe + 24, u = (x) => b.readUInt32LE(x);
    if (pe > 1024 || u(pe) !== 0x4550 || b.readUInt16LE(pe + 4) !== 0x14c || b.readUInt16LE(pe + 6) !== 4 || b.readUInt16LE(pe + 20) !== 224 || b.readUInt16LE(pe + 22) & 0x2000) return false;
    if (b.readUInt16LE(o) !== 0x10b || u(o + 16) !== 0x1005 || u(o + 28) !== 0x400000 || u(o + 32) !== 4096 || u(o + 36) !== 4096 || u(o + 92) !== 16) return false;
    for (let i = 0; i < 16; i++) { const at = u(o + 96 + i * 8); if (![2, 4].includes(i) && at !== ({ 1: 0x5434, 12: 0x5000 }[i] || 0)) return false; } // no start-up callback, no .NET, nothing else loaded
    const sec = [0, 1, 2, 3].map((i) => { const s = o + 224 + i * 40; return [u(s + 12), u(s + 16), u(s + 20), u(s + 36)]; }), rs = sec[3];
    if (sec.slice(0, 3).some((s, i) => s.join() !== [[4096, 16384, 4096, 0x60000020], [20480, 4096, 20480, 0x40000040], [24576, 12288, 24576, 0xc0000040]][i].join())) return false;
    if (rs[0] !== 36864 || rs[2] !== 36864 || rs[3] !== 0x40000040 || u(o + 112) !== 36864) return false;
    const end = rs[2] + rs[1], cert = u(o + 128), clen = u(o + 132);
    if (end > b.length || (clen ? cert !== end || cert + clen !== b.length || clen > 65536 : end !== b.length)) return false; // nothing added at the end but a signature
    if (sha256(b.subarray(4096, 36864)) !== code) return false;
    let icons = 0, left = 2000;
    const walk = (at, depth, type) => {
      const n = b.readUInt16LE(rs[2] + at + 12) + b.readUInt16LE(rs[2] + at + 14);
      for (let i = 0; i < n; i++) {
        if (left-- <= 0) return false;
        const e = rs[2] + at + 16 + i * 8, id = u(e), to = u(e + 4), t = depth ? type : id;
        if (to & 0x80000000) { if (depth > 1 || !walk(to & 0x7fffffff, depth + 1, t)) return false; continue; }
        const from = u(rs[2] + to), size = u(rs[2] + to + 4), d = b.subarray(from, from + size); // same place in the file and in memory
        if (from < rs[0] || from + size > end || d.length !== size) return false;
        if (t === 3) { if (d.readUInt32BE(0) !== 0x89504e47 && d.readUInt32LE(0) !== 40) return false; icons++; }
        else if (t === 24) { const s = d.toString("latin1"), a = s.indexOf("<assembly"), z = s.lastIndexOf("</assembly>"); if (a < 0 || z < a || size > 4096 || s.replace(/^\xef\xbb\xbf/, "").slice(0, 2) === "MZ" || sha256(d.subarray(a, z + 11)) !== asks) return false; }
        else if (t !== 14 && t !== 16) return false;
      }
      return true;
    };
    return walk(0, 0, 0) && icons > 0;
  } catch (_) { return false; }
}

/** Looks inside a downloaded file. Never runs anything. A normal installer (.exe/.msi) is NOT
 *  flagged by itself — Microsoft Defender's scan and the source site decide for those. */
function scanFile(name, bytes) {
  const buf = wrap(bytes);
  const kind = sniff(buf), e = ext(name), out = [];
  // "facture.pdf.exe", right-to-left override ("cod.exe" shown as "exe.doc"), a document that is a program.
  if (/\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|txt|mp3|mp4|zip|rar)\.(exe|scr|com|bat|cmd|js|jse|vbs|vbe|hta|pif|cpl|msi|ps1)$/i.test(name)) out.push({ level: "danger", code: "doubleExt", detail: name });
  if (/[\u202A-\u202E\u2066-\u2069]/.test(name)) out.push({ level: "danger", code: "rtlo", detail: name });
  if (["exe", "elf"].includes(kind) && !RUNNABLE_EXT.includes(e) && e !== "dll" && e !== "sys" && !iconHolder(buf)) out.push({ level: "danger", code: "disguised", detail: kind });
  if (OFFICE_ZIP.includes(e) && kind !== "zip" && kind !== "ole") out.push({ level: kind === "other" ? "warn" : "danger", code: "mismatch", detail: kind });
  if (["js", "jse", "vbs", "vbe", "wsf", "hta"].includes(e)) out.push({ level: "warn", code: "script", detail: name });
  if (["iso", "img", "vhd", "vhdx"].includes(e)) out.push({ level: "info", code: "diskImage" });
  if (e === "lnk") scanLnk(buf, name, DOC_EXT.includes(ext(name.slice(0, -4))) || /\.rar\.lnk$/i.test(name), out);
  if (kind === "zip") scanZip(buf, name, out);
  else if (kind === "ole") scanOle(buf.subarray(0, Math.min(buf.length, 4 * 1048576)).toString("latin1"), name, out);
  else if (kind === "pdf") scanPdf(buf.toString("latin1"), out);
  else if (kind === "rtf" && /\\objdata|\\objupdate|\\objautlink/i.test(buf.toString("latin1"))) out.push({ level: "danger", code: "rtfObject" });
  else if (["html", "htm", "svg", "shtml", "xhtml"].includes(e)) {
    const t = buf.subarray(0, 4 * 1048576).toString("utf8");
    if (/<form\b[^>]*action=["']?https?:/i.test(t) && /type=["']?password/i.test(t)) out.push({ level: "danger", code: "htmlPhish" });
    else if (e === "svg" && /<script\b|\son[a-z]+\s*=/i.test(t)) out.push({ level: "warn", code: "svgScript" });
  }
  const seen = new Set();
  const findings = out.filter((f) => { const k = f.code + "|" + (f.detail || ""); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 30);
  return { level: worst(findings), findings, kind, ext: e, program: PROGRAM_EXT.includes(e) || kind === "exe" };
}

/** The Mark-of-the-Web Windows browsers write next to a download: where it came from. */
function parseMotw(text) {
  const g = (k) => ((String(text || "").match(new RegExp("^" + k + "=(.*)$", "mi")) || [])[1] || "").trim();
  return { zone: Number(g("ZoneId")) || null, host: g("HostUrl"), referrer: g("ReferrerUrl") };
}

/* -------------------------------- paste trap -------------------------------- */
// "ClickFix" and fake CAPTCHA pages put a command in your clipboard and ask you to paste it into Windows' Run box
// or the Mac Terminal. A command that hides itself is removed; one that only downloads and runs (many real
// installers do) gets a warning and stays.
function pasteTrap(text) {
  const x = String(text || "").trim(); if (x.length < 12 || x.length > 20000) return null;
  const shell = /^\s*(?:[>$#]\s*)?(?:cmd(?:\.exe)?\s+\/|"?(?:(?:[a-z]:|%\w+%)?\\[^"\n]{0,100}\\)?(?:powershell|pwsh|mshta|rundll32|regsvr32|msiexec|wscript|cscript)(?:\.exe)?"?\s|conhost\s|osascript\s|(?:ba|z)?sh\s+-c|curl\s|wget\s|echo\s[^\n]{0,4000}\|\s*base64|iex\b|irm\s|iwr\s|\$\w+\s*=[^\n]*(?:irm|iwr|webclient))/i.test(x);
  if (!shell) return null;
  const net = /https?:|\\\\[\w.-]+(?:@ssl)?\\|\bftp:|\b\d{1,3}(?:\.\d{1,3}){3}\b/i.test(x), run = /\biex\b|invoke-expression|\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\bstart(?:-process)?\b|&&|;/i.test(x);
  const hide = /-w(?:in(?:dowstyle)?)?\s+(?:hidden|h|1)\b|\s-e(?:nc|c|ncodedcommand)?\s+[A-Za-z0-9+/=]{30,}|frombase64string|base64\s+(?:-d|-D|--decode)|\bmshta(?:\.exe)?"?\s+["']?(?:https?:|vbscript:|javascript:)|osascript[^\n]*(?:password|do shell script)|(?:captcha|not a robot|robot|verification|cloudflare)[^\n]{0,60}(?:id|hash|:|#|✅)/i.test(x);
  return hide ? { level: "danger" } : net && run ? { level: "warn" } : null;
}

/* ------------------------------- crypto clipper ------------------------------ */
// Wallet addresses: clipboard-hijacking malware swaps the address you copied for the thief's.
const WALLET = [["btc", /^(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/], ["eth", /^0x[a-fA-F0-9]{40}$/], ["trx", /^T[a-km-zA-HJ-NP-Z1-9]{33}$/],
  ["xmr", /^[48][0-9AB][1-9A-HJ-NP-Za-km-z]{93}$/], ["ltc", /^(ltc1[a-z0-9]{25,62}|[LM][a-km-zA-HJ-NP-Z1-9]{26,33})$/], ["sol", /^[1-9A-HJ-NP-Za-km-z]{43,44}$/]];
function walletKind(text) { const t = String(text || "").trim(); if (t.length > 120) return null; for (const [k, re] of WALLET) if (re.test(t)) return k; return null; }


return { checkLink, linksIn, checkText, siteOf, isKnownSite, scanFile, parseLnk, iconHolder, parseMotw, walletKind, pasteTrap, worst, ext, sniff, sha256, zipEntries, zipBytes, RUNNABLE_EXT, PROGRAM_EXT, SCRIPT_EXT, jsInflate, wrap };
});
