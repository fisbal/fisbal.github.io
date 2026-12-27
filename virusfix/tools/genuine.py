#!/usr/bin/env python3
"""genuine.py <out.txt> [folder...]: fingerprints (SHA-256) of the programs of a clean computer, one per line. Run on GitHub's own
Windows machine: Windows itself and the well-known software installed there. Public virus lists sometimes name such a file
because a virus brought it along. Nothing is run, and only fingerprints are written.
The programs of Windows itself are always all read; the other software for a limited time, always in the same order."""
import hashlib, os, sys, time
from concurrent.futures import ThreadPoolExecutor

FIRST = ["C:\\Windows\\System32", "C:\\Windows\\SysWOW64", "C:\\Program Files\\Windows Defender"]
ROOTS = ["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)", "C:\\hostedtoolcache", "C:\\tools", "C:\\ProgramData"]
EXT = (".exe", ".dll", ".sys", ".cpl", ".scr", ".ocx", ".node", ".pyd", ".msi")
MINUTES = 8
LARGE = 64 << 20
SKIP = {"winsxs", "softwaredistribution", "servicing", "temp"}


def files(roots):
    for r in roots:
        for d, sub, names in os.walk(r):
            sub[:] = [x for x in sub if x.lower() not in SKIP]
            for n in names:
                if n.lower().endswith(EXT):
                    yield os.path.join(d, n)


def digest(p, until=None):
    try:
        if until and (time.time() > until or os.path.getsize(p) > LARGE):
            return None
        with open(p, "rb") as f:
            return hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(f.read()).hexdigest()
    except OSError:
        return None


if __name__ == "__main__":
    out = set()
    with ThreadPoolExecutor(16) as x:
        out |= set(x.map(digest, files(sys.argv[2:] or FIRST)))
        print(len(out), "in the first folders", flush=True)
        if not sys.argv[2:]:
            more = sorted(files(ROOTS), key=lambda p: hashlib.md5(p.lower().encode()).digest())
            until = time.time() + MINUTES * 60
            got = list(x.map(lambda p: digest(p, until), more))
            print(sum(1 for h in got if h), "read of", len(more), "in the others")
            out |= set(got)
    out.discard(None)
    with open(sys.argv[1], "w") as f:
        f.write("\n".join(sorted(out)) + "\n")
    print(len(out), "different program files")
