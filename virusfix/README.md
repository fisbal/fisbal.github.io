# VirusFix OS

Antivirus for Windows, Mac and Android, with a web page for every other device. Built from the protection made for TechFix.

**The idea:** the Spider feels a threat the moment it touches the web (downloads, copied links and commands, USB keys, programs that start, start-up changes, decoy documents). The Lion stops it, locks it away encrypted, keeps a "vaccine" (its fingerprint and the fingerprint of its code, or on Android its author's certificate) and destroys the original after 30 days. Anything locked away by mistake can be restored until then. Speeds shown in the app are measured on the device.

| Folder | What |
|---|---|
| `engine/` | File, script, link and message checks. Same code on every platform |
| `native/` | Windows and Mac: live protection, scans, quarantine, decoys |
| `app.js`, `words.js` | The screens, English and French |
| `account.js`, `server/` | The account and the email warnings: optional, everything else works without it. See `server/README.md` |
| `tools/`, `sig/` | The list of known malware and how it is built (refreshed twice a day by `virusfix-signatures.yml`) |
| `vpn-ui.js`, `vpn.css`, `native/vpn.js`, `android/` | The VPN: the Guard blocks dangerous sites on the device, the private tunnel runs the person's own WireGuard file. `vpn/` holds the profile for iPhone and Mac |
| `team.js`, `native/antivirus.js` | An eye on Microsoft Defender and the other antivirus of the PC: on, up to date, what Defender caught. Read only |
| `tests/` | Run on real Windows and Mac machines and an Android emulator by `virusfix-test.yml` |

The Android side is in `factory/android/app/src/main/java/com/martinb/shell/VirusFix*.java`.

## With TechFix and the other antivirus

- **TechFix** repairs, VirusFix handles threats, and each opens the other (`factory/electron/partner.js`, `PartnerBridge.java`). While VirusFix watches, TechFix rests the same parts of its shield and takes them back when VirusFix stops. On a phone, TechFix recognises VirusFix by its certificate, never by its name.
- **Words:** VirusFix "runs alongside" or "is compatible with" Microsoft Defender. Never "works with", "partner", "approved" or "certified", and no logo of theirs: it is not affiliated with Microsoft or any antivirus maker. The note is `legal()` in `team.js`, and `legal` in `apps.json` for the download page.
- **Microsoft Defender or another main antivirus** stays on. VirusFix never switches it off, adds an exclusion or registers in its place: Windows only lets members of the [Microsoft Virus Initiative](https://learn.microsoft.com/en-us/defender-xdr/virus-initiative-criteria) do that, after a yearly test by an independent laboratory.

## What it cannot do

- **Windows, Mac:** it is told about a program just after it starts. Blocking before the first instruction needs a driver approved by Microsoft or Apple. Microsoft Defender does that and stays on underneath.
- **Android:** no app may remove another app, or read its private files, without the person. VirusFix finds the app behind a pop-up and queues removals; the person confirms each one. New apps are checked within about 15 minutes when VirusFix is closed.
- **iPhone:** Apple allows no app to scan the device.
- **VPN:** the Guard filters site names, so an app that connects to a bare number address goes around it, and websites still see the person's address. Only the private tunnel hides it, with a server the person brings. Android runs one VPN at a time.
- It has not been tested by an independent laboratory.

## The Android signing key

On Windows and Mac, VirusFix installs only an `update.json` signed with that same key (`factory/sign_update.py`), checked with `update-key.pem`. The release stops if the two do not match.

The public certificate of an app is visible by design. The private key is what prevents copies, so it is never in this repository. The build reads it from the repository secret `VIRUSFIX_KEY`, in the form `password:base64 of the PKCS12 file` (alias `virusfix`), and stops if it is missing. Losing it means no more updates for installed copies.

## Sources of the malware list

- [malicious-hash](https://github.com/romainmarcoux/malicious-hash) (MIT), which includes MalwareBazaar and URLhaus of abuse.ch
- [signature-base](https://github.com/Neo23x0/signature-base) by Florian Roth (Detection Rule License 1.1)
- [ESET malware-ioc](https://github.com/eset/malware-ioc) (BSD 2-Clause)
- [Echap stalkerware-indicators](https://github.com/AssoEchap/stalkerware-indicators) (CC BY 4.0)
