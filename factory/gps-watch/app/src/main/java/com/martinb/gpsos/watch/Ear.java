package com.martinb.gpsos.watch;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.Looper;

import java.util.Arrays;

/**
 * Records one sentence with the watch's own microphone and stops by itself when the person stops. The sound goes to Kelali OS on
 * the phone (/k/ear: 16000 mu-law bytes a second) and nowhere else; nothing is written down on the watch.
 */
final class Ear {
    interface Done { void heard(byte[] sound); } // null = the microphone can't be used, empty = nobody spoke

    static final int RATE = 16000, SLICE = 320; // 20 ms
    private static final int LONGEST = RATE * 6; // one message of the watch link holds about 100 KB
    private final Handler main = new Handler(Looper.getMainLooper());
    /** One recording. A new one never mixes with one that is still closing. */
    private static final class Run { volatile boolean on = true, enough; }
    private volatile Run now;
    volatile float level; // 0..1, for the picture

    /** Decides, slice by slice, when the sentence is over. */
    static final class Cut {
        private double floor = -1;
        private int n, loud, quiet, slices;
        boolean spoke;
        float level;

        /** true = stop now. */
        boolean end(short[] s, int len) {
            double m = 0, e = 0;
            for (int i = 0; i < len; i++) m += s[i];
            m /= len;
            for (int i = 0; i < len; i++) e += (s[i] - m) * (s[i] - m);
            e = Math.sqrt(e / len);
            slices++;
            if (slices <= 5) return false; // the click of the microphone starting
            floor = floor < 0 ? e : e < floor ? floor * .8 + e * .2 : floor * 1.004; // the noise around, followed slowly upwards
            floor = Math.max(floor, 12);
            boolean voice = e > floor * 2.6 && e > 90;
            level = (float) Math.max(0, Math.min(1, Math.log10(Math.max(1, e / floor)) / 1.5));
            if (voice) { loud++; quiet = 0; if (loud >= 6) spoke = true; } else { quiet++; if (!spoke && quiet > 8) loud = 0; }
            if (spoke) return quiet >= 50;      // one second of silence after the words
            return slices >= 250;               // five seconds and not a word
        }
    }

    static byte mulaw(int s) {
        int sign = s < 0 ? 0x80 : 0;
        s = Math.min(32635, Math.abs(s)) + 132;
        int e = 24 - Integer.numberOfLeadingZeros(s);
        return (byte) ~(sign | e << 4 | s >> e + 3 & 15);
    }

    @SuppressLint("MissingPermission") // MainActivity asks for it first
    void listen(Done done) {
        if (busy()) return;
        Run me = now = new Run();
        new Thread(() -> {
            byte[] out = new byte[LONGEST];
            int n = 0;
            Cut cut = new Cut();
            AudioRecord r = null;
            try {
                int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                r = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, RATE));
                if (r.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException();
                r.startRecording();
                short[] s = new short[SLICE];
                while (me.on && !me.enough && n + SLICE <= LONGEST) {
                    int got = r.read(s, 0, SLICE);
                    if (got < SLICE) throw new IllegalStateException();
                    for (int i = 0; i < SLICE; i++) out[n++] = mulaw(s[i]);
                    boolean end = cut.end(s, SLICE);
                    level = cut.level;
                    if (end) break;
                }
            } catch (RuntimeException e) {
                n = -1;
            } finally {
                if (r != null) { try { r.stop(); } catch (RuntimeException ignored) { } r.release(); }
            }
            boolean wanted = me.on;
            me.on = false;
            if (now == me) level = 0;
            byte[] sound = n < 0 ? null : cut.spoke ? Arrays.copyOf(out, n) : new byte[0];
            if (wanted) main.post(() -> done.heard(sound));
        }, "ear").start();
    }

    /** The person went to another screen: what was recorded is thrown away. */
    void stop() { Run r = now; if (r != null) r.on = false; }

    /** The microphone is touched again: that was all, go and look. */
    void enough() { Run r = now; if (r != null) r.enough = true; }

    boolean busy() { Run r = now; return r != null && r.on; }
}
