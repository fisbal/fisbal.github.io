#!/usr/bin/env python3
"""Packs the trained decision trees (LightGBM text files) into the one small file VirusFix reads.

  python3 build_model.py out.bin Win32=win32.model:warn:danger Win64=... Dot_Net=...

warn / danger: scores above which a program is shown to the person as a suspicion.
Layout (little-endian): "VFMD1\\0\\0\\0", uint32 models, uint32 measurements; for each model: 8-byte name, float32 warn,
float32 danger, uint32 trees, uint32 splits, uint32 leaves, then trees x (uint32 first split, uint32 first leaf),
float32 limits, float32 leaf values, uint16 measurement, int16 left, int16 right (negative: ~leaf), padded to 4 bytes."""
import struct, sys
import numpy as np


def read(path):
    trees, cur = [], None
    for line in open(path):
        line = line.rstrip("\n")
        if line.startswith("Tree="): cur = {}; trees.append(cur)
        elif line == "end of trees": break
        elif cur is not None and "=" in line: k, v = line.split("=", 1); cur[k] = v
    return trees


def down(limits):
    """The measurements are float32: the largest float32 not above each limit gives exactly the same answer."""
    a = np.asarray(limits, np.float64); f = a.astype(np.float32); over = f.astype(np.float64) > a
    f[over] = np.nextafter(f[over], np.float32(-np.inf)); return f


def pack(name, path, warn, danger):
    first, lim, leaf, feat, left, right = [], [], [], [], [], []
    for t in read(path):
        if int(t.get("num_cat", 0)): raise SystemExit("category splits are not supported")
        first.append((len(feat), len(leaf))); num = lambda k, f: [f(x) for x in t.get(k, "").split()]
        if int(t["num_leaves"]) < 2:  # a tree with one leaf: both sides give it
            lim.append(np.float32(0)); feat.append(0); left.append(-1); right.append(-1); leaf += num("leaf_value", float); continue
        if any((d >> 2) & 3 == 1 for d in num("decision_type", int)): raise SystemExit("zero-as-missing is not supported")
        lim += list(down(num("threshold", float))); feat += num("split_feature", int); left += num("left_child", int); right += num("right_child", int); leaf += num("leaf_value", float)
    out = name.encode().ljust(8, b"\0") + struct.pack("<ffIII", warn, danger, len(first), len(feat), len(leaf))
    out += np.array(first, "<u4").tobytes() + np.array(lim, "<f4").tobytes() + np.array(leaf, "<f4").tobytes() + np.array(feat, "<u2").tobytes() + np.array(left, "<i2").tobytes() + np.array(right, "<i2").tobytes()
    return out + b"\0" * (-len(out) % 4)


if __name__ == "__main__":
    models = []
    for a in sys.argv[2:]:
        name, rest = a.split("=", 1); path, warn, danger = rest.rsplit(":", 2); models.append(pack(name, path, float(warn), float(danger)))
    data = b"VFMD1\0\0\0" + struct.pack("<II", len(models), 2472) + b"".join(models)
    open(sys.argv[1], "wb").write(data); print(sys.argv[1], len(data), "bytes")
