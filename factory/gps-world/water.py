"""Bakes gps-os/water.png: one repeating patch of sea surface for the water on the map (water.js).
A wind-wave spectrum (Tessendorf, "Simulating Ocean Water", 2001) turned into heights with an inverse FFT, then
pushed sideways so crests are sharp and troughs wide, like real waves. Red and green = slope, blue = height.
Usage: python3 water.py ../../gps-os/water.png"""
import sys
import numpy as np
from PIL import Image

N = 512
rng = np.random.default_rng(11)
k = np.fft.fftfreq(N, 1 / N)
kx, ky = np.meshgrid(k, k)
mag = np.hypot(kx, ky); mag[0, 0] = 1
peak, wind = 6.0, 0.35  # waves per patch at the peak; wind direction (radians)
turn = np.cos(np.arctan2(ky, kx) - wind)
spec = np.exp(-1.1 * (peak / mag) ** 2) / mag ** 3.7 * (0.04 + 0.96 * turn ** 6) * np.exp(-(mag / 90) ** 2)
spec[0, 0] = 0
noise = rng.normal(size=(N, N)) + 1j * rng.normal(size=(N, N))
H = noise * np.sqrt(spec)
real = lambda F: np.fft.ifft2(F).real
h = real(H); s = h.std(); H /= s; h /= s
dx, dy = real(1j * kx / mag * H), real(1j * ky / mag * H)

# choppy: the surface point seen at p came from q with p = q - c * D(q), c < 0; solved with a few steps
from numpy import floor
def at(f, x, y):
    x0, y0 = floor(x).astype(int), floor(y).astype(int); fx, fy = x - x0, y - y0
    g = lambda i, j: f[(y0 + j) % N, (x0 + i) % N]
    return (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy
Y, X = np.mgrid[0:N, 0:N].astype(float)
c, qx, qy = -3.0, X.copy(), Y.copy()
for _ in range(25):
    qx = 0.5 * qx + 0.5 * (X + c * at(dx, qx, qy)); qy = 0.5 * qy + 0.5 * (Y + c * at(dy, qx, qy))
z = at(h, qx, qy)
Z = np.fft.fft2(z) * np.exp(-(mag / 150) ** 2); z = real(Z)
sx, sy = real(2j * np.pi * kx * Z), real(2j * np.pi * ky * Z)
m = 3.2 * np.sqrt((sx ** 2 + sy ** 2).mean() / 2)
u8 = lambda v: np.clip(np.round(v * 127 + 128), 0, 255).astype(np.uint8)
zz = (z - z.mean()) / (3 * z.std())
Image.fromarray(np.dstack([u8(sx / m), u8(sy / m), u8(zz)])).save(sys.argv[1], optimize=True)
