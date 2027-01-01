package com.martinb.shell;

import java.io.BufferedInputStream;
import java.io.FileInputStream;

/** The phone's own listener (gps-os/android WakeNet.java) on a computer: java com.martinb.shell.WakeCheck kelali.bin sound.raw...
 *  raw = 16 bit, 16000 a second, one channel. Prints the seconds at which it heard the word, the highest score, and how fast it was. */
public final class WakeCheck {
    static short[] sound(String name) throws Exception {
        byte[] b; try (BufferedInputStream f = new BufferedInputStream(new FileInputStream(name))) { b = f.readAllBytes(); }
        short[] s = new short[b.length / 2]; for (int j = 0; j < s.length; j++) s[j] = (short) ((b[2 * j] & 255) | b[2 * j + 1] << 8);
        return s;
    }

    static float[][][] teach(WakeNet n, short[] s) {
        java.util.ArrayList<float[][]> w = new java.util.ArrayList<>(); int quiet = 0;
        for (int j = 0; j < s.length; j += 3200) { short[] p = java.util.Arrays.copyOfRange(s, j, Math.min(s.length, j + 3200)); n.hear(p, p.length); if (n.caught != null && j >= quiet) { w.add(n.caught); quiet = j + 11200; } n.caught = null; }
        for (int i = 0; i < w.size(); i++) { StringBuilder o = new StringBuilder("   word " + (i + 1) + " against the others:"); for (float[][] q : w) o.append(String.format(" %.2f", WakeNet.far(w.get(i), q))); System.out.println(o); }
        return w.toArray(new float[0][][]);
    }

    public static void main(String[] a) throws Exception {
        float[][][] own = null; // "teach=file" before the sounds: first learns the words in it, as the phone does
        for (int i = 1; i < a.length; i++) {
            WakeNet n = new WakeNet(new FileInputStream(a[0]));
            if (a[i].startsWith("teach=")) { own = teach(n, sound(a[i].substring(6))); System.out.println(a[i] + ": " + own.length + " words learned"); continue; }
            n.know(own);
            short[] s = sound(a[i]);
            StringBuilder o = new StringBuilder(a[i]).append(':'); long t = System.nanoTime(); float top = -99;
            for (int j = 0; j < s.length; j += 3200) { short[] p = java.util.Arrays.copyOfRange(s, j, Math.min(s.length, j + 3200)); boolean yes = n.hear(p, p.length); top = Math.max(top, n.best); if (yes) { o.append(' ').append(Math.round((j + p.length) / 1600.0) / 10.0); n.clear(); } }
            double ms = (System.nanoTime() - t) / 1e6;
            System.out.println(o + String.format(" | highest %.3f, %.1f s of sound in %.0f ms", top, s.length / 16000.0, ms));
        }
    }
}
