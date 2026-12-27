#!/usr/bin/env python3
"""Builds the VirusFix list of known malware: build_signatures.py <out.bin> <out.json> [genuine.txt] [own.txt]

Only the first 8 bytes of each SHA-256 are kept, sorted (see SigDB in engine/engine.js). Sources, all
allowed to be redistributed:
  malicious-hash   Romain Marcoux, MIT                 https://github.com/romainmarcoux/malicious-hash
  signature-base   Florian Roth, DRL 1.1               https://github.com/Neo23x0/signature-base
  malware-ioc      ESET Research, BSD 2-clause         https://github.com/eset/malware-ioc
  stalkerware      Echap, CC-BY 4.0                    https://github.com/AssoEchap/stalkerware-indicators
  MalwareBazaar    abuse.ch, only when the free ABUSE_CH_KEY secret is set  https://bazaar.abuse.ch
malicious-hash already gathers the last 120 days of MalwareBazaar, URLhaus and AlienVault; the key adds the last 48 hours.
Lines a source itself describes as a legitimate tool, the empty file, and tools/known_good.txt are removed.
genuine.txt: fingerprints of the honest programs of a clean Windows (genuine.py). own.txt: of the files inside MartinB's own
published apps (our_files.py); one of those on a public list is left out too, but the run says so, for a person to check.
What was removed goes in the .json as "good": installed copies then undo the mistake if they had already acted on it.
"""
import datetime
import io
import json
import os
import re
import struct
import sys
import tarfile
import urllib.request

SHA = re.compile(rb"(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])")
RAW = "https://raw.githubusercontent.com/"
MINIMUM = 50000  # fewer than this means a source changed shape: keep yesterday's list


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "VirusFix-signatures"}), timeout=120) as r:
        return r.read()


def hashes(data):
    return {bytes.fromhex(m.decode()) for m in SHA.findall(data)}


def tarball(repo, branch, want):
    out = set()
    with tarfile.open(fileobj=io.BytesIO(get(f"https://codeload.github.com/{repo}/tar.gz/refs/heads/{branch}")), mode="r:gz") as t:
        for m in t:
            if m.isfile() and want(m.name) and m.size < 80_000_000:
                out |= hashes(t.extractfile(m).read())
    return out


def uncommented(data):
    legit = re.compile(rb"legit|goodware|clean file|false.?positive|psexec|cygwin", re.I)
    return b"\n".join(x for x in data.splitlines() if not x.lstrip().startswith(b"#") and not legit.search(x))


SOURCES = [
    ("malicious-hash", lambda: tarball("romainmarcoux/malicious-hash", "main", lambda n: "/full-hash-sha256" in n)),
    ("signature-base", lambda: hashes(uncommented(get(RAW + "Neo23x0/signature-base/master/iocs/hash-iocs.txt")))),
    ("malware-ioc", lambda: tarball("eset/malware-ioc", "master", lambda n: n.endswith("samples.sha256"))),
    ("stalkerware", lambda: hashes(get(RAW + "AssoEchap/stalkerware-indicators/master/samples.csv"))),
]
KEY = os.environ.get("ABUSE_CH_KEY", "").strip()
if KEY:
    SOURCES.append(("malwarebazaar", lambda: hashes(get(f"https://mb-api.abuse.ch/v2/files/exports/{KEY}/recent.csv"))))


def main(out_bin, out_json, genuine=None, own=None):
    all_, per = set(), {}
    for name, fetch in SOURCES:
        try:
            got = fetch()
        except Exception as e:  # never print the address: it can hold the key
            print(f"::warning::{name}: not available ({type(e).__name__})")
            got = set()
        per[name] = len(got)
        all_ |= got
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "known_good.txt"), "rb") as f:
        known = hashes(f.read())
    fp = set(known)
    if genuine:
        with open(genuine, "rb") as f:
            fp |= hashes(f.read())
    good = known | (fp & all_)
    print("honest programs that were on a public list:", len(good - known))
    if own:
        with open(own) as f:
            for line in f:
                h = bytes.fromhex(line.split()[0])
                if h in all_ and h not in fp:
                    print(f"::error title=A file of our own apps is on a public virus list::{line.strip()} Left out of the list. Check it, then add it to virusfix/tools/known_good.txt")
                    all_.discard(h)
    fp.add(bytes.fromhex("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"))
    all_ -= fp
    print("per source:", per, "false positives removed from:", len(fp), "total:", len(all_))
    if len(all_) < MINIMUM:
        sys.exit(f"Only {len(all_)} signatures: keeping the previous list")
    keys = sorted({h[:8] for h in all_})
    now = int(datetime.datetime.now(datetime.timezone.utc).timestamp())
    blob = b"VFSG1\n\0\0" + struct.pack("<II", len(keys), now) + b"".join(keys)
    with open(out_bin, "wb") as f:
        f.write(blob)
    import hashlib
    with open(out_json, "w") as f:
        json.dump({"count": len(keys), "date": now, "size": len(blob), "sha256": hashlib.sha256(blob).hexdigest(), "sources": per, "good": sorted(h.hex() for h in good)}, f, indent=1)


if __name__ == "__main__":
    main(*sys.argv[1:4])
