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
    public final float limit;        // the score from which the word counts as heard, for a voice it does not know

    // The owner's own way of saying it (teaching, WakeService): a few patterns of what the network saw, never the sound itself.
    static final int SEE = 54, AFTER = 5, LONG = 32, BEGIN = 18; // steps of 20 ms: looked at, of these after the highest score, kept of a word, from where
    private final float[] mid, wide; // how the network's values usually are: patterns are compared against that
    private final float mine, weight, floor;
    final int print;                 // patterns belong to this very network
    private final float[][] seen;    // the network's last values, a ring
    private final float[] marks = new float[2 * AFTER + 1];
    private long steps;
    private float[][][] own;
    float[][] caught;                // the last thing that could have been the word, as a pattern; the teacher takes it and sets null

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
            if (f.readInt() != 0x4B454C32) throw new IOException("not a word file");
            c = f.readInt(); n = f.readInt(); limit = f.readFloat();
            k = new int[n]; d = new int[n];
            for (int b = 0; b < n; b++) { k[b] = f.readInt(); d[b] = f.readInt(); }
            in = read(f, c, 5 * MEL); inB = read(f, c);
            dw = new float[n][][]; dwB = new float[n][]; pw = new float[n][][]; pwB = new float[n][];
            for (int b = 0; b < n; b++) { dw[b] = read(f, c, k[b]); dwB[b] = read(f, c); pw[b] = read(f, c, c); pwB[b] = read(f, c); }
            out = read(f, c); outB = f.readFloat();
            mid = read(f, c); wide = read(f, c); mine = f.readFloat(); weight = f.readFloat(); floor = f.readFloat();
        }
        print = java.util.Arrays.hashCode(out); seen = new float[SEE][c];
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
        have = 0; frame = 0; steps = 0; caught = null; last = before = best = -99; java.util.Arrays.fill(marks, -99);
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
            System.arraycopy(x, 0, seen[(int) (steps++ % SEE)], 0, c);
            System.arraycopy(marks, 1, marks, 0, 2 * AFTER); marks[2 * AFTER] = m;
            if (own == null && m > limit) yes = true;
            // a top in the score, 0.1 s ago: compare it with the owner's own words
            float top = marks[AFTER]; if (top <= -1) continue;
            boolean high = true; for (float q : marks) if (q > top) { high = false; break; }
            if (!high) continue;
            float[][] w = look();
            if (own != null && top - weight * far(own, w) > mine) yes = true;
            if (top > floor && w.length == SEE) caught = java.util.Arrays.copyOfRange(w, BEGIN, BEGIN + LONG);
        }
        return yes;
    }

    /** The last second as the network saw it, oldest first, each step brought to length 1. */
    private float[][] look() {
        int l = (int) Math.min(SEE, steps); float[][] w = new float[l][c];
        for (int i = 0; i < l; i++) {
            float[] v = seen[(int) ((steps - l + i) % SEE)]; double e = 0;
            for (int j = 0; j < c; j++) { w[i][j] = (v[j] - mid[j]) / wide[j]; e += w[i][j] * w[i][j]; }
            float q = (float) (1 / (Math.sqrt(e) + 1e-6)); for (int j = 0; j < c; j++) w[i][j] *= q;
        }
        return w;
    }

    /** How far this is from the owner's words: the mean of the two nearest. 0 = the same. */
    static float far(float[][][] own, float[][] w) {
        float a = 9, b = 9;
        for (float[][] o : own) { float f = far(o, w); if (f < a) { b = a; a = f; } else if (f < b) b = f; }
        return own.length == 1 ? a : (a + b) / 2;
    }

    /** One pattern laid on the sound, a little faster or slower where it has to be (dynamic time warping). */
    static float far(float[][] o, float[][] w) {
        int l = w.length; float[] now = new float[l], was = new float[l];
        for (int i = 0; i < o.length; i++) {
            for (int j = 0; j < l; j++) {
                float v = 1; for (int q = 0; q < o[i].length; q++) v -= o[i][q] * w[j][q];
                now[j] = i == 0 ? v : v + Math.min(was[j], Math.min(j > 0 ? was[j - 1] : 1e9f, j > 1 ? was[j - 2] : 1e9f));
            }
            float[] t = was; was = now; now = t;
        }
        float m = 1e9f; for (float v : was) m = Math.min(m, v);
        return m / o.length;
    }

    /** The owner's words from now on, null = any voice. */
    void know(float[][][] words) { own = words; }
    boolean knows() { return own != null; }

    void keep(java.io.File f, float[][][] words) throws IOException {
        try (java.io.DataOutputStream o = new java.io.DataOutputStream(new java.io.BufferedOutputStream(new java.io.FileOutputStream(f)))) {
            o.writeInt(print); o.writeInt(words.length); for (float[][] w : words) for (float[] v : w) for (float q : v) o.writeFloat(q);
        }
    }

    /** False: nothing there, or from another version of the network. */
    boolean load(java.io.File f) {
        own = null; if (!f.exists()) return false;
        try (DataInputStream i = new DataInputStream(new java.io.BufferedInputStream(new java.io.FileInputStream(f)))) {
            if (i.readInt() != print) return false;
            int l = i.readInt(); if (l < 1 || l > 8) return false;
            float[][][] w = new float[l][][]; for (int q = 0; q < l; q++) w[q] = read(i, LONG, c);
            own = w; return true;
        } catch (IOException e) { return false; }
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
