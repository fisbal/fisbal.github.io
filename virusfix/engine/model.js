"use strict";
// ============================================================================================
// VirusFix engine, part 3: how a Windows program is built.
//
// Thousands of small measurements of a program (its sections, what it imports, its bytes, its strings) are
// weighed by decision trees that learned from measurements of real viruses and real clean programs. It can
// recognize a virus nobody has listed yet. It gives a number from 0 (clean) to 1 (built like a virus).
//
// The measurements follow EMBER2024 "thrember" (Joyce et al., 2025, github.com/FutureComputing4AI/EMBER2024,
// Apache-2.0), rewritten here without its signature and parser-warning parts. tests/model.test.js checks
// that this file and the original give the same numbers. Nothing here runs a file or goes on the network.
// ============================================================================================
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.VFModel = make();
})(typeof self !== "undefined" ? self : this, function () {

const DIM = 2472;

/* MurmurHash3 (32 bits, seed 0) of UTF-8 text: how names become positions in the list of measurements. */
const enc = new TextEncoder();
function murmur(s) {
  const k = enc.encode(s), n = k.length & ~3, M = Math.imul; let h = 0, i = 0, x;
  for (; i < n; i += 4) { x = k[i] | (k[i + 1] << 8) | (k[i + 2] << 16) | (k[i + 3] << 24); x = M(x, 0xcc9e2d51); x = (x << 15) | (x >>> 17); h ^= M(x, 0x1b873593); h = (h << 13) | (h >>> 19); h = (M(h, 5) + 0xe6546b64) | 0; }
  x = 0; const r = k.length & 3;
  if (r > 2) x ^= k[n + 2] << 16; if (r > 1) x ^= k[n + 1] << 8;
  if (r) { x ^= k[n]; x = M(x, 0xcc9e2d51); x = (x << 15) | (x >>> 17); h ^= M(x, 0x1b873593); }
  h ^= k.length; h ^= h >>> 16; h = M(h, 0x85ebca6b); h ^= h >>> 13; h = M(h, 0xc2b2ae35); return (h ^ (h >>> 16)) | 0;
}
function hashed(pairs, n, signed) { // pairs: [text, number]
  const out = new Float64Array(n);
  for (const [s, v] of pairs) { if (!v) continue; const h = murmur(s), i = h === -2147483648 ? (2147483647 - (n - 1)) % n : Math.abs(h) % n; out[i] += signed && h < 0 ? -v : v; }
  return out;
}
const ones = (list) => list.map((s) => [s, 1]);

const entropyOf = (n, total) => { let h = 0; for (const c of n) if (c) { const p = c / total; h -= p * Math.log2(p); } return h; };
const count = (b, a, z) => { const n = new Uint32Array(256); for (let i = a; i < z; i++) n[b[i]]++; return n; };

/* ------------------------------ strings ------------------------------ */
const X = (s) => ({ s, ci: false }), I = (s) => ({ s: s.toLowerCase(), ci: true });
const V4 = "(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)", MAC = /\b(?:[0-9A-Fa-f]{2}[:-]){5}(?:[0-9A-Fa-f]{2})\b/g;
const WORDS = {
  url: /\b(?:http|https|ftp):\/\/[a-zA-Z0-9-._~:?#[\]@!$&'()*+,;=]+/g, ipv4_addr: new RegExp(`\\b(?:${V4}\\.){3}${V4}\\b`, "g"),
  ipv6_addr: /\b(?:[A-Fa-f0-9]{1,4}:){7}[A-Fa-f0-9]{1,4}\b|\b(?:[A-Fa-f0-9]{1,4}:){1,7}:\b|\b:[A-Fa-f0-9]{1,4}(?::[A-Fa-f0-9]{1,4}){1,6}\b/g,
  mac_addr: MAC, email_addr: MAC, btc_wallet: /[13][a-km-zA-HJ-NP-Z1-9]{25,34}/g,
  file_path: /\bC:\//g, dos_msg: X("!This program "), registry_key: /\b(?:KHEY_|KHLM|HKCU)/g,
  "/URI": X("/URI"), "/FlateDecode": X("/FlateDecode"), "/EmbeddedFile": X("/EmbeddedFile"), ".click(": /[^\n]click/gi, onlick: I("onclick"),
  "Invoke-Expression": X("Invoke-Expression"), "Invoke-Command": X("Invoke-Command"), "Start-process": X("Start-process"),
  get: I("GET /"), post: I("POST /"), http: I("HTTP/"), ftp: I("ftp:"), useragent: I("User-Agent"), crypt: X("crypt"),
  base64string: /ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz012345678(?:9+)\//g, // the original reads the plus as "one or more 9", and the models learned it that way
};
for (const w of ["/dev/", "/proc/", "/bin/", "/usr/", "/tmp/"]) WORDS[w] = X(w);
for (const w of "html javascript <script powershell http:// https:// cookie internet download connect base64 encode decode cache certificate clipboard command create debug delete desktop directory disk environment enum exit file hostname install hidden keyboard memory module mutex password privilege process remote resource security service shell snapshot system thread token wallet window".split(" ")) WORDS[w] = I(w);
const NAMES = Object.keys(WORDS).sort(), ORDER = NAMES.map((n) => WORDS[n]);
// How many strings (one per line of t) hold each word. Each line counts once.
function lines(t, low, w) {
  let n = 0;
  if (w instanceof RegExp) { w.lastIndex = 0; while (w.exec(t)) { n++; const e = t.indexOf("\n", w.lastIndex); if (e < 0) break; w.lastIndex = e + 1; } return n; }
  const src = w.ci ? low : t; let i = src.indexOf(w.s);
  while (i >= 0) { n++; const e = src.indexOf("\n", i); if (e < 0) break; i = src.indexOf(w.s, e); }
  return n;
}
function strings(b, out) {
  const parts = [], dist = new Uint32Array(96); let num = 0, chars = 0, at = -1;
  const text = typeof Buffer !== "undefined" && Buffer.isBuffer(b) ? (a, z) => b.latin1Slice(a, z) : (a, z) => { let s = ""; for (let i = a; i < z; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, Math.min(z, i + 8192))); return s; };
  for (let i = 0; i <= b.length; i++) {
    const c = i < b.length ? b[i] : 0;
    if (c >= 0x20 && c <= 0x7f) { if (at < 0) at = i; continue; }
    if (at >= 0 && i - at >= 5) { num++; chars += i - at; for (let k = at; k < i; k++) dist[b[k] - 32]++; parts.push(text(at, i)); }
    at = -1;
  }
  const t = parts.join("\n"), low = t.toLowerCase();
  out.push(num, num ? chars / num : 0, chars); for (const d of dist) out.push(d / (chars || 1)); out.push(num ? entropyOf(dist, chars) : 0);
  for (const w of ORDER) out.push(num ? lines(t, low, w) : 0);
}

/* ------------------------------ the program's own tables ------------------------------ */
const MACHINES = [0, 0x14c, 0x162, 0x166, 0x168, 0x169, 0x184, 0x1a2, 0x1a3, 0x1a4, 0x1a6, 0x1a8, 0x1c0, 0x1c2, 0x1c4, 0x1d3, 0x1f0, 0x1f1, 0x200, 0x266, 0x284, 0x284, 0x366, 0x466, 0x520, 0xcef, 0xebc, 0x5032, 0x5064, 0x5128, 0x6232, 0x6264, 0x8664, 0x9041, 0xaa64, 0xc0ee];
const SUBSYSTEMS = [0, 1, 2, 3, 5, 7, 8, 9, 10, 11, 12, 13, 14, 16];
const PROPS = [[0x1, "TYPE_DSECT"], [0x2, "TYPE_NOLOAD"], [0x4, "TYPE_GROUP"], [0x8, "TYPE_NO_PAD"], [0x10, "TYPE_COPY"], [0x20, "CNT_CODE"], [0x40, "CNT_INITIALIZED_DATA"], [0x80, "CNT_UNINITIALIZED_DATA"], [0x100, "LNK_OTHER"], [0x200, "LNK_INFO"], [0x400, "LNK_OVER"], [0x800, "LNK_REMOVE"], [0x1000, "LNK_COMDAT"], [0x4000, "MEM_PROTECTED"], [0x4000, "NO_DEFER_SPEC_EXC"], [0x8000, "GPREL"], [0x8000, "MEM_FARDATA"], [0x10000, "MEM_SYSHEAP"], [0x20000, "MEM_PURGEABLE"], [0x20000, "MEM_16BIT"], [0x40000, "MEM_LOCKED"], [0x80000, "MEM_PRELOAD"], [0x100000, "ALIGN_1BYTES"], [0x200000, "ALIGN_2BYTES"], [0x300000, "ALIGN_4BYTES"], [0x400000, "ALIGN_8BYTES"], [0x500000, "ALIGN_16BYTES"], [0x600000, "ALIGN_32BYTES"], [0x700000, "ALIGN_64BYTES"], [0x800000, "ALIGN_128BYTES"], [0x900000, "ALIGN_256BYTES"], [0xa00000, "ALIGN_512BYTES"], [0xb00000, "ALIGN_1024BYTES"], [0xc00000, "ALIGN_2048BYTES"], [0xd00000, "ALIGN_4096BYTES"], [0xe00000, "ALIGN_8192BYTES"], [0xf00000, "ALIGN_MASK"], [0x1000000, "LNK_NRELOC_OVFL"], [0x2000000, "MEM_DISCARDABLE"], [0x4000000, "MEM_NOT_CACHED"], [0x8000000, "MEM_NOT_PAGED"], [0x10000000, "MEM_SHARED"], [0x20000000, "MEM_EXECUTE"], [0x40000000, "MEM_READ"], [0x80000000, "MEM_WRITE"]];
// Functions that Windows libraries give by number: [libraries, "step:name ..."] (from ordlookup, MIT).
const NUMBERED = {};
for (const [libs, list] of [
  [["oleaut32.dll"], "2:SysAllocString :SysReAllocString :SysAllocStringLen :SysReAllocStringLen :SysFreeString :SysStringLen :VariantInit :VariantClear :VariantCopy :VariantCopyInd :VariantChangeType :VariantTimeToDosDateTime :DosDateTimeToVariantTime :SafeArrayCreate :SafeArrayDestroy :SafeArrayGetDim :SafeArrayGetElemsize :SafeArrayGetUBound :SafeArrayGetLBound :SafeArrayLock :SafeArrayUnlock :SafeArrayAccessData :SafeArrayUnaccessData :SafeArrayGetElement :SafeArrayPutElement :SafeArrayCopy :DispGetParam :DispGetIDsOfNames :DispInvoke :CreateDispTypeInfo :CreateStdDispatch :RegisterActiveObject :RevokeActiveObject :GetActiveObject :SafeArrayAllocDescriptor :SafeArrayAllocData :SafeArrayDestroyDescriptor :SafeArrayDestroyData :SafeArrayRedim :SafeArrayAllocDescriptorEx :SafeArrayCreateEx :SafeArrayCreateVectorEx :SafeArraySetRecordInfo :SafeArrayGetRecordInfo :VarParseNumFromStr :VarNumFromParseNum :VarI2FromUI1 :VarI2FromI4 :VarI2FromR4 :VarI2FromR8 :VarI2FromCy :VarI2FromDate :VarI2FromStr :VarI2FromDisp :VarI2FromBool :SafeArraySetIID :VarI4FromUI1 :VarI4FromI2 :VarI4FromR4 :VarI4FromR8 :VarI4FromCy :VarI4FromDate :VarI4FromStr :VarI4FromDisp :VarI4FromBool :SafeArrayGetIID :VarR4FromUI1 :VarR4FromI2 :VarR4FromI4 :VarR4FromR8 :VarR4FromCy :VarR4FromDate :VarR4FromStr :VarR4FromDisp :VarR4FromBool :SafeArrayGetVartype :VarR8FromUI1 :VarR8FromI2 :VarR8FromI4 :VarR8FromR4 :VarR8FromCy :VarR8FromDate :VarR8FromStr :VarR8FromDisp :VarR8FromBool :VarFormat :VarDateFromUI1 :VarDateFromI2 :VarDateFromI4 :VarDateFromR4 :VarDateFromR8 :VarDateFromCy :VarDateFromStr :VarDateFromDisp :VarDateFromBool :VarFormatDateTime :VarCyFromUI1 :VarCyFromI2 :VarCyFromI4 :VarCyFromR4 :VarCyFromR8 :VarCyFromDate :VarCyFromStr :VarCyFromDisp :VarCyFromBool :VarFormatNumber :VarBstrFromUI1 :VarBstrFromI2 :VarBstrFromI4 :VarBstrFromR4 :VarBstrFromR8 :VarBstrFromCy :VarBstrFromDate :VarBstrFromDisp :VarBstrFromBool :VarFormatPercent :VarBoolFromUI1 :VarBoolFromI2 :VarBoolFromI4 :VarBoolFromR4 :VarBoolFromR8 :VarBoolFromDate :VarBoolFromCy :VarBoolFromStr :VarBoolFromDisp :VarFormatCurrency :VarWeekdayName :VarMonthName :VarUI1FromI2 :VarUI1FromI4 :VarUI1FromR4 :VarUI1FromR8 :VarUI1FromCy :VarUI1FromDate :VarUI1FromStr :VarUI1FromDisp :VarUI1FromBool :VarFormatFromTokens :VarTokenizeFormatString :VarAdd :VarAnd :VarDiv :BSTR_UserFree64 :BSTR_UserMarshal64 :DispCallFunc :VariantChangeTypeEx :SafeArrayPtrOfIndex :SysStringByteLen :SysAllocStringByteLen :BSTR_UserSize64 :VarEqv :VarIdiv :VarImp :VarMod :VarMul :VarOr :VarPow :VarSub :CreateTypeLib :LoadTypeLib :LoadRegTypeLib :RegisterTypeLib :QueryPathOfRegTypeLib :LHashValOfNameSys :LHashValOfNameSysA :VarXor :VarAbs :VarFix :OaBuildVersion :ClearCustData :VarInt :VarNeg :VarNot :VarRound :VarCmp :VarDecAdd :VarDecDiv :VarDecMul :CreateTypeLib2 :VarDecSub :VarDecAbs :LoadTypeLibEx :SystemTimeToVariantTime :VariantTimeToSystemTime :UnRegisterTypeLib :VarDecFix :VarDecInt :VarDecNeg :VarDecFromUI1 :VarDecFromI2 :VarDecFromI4 :VarDecFromR4 :VarDecFromR8 :VarDecFromDate :VarDecFromCy :VarDecFromStr :VarDecFromDisp :VarDecFromBool :GetErrorInfo :SetErrorInfo :CreateErrorInfo :VarDecRound :VarDecCmp :VarI2FromI1 :VarI2FromUI2 :VarI2FromUI4 :VarI2FromDec :VarI4FromI1 :VarI4FromUI2 :VarI4FromUI4 :VarI4FromDec :VarR4FromI1 :VarR4FromUI2 :VarR4FromUI4 :VarR4FromDec :VarR8FromI1 :VarR8FromUI2 :VarR8FromUI4 :VarR8FromDec :VarDateFromI1 :VarDateFromUI2 :VarDateFromUI4 :VarDateFromDec :VarCyFromI1 :VarCyFromUI2 :VarCyFromUI4 :VarCyFromDec :VarBstrFromI1 :VarBstrFromUI2 :VarBstrFromUI4 :VarBstrFromDec :VarBoolFromI1 :VarBoolFromUI2 :VarBoolFromUI4 :VarBoolFromDec :VarUI1FromI1 :VarUI1FromUI2 :VarUI1FromUI4 :VarUI1FromDec :VarDecFromI1 :VarDecFromUI2 :VarDecFromUI4 :VarI1FromUI1 :VarI1FromI2 :VarI1FromI4 :VarI1FromR4 :VarI1FromR8 :VarI1FromDate :VarI1FromCy :VarI1FromStr :VarI1FromDisp :VarI1FromBool :VarI1FromUI2 :VarI1FromUI4 :VarI1FromDec :VarUI2FromUI1 :VarUI2FromI2 :VarUI2FromI4 :VarUI2FromR4 :VarUI2FromR8 :VarUI2FromDate :VarUI2FromCy :VarUI2FromStr :VarUI2FromDisp :VarUI2FromBool :VarUI2FromI1 :VarUI2FromUI4 :VarUI2FromDec :VarUI4FromUI1 :VarUI4FromI2 :VarUI4FromI4 :VarUI4FromR4 :VarUI4FromR8 :VarUI4FromDate :VarUI4FromCy :VarUI4FromStr :VarUI4FromDisp :VarUI4FromBool :VarUI4FromI1 :VarUI4FromUI2 :VarUI4FromDec :BSTR_UserSize :BSTR_UserMarshal :BSTR_UserUnmarshal :BSTR_UserFree :VARIANT_UserSize :VARIANT_UserMarshal :VARIANT_UserUnmarshal :VARIANT_UserFree :LPSAFEARRAY_UserSize :LPSAFEARRAY_UserMarshal :LPSAFEARRAY_UserUnmarshal :LPSAFEARRAY_UserFree :LPSAFEARRAY_Size :LPSAFEARRAY_Marshal :LPSAFEARRAY_Unmarshal :VarDecCmpR8 :VarCyAdd :BSTR_UserUnmarshal64 :DllCanUnloadNow :DllGetClassObject :VarCyMul :VarCyMulI4 :VarCySub :VarCyAbs :VarCyFix :VarCyInt :VarCyNeg :VarCyRound :VarCyCmp :VarCyCmpR8 :VarBstrCat :VarBstrCmp :VarR8Pow :VarR4CmpR8 :VarR8Round :VarCat :VarDateFromUdateEx :DllRegisterServer :DllUnregisterServer :GetRecordInfoFromGuids :GetRecordInfoFromTypeInfo :LPSAFEARRAY_UserFree64 :SetVarConversionLocaleSetting :GetVarConversionLocaleSetting :SetOaNoCache :LPSAFEARRAY_UserMarshal64 :VarCyMulI8 :VarDateFromUdate :VarUdateFromDate :GetAltMonthNames :VarI8FromUI1 :VarI8FromI2 :VarI8FromR4 :VarI8FromR8 :VarI8FromCy :VarI8FromDate :VarI8FromStr :VarI8FromDisp :VarI8FromBool :VarI8FromI1 :VarI8FromUI2 :VarI8FromUI4 :VarI8FromDec :VarI2FromI8 :VarI2FromUI8 :VarI4FromI8 :VarI4FromUI8 :LPSAFEARRAY_UserSize64 :LPSAFEARRAY_UserUnmarshal64 :OACreateTypeLib2 :SafeArrayAddRef :SafeArrayReleaseData :SafeArrayReleaseDescriptor :SysAddRefString :SysReleaseString :VARIANT_UserFree64 :VARIANT_UserMarshal64 :VarR4FromI8 :VarR4FromUI8 :VarR8FromI8 :VarR8FromUI8 :VarDateFromI8 :VarDateFromUI8 :VarCyFromI8 :VarCyFromUI8 :VarBstrFromI8 :VarBstrFromUI8 :VarBoolFromI8 :VarBoolFromUI8 :VarUI1FromI8 :VarUI1FromUI8 :VarDecFromI8 :VarDecFromUI8 :VarI1FromI8 :VarI1FromUI8 :VarUI2FromI8 :VarUI2FromUI8 :VARIANT_UserSize64 :VARIANT_UserUnmarshal64 20:OleLoadPictureEx :OleLoadPictureFileEx 9:SafeArrayCreateVector :SafeArrayCopyData :VectorFromBstr :BstrFromVector :OleIconToCursor :OleCreatePropertyFrameIndirect :OleCreatePropertyFrame :OleLoadPicture :OleCreatePictureIndirect :OleCreateFontIndirect :OleTranslateColor :OleLoadPictureFile :OleSavePictureFile :OleLoadPicturePath :VarUI4FromI8 :VarUI4FromUI8 :VarI8FromUI8 :VarUI8FromI8 :VarUI8FromUI1 :VarUI8FromI2 :VarUI8FromR4 :VarUI8FromR8 :VarUI8FromCy :VarUI8FromDate :VarUI8FromStr :VarUI8FromDisp :VarUI8FromBool :VarUI8FromI1 :VarUI8FromUI2 :VarUI8FromUI4 :VarUI8FromDec :RegisterTypeLibForUser :UnRegisterTypeLibForUser :OaEnablePerUserTLibRegistration :HWND_UserFree :HWND_UserMarshal :HWND_UserSize :HWND_UserUnmarshal :HWND_UserFree64 :HWND_UserMarshal64 :HWND_UserSize64 :HWND_UserUnmarshal64 48:OACleanup"],
  [["ws2_32.dll"], ":accept :bind :closesocket :connect :getpeername :getsockname :getsockopt :htonl :htons :ioctlsocket :inet_addr :inet_ntoa :listen :ntohl :ntohs :recv :recvfrom :select :send :sendto :setsockopt :shutdown :socket :WSApSetPostRoutine :FreeAddrInfoEx :FreeAddrInfoExW :FreeAddrInfoW :GetAddrInfoExA :GetAddrInfoExCancel :GetAddrInfoExOverlappedResult :GetAddrInfoExW :GetAddrInfoW :GetHostNameW :GetNameInfoW :InetNtopW :InetPtonW :ProcessSocketNotifications :SetAddrInfoExA :SetAddrInfoExW :WPUCompleteOverlappedRequest :WPUGetProviderPathEx :WSAAccept :WSAAddressToStringA :WSAAddressToStringW :WSAAdvertiseProvider :WSACloseEvent :WSAConnect :WSAConnectByList :WSAConnectByNameA :WSAConnectByNameW :gethostbyaddr :gethostbyname :getprotobyname :getprotobynumber :getservbyname :getservbyport :gethostname :WSACreateEvent :WSADuplicateSocketA :WSADuplicateSocketW :WSAEnumNameSpaceProvidersA :WSAEnumNameSpaceProvidersExA :WSAEnumNameSpaceProvidersExW :WSAEnumNameSpaceProvidersW :WSAEnumNetworkEvents :WSAEnumProtocolsA :WSAEnumProtocolsW :WSAEventSelect :WSAGetOverlappedResult :WSAGetQOSByName :WSAGetServiceClassInfoA :WSAGetServiceClassInfoW :WSAGetServiceClassNameByClassIdA :WSAGetServiceClassNameByClassIdW :WSAHtonl :WSAHtons :WSAInstallServiceClassA :WSAInstallServiceClassW :WSAIoctl :WSAJoinLeaf :WSALookupServiceBeginA :WSALookupServiceBeginW :WSALookupServiceEnd :WSALookupServiceNextA :WSALookupServiceNextW :WSANSPIoctl :WSANtohl :WSANtohs :WSAPoll :WSAProviderCompleteAsyncCall :WSAProviderConfigChange :WSARecv :WSARecvDisconnect :WSARecvFrom :WSARemoveServiceClass :WSAResetEvent :WSASend :WSASendDisconnect :WSASendMsg :WSASendTo :WSAAsyncSelect :WSAAsyncGetHostByAddr :WSAAsyncGetHostByName :WSAAsyncGetProtoByNumber :WSAAsyncGetProtoByName :WSAAsyncGetServByPort :WSAAsyncGetServByName :WSACancelAsyncRequest :WSASetBlockingHook :WSAUnhookBlockingHook :WSAGetLastError :WSASetLastError :WSACancelBlockingCall :WSAIsBlocking :WSAStartup :WSACleanup :WSASetEvent :WSASetServiceA :WSASetServiceW :WSASocketA :WSASocketW :WSAStringToAddressA :WSAStringToAddressW :WSAUnadvertiseProvider :WSAWaitForMultipleEvents :WSCDeinstallProvider :WSCDeinstallProvider32 :WSCDeinstallProviderEx :WSCEnableNSProvider :WSCEnableNSProvider32 :WSCEnumNameSpaceProviders32 :WSCEnumNameSpaceProvidersEx32 :WSCEnumProtocols :WSCEnumProtocols32 :WSCEnumProtocolsEx :WSCGetApplicationCategory :WSCGetApplicationCategoryEx :WSCGetProviderInfo :WSCGetProviderInfo32 :WSCGetProviderPath :WSCGetProviderPath32 :WSCInstallNameSpace :WSCInstallNameSpace32 :WSCInstallNameSpaceEx :WSCInstallNameSpaceEx2 :WSCInstallNameSpaceEx32 :WSCInstallProvider :WSCInstallProvider64_32 :WSCInstallProviderAndChains64_32 :WSCInstallProviderEx :__WSAFDIsSet :WSCSetApplicationCategory :WSCSetApplicationCategoryEx :WSCSetProviderInfo :WSCSetProviderInfo32 :WSCUnInstallNameSpace :WSCUnInstallNameSpace32 :WSCUnInstallNameSpaceEx2 :WSCUpdateProvider :WSCUpdateProvider32 :WSCUpdateProviderEx :WSCWriteNameSpaceOrder :WSCWriteNameSpaceOrder32 :WSCWriteProviderOrder :WSCWriteProviderOrder32 :WSCWriteProviderOrderEx :WahCloseApcHelper :WahCloseHandleHelper :WahCloseNotificationHandleHelper :WahCloseSocketHandle :WahCloseThread :WahCompleteRequest :WahCreateHandleContextTable :WahCreateNotificationHandle :WahCreateSocketHandle :WahDestroyHandleContextTable :WahDisableNonIFSHandleSupport :WahEnableNonIFSHandleSupport :WahEnumerateHandleContexts :WahInsertHandleContext :WahNotifyAllProcesses :WahOpenApcHelper :WahOpenCurrentThread :WahOpenHandleHelper :WahOpenNotificationHandleHelper :WahQueueUserApc :WahReferenceContextByHandle :WahRemoveHandleContext :WahWaitForNotification :WahWriteLSPEvent :freeaddrinfo :getaddrinfo :getnameinfo :inet_ntop :inet_pton 305:WEP"],
  [["wsock32.dll"], ":accept :bind :closesocket :connect :getpeername :getsockname :getsockopt :htonl :htons :inet_addr :inet_ntoa :ioctlsocket :listen :ntohl :ntohs :recv :recvfrom :select :send :sendto :setsockopt :shutdown :socket :MigrateWinsockConfiguration 27:gethostbyaddr :gethostbyname :getprotobyname :getprotobynumber :getservbyname :getservbyport :gethostname 44:WSAAsyncSelect :WSAAsyncGetHostByAddr :WSAAsyncGetHostByName :WSAAsyncGetProtoByNumber :WSAAsyncGetProtoByName :WSAAsyncGetServByPort :WSAAsyncGetServByName :WSACancelAsyncRequest :WSASetBlockingHook :WSAUnhookBlockingHook :WSAGetLastError :WSASetLastError :WSACancelBlockingCall :WSAIsBlocking :WSAStartup :WSACleanup 35:__WSAFDIsSet 349:WEP 500:WSApSetPostRoutine 100:inet_network :getnetbyname :rcmd :rexec :rresvport :sethostname :dn_expand :WSARecvEx :s_perror :GetAddressByNameA :GetAddressByNameW :EnumProtocolsA :EnumProtocolsW :GetTypeByNameA :GetTypeByNameW :GetNameByTypeA :GetNameByTypeW :SetServiceA :SetServiceW :GetServiceA :GetServiceW 10:NPLoadNameSpaces 10:TransmitFile :AcceptEx :GetAcceptExSockaddrs"]
]) { const m = {}; let n = 0; for (const x of list.split(" ")) { const [a, b] = x.split(":"); n += a ? +a : 1; m[n] = b; } for (const l of libs) NUMBERED[l] = m; }

const LIMIT = 0x2000, NAME_OK = /^[A-Za-z0-9._?@$()<>]*$/, NAME_RELAXED = /^[A-Za-z0-9!"#$%&'()*+,\-./:<>?[\\\]^_`{|}~@]*$/, DLL_OK = /^[A-Za-z0-9!#$%&'()\-@^_`{}~+,.;=[\]:\\/]*$/;
/** The tables of a program, read the way pefile reads them. Returns null when it is not a Windows program. */
function tables(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), N = b.length, u16 = (o) => v.getUint16(o, true), u32 = (o) => v.getUint32(o, true), u64 = (o) => u32(o) + u32(o + 4) * 4294967296;
  if (N < 64 || u16(0) !== 0x5a4d) return null;
  const nt = u32(0x3c); if (nt + 24 > N || u32(nt) !== 0x4550) return null;
  const o = nt + 24, plus = u16(o) === 0x20b, big = plus ? u64 : u32, w = plus ? 8 : 4, size = plus ? 112 : 96; if (o + size > N) return null;
  const optSize = u16(nt + 20), p = { v, u16, u32, nt, o, plus, optSize };
  p.opt = { magic: u16(o), linker: [b[o + 2], b[o + 3]], code: u32(o + 4), init: u32(o + 8), uninit: u32(o + 12), entry: u32(o + 16), base: u32(o + 20), image: plus ? u64(o + 24) : u32(o + 28), align: u32(o + 32), fileAlign: u32(o + 36),
    versions: [0, 2, 4, 6, 8, 10].map((k) => u16(o + 40 + k)), sizeImage: u32(o + 56), sizeHeaders: u32(o + 60), checksum: u32(o + 64), subsystem: u16(o + 68), dll: u16(o + 70), stack: [big(o + 72), big(o + 72 + w)], heap: [big(o + 72 + 2 * w), big(o + 72 + 3 * w)], dirs: u32(o + 72 + 4 * w + 4) };
  p.dirs = []; for (let i = 0; i < Math.min(16, p.opt.dirs & 0x7fffffff); i++) { const d = o + size + i * 8; if (d + 8 > N) break; p.dirs.push({ rva: u32(d), size: u32(d + 4) }); }
  const { align, fileAlign } = p.opt, down = (x) => x - (x % 512), adjV = (x) => { if (fileAlign < 0x200) return x; const a = align < 0x1000 ? fileAlign : align; return a ? x - (x % a) : x; };
  p.sections = [];
  const nsec = Math.min(0x800, u16(nt + 6)), so = o + optSize;
  for (let i = 0; i < nsec; i++) {
    const q = so + i * 40; if (q + 40 > N) break;
    let any = 0; for (let k = 0; k < 40; k++) any |= b[q + k]; if (!any) break;
    let a = q, z = q + 8; while (a < z && !b[a]) a++; while (z > a && !b[z - 1]) z--;
    const s = { name: new TextDecoder().decode(b.subarray(a, z)).replace(/\ufffd/g, "").toLowerCase(), vsize: u32(q + 8), rva: u32(q + 12), size: u32(q + 16), off: u32(q + 20), flags: u32(q + 36) };
    if ((s.size + s.off > N) + (down(s.off) > N) + (s.vsize > 0x10000000) + (adjV(s.rva) > 0x10000000) + (fileAlign !== 0 && s.off % fileAlign !== 0) >= 3) break;
    p.sections.push(s);
  }
  p.sections.sort((x, y) => x.rva - y.rva);
  p.sections.forEach((s, i) => {
    const next = p.sections[i + 1]; s.raw = down(s.off); s.va = adjV(s.rva);
    let n = N - s.raw < s.size ? s.vsize : Math.max(s.size, s.vsize); if (next && next.rva > s.rva && s.va + n > next.rva) n = next.rva - s.va;
    s.end = s.va + n;
  });
  const ptrs = p.sections.filter((s) => s.off > 0).map((s) => s.raw), low = ptrs.length ? Math.min(...ptrs) : 0, afterSections = p.sections.length ? so + 40 * u16(nt + 6) : so;
  const head = Math.min(N, !low || low < afterSections ? afterSections : low);
  const at = (rva) => p.sections.find((s) => rva >= s.va && rva < s.end);
  const cut = (s, a, z) => [Math.min(N, a), Math.max(Math.min(N, a), Math.min(N, z, s.off + s.size))];
  p.offset = (rva) => { const s = at(rva); if (s) return rva - s.va + s.raw; return rva < N ? rva : -1; };
  p.data = (rva, len) => { const s = at(rva); if (s) return cut(s, rva - s.va + s.raw, rva - s.va + s.raw + len); if (rva < head) return [rva, Math.min(head, rva + len)]; return rva < N ? [rva, Math.min(N, rva + len)] : null; };
  p.text = (rva, max) => { const s = at(rva), r = s ? cut(s, rva - s.va + s.raw, rva - s.va + s.raw + max) : [Math.min(N, rva), Math.min(N, rva + max)]; let t = ""; for (let i = r[0]; i < r[1] && b[i]; i++) t += String.fromCharCode(b[i]); return t; };
  p.span = (s) => cut(s, s.raw, s.raw + s.size); p.at = at;
  return p;
}

function importsOf(b, p) {
  const { u16, u32, plus } = p, w = plus ? 8 : 4, out = new Map(); let total = 0, errors = 0;
  const table = (start, max) => {
    const list = [], seen = new Set(); let rva = start, again = 0, lo = Infinity, hi = 0;
    while (rva) {
      if (rva >= start + max || total > LIMIT) break;
      total++;
      if (again >= 15 || hi - lo > 134217728) return [];
      const r = p.data(rva, w); if (!r || r[1] - r[0] !== w) return null;
      const l = u32(r[0]), h = plus ? u32(r[0] + 4) : 0, val = l + h * 4294967296;
      if (val >= start && val <= rva) break;
      const byNumber = ((plus ? h : l) & 0x80000000) !== 0;
      if (val) {
        if (byNumber) { if ((l & 0x7fffffff) > 0xffff || (plus && (h & 0x7fffffff && false))) return []; }
        else { if (seen.has(val)) again++; seen.add(val); if (!h) { lo = Math.min(lo, val); hi = Math.max(hi, val); } }
      } else break;
      rva += w; list.push(byNumber ? { n: l & 0xffff } : { a: val });
    }
    return list;
  };
  let rva = p.dirs[1].rva;
  for (;;) {
    const r = p.data(rva, 20); if (!r || r[1] - r[0] < 20) break;
    const d = r[0]; if (!u32(d) && !u32(d + 4) && !u32(d + 8) && !u32(d + 12) && !u32(d + 16)) break;
    const ilt0 = u32(d), iat0 = u32(d + 16); rva += 20;
    let max = b.length - p.offset(rva - 20); if (rva > ilt0 || rva > iat0) max = Math.max(rva - ilt0, rva - iat0);
    const ilt = table(ilt0, max), iat = table(iat0, max), t = ilt && ilt.length ? ilt : iat || [], names = []; let bad = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i].n !== undefined) { if (t[i].n) names.push(t[i]); continue; }
      if (!p.data(t[i].a, 2)) { names.length = 0; break; }
      const s = p.text(t[i].a + 2, 0x200); if (p.offset(t[i].a + 2) < 0 && !NAME_OK.test(s)) { names.length = 0; break; }
      if (!NAME_OK.test(s)) { if (bad > 1000 && bad === i) { names.length = 0; break; } bad++; continue; }
      if (s) names.push({ s });
    }
    if (errors > 5) break;
    if (!names.length) { errors++; continue; }
    let dll = p.text(u32(d + 12), 0x200); if (!DLL_OK.test(dll)) dll = "*invalid*"; if (!dll) continue;
    const known = NUMBERED[dll.toLowerCase()];
    out.set(dll, names.map((x) => (x.s !== undefined ? x.s : known ? known[x.n] || `ord${x.n}` : `${dll}:ordinal${x.n}`)));
  }
  return out;
}

function exportsOf(b, p) {
  const { u16, u32 } = p, dir = p.dirs[0], N = b.length, r = p.data(dir.rva, 40); if (!r || r[1] - r[0] < 40) return [];
  const e = r[0], base = u32(e + 16), nf = u32(e + 20), nn = u32(e + 24), aF = u32(e + 28), aN = u32(e + 32), aO = u32(e + 36);
  const arr = (rva, n) => { const o = p.offset(rva); if (o < 0) return null; return p.data(rva, Math.min(N - o, n * 4)); };
  const F = arr(aF, nf), M = arr(aN, nn), O = arr(aO, nn); if (!F || !M || !O) return [];
  const room = (rva) => { const s = p.at(rva); if (!s) return N; const [a, z] = p.span(s); return s.rva + (z - a) - rva; };
  const out = [], used = new Set(), counts = new Map();
  for (let i = 0; i < Math.min(nn, Math.trunc(room(aN) / 4)); i++) {
    if (O[0] + i * 2 + 2 > O[1]) return []; const k = u16(O[0] + i * 2); if (k * 4 >= F[1] - F[0]) return [];
    const f = F[0] + k * 4 + 4 <= F[1] ? u32(F[0] + k * 4) : 0; if (!f) continue;
    if (M[0] + i * 4 + 4 > M[1]) break;
    const nameAt = u32(M[0] + i * 4), s = p.text(nameAt, 0x200); if (!NAME_RELAXED.test(s)) break; if (p.offset(nameAt) < 0) continue;
    const key = s + "\0" + f, c = (counts.get(key) || 0) + 1; counts.set(key, c); if (c > 10 || counts.size > LIMIT) break;
    used.add(k); out.push(s || `ordinal${base + k}`);
  }
  const again = new Map();
  for (let i = 0; i < Math.min(nf, Math.trunc(room(aF) / 4)); i++) {
    if (used.has(i)) continue; if (F[0] + i * 4 + 4 > F[1]) break; const f = u32(F[0] + i * 4); if (!f) continue;
    const c = (again.get(f) || 0) + 1; again.set(f, c); if (c > 120 || again.size > LIMIT) break;
    out.push(`ordinal${base + i}`);
  }
  return out;
}

function richOf(b, p) {
  const { u32 } = p; let at = -1; for (let i = 0x80; i + 4 <= p.o; i++) if (b[i] === 0x52 && b[i + 1] === 0x69 && b[i + 2] === 0x63 && b[i + 3] === 0x68) { at = i; break; }
  if (at < 0) return [];
  const n = Math.floor((at + 8 - 0x80) / 4), d = []; for (let i = 0; i < n; i++) d.push(u32(0x80 + i * 4));
  const R = 0x68636952, k = d.indexOf(R); if (k < 0 || k + 1 >= n) return []; const key = d[k + 1], out = [];
  for (let i = 4; i + 1 < n; i += 2) { if (d[i] === R) break; out.push([String((d[i] ^ key) >>> 0), (d[i + 1] ^ key) >>> 0]); }
  return out;
}

/** All the measurements of a program (Float32Array of 2,472 numbers), or null when it cannot be read as one. */
function measure(b) {
  let p; try { p = tables(b); } catch (_) { return null; } if (!p) return null;
  const N = b.length, out = [], all = count(b, 0, N), h = p.opt;
  out.push(N, entropyOf(all, N), 1, b[0], b[1], b[2], b[3]);
  for (const c of all) out.push(c / N);
  const be = new Float64Array(256); let sum = 0;
  const block = (a, z) => { const c = new Uint32Array(16); for (let i = a; i < z; i++) c[b[i] >> 4]++; const e = c.reduce((s, x) => { if (!x) return s; const q = x / 2048; return s - q * Math.log2(q); }, 0) * 2, row = Math.min(15, Math.trunc(e * 2 + 1e-7)); for (let i = 0; i < 16; i++) be[row * 16 + i] += c[i]; sum += z - a; };
  if (N < 2048) block(0, N); else for (let i = 0; i + 2048 <= N; i += 1024) block(i, i + 2048);
  for (const x of be) out.push(x / sum);
  strings(b, out);
  const { u16, u32, nt } = p, flags = u16(nt + 22);
  out.push(0 /* build date: easy to fake, and never the same twice */, u16(nt + 6), u32(nt + 16), p.optSize, u32(nt + 12), Math.max(0, MACHINES.lastIndexOf(u16(nt + 4))), Math.max(0, SUBSYSTEMS.indexOf(h.subsystem)),
    h.versions[2], h.versions[3], h.linker[0], h.linker[1], h.versions[0], h.versions[1], h.versions[4], h.versions[5], h.code, h.sizeHeaders, h.sizeImage, h.init, h.uninit, ...h.stack, ...h.heap, h.entry, h.base, h.image, h.align, h.checksum, h.dirs);
  for (let i = 0; i < 16; i++) out.push((flags >> i) & 1);
  for (let i = 5; i < 16; i++) out.push((h.dll >> i) & 1);
  for (const o of [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 36, 38]) out.push(u16(o)); out.push(u32(60));

  // sections, and what is glued behind the program
  let end = p.o + p.optSize <= N ? p.o + p.optSize : 0;
  for (const s of p.sections) if (s.off + s.size <= N) end = Math.max(end, s.off + s.size);
  p.dirs.forEach((d, i) => { if (i === 4) return; const o = p.offset(d.rva); if (o >= 0 && o + d.size <= N) end = Math.max(end, o + d.size); });
  const over = N > end ? { size: N - end, ratio: (N - end) / N, entropy: entropyOf(count(b, end, N), N - end) } : { size: 0, ratio: 0, entropy: 0 };
  const S = p.sections; for (const s of S) { const [a, z] = p.span(s); s.entropy = z > a ? entropyOf(count(b, a, z), z - a) : 0; s.props = PROPS.filter(([f]) => (f & s.flags) !== 0).map((x) => x[1]); }
  let entry = ""; for (const s of S) if (h.entry >= s.va && h.entry < s.end) entry = s.name; for (const s of S) { if (entry) break; if (s.flags & 0x20000000) entry = s.name; }
  const E = [...S.map((s) => s.entropy), over.entropy, 0], Z = [...S.map((s) => s.size / N), over.ratio, 0], V = [...S.map((s) => s.size / Math.max(1, s.vsize)), 0], max = (l) => l.reduce((a, x) => Math.max(a, x)), min = (l) => l.reduce((a, x) => Math.min(a, x));
  out.push(S.length, S.filter((s) => !s.size).length, S.filter((s) => !s.name).length, S.filter((s) => s.flags & 0x40000000 && s.flags & 0x20000000).length, S.filter((s) => s.flags & 0x80000000).length, max(E), min(E), max(Z), min(Z), max(V), min(V));
  out.push(...hashed(S.map((s) => [s.name, s.size]), 50, true), ...hashed(S.map((s) => [s.name, s.vsize]), 50, true), ...hashed(S.map((s) => [s.name, s.entropy]), 50, true), ...hashed(ones(S.flatMap((s) => s.props.map((x) => `${s.name}:${x}`))), 50, true), ...hashed([[entry, 1]], 10, true), over.size, over.ratio, over.entropy);

  let imp = new Map(), exp = []; try { if (p.dirs[1] && p.dirs[1].rva) imp = importsOf(b, p); } catch (_) {} try { if (p.dirs[0] && p.dirs[0].rva) exp = exportsOf(b, p); } catch (_) {}
  const libs = [...new Set([...imp.keys()].map((x) => x.toLowerCase()))], fns = [...imp].flatMap(([l, list]) => list.map((x) => `${l.toLowerCase()}:${x}`));
  out.push(fns.length, libs.length); for (const x of hashed(ones(libs), 256, false)) out.push(x); for (const x of hashed(ones(fns), 1024, false)) out.push(x);
  out.push(exp.length ? 128 : 0); for (const x of hashed(ones(exp), 128, true)) out.push(x);
  for (let i = 0; i < 16; i++) { const d = i < p.dirs.length - 1 ? p.dirs[i] : null; out.push(d ? d.size : 0, d ? d.rva : 0); }
  out.push(0, 0);
  const rich = richOf(b, p); out.push(rich.length, ...hashed(rich, 32, true));
  if (out.length !== DIM) throw new Error("measurements: " + out.length);
  return Float32Array.from(out);
}
/** Which model reads this program: "Dot_Net", "Win64" or "Win32". */
function kindOf(b) { const p = tables(b); return !p ? null : p.dirs[14] && p.dirs[14].size ? "Dot_Net" : p.plus ? "Win64" : "Win32"; }

/** The decision trees, one set for each kind of program (tools/build_model.py writes the file). */
class Model {
  constructor(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.length), v = new DataView(buf); // a copy, so the numbers are aligned
    if (b.length < 16 || [..."VFMD1\0\0\0"].some((c, i) => b[i] !== c.charCodeAt(0)) || v.getUint32(12, true) !== DIM) throw new Error("not a VirusFix model");
    this.sets = {}; let o = 16;
    for (let k = v.getUint32(8, true); k > 0; k--) {
      let name = ""; for (let i = 0; i < 8 && b[o + i]; i++) name += String.fromCharCode(b[o + i]);
      const m = { warn: v.getFloat32(o + 8, true), danger: v.getFloat32(o + 12, true) }, nt = v.getUint32(o + 16, true), ns = v.getUint32(o + 20, true), nl = v.getUint32(o + 24, true); o += 28;
      const take = (T, n) => { const a = new T(buf, o, n); o += n * T.BYTES_PER_ELEMENT; return a; };
      m.first = take(Uint32Array, nt * 2); m.limit = take(Float32Array, ns); m.leaf = take(Float32Array, nl); m.what = take(Uint16Array, ns); m.left = take(Int16Array, ns); m.right = take(Int16Array, ns); o += (4 - (o % 4)) % 4;
      this.sets[name] = m;
    }
  }
  /** measurements -> 0 (clean) to 1 (built like a virus) */
  weigh(kind, x) {
    const m = this.sets[kind]; let sum = 0;
    for (let t = 0; t < m.first.length; t += 2) { const s = m.first[t]; let n = 0; do { n = x[m.what[s + n]] <= m.limit[s + n] ? m.left[s + n] : m.right[s + n]; } while (n >= 0); sum += m.leaf[m.first[t + 1] + ~n]; }
    return 1 / (1 + Math.exp(-sum));
  }
  /** a program's bytes -> { kind, score, level: "ok" | "warn" | "danger" }, or null when it is not a Windows program */
  judge(b) {
    const kind = kindOf(b), m = kind && this.sets[kind], x = m && measure(b); if (!x) return null;
    const score = this.weigh(kind, x); return { kind, score, level: score > m.danger ? "danger" : score > m.warn ? "warn" : "ok" };
  }
}

return { DIM, Model, measure, kindOf, murmur, tables };
});
