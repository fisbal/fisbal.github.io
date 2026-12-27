#!/usr/bin/env python3
"""genuine.py <out.txt> [folder...]: fingerprints (SHA-256) of the programs of a clean computer, one per line. Run on GitHub's own
Windows machine: Windows itself and the well-known software installed there. Public virus lists sometimes name such a file
because a virus brought it along. Nothing is run, and only fingerprints are written."""
import hashlib, os, sys
from concurrent.futures import ThreadPoolExecutor

ROOTS = ["C:\\Windows", "C:\\Program Files", "C:\\Program Files (x86)", "C:\\hostedtoolcache", "C:\\tools", "C:\\ProgramData"]
EXT = (".exe", ".dll", ".sys", ".cpl", ".scr", ".ocx", ".node", ".pyd", ".msi")
SKIP = {"winsxs", "softwaredistribution", "servicing", "temp"}


def files(roots):
    for r in roots:
        for d, sub, names in os.walk(r):
            sub[:] = [x for x in sub if x.lower() not in SKIP]
            for n in names:
                if n.lower().endswith(EXT):
                    yield os.path.join(d, n)


def digest(p):
    try:
        with open(p, "rb") as f:
            return hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(f.read()).hexdigest()
    except OSError:
        return None


if __name__ == "__main__":
    with ThreadPoolExecutor(16) as x:
        out = {h for h in x.map(digest, files(sys.argv[2:] or ROOTS), chunksize=1) if h}
    with open(sys.argv[1], "w") as f:
        f.write("\n".join(sorted(out)) + "\n")
    print(len(out), "different program files")
