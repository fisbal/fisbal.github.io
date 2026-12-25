#!/usr/bin/env python3
"""Writes the register of MartinB's own apps into signatures.json ("ours"): the SHA-256 of every app file published in
this repository's releases, as GitHub itself computed it, plus the ones already known from earlier versions.

VirusFix trusts those exact files only. Never a name, a package or the older apps' certificate: that key is public, so
anyone could sign a fake with it. A file of the register that is also a known virus is still reported.
Usage: our_apps.py signatures.json [previous.json]"""
import json, os, re, sys, urllib.request

REPO = "fisbal/fisbal.github.io"


def main(target, previous=None):
    ours = set()
    for f in (previous, target):
        try:
            ours |= set(json.load(open(f)).get("ours", []))
        except (TypeError, OSError, ValueError):
            pass
    page = 1
    while True:
        h = {"Accept": "application/vnd.github+json", "User-Agent": "virusfix"}
        if os.environ.get("GH_TOKEN"):
            h["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
        with urllib.request.urlopen(urllib.request.Request(f"https://api.github.com/repos/{REPO}/releases?per_page=100&page={page}", headers=h), timeout=60) as r:
            rel = json.load(r)
        for x in rel:
            if x["draft"]:
                continue
            for a in x["assets"]:
                d = re.fullmatch(r"sha256:([0-9a-f]{64})", a.get("digest") or "")
                if d and a["name"].lower().endswith((".apk", ".exe", ".dmg")):
                    ours.add(d.group(1))
        if len(rel) < 100:
            break
        page += 1
    m = json.load(open(target))
    m["ours"] = sorted(ours)
    with open(target, "w") as f:
        json.dump(m, f, indent=1)
    print(len(ours), "files of MartinB's apps in the register")


if __name__ == "__main__":
    main(*sys.argv[1:3])
