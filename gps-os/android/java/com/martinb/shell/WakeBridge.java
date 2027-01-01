package com.martinb.shell;

import android.Manifest;
import android.app.Activity;
import android.app.Application;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;

/**
 * Kelali OS only: window.MBWake, the choice "open when I say Kelali" (gps-os/wake.js).
 *
 *   MBWake.state()                 {on, always, mic, over, listening, heard}
 *   MBWake.set(on, always, lang)   asks for the microphone the first time
 *   MBWake.over()                  Android's page "Display over other apps", needed to open while another app is used
 *   MBWake.test(seconds)           listens for a moment with the app open, 0 = stop
 *   MBWake.teach(seconds)          learns the owner's voice: state() has teaching, learned (of 4) and knows
 *   MBWake.hide()                  Android's switch for the notification that stays; state() has hidden
 *   MBWake.take()                  true once, just after the word opened the app
 */
public final class WakeBridge implements Application.ActivityLifecycleCallbacks {
    private static final int REQ = 7410;
    private final Activity act;

    WakeBridge(Activity act) { this.act = act; act.getApplication().registerActivityLifecycleCallbacks(this); }

    @JavascriptInterface
    public String state() {
        try {
            return new JSONObject().put("on", WakeService.wanted(act)).put("always", WakeService.prefs(act).getBoolean("always", false)).put("mic", WakeService.mic(act))
                    .put("over", Build.VERSION.SDK_INT < 29 || Settings.canDrawOverlays(act)).put("running", WakeService.running).put("listening", WakeService.listening).put("heard", WakeService.heard)
                    .put("teaching", WakeService.teaching).put("learned", WakeService.learned).put("knows", WakeService.mine(act).exists()).put("hidden", WakeService.hidden(act)).toString();
        } catch (JSONException e) { return "{}"; }
    }

    @JavascriptInterface
    public void set(boolean on, boolean always, String lang) {
        WakeService.prefs(act).edit().putBoolean("on", on).putBoolean("always", always).putString("lang", lang == null ? "" : lang).apply();
        act.runOnUiThread(() -> {
            if (!on) { WakeService.tryUntil = 0; WakeService.teaching = false; WakeService.mine(act).delete(); // the pattern of the voice goes with it
                if (WakeService.running) act.stopService(new Intent(act, WakeService.class)); return; }
            if (WakeService.running) { WakeService.changed(); return; }
            if (WakeService.mic(act)) { WakeService.begin(act); return; }
            ArrayList<String> p = new ArrayList<>(); p.add(Manifest.permission.RECORD_AUDIO);
            if (Build.VERSION.SDK_INT >= 33) p.add(Manifest.permission.POST_NOTIFICATIONS);
            act.requestPermissions(p.toArray(new String[0]), REQ); // the answer shows in onActivityResumed
        });
    }

    @JavascriptInterface
    public void over() {
        act.runOnUiThread(() -> { try { act.startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + act.getPackageName()))); } catch (RuntimeException ignored) { } });
    }

    @JavascriptInterface
    public void test(int seconds) { WakeService.teaching = false; WakeService.tryUntil = seconds > 0 ? SystemClock.elapsedRealtime() + Math.min(60, seconds) * 1000L : 0; WakeService.changed(); }

    @JavascriptInterface
    public void teach(int seconds) { WakeService.learned = 0; WakeService.teaching = true; WakeService.tryUntil = SystemClock.elapsedRealtime() + Math.min(60, seconds) * 1000L; WakeService.changed(); }

    @JavascriptInterface
    public void hide() { act.runOnUiThread(() -> { try { act.startActivity(WakeService.hide(act)); } catch (RuntimeException ignored) { } }); }

    @JavascriptInterface
    public boolean take() {
        long t = WakeService.heardAt; WakeService.heardAt = -1;
        return t > 0 && SystemClock.elapsedRealtime() - t < 30000;
    }

    @Override public void onActivityResumed(Activity a) { if (a == act) { WakeService.front = true; ((android.app.NotificationManager) act.getSystemService(android.content.Context.NOTIFICATION_SERVICE)).cancel(WakeService.ID_OPEN); if (WakeService.running) WakeService.changed(); else WakeService.begin(act); } }
    @Override public void onActivityPaused(Activity a) { if (a == act) { WakeService.front = false; WakeService.teaching = false; WakeService.tryUntil = 0; WakeService.changed(); } }
    @Override public void onActivityDestroyed(Activity a) { if (a == act) { WakeService.front = false; act.getApplication().unregisterActivityLifecycleCallbacks(this); } }
    @Override public void onActivityCreated(Activity a, Bundle b) { }
    @Override public void onActivityStarted(Activity a) { }
    @Override public void onActivityStopped(Activity a) { }
    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { }
}
