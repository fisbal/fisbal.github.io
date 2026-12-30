package com.martinb.shell;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import java.util.Locale;
import java.util.Set;

/**
 * Apps with a narrator only (mb-config.json voice:true): window.MBVoice reads text aloud with the phone's own
 * text-to-speech engine, because Android's WebView has no speechSynthesis. Attached only to the app's own offline pages.
 *
 *   MBVoice.speak(text, lang, gender, pitch, rate, volume)  lang "fr-CA" / "en-US", gender "f" / "m"
 *   MBVoice.stop()
 *   Road directions (GPS OS): music and podcasts of other apps are turned down while a sentence is said, then come back.
 *   The page is told through window.__mbVoice('start' | 'done').
 */
final class VoiceBridge {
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

    VoiceBridge(Context ctx, WebView web, boolean road) {
        this.web = web;
        this.road = road;
        sound = (AudioManager) ctx.getApplicationContext().getSystemService(Context.AUDIO_SERVICE);
        tts = new TextToSpeech(ctx.getApplicationContext(), status -> {
            ready = status == TextToSpeech.SUCCESS;
            if (!ready || tts == null) return;
            if (road) tts.setAudioAttributes(guidance());
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String id) {
                    tell("start");
                }

                @Override
                public void onDone(String id) {
                    over(id);
                    tell("done");
                }

                @Override
                public void onStop(String id, boolean interrupted) {
                    over(id);
                }

                @Override
                public void onError(String id) {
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
            turnDown();
            if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, b, id) != TextToSpeech.SUCCESS) { over(id); tell("done"); }
        } catch (Throwable t) {
            over("mb" + said);
            tell("done");
        }
    }

    @JavascriptInterface
    public void stop() {
        try {
            if (tts != null) tts.stop();
        } catch (Throwable ignored) {
        }
        over("mb" + said);
    }

    void shutdown() {
        main.removeCallbacks(musicBack);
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

    private void tell(final String what) {
        web.post(() -> {
            try {
                web.evaluateJavascript("window.__mbVoice&&window.__mbVoice('" + what + "')", null);
            } catch (Throwable ignored) {
            }
        });
    }
}
