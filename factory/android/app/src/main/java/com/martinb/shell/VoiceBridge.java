package com.martinb.shell;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * Apps with a narrator only (mb-config.json voice:true): window.MBVoice reads text aloud with the phone's own
 * text-to-speech engine, because Android's WebView has no speechSynthesis. Attached only to the app's own offline pages.
 *
 *   MBVoice.speak(text, lang, gender, pitch, rate, volume)  lang "fr-CA" / "en-US", gender "f" / "m"
 *   MBVoice.stop()
 *   Road directions (GPS OS): music and podcasts of other apps are turned down while a sentence is said, then come back.
 *   The page is told through window.__mbVoice('start' | 'done').
 *   Road directions are played here and not by the voice engine: the engine closes the sound as soon as the last word is
 *   handed over, and the end of the sentence can still be on its way to the speaker or the car's Bluetooth (see Line).
 */
final class VoiceBridge {
    private static final byte[] END = new byte[0];
    private final WebView web;
    private TextToSpeech tts;
    private volatile boolean ready;
    private final boolean road; // directions on the road, not a narrator
    private final AudioManager sound;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable musicBack = this::giveBack;
    private AudioFocusRequest quieter;
    private boolean quiet = false;
    private volatile int said = 0;
    private final File spare; // the engine insists on writing a file too
    private volatile Line line; // the sentence being played here

    VoiceBridge(Context ctx, WebView web, boolean road) {
        this.web = web;
        this.road = road;
        spare = new File(ctx.getApplicationContext().getCacheDir(), "voice.wav");
        sound = (AudioManager) ctx.getApplicationContext().getSystemService(Context.AUDIO_SERVICE);
        tts = new TextToSpeech(ctx.getApplicationContext(), status -> {
            ready = status == TextToSpeech.SUCCESS;
            if (!ready || tts == null) return;
            if (road) tts.setAudioAttributes(guidance());
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String id) {
                    if (of(id) == null) tell("start");
                }

                @Override
                public void onBeginSynthesis(String id, int rate, int format, int channels) {
                    Line l = of(id);
                    if (l != null) l.begin(rate, format, channels);
                }

                @Override
                public void onAudioAvailable(String id, byte[] audio) {
                    Line l = of(id);
                    if (l != null) l.add(audio);
                }

                @Override
                public void onDone(String id) {
                    Line l = of(id);
                    if (l != null) {
                        if (l.heard()) l.add(END);
                        else direct(l);
                        return;
                    }
                    over(id);
                    tell("done");
                }

                @Override
                public void onStop(String id, boolean interrupted) {
                    over(id);
                }

                @Override
                public void onError(String id) {
                    Line l = of(id);
                    if (l != null) {
                        if (l.heard()) l.add(END);
                        else direct(l);
                        return;
                    }
                    over(id);
                    tell("done");
                }
            });
        });
    }

    private static AudioAttributes guidance() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    }

    /** Asks Android to turn the other apps' sound down for one sentence. Never pauses them. A refusal (a phone call) changes nothing. */
    @SuppressWarnings("deprecation")
    private synchronized void turnDown() {
        main.removeCallbacks(musicBack);
        if (!road || quiet || sound == null) return;
        try {
            int r;
            if (Build.VERSION.SDK_INT >= 26) {
                if (quieter == null) quieter = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(guidance()).setOnAudioFocusChangeListener(c -> { }, main).build();
                r = sound.requestAudioFocus(quieter);
            } else r = sound.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            quiet = r == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        } catch (RuntimeException ignored) { }
    }

    /** The sentence is over: the music comes back a moment later, unless the next sentence has begun. */
    private void over(String id) {
        if (road && ("mb" + said).equals(id)) { main.removeCallbacks(musicBack); main.postDelayed(musicBack, 700); }
    }

    @SuppressWarnings("deprecation")
    private synchronized void giveBack() {
        if (!quiet) return;
        quiet = false;
        try {
            if (Build.VERSION.SDK_INT >= 26) sound.abandonAudioFocusRequest(quieter);
            else sound.abandonAudioFocus(null);
        } catch (RuntimeException ignored) { }
    }

    @JavascriptInterface
    public boolean ready() {
        return ready;
    }

    @JavascriptInterface
    public void speak(String text, String lang, String gender, double pitch, double rate, double volume) {
        if (!ready || tts == null || text == null || text.isEmpty()) {
            tell("done");
            return;
        }
        try {
            Locale want = Locale.forLanguageTag(lang == null || lang.isEmpty() ? "fr-CA" : lang);
            int r = tts.setLanguage(want);
            if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(new Locale(want.getLanguage()));
            }
            // Some engines name their voices "…female…" / "…male…": use one when it exists, else the pitch does the work.
            Set<Voice> voices = tts.getVoices();
            if (voices != null && gender != null) {
                for (Voice v : voices) {
                    if (v == null || v.getLocale() == null || v.isNetworkConnectionRequired()) continue;
                    if (!v.getLocale().getLanguage().equals(want.getLanguage())) continue;
                    String n = v.getName() == null ? "" : v.getName().toLowerCase(Locale.ROOT);
                    boolean fem = n.contains("female");
                    boolean mal = !fem && n.contains("male");
                    if (("f".equals(gender) && fem) || ("m".equals(gender) && mal)) {
                        tts.setVoice(v);
                        break;
                    }
                }
            }
            tts.setPitch((float) pitch);
            tts.setSpeechRate((float) rate);
            Bundle b = new Bundle();
            b.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, (float) volume);
            String id = "mb" + (++said);
            Line old = line;
            line = null;
            if (old != null) old.close();
            turnDown();
            if (road) {
                tts.stop();
                Line l = new Line(id, text, b);
                line = l;
                if (tts.synthesizeToFile(text, b, spare, id) == TextToSpeech.SUCCESS) return;
                line = null;
            }
            if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, b, id) != TextToSpeech.SUCCESS) { over(id); tell("done"); }
        } catch (Throwable t) {
            over("mb" + said);
            tell("done");
        }
    }

    @JavascriptInterface
    public void stop() {
        Line l = line;
        line = null;
        if (l != null) l.close();
        try {
            if (tts != null) tts.stop();
        } catch (Throwable ignored) {
        }
        over("mb" + said);
    }

    void shutdown() {
        main.removeCallbacks(musicBack);
        Line l = line;
        line = null;
        if (l != null) l.close();
        giveBack();
        try {
            if (tts != null) {
                tts.stop();
                tts.shutdown();
            }
        } catch (Throwable ignored) {
        }
        tts = null;
    }

    private Line of(String id) {
        Line l = line;
        return l != null && l.id.equals(id) ? l : null;
    }

    /** This engine gave no sound to play here: it says the sentence itself, as before. */
    private void direct(Line l) {
        if (line != l) return;
        line = null;
        l.close();
        try {
            if (tts != null && tts.speak(l.text, TextToSpeech.QUEUE_FLUSH, l.how, l.id) == TextToSpeech.SUCCESS) return;
        } catch (Throwable ignored) {
        }
        over(l.id);
        tell("done");
    }

    /**
     * One sentence, played as the engine makes it. A second of sound too faint to hear follows the last word in the same
     * stream, so whatever the speaker, the car or Android cuts at the end of a sound is never a word. "done" comes when
     * the last word is out.
     */
    private final class Line extends Thread {
        static final int TAIL = 1000; // ms
        final String id, text;
        final Bundle how;
        private final LinkedBlockingQueue<byte[]> in = new LinkedBlockingQueue<>();
        private volatile boolean any, closed;
        private int rate, format, channels;

        Line(String id, String text, Bundle how) {
            super("voice");
            this.id = id;
            this.text = text;
            this.how = how;
        }

        synchronized void begin(int rate, int format, int channels) {
            if (this.rate != 0 || closed) return;
            this.rate = rate;
            this.format = format;
            this.channels = Math.max(1, channels);
            start();
        }

        void add(byte[] audio) {
            if (audio != END && audio.length > 0) any = true;
            in.add(audio);
        }

        boolean heard() {
            return any && rate != 0;
        }

        void close() {
            closed = true;
            in.add(END);
        }

        @Override
        public void run() {
            AudioTrack t = null;
            boolean told = false;
            try {
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
                int mask = channels == 1 ? AudioFormat.CHANNEL_OUT_MONO : AudioFormat.CHANNEL_OUT_STEREO;
                int frame = channels * (format == AudioFormat.ENCODING_PCM_8BIT ? 1 : format == AudioFormat.ENCODING_PCM_FLOAT ? 4 : 2);
                // half a second ready before the first word: a slow phone's voice must not break off while the next words are made
                t = new AudioTrack(guidance(), new AudioFormat.Builder().setSampleRate(rate).setEncoding(format).setChannelMask(mask).build(),
                        Math.max(AudioTrack.getMinBufferSize(rate, mask, format), rate / 2 * frame), AudioTrack.MODE_STREAM, AudioManager.AUDIO_SESSION_ID_GENERATE);
                long words = 0;
                while (!closed) {
                    byte[] a = in.poll(10, TimeUnit.SECONDS);
                    if (a == null || a == END) break;
                    if (t.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                        t.play();
                        tell("start");
                    }
                    if (!put(t, a)) break;
                    words += a.length / frame;
                }
                byte[] tail = hush(rate * TAIL / 1000 * frame);
                int at = 0, step = Math.max(frame, rate / 20 * frame);
                while (!closed && at < tail.length) { // little by little, so the page hears about the last word in time
                    int n = t.write(tail, at, Math.min(step, tail.length - at));
                    if (n <= 0) break;
                    at += n;
                    if (!told && out(t) >= words) {
                        told = true;
                        finish();
                    }
                }
                if (!closed) t.stop(); // plays what is left
                long all = words + at / frame, last = -1;
                for (int still = 0; !closed && still < 25 && out(t) < all; ) {
                    long now = out(t);
                    if (!told && now >= words) {
                        told = true;
                        finish();
                    }
                    still = now == last ? still + 1 : 0;
                    last = now;
                    Thread.sleep(20);
                }
            } catch (Throwable ignored) {
            } finally {
                if (!told) finish();
                try {
                    if (t != null) t.release();
                } catch (Throwable ignored) {
                }
            }
        }

        private long out(AudioTrack t) {
            return t.getPlaybackHeadPosition() & 0xffffffffL;
        }

        private boolean put(AudioTrack t, byte[] a) {
            for (int i = 0; i < a.length && !closed; ) {
                int n = t.write(a, i, Math.min(4096, a.length - i));
                if (n <= 0) return false;
                i += n;
            }
            return true;
        }

        /** Real samples (-60 dB), since some car radios fall asleep on pure silence. */
        private byte[] hush(int size) {
            byte[] b = new byte[size];
            if (format == AudioFormat.ENCODING_PCM_16BIT) {
                ByteBuffer w = ByteBuffer.wrap(b).order(ByteOrder.nativeOrder());
                java.util.Random any = new java.util.Random(7);
                while (w.remaining() >= 2) w.putShort((short) (any.nextInt(65) - 32));
            } else if (format == AudioFormat.ENCODING_PCM_8BIT) java.util.Arrays.fill(b, (byte) 0x80);
            return b;
        }

        private void finish() {
            if (line != this) return; // stopped, or the next sentence is on
            line = null;
            over(id);
            tell("done");
        }
    }

    private void tell(final String what) {
        web.post(() -> {
            try {
                web.evaluateJavascript("window.__mbVoice&&window.__mbVoice('" + what + "')", null);
            } catch (Throwable ignored) {
            }
        });
    }
}
