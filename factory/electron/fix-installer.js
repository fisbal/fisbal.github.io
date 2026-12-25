// Runs by itself after "npm install" in a generated Windows project (package.json "postinstall"); not part of the app.
// electron-builder 24.13.3's one-click installer asks Windows for the user's programs folder, then reads 16 KB from the
// few bytes Windows returned. When nothing readable follows them, the installer crashes at once and nothing is installed
// (0xC0000005 in System.dll: 3 of 16 fresh Windows machines, 2026-12-25). Later electron-builder versions copy only the
// text; these are the same lines, put into this version. If the lines are not found, the build stops.
const fs = require("fs"), path = require("path");
const file = path.join(__dirname, "node_modules", "app-builder-lib", "templates", "nsis", "multiUser.nsh");
const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const from = text.indexOf("      System::Store S\n"), endMark = "      System::Store L\n", to = text.indexOf(endMark, from);
const good = `      Push $1
      Push $2
      StrCpy $2 0
      System::Call 'SHELL32::SHGetKnownFolderPath(g "\${FOLDERID_UserProgramFiles}", i \${KF_FLAG_CREATE}, p 0, *p .r2)i.r1'
      \${If} $1 == 0
        System::Call 'KERNEL32::lstrcpynW(w .r0, p r2, i \${NSIS_MAX_STRLEN})p'
      \${endif}
      \${If} $2 != 0
        System::Call 'OLE32::CoTaskMemFree(p r2)'
      \${endif}
      Pop $2
      Pop $1
`;
if (text.includes("KERNEL32::lstrcpynW")) console.log("installer template: already corrected");
else if (from < 0 || to < 0 || !text.slice(from, to).includes("SHGetKnownFolderPath")) { console.error("installer template: the lines to correct were not found"); process.exit(1); }
else { fs.writeFileSync(file, text.slice(0, from) + good + text.slice(to + endMark.length)); console.log("installer template: corrected"); }
