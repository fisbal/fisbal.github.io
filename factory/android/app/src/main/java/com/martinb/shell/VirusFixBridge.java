package com.martinb.shell;

import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.util.List;

/**
 * VirusFix OS page to phone (window.VirusFixAndroid). Attached only when mb-config.json has antivirus:true and the page
 * is the app's own offline content. The page gets its answers through window.VFAndroidEvent(kind, data).
 *   state()          list of known malware (count, date), background check on or off, notifications allowed or not
 *   scan()           checks every app the user installed; events "progress", "app", "done"
 *   cancel()         stops the scan
 *   update()         refreshes the list of known malware; event "updated"
 *   background(on)   the check of newly installed apps (VirusFixJob)
 *   notifications()  asks Android for the right to warn by notification
 *   limits()         what works on this phone and what Android does not allow, for the "What works here" screen
 *   test()           checks VirusFix's own package against the list, timed, and shows a test notification
 *   forget()         forgets the vaccines learned on this phone
 *   language(code)   language of those notifications
 *   appUpdate()      VirusFix's own new version: { phase, version, next, pct, why, silent }; event "appupdate" when it changes
 *   appCheck()       looks for a new version now; appInstall() hands the downloaded one to Android
 */
final class VirusFixBridge {
    private final Activity activity;
    private final WebView web;
    private volatile boolean running, cancelled;

    VirusFixBridge(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        VirusFixJob.schedule(activity, activity.getSharedPreferences(VirusFixEngine.PREFS, Context.MODE_PRIVATE).getBoolean("background", true));
        watchReturn();
    }

    /** The page takes up its work again when Android's own screens (uninstall, settings) close. */
    private void watchReturn() {
        activity.getApplication().registerActivityLifecycleCallbacks(new android.app.Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityResumed(Activity a) { if (a == activity) send("resumed", new JSONObject()); }
            @Override public void onActivityDestroyed(Activity a) { if (a == activity) activity.getApplication().unregisterActivityLifecycleCallbacks(this); }
            @Override public void onActivityCreated(Activity a, android.os.Bundle b) { }
            @Override public void onActivityStarted(Activity a) { }
            @Override public void onActivityPaused(Activity a) { }
            @Override public void onActivityStopped(Activity a) { }
            @Override public void onActivitySaveInstanceState(Activity a, android.os.Bundle b) { }
        });
    }

    void updateChanged(Updater u) { if (u != null) send("appupdate", u.state()); }

    @JavascriptInterface
    public String appUpdate() {
        Updater u = activity instanceof MainActivity ? ((MainActivity) activity).updater() : null;
        return u == null ? "{}" : u.state().toString();
    }

    @JavascriptInterface
    public void appCheck() { activity.runOnUiThread(() -> { Updater u = activity instanceof MainActivity ? ((MainActivity) activity).updater() : null; if (u != null) u.checkIfDue(true); }); }

    @JavascriptInterface
    public void appInstall() { activity.runOnUiThread(() -> { if (activity instanceof MainActivity) ((MainActivity) activity).installUpdate(); }); }

    /** Event "cleaner" { usage, apps, recent }: the clean-up (VirusFixCleaner). */
    @JavascriptInterface
    public void cleaner() {
        new Thread(() -> {
            JSONObject o = new JSONObject();
            try { o.put("usage", VirusFixCleaner.usageAllowed(activity)).put("restricted", VirusFixCleaner.restricted(activity)).put("self", activity.getPackageName()).put("apps", VirusFixCleaner.apps(activity)).put("recent", VirusFixCleaner.recent(activity, 60)).put("log", new org.json.JSONArray(VirusFixEngine.get(activity).prefs().getString("log", "[]"))); } catch (Exception ignored) { }
            send("cleaner", o);
        }, "virusfix-cleaner").start();
    }

    /** An app the person removes as unwanted: its return is announced, whoever installs it. */
    @JavascriptInterface
    public void ban(String pkg) {
        android.content.SharedPreferences sp = VirusFixEngine.get(activity).prefs();
        java.util.Set<String> s = new java.util.HashSet<>(sp.getStringSet("banned", new java.util.HashSet<>()));
        if (s.add(pkg)) sp.edit().putStringSet("banned", s).apply();
    }

    /**
     * "Is it really the owner?" Android asks for the fingerprint, face or PIN itself; VirusFix only learns yes or no.
     * Event "owner" { ok, none }; none = the phone has no screen lock, so nobody can prove anything.
     */
    @JavascriptInterface
    public void owner(String why) {
        activity.runOnUiThread(() -> {
            android.app.KeyguardManager k = (android.app.KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
            if (k == null || !k.isDeviceSecure()) { ownerAnswer(true, true); return; }
            OwnerAsk f = new OwnerAsk();
            f.bridge = this;
            f.ask = k.createConfirmDeviceCredentialIntent("VirusFix OS", why);
            activity.getFragmentManager().beginTransaction().add(f, "vf-owner").commitAllowingStateLoss();
        });
    }

    private void ownerAnswer(boolean ok, boolean none) {
        if (!ok) VirusFixCleaner.log(activity, "", "VirusFix OS", "owner", null);
        try { send("owner", new JSONObject().put("ok", ok).put("none", none)); } catch (Exception ignored) { }
    }

    /** Invisible: only carries Android's answer back. */
    @SuppressWarnings("deprecation")
    public static class OwnerAsk extends android.app.Fragment {
        VirusFixBridge bridge;
        android.content.Intent ask;
        @Override public void onCreate(android.os.Bundle b) {
            super.onCreate(b);
            if (ask != null) startActivityForResult(ask, 7303); else getFragmentManager().beginTransaction().remove(this).commitAllowingStateLoss();
        }
        @Override public void onActivityResult(int code, int result, android.content.Intent data) {
            if (bridge != null) bridge.ownerAnswer(result == Activity.RESULT_OK, false);
            getFragmentManager().beginTransaction().remove(this).commitAllowingStateLoss();
        }
    }

    /** Opens "Usage access", on VirusFix's own line where Android allows it. */
    @JavascriptInterface
    public void askUsage() {
        activity.runOnUiThread(() -> {
            android.content.Intent i = new android.content.Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS);
            try { activity.startActivity(new android.content.Intent(i).setData(android.net.Uri.parse("package:" + activity.getPackageName()))); }
            catch (Exception e) { try { activity.startActivity(i); } catch (Exception ignored) { } }
        });
    }

    @JavascriptInterface
    public boolean installed(String pkg) { try { activity.getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Exception e) { return false; } }

    private void send(String kind, JSONObject data) {
        final String js = "window.VFAndroidEvent&&VFAndroidEvent(" + JSONObject.quote(kind) + "," + data.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + ")";
        activity.runOnUiThread(() -> { try { web.evaluateJavascript(js, null); } catch (Exception ignored) { } });
    }

    @JavascriptInterface
    public String state() {
        JSONObject o = new JSONObject();
        try {
            VirusFixEngine e = VirusFixEngine.get(activity);
            o.put("count", e.count()).put("date", e.date()).put("running", running);
            o.put("background", VirusFixJob.scheduled(activity)).put("jobAt", e.prefs().getLong("jobAt", 0));
            o.put("vaccines", e.prefs().getStringSet("vaccines", new java.util.HashSet<>()).size());
            NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
            o.put("notifications", nm != null && nm.areNotificationsEnabled());
        } catch (Exception ignored) { }
        return o.toString();
    }

    @JavascriptInterface
    public boolean scan() {
        synchronized (this) { if (running) return false; running = true; cancelled = false; }
        new Thread(() -> {
            int n = 0, total = 0;
            boolean failed = false;
            try {
                VirusFixEngine e = VirusFixEngine.get(activity);
                List<PackageInfo> apps = VirusFixEngine.installed(activity);
                total = apps.size();
                for (PackageInfo p : apps) {
                    if (cancelled) break;
                    send("progress", new JSONObject().put("n", n).put("total", total).put("label", String.valueOf(activity.getPackageManager().getApplicationLabel(p.applicationInfo))));
                    try { send("app", e.check(p)); } catch (Exception one) { send("app", new JSONObject().put("pkg", p.packageName).put("read", false)); }
                    n++;
                }
            } catch (Exception e) { failed = true; }
            running = false;
            try { send("done", new JSONObject().put("n", n).put("total", total).put("cancelled", cancelled).put("failed", failed)); } catch (Exception ignored) { }
        }, "virusfix-scan").start();
        return true;
    }

    @JavascriptInterface
    public void cancel() { cancelled = true; }

    @JavascriptInterface
    public void update() {
        new Thread(() -> {
            boolean fresh = VirusFixEngine.get(activity).update();
            try { send("updated", new JSONObject().put("fresh", fresh)); } catch (Exception ignored) { }
        }, "virusfix-update").start();
    }

    @JavascriptInterface
    public void background(boolean on) {
        VirusFixEngine.get(activity).prefs().edit().putBoolean("background", on).apply();
        VirusFixJob.schedule(activity, on);
    }

    @JavascriptInterface
    public void notifications() {
        if (Build.VERSION.SDK_INT >= 33) activity.runOnUiThread(() -> activity.requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, 73));
        else new TechFixBridge(activity).openSettings("notifications");
    }

    @JavascriptInterface
    public String limits() {
        JSONObject o = new JSONObject();
        try {
            VirusFixEngine e = VirusFixEngine.get(activity);
            NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
            android.os.PowerManager pw = (android.os.PowerManager) activity.getSystemService(Context.POWER_SERVICE);
            o.put("model", Build.MANUFACTURER + " " + Build.MODEL).put("android", Build.VERSION.RELEASE).put("sdk", Build.VERSION.SDK_INT).put("patch", Build.VERSION.SECURITY_PATCH);
            o.put("version", activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName);
            o.put("apps", VirusFixEngine.installed(activity).size()).put("usage", VirusFixCleaner.usageAllowed(activity)).put("list", e.count()).put("notifications", nm != null && nm.areNotificationsEnabled());
            o.put("background", VirusFixJob.scheduled(activity)).put("jobAt", e.prefs().getLong("jobAt", 0)).put("battery", pw != null && pw.isIgnoringBatteryOptimizations(activity.getPackageName()));
            if (Build.VERSION.SDK_INT >= 28) o.put("bucket", ((android.app.usage.UsageStatsManager) activity.getSystemService(Context.USAGE_STATS_SERVICE)).getAppStandbyBucket());
        } catch (Exception ignored) { }
        return o.toString();
    }

    @JavascriptInterface
    public void test() {
        new Thread(() -> {
            JSONObject o = new JSONObject();
            try {
                VirusFixEngine e = VirusFixEngine.get(activity);
                java.io.File f = new java.io.File(activity.getApplicationInfo().sourceDir);
                long t0 = System.nanoTime();
                byte[] h = VirusFixEngine.sha256(f);
                e.known(h);
                o.put("ok", h != null && e.count() > 0).put("ms", (System.nanoTime() - t0) / 1000000).put("mb", f.length() / 1048576.0);
                VirusFixJob.alert(activity, "", "test", 7302, e.prefs().getString("lang", "en"), null);
            } catch (Exception ignored) { }
            send("test", o);
        }, "virusfix-test").start();
    }

    @JavascriptInterface
    public void forget() { VirusFixEngine.get(activity).prefs().edit().remove("vaccines").remove("told").apply(); }

    @JavascriptInterface
    public void language(String code) { VirusFixEngine.get(activity).prefs().edit().putString("lang", "fr".equals(code) ? "fr" : "en").apply(); }
}
