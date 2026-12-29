package com.martinb.shell;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

/**
 * Apps that use the device position only (mb-config.json location:true, e.g. GPS OS): window.MBGps reads the phone's
 * satellite receiver directly. The WebView's own navigator.geolocation needs Google Play services to be good: without
 * them (Huawei phones since 2019) it asks Android's "fused" provider, which each maker writes its own way and which may
 * answer with Wi-Fi or cell tower guesses only. gps-os/satgps.js decides which of the two positions the page gets.
 *
 *   MBGps.state()       {"google":false,"fine":true,"coarse":true,"gps":true,"on":true,"seen":14,"used":7}
 *   MBGps.start()/stop()   each fix arrives as window.__mbGps({lat,lng,acc,alt,altAcc,spd,hdg,age})
 *   MBGps.askPrecise()  Android's question for the precise position (or the app's settings page if Android no longer asks)
 *   MBGps.openSettings()   Android's location switch
 */
final class GpsBridge implements LocationListener {
    static final int REQ_PRECISE = 50;
    private final Activity act;
    private final LocationManager lm;
    private WebView web;
    private boolean wanted = false, front = true;
    private volatile boolean on = false;
    private volatile int seen = 0, used = 0;
    private long askedAt;

    private final GnssStatus.Callback sky = new GnssStatus.Callback() {
        @Override
        public void onSatelliteStatusChanged(GnssStatus s) {
            int u = 0, heard = 0;
            for (int i = 0; i < s.getSatelliteCount(); i++) {
                if (s.getCn0DbHz(i) > 0) heard++;
                if (s.usedInFix(i)) u++;
            }
            seen = heard;
            used = u;
        }
    };

    GpsBridge(Activity act, WebView web) {
        this.act = act;
        this.web = web;
        lm = (LocationManager) act.getSystemService(Activity.LOCATION_SERVICE);
    }

    private boolean has(String permission) {
        return act.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean gpsEnabled() {
        try {
            return lm != null && lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
        } catch (RuntimeException e) {
            return false;
        }
    }

    private boolean google() {
        try {
            return act.getPackageManager().getApplicationInfo("com.google.android.gms", 0).enabled;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    @JavascriptInterface
    public String state() {
        JSONObject r = new JSONObject();
        try {
            r.put("google", google());
            r.put("fine", has(Manifest.permission.ACCESS_FINE_LOCATION));
            r.put("coarse", has(Manifest.permission.ACCESS_COARSE_LOCATION));
            r.put("gps", gpsEnabled());
            r.put("on", on);
            r.put("seen", seen);
            r.put("used", used);
        } catch (org.json.JSONException ignored) { }
        return r.toString();
    }

    @JavascriptInterface
    public void start() {
        act.runOnUiThread(() -> { wanted = true; listen(); });
    }

    @JavascriptInterface
    public void stop() {
        act.runOnUiThread(() -> { wanted = false; quiet(); });
    }

    @JavascriptInterface
    public void askPrecise() {
        act.runOnUiThread(() -> {
            if (has(Manifest.permission.ACCESS_FINE_LOCATION)) return;
            askedAt = SystemClock.elapsedRealtime();
            act.requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_PRECISE);
        });
    }

    @JavascriptInterface
    public void openSettings() {
        act.runOnUiThread(() -> open(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)));
    }

    private void open(Intent i) {
        try { act.startActivity(i); } catch (RuntimeException ignored) { }
    }

    /** The answer to askPrecise(). A "no" that comes at once was given by Android itself, without asking: show the app's settings. */
    void answered() {
        if (has(Manifest.permission.ACCESS_FINE_LOCATION)) { listen(); return; }
        if (SystemClock.elapsedRealtime() - askedAt < 400)
            open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", act.getPackageName(), null)));
    }

    /** The app is in front again, or out of sight: the receiver rests while nobody looks. */
    void front(boolean yes) {
        front = yes;
        if (yes) listen(); else quiet();
    }

    void close() {
        wanted = false;
        quiet();
        web = null;
    }

    private void listen() {
        if (!wanted || !front || on || lm == null || !has(Manifest.permission.ACCESS_FINE_LOCATION)) return;
        try {
            if (!lm.getAllProviders().contains(LocationManager.GPS_PROVIDER)) return; // no receiver (some tablets)
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0, 0, this, Looper.getMainLooper());
            on = true;
            lm.registerGnssStatusCallback(sky);
        } catch (RuntimeException e) {
            android.util.Log.w("MBGps", "satellites not available", e);
        }
    }

    private void quiet() {
        if (!on) return;
        on = false;
        seen = used = 0;
        try {
            lm.removeUpdates(this);
            lm.unregisterGnssStatusCallback(sky);
        } catch (RuntimeException ignored) { }
    }

    @Override
    public void onLocationChanged(Location l) {
        if (web == null || !on || !l.hasAccuracy()) return;
        JSONObject r = new JSONObject();
        try {
            r.put("lat", l.getLatitude());
            r.put("lng", l.getLongitude());
            r.put("acc", l.getAccuracy());
            if (l.hasAltitude()) r.put("alt", l.getAltitude());
            if (android.os.Build.VERSION.SDK_INT >= 26 && l.hasVerticalAccuracy()) r.put("altAcc", l.getVerticalAccuracyMeters());
            if (l.hasSpeed()) r.put("spd", l.getSpeed());
            if (l.hasBearing()) r.put("hdg", l.getBearing());
            // the age and not the satellites' date: some receivers give a wrong date
            r.put("age", Math.max(0, (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1000000L));
        } catch (org.json.JSONException e) {
            return;
        }
        web.evaluateJavascript("window.__mbGps&&__mbGps(" + r + ")", null);
    }

    // Android 10 and older call these three and have no default for them: without them the app would crash there.
    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) { }
}
