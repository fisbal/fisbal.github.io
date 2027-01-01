#!/usr/bin/env python3
"""MartinB app factory.

  build.py plan                     -> JSON list of app ids to (re)build, written to $GITHUB_OUTPUT as "apps"
  build.py source  <id> <out>       -> app files in <out>/www, config, icons (needs git, network, node for build steps)
  build.py android <id> <src> <dir> -> ready-to-build Android project in <dir>, gradle -P args in <dir>/gradle.args
  build.py electron <id> <src> <dir>-> ready-to-build Windows / Mac (Electron) project in <dir>

Everything is driven by apps.json at the repo root. App files are never edited, except that
<script src="https://cdn..."> libraries are copied next to the app so the APK and EXE work offline.
"""
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FACTORY = os.path.join(ROOT, "factory")
RUN = int(os.environ.get("GITHUB_RUN_NUMBER", "1"))


def load_apps():
    with open(os.path.join(ROOT, "apps.json"), encoding="utf-8") as f:
        return [a for a in json.load(f)["apps"] if a.get("factory")]


def app_by_id(app_id):
    for a in load_apps():
        if a["id"] == app_id:
            return a
    sys.exit(f"Unknown app id: {app_id}")


def sh(cmd, cwd=None):
    tok = os.environ.get("SOURCE_TOKEN", "").strip()
    print("+", cmd.replace(tok, "***") if tok else cmd, flush=True)
    subprocess.run(cmd, shell=True, check=True, cwd=cwd)


def git_url(repo):
    """Clone address of an app repo. Private repos need SOURCE_TOKEN (fine-grained, Contents: read-only)."""
    tok = os.environ.get("SOURCE_TOKEN", "").strip()
    return f"https://x-access-token:{tok}@github.com/{repo}" if tok else f"https://github.com/{repo}"


# ---------------------------------------------------------------- plan

def tree_hash(path):
    h = hashlib.sha256()
    for base, dirs, files in sorted(os.walk(path)):
        dirs.sort()
        for name in sorted(files):
            p = os.path.join(base, name)
            h.update(os.path.relpath(p, path).encode())
            with open(p, "rb") as f:
                h.update(f.read())
    return h.hexdigest()


def fingerprint(app, template_hash):
    src = app["source"]
    if "repo" in src:
        out = subprocess.run(["git", "ls-remote", git_url(src['repo']), "HEAD"],
                             capture_output=True, text=True, check=True).stdout.split()
        part = "repo:" + (out[0] if out else "?")
    elif "local" in src:
        part = "local:" + tree_hash(os.path.join(ROOT, src["local"]))
    else:
        part = "url:" + src["url"]
    icons = "".join(tree_hash_file(os.path.join(ROOT, app[k])) for k in ("icon", "maskable") if app.get(k))
    blob = json.dumps(app, sort_keys=True) + part + template_hash + icons
    return hashlib.sha256(blob.encode()).hexdigest()[:16]


def tree_hash_file(p):
    with open(p, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def current_fingerprint(app_id):
    """Fingerprint recorded in the body of the app's rolling release, or '' if none."""
    try:
        out = subprocess.run(["gh", "release", "view", f"{app_id}-latest", "--json", "body,assets", "-q", "."],
                             capture_output=True, text=True, check=True).stdout
        data = json.loads(out)
        if len(data.get("assets", [])) < 2:
            return ""  # a previous build only half finished: rebuild
        m = re.search(r"fingerprint: ([0-9a-f]+)", data.get("body", ""))
        return m.group(1) if m else ""
    except Exception:
        return ""


def cmd_plan():
    force = os.environ.get("FORCE", "false") == "true"
    only = os.environ.get("ONLY", "").strip()
    parts = tree_hash(os.path.join(FACTORY, "android")) + tree_hash(os.path.join(FACTORY, "electron")) + tree_hash_file(os.path.join(FACTORY, "build.py"))
    template_hash = hashlib.sha256(parts.encode()).hexdigest()[:16]
    todo, prints = [], {}
    for app in load_apps():
        # A run asked for one app still builds every other app that changed: a newer run waiting in line
        # replaces an older one, so no run may leave pending apps behind.
        if app.get("hold"):
            print(f"{app['id']}: on hold ({app['hold']})")
            continue
        fp = fingerprint(app, template_hash)
        prints[app["id"]] = fp
        if (force and (not only or app["id"] == only)) or app["id"] == only or current_fingerprint(app["id"]) != fp:
            todo.append(app["id"])
    print("Fingerprints:", json.dumps(prints, indent=1))
    print("To build:", todo)
    gh_out = os.environ.get("GITHUB_OUTPUT")
    if gh_out:
        with open(gh_out, "a") as f:
            f.write("apps=" + json.dumps(todo) + "\n")
            f.write("prints=" + json.dumps(prints) + "\n")


# ---------------------------------------------------------------- source

CDN = re.compile(r'(<script[^>]*\bsrc=")(https://(?:cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com)/[^"]+)(")', re.I)


# No leading underscore: Android's packager silently leaves out asset folders whose names start with an
# underscore, so the old vendor folder never reached the APK and pages lost their scripts (GPS OS stuck on its splash).
VENDOR = "mb-vendor"


def vendor_scripts(www):
    """Copy CDN scripts next to the app and point the pages at the local copy, so the app works offline."""
    cache = {}
    for base, _, files in os.walk(www):
        for name in files:
            if not name.lower().endswith((".html", ".htm")):
                continue
            path = os.path.join(base, name)
            with open(path, encoding="utf-8", errors="surrogateescape") as f:
                html = f.read()

            def repl(m):
                url = m.group(2)
                if url not in cache:
                    fname = hashlib.sha1(url.encode()).hexdigest()[:8] + "-" + os.path.basename(url.split("?")[0])
                    dest = os.path.join(www, VENDOR, fname)
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    try:
                        req = urllib.request.Request(url, headers={"User-Agent": "MartinB-factory"})
                        with urllib.request.urlopen(req, timeout=60) as r, open(dest, "wb") as out:
                            out.write(r.read())
                        cache[url] = fname
                        print("  vendored", url)
                    except Exception as e:
                        print("  could not vendor", url, e)
                        cache[url] = None
                if not cache[url]:
                    return m.group(0)
                rel = os.path.relpath(os.path.join(www, VENDOR, cache[url]), base).replace(os.sep, "/")
                return m.group(1) + rel + m.group(3)

            new = CDN.sub(repl, html)
            if new != html:
                with open(path, "w", encoding="utf-8", errors="surrogateescape") as f:
                    f.write(new)


def cmd_source(app_id, out):
    app = app_by_id(app_id)
    src = app["source"]
    www = os.path.join(out, "www")
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(www)
    # "label" is the name people read (window bar, Android launcher, update notice); "name" stays the
    # installer identity (Windows productName / install folder), so a renamed app never installs twice.
    label = app.get("label") or app["name"]
    meta = {"id": app["id"], "name": app["name"], "label": label, "file": app["file"], "pkg": app["pkg"], "desc": app.get("desc", "")}
    cfg = {"name": label, "entry": app.get("entry", "index.html"), "bg": app.get("bg", "#0B0A08")}
    cfg.update({k: v for k, v in app.get("android", {}).items() if k in ("immersive", "keepScreenOn", "mail", "voice", "location", "watch", "wear", "background", "antivirus", "vpn", "microphone", "camera", "tv", "link")})
    # Opt-in native bridge for the Electron build only (main.js requires ./diagnostics when this
    # is true). Absent for every app except the ones that declare `electron.diagnostics` in
    # apps.json, so this changes nothing for any other app's mb-config.json.
    cfg.update({k: v for k, v in app.get("electron", {}).items() if k in ("diagnostics", "studio", "native")})

    # TechFix recognises the real VirusFix OS on a phone by its certificate (PartnerBridge.java), never by its name.
    if app.get("partner"):
        cfg["partner"] = app["partner"]
        cfg["partnerCert"] = os.environ.get("MB_PARTNER_CERT") or app_by_id(app["partner"]).get("cert", "")

    if "url" in src:
        cfg["url"] = src["url"]
        with open(os.path.join(www, "README.txt"), "w") as f:
            f.write("This app opens " + src["url"] + "\n")
    else:
        if "repo" in src:
            repo_dir = os.path.join(out, "_repo")
            # MB_REF: a branch of the app's repo, to try a change before it goes in the app (never set by factory.yml)
            ref = os.environ.get("MB_REF", "").strip()
            sh(f"git clone -q --depth 1 {'-b ' + shlex.quote(ref) + ' ' if ref else ''}{git_url(src['repo'])} {repo_dir}")
            if src.get("build"):
                sh(src["build"], cwd=repo_dir)
            base = os.path.join(repo_dir, src.get("path", ""))
        else:
            repo_dir = None
            base = os.path.join(ROOT, src["local"])
        skip = set(src.get("exclude", [])) | {".git", ".github", "node_modules", ".gitignore", ".gitattributes"}
        for name in os.listdir(base):
            if name in skip:
                continue
            s, d = os.path.join(base, name), os.path.join(www, name)
            (shutil.copytree if os.path.isdir(s) else shutil.copy2)(s, d)
        if not os.path.exists(os.path.join(www, cfg["entry"])):
            sys.exit(f"{app_id}: entry page {cfg['entry']} not found in the app files")
        vendor_scripts(www)

        android = app.get("android", {})
        if repo_dir and android.get("res"):
            shutil.copytree(os.path.join(repo_dir, android["res"]), os.path.join(out, "android-res"))
            meta["androidRes"] = True
        if repo_dir and android.get("keystore"):
            ks = android["keystore"]
            shutil.copy2(os.path.join(repo_dir, ks["file"]), os.path.join(out, "keystore.jks"))
            meta["keystore"] = {"pass": ks["pass"], "alias": ks["alias"]}
        if repo_dir:
            shutil.rmtree(repo_dir, ignore_errors=True)

    meta["orientation"] = app.get("android", {}).get("orientation", "unspecified")
    shutil.copy2(os.path.join(ROOT, app["icon"]), os.path.join(out, "icon.png"))
    if app.get("maskable"):
        shutil.copy2(os.path.join(ROOT, app["maskable"]), os.path.join(out, "maskable.png"))
    # Where the installed app looks for its own new versions (written by the release job of factory.yml).
    cfg["id"] = app_id
    cfg["update"] = f"https://github.com/fisbal/fisbal.github.io/releases/download/{app_id}-latest/update.json"
    # MB_TEST=1: a trial copy that is installed beside the real app and never updates itself.
    if os.environ.get("MB_TEST") == "1":
        meta["pkg"] += ".test"
        meta["label"] = cfg["name"] = label + " Test"
        cfg["update"] = ""
    # An app with its own private key installs only updates signed with it (factory/sign_update.py).
    if app.get("signSecret"):
        with open(os.path.join(ROOT, src["local"], "update-key.pem"), encoding="utf-8") as f:
            cfg["updateKey"] = f.read()
    with open(os.path.join(out, "mb-config.json"), "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)
    with open(os.path.join(out, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print(f"{app_id}: source ready in {out}")


# ---------------------------------------------------------------- android

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def make_mipmaps(src, res, bg_hex, crest=False):
    from PIL import Image, ImageDraw
    icon = Image.open(os.path.join(src, "icon.png")).convert("RGBA")
    mask_path = os.path.join(src, "maskable.png")
    maskable = Image.open(mask_path).convert("RGBA") if os.path.exists(mask_path) else None
    bg = tuple(int(bg_hex.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4)) + (255,)
    for d, k in DENSITIES.items():
        folder = os.path.join(res, "mipmap-" + d)
        os.makedirs(folder, exist_ok=True)
        legacy = round(48 * k)
        full = round(108 * k)
        # Legacy launcher icon: the logo with rounded corners; round icon: circle crop.
        im = icon.resize((legacy, legacy), Image.LANCZOS)
        rmask = Image.new("L", (legacy, legacy), 0)
        ImageDraw.Draw(rmask).rounded_rectangle([0, 0, legacy - 1, legacy - 1], radius=legacy // 5, fill=255)
        sq = Image.new("RGBA", (legacy, legacy), (0, 0, 0, 0))
        sq.paste(im, (0, 0), Image.composite(im.split()[3], Image.new("L", im.size, 0), rmask))
        sq.save(os.path.join(folder, "ic_launcher.png"))
        cmask = Image.new("L", (legacy, legacy), 0)
        ImageDraw.Draw(cmask).ellipse([0, 0, legacy - 1, legacy - 1], fill=255)
        rd = Image.new("RGBA", (legacy, legacy), (0, 0, 0, 0))
        rd.paste(im, (0, 0), Image.composite(im.split()[3], Image.new("L", im.size, 0), cmask))
        rd.save(os.path.join(folder, "ic_launcher_round.png"))
        # Adaptive icon layers (Android 8+): full-bleed maskable art, or the logo inside the safe zone.
        if maskable is not None:
            fg = maskable.resize((full, full), Image.LANCZOS)
            back = Image.new("RGBA", (full, full), fg.getpixel((2, 2))[:3] + (255,))
        else:
            fg = Image.new("RGBA", (full, full), (0, 0, 0, 0))
            inner = round(full * (0.72 if crest else 0.64))
            small = icon.resize((inner, inner), Image.LANCZOS)
            if crest:
                # Round crest logos: keep the disc (ring + studs), drop the square backdrop so no corners show.
                disc = Image.new("L", (inner, inner), 0)
                pad = round(inner * 0.045)
                ImageDraw.Draw(disc).ellipse([pad, pad, inner - 1 - pad, inner - 1 - pad], fill=255)
                small.putalpha(Image.composite(small.split()[3], Image.new("L", small.size, 0), disc))
            fg.paste(small, ((full - inner) // 2,) * 2, small)
            back = Image.new("RGBA", (full, full), bg)
        fg.save(os.path.join(folder, "ic_launcher_foreground.png"))
        back.save(os.path.join(folder, "ic_launcher_background.png"))
    any_dir = os.path.join(res, "mipmap-anydpi-v26")
    os.makedirs(any_dir, exist_ok=True)
    xml = ('<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
           '  <background android:drawable="@mipmap/ic_launcher_background"/>\n'
           '  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n')
    for n in ("ic_launcher.xml", "ic_launcher_round.xml"):
        with open(os.path.join(any_dir, n), "w") as f:
            f.write(xml)


def cmd_android(app_id, src, work):
    app = app_by_id(app_id)
    with open(os.path.join(src, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    shutil.rmtree(work, ignore_errors=True)
    shutil.copytree(os.path.join(FACTORY, "android"), work)
    main = os.path.join(work, "app", "src", "main")
    shutil.copytree(os.path.join(src, "www"), os.path.join(main, "assets", "www"))
    shutil.copy2(os.path.join(src, "mb-config.json"), os.path.join(main, "assets", "mb-config.json"))
    res = os.path.join(main, "res")
    if meta.get("androidRes"):
        for name in os.listdir(os.path.join(src, "android-res")):
            if name.startswith("mipmap"):
                shutil.copytree(os.path.join(src, "android-res", name), os.path.join(res, name), dirs_exist_ok=True)
    else:
        make_mipmaps(src, res, app.get("iconBg", app.get("bg", "#0B0A08")), crest="iconBg" in app)
    # An address of the website that opens the app (Table Games OS: the link to a table, LinkBridge.java). Written in that app's manifest only.
    # The website answers for it in .well-known/assetlinks.json; without that, Android 12 and later open the browser.
    link = app.get("android", {}).get("link")
    if link:
        manifest = os.path.join(main, "AndroidManifest.xml")
        with open(manifest, encoding="utf-8") as f:
            xml = f.read()
        mark = "<!-- mbLink -->"
        if xml.count(mark) != 1:
            sys.exit("AndroidManifest.xml: the place for the link filter is gone")
        with open(manifest, "w", encoding="utf-8") as f:
            f.write(xml.replace(mark, f'''<intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="fisbal.github.io" android:path="{link}" />
            </intent-filter>'''))
    # The app name goes into strings.xml (XML-escaped: "Alpha & Omega", apostrophes), the rest into gradle.properties.
    name = meta.get("label", meta["name"]).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "\\'").replace('"', '\\"')
    with open(os.path.join(res, "values", "strings.xml"), "w", encoding="utf-8") as f:
        f.write(f'<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">{name}</string>\n</resources>\n')
    props = {
        "mbAppId": meta["pkg"],
        "mbVersionCode": str(1000 + RUN),
        "mbVersionName": f"1.{RUN}",
        "mbOrientation": meta.get("orientation", "unspecified"),
    }
    # TechFix (diagnostics bridge) checks every installed app for adware / spy apps and opens
    # Android's own uninstall dialog — the only app that asks for these two permissions.
    if app.get("electron", {}).get("diagnostics"):
        props.update({"mbExtraPerm1": "android.permission.QUERY_ALL_PACKAGES", "mbExtraPerm2": "android.permission.REQUEST_DELETE_PACKAGES",
                      # watches the charge on its own (TechFixJob.java) and warns by notification; kept after a restart
                      "mbNotifyPerm": "android.permission.POST_NOTIFICATIONS", "mbBootPerm": "android.permission.RECEIVE_BOOT_COMPLETED", "mbTfJob": "true"})
    # Apps that use the device position (GPS OS): Android's location permissions, asked when the page first wants it.
    if app.get("android", {}).get("location"):
        props.update({"mbLocPerm1": "android.permission.ACCESS_FINE_LOCATION", "mbLocPerm2": "android.permission.ACCESS_COARSE_LOCATION"})
    # Apps that talk to a smartwatch (GPS OS): notifications, which the watch copies from the phone.
    if app.get("android", {}).get("watch"):
        props.update({"mbNotifyPerm": "android.permission.POST_NOTIFICATIONS"})
    # Apps that save big files on Wi-Fi only (GPS OS maps): may read whether the phone is on Wi-Fi.
    if app.get("android", {}).get("network"):
        props.update({"mbNetPerm": "android.permission.ACCESS_NETWORK_STATE"})
    # Apps that keep running out of sight while the page asks (Table Games OS host): a foreground service.
    if app.get("android", {}).get("background"):
        props.update({"mbFgPerm1": "android.permission.FOREGROUND_SERVICE",
                      "mbFgPerm2": "android.permission.FOREGROUND_SERVICE_SPECIAL_USE", "mbFgEnabled": "true"})
        # GPS OS: what goes on out of sight is a trip, so Android wants the "location" kind of service
        if app["android"].get("location"):
            props.update({"mbFgPerm2": "android.permission.FOREGROUND_SERVICE_LOCATION", "mbFgType": "location"})
    # Apps whose page uses the microphone (Table Games OS voice chat): asked when the player first wants to talk.
    if app.get("android", {}).get("microphone"):
        props.update({"mbMicPerm1": "android.permission.RECORD_AUDIO", "mbMicPerm2": "android.permission.MODIFY_AUDIO_SETTINGS"})
    # GPS OS lane test: the page may look at the road with the back camera, asked when the driver turns the test on.
    if app.get("android", {}).get("camera"):
        props.update({"mbCamPerm": "android.permission.CAMERA"})
    # VirusFix OS: sees every installed app, opens Android's uninstall dialog, warns by notification, and checks
    # newly installed apps out of sight (VirusFixJob.java, restarted with the phone).
    if app.get("android", {}).get("antivirus"):
        props.update({"mbExtraPerm1": "android.permission.QUERY_ALL_PACKAGES", "mbExtraPerm2": "android.permission.REQUEST_DELETE_PACKAGES",
                      "mbNotifyPerm": "android.permission.POST_NOTIFICATIONS", "mbNetPerm": "android.permission.ACCESS_NETWORK_STATE",
                      "mbBootPerm": "android.permission.RECEIVE_BOOT_COMPLETED", "mbUsagePerm": "android.permission.PACKAGE_USAGE_STATS", "mbAvEnabled": "true"})
    # Apps with their own Android code (VirusFix: its VPN, android.vpn. Kelali OS: its watch, android.wear): android/ in the
    # app's folder is merged over the template as Gradle's "release" sources, with the library it needs. No other app carries any of it.
    own = [k for k in ("vpn", "wear") if app.get("android", {}).get(k)]
    if own:
        native = os.path.join(ROOT, app["source"]["local"], "android")
        release = os.path.join(work, "app", "src", "release")
        shutil.copytree(os.path.join(native, "java"), os.path.join(release, "java"))
        shutil.copy2(os.path.join(native, "AndroidManifest.xml"), release)
        props.update({"mb" + k.capitalize(): "true" for k in own})
    if meta.get("keystore"):
        shutil.copy2(os.path.join(src, "keystore.jks"), os.path.join(work, "keys", "app.jks"))
        props.update({"mbStoreFile": "../keys/app.jks", "mbStorePass": meta["keystore"]["pass"],
                      "mbKeyAlias": meta["keystore"]["alias"]})
    # An app with its own private signing key (apps.json "signSecret"): the key comes from this repository's secrets
    # and never from the code, which is public. Without it the build stops: signing with the family key once would
    # tie the app to it for ever, since Android only accepts updates signed with the first key.
    if app.get("signSecret"):
        import base64
        # one secret holds "password:base64 of the PKCS12 file"
        pw, _, key = os.environ.get(app["signSecret"], "").strip().partition(":")
        if not key:
            sys.exit(f"{app_id}: the repository secret {app['signSecret']} is missing (see {app['source']['local']}/README.md)")
        with open(os.path.join(work, "keys", "app.jks"), "wb") as f:
            f.write(base64.b64decode(key))
        props.update({"mbStoreFile": "../keys/app.jks", "mbStorePass": pw, "mbKeyAlias": app_id})
    with open(os.path.join(work, "gradle.properties"), "a", encoding="utf-8") as f:
        f.write("\n" + "".join(f"{k}={v}\n" for k, v in props.items()))
    print(f"{app_id}: Android project ready in {work}")


# ---------------------------------------------------------------- electron

def cmd_electron(app_id, src, work):
    with open(os.path.join(src, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    shutil.rmtree(work, ignore_errors=True)
    shutil.copytree(os.path.join(FACTORY, "electron"), work)
    shutil.copytree(os.path.join(src, "www"), os.path.join(work, "www"))
    shutil.copy2(os.path.join(src, "mb-config.json"), os.path.join(work, "mb-config.json"))
    shutil.copy2(os.path.join(src, "icon.png"), os.path.join(work, "icon.png"))
    pkg = {
        "name": re.sub(r"[^a-z0-9-]", "", meta["id"].lower()) or "martinb-app",
        "version": f"1.0.{RUN}",
        "description": meta.get("desc") or meta["name"],
        "author": "Martin B",
        "main": "main.js",
        "private": True,
        "scripts": {"postinstall": "node fix-installer.js"},  # a crash in this electron-builder's Windows installer
        "devDependencies": {"electron": "31.7.7", "electron-builder": "24.13.3"},
        "build": {
            "appId": meta["pkg"],
            "productName": meta["name"],
            "artifactName": meta["file"] + "-Setup.${ext}",
            "directories": {"output": "dist"},
            # diagnostics.js / diagnostics-preload.js are only required at runtime when
            # mb-config.json has diagnostics:true, but they're harmless to package for every
            # app (a few extra KB) — far simpler than making this list conditional per app.
            "files": ["main.js", "preload.js", "updater.js", "bar.html", "diagnostics.js", "repair.js", "connect.js", "format.js", "fat32.cs", "auto.js", "procs.js", "fixlog.js", "shield.js", "shield-rules.js", "partner.js", "startup.js", "diagnostics-preload.js", "studio.js", "studio-preload.js", "mb-config.json", "icon.png", "package.json"],
            "extraResources": [{"from": "www", "to": "www"}],
            "win": {"target": [{"target": "nsis", "arch": ["x64"]}], "icon": "icon.png"},
            # Mac: one app for Apple Silicon and Intel; signed ad hoc and packed into a .dmg by the workflow.
            "mac": {"target": [{"target": "dir", "arch": ["universal"]}], "icon": "icon.png",
                    "category": "public.app-category.productivity", "identity": None},
            # One-click, per user: no screens and no admin rights, so the app can update itself silently
            # (screen-based installers can crash with 0xC0000005 when run silently).
            "nsis": {
                "oneClick": True,
                "perMachine": False,
                # Stops a copy still running in the tray instead of failing with "cannot be closed".
                "include": "installer.nsh",
                "runAfterFinish": True,
                "createDesktopShortcut": True,
                "createStartMenuShortcut": True,
                "shortcutName": meta["name"],
                "uninstallDisplayName": meta["name"],
            },
        },
    }
    with open(os.path.join(work, "package.json"), "w", encoding="utf-8") as f:
        json.dump(pkg, f, ensure_ascii=False, indent=2)
    print(f"{app_id}: Windows / Mac project ready in {work}")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "plan":
        cmd_plan()
    elif cmd == "source":
        cmd_source(sys.argv[2], sys.argv[3])
    elif cmd == "android":
        cmd_android(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == "electron":
        cmd_electron(sys.argv[2], sys.argv[3], sys.argv[4])
    else:
        sys.exit(__doc__)
