package com.martinb.shell;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Kelali OS only: hears one word, "Kelali", in a stream of sound. Everything happens in here, on the phone: no internet, no library.
 * A small network of our own, taught with made voices (factory/gps-wake has how). About 3 million multiplications a second.
 * Plain Java without Android, so the same code is tested on a computer (factory/gps-wake/WakeCheck.java).
 */
public final class WakeNet {
    static final int RATE = 16000, WIN = 400, HOP = 160, FFT = 512, MEL = 40;
    private final int c, n;
    private final int[] k, d;
    private final float[][] in;      // [c][5 * MEL], oldest frame first
    private final float[] inB;
    private final float[][][] dw;    // [block][c][k]
    private final float[][] dwB, pwB;
    private final float[][][] pw;    // [block][c][c]
    private final float[] out;
    private final float outB;
    public final float limit;        // the score from which the word counts as heard

    private final float[] hann = new float[WIN], sound = new float[WIN], re = new float[FFT], im = new float[FFT], cos = new float[FFT / 2], sin = new float[FFT / 2];
    private final float[][] bank = new float[MEL][];
    private final int[] from = new int[MEL];
    private int have;
    private final float[][] frames = new float[5][MEL];
    private int frame;
    private final float[][][] past;  // [block][place in the ring][c]
    private final int[] at;
    private float[] x, y;
    private float last, before;
    float best;                      // the highest score since clear(), for the tests

    public WakeNet(InputStream file) throws IOException {
        try (DataInputStream f = new DataInputStream(new java.io.BufferedInputStream(file))) {
            if (f.readInt() != 0x4B454C31) throw new IOException("not a word file");
            c = f.readInt(); n = f.readInt(); limit = f.readFloat();
            k = new int[n]; d = new int[n];
            for (int b = 0; b < n; b++) { k[b] = f.readInt(); d[b] = f.readInt(); }
            in = read(f, c, 5 * MEL); inB = read(f, c);
            dw = new float[n][][]; dwB = new float[n][]; pw = new float[n][][]; pwB = new float[n][];
            for (int b = 0; b < n; b++) { dw[b] = read(f, c, k[b]); dwB[b] = read(f, c); pw[b] = read(f, c, c); pwB[b] = read(f, c); }
            out = read(f, c); outB = f.readFloat();
        }
        past = new float[n][][]; at = new int[n];
        for (int b = 0; b < n; b++) past[b] = new float[(k[b] - 1) * d[b] + 1][c];
        x = new float[c]; y = new float[c];
        for (int i = 0; i < WIN; i++) hann[i] = (float) (.5 - .5 * Math.cos(2 * Math.PI * i / (WIN - 1)));
        for (int i = 0; i < FFT / 2; i++) { cos[i] = (float) Math.cos(2 * Math.PI * i / FFT); sin[i] = (float) -Math.sin(2 * Math.PI * i / FFT); }
        double a = mel(60), z = mel(7600);
        for (int m = 0; m < MEL; m++) {
            double l = hz(a + (z - a) * m / (MEL + 1)), o = hz(a + (z - a) * (m + 1) / (MEL + 1)), r = hz(a + (z - a) * (m + 2) / (MEL + 1));
            int s = -1, e = -1; float[] w = new float[FFT / 2 + 1];
            for (int i = 0; i <= FFT / 2; i++) {
                double h = i * (double) RATE / FFT; w[i] = (float) Math.max(0, Math.min((h - l) / (o - l), (r - h) / (r - o)));
                if (w[i] > 0) { if (s < 0) s = i; e = i; }
            }
            from[m] = Math.max(0, s); bank[m] = s < 0 ? new float[0] : java.util.Arrays.copyOfRange(w, s, e + 1);
        }
        clear();
    }

    private static double mel(double f) { return 2595 * Math.log10(1 + f / 700); }
    private static double hz(double m) { return 700 * (Math.pow(10, m / 2595) - 1); }
    private static float[] read(DataInputStream f, int a) throws IOException { float[] v = new float[a]; for (int i = 0; i < a; i++) v[i] = f.readFloat(); return v; }
    private static float[][] read(DataInputStream f, int a, int b) throws IOException { float[][] v = new float[a][]; for (int i = 0; i < a; i++) v[i] = read(f, b); return v; }

    /** Forgets what it heard: a new recording begins. The pause before it counts as silence. */
    public void clear() {
        have = 0; frame = 0; last = before = best = -99;
        for (float[] f : frames) java.util.Arrays.fill(f, 0);
        for (float[][] p : past) for (float[] q : p) java.util.Arrays.fill(q, 0);
    }

    /** Takes the next sound, in pieces of any length. True: the word was said. */
    public boolean hear(short[] s, int len) {
        boolean yes = false;
        for (int i = 0; i < len; i++) {
            sound[have++] = s[i] / 32768f;
            if (have < WIN) continue;
            float v = step();
            System.arraycopy(sound, HOP, sound, 0, WIN - HOP); have = WIN - HOP;
            if (Float.isNaN(v)) continue;
            float m = (v + last + before) / 3; before = last; last = v; // three steps together: one alone is a click or chance
            if (m > best) best = m;
            if (m > limit) yes = true;
        }
        return yes;
    }

    /** One more frame of sound; every second one gives a score, the others NaN. */
    float step() {
        for (int i = 0; i < FFT; i++) { re[i] = i < WIN ? sound[i] * hann[i] : 0; im[i] = 0; }
        fft();
        float[] f = frames[frame % 5];
        for (int m = 0; m < MEL; m++) {
            float e = 0; float[] w = bank[m]; int o = from[m];
            for (int i = 0; i < w.length; i++) e += w[i] * (re[o + i] * re[o + i] + im[o + i] * im[o + i]);
            f[m] = (float) Math.log(e + 1e-4f) / 4 + .5f;
        }
        int now = frame++;
        if ((now & 1) == 1) return Float.NaN;
        for (int j = 0; j < c; j++) {
            float v = inB[j]; float[] w = in[j];
            for (int t = 0; t < 5; t++) { float[] g = frames[(now + 1 + t) % 5]; for (int m = 0, o = t * MEL; m < MEL; m++) v += w[o + m] * g[m]; }
            x[j] = Math.max(0, v);
        }
        for (int b = 0; b < n; b++) {
            float[][] p = past[b]; int l = p.length;
            System.arraycopy(x, 0, p[at[b]], 0, c);
            java.util.Arrays.fill(y, 0);
            for (int i = 0; i < k[b]; i++) { float[] q = p[((at[b] - (k[b] - 1 - i) * d[b]) % l + l) % l]; for (int j = 0; j < c; j++) y[j] += dw[b][j][i] * q[j]; }
            at[b] = (at[b] + 1) % l;
            for (int j = 0; j < c; j++) y[j] = Math.max(0, y[j] + dwB[b][j]);
            for (int j = 0; j < c; j++) { float v = pwB[b][j]; float[] w = pw[b][j]; for (int i = 0; i < c; i++) v += w[i] * y[i]; x[j] = Math.max(0, x[j] + v); }
        }
        float v = outB; for (int j = 0; j < c; j++) v += out[j] * x[j];
        return v;
    }

    private void fft() {
        for (int i = 1, j = 0; i < FFT; i++) {
            int b = FFT >> 1; for (; (j & b) != 0; b >>= 1) j ^= b; j ^= b;
            if (i < j) { float t = re[i]; re[i] = re[j]; re[j] = t; }
        }
        for (int l = 2; l <= FFT; l <<= 1) for (int i = 0, h = l / 2, s = FFT / l; i < FFT; i += l) for (int j = 0; j < h; j++) {
            int p = i + j, q = p + h; float a = re[q] * cos[j * s] - im[q] * sin[j * s], b = re[q] * sin[j * s] + im[q] * cos[j * s];
            re[q] = re[p] - a; im[q] = im[p] - b; re[p] += a; im[p] += b;
        }
    }
}
