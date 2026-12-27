#!/usr/bin/env python3
"""our_files.py <out.txt>: fingerprints of every program file inside MartinB's published Windows apps, one "sha256  app/file" per
line. The register (our_apps.py) knows the installers only; what they install is judged by the list like any other file."""
import hashlib, json, os, re, subprocess, sys, tempfile, urllib.request
from concurrent.futures import ThreadPoolExecutor

REPO = "fisbal/fisbal.github.io"


def get(url, to=None):
    h = {"User-Agent": "virusfix"}
    if url.startswith("https://api.github.com/") and os.environ.get("GH_TOKEN"):
        h["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=120) as r:
        if not to:
            return json.load(r)
        with open(to, "wb") as f:
            while b := r.read(1 << 20):
                f.write(b)


def inside(asset):
    """{sha256: "app/file"} of one installer and of what it installs."""
    app, out = asset["name"], {}
    with tempfile.TemporaryDirectory() as d:
        setup, x = os.path.join(d, "setup.exe"), os.path.join(d, "x")
        get(asset["browser_download_url"], setup)
        unpack = lambda f, to: subprocess.run(["7z", "x", "-y", "-o" + to, f], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        unpack(setup, x)
        # The app itself can sit in a second archive inside the installer.
        for f in [os.path.join(p, n) for p, _, names in os.walk(x) for n in names if re.fullmatch(r"app-(32|64|arm64)\.7z", n)]:
            unpack(f, os.path.join(x, "app"))
            os.unlink(f)
        for p, _, names in os.walk(d):
            for n in names:
                f = os.path.join(p, n)
                if n.lower().endswith((".exe", ".dll", ".node")) and os.path.isfile(f):
                    with open(f, "rb") as h:
                        out.setdefault(hashlib.sha256(h.read()).hexdigest(), app + "/" + os.path.relpath(f, d).replace(os.sep, "/"))
    print(app, len(out), "program files" if len(out) > 1 else "program file: this installer could not be opened", flush=True)
    return out


def main(out):
    assets, seen = {}, {}
    for page in range(1, 20):
        rel = get(f"https://api.github.com/repos/{REPO}/releases?per_page=100&page={page}")
        for a in [a for x in rel if not x["draft"] for a in x["assets"]]:
            if a["name"].lower().endswith(".exe"):
                assets.setdefault(a.get("digest") or a["id"], a)
        if len(rel) < 100:
            break
    with ThreadPoolExecutor(4) as pool:
        for found in pool.map(inside, assets.values()):
            for h, n in found.items():
                seen.setdefault(h, n)
    with open(out, "w") as f:
        f.writelines(f"{h}  {n}\n" for h, n in sorted(seen.items(), key=lambda x: x[1]))
    print(len(seen), "different program files in our apps")


if __name__ == "__main__":
    main(sys.argv[1])
