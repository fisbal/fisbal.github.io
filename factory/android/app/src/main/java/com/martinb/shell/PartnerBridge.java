package com.martinb.shell;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.security.MessageDigest;

/**
 * TechFix and VirusFix OS open each other (window.MBPartner). Attached only in those two apps (mb-config.json "partner").
 *   state()     { id, installed, genuine } : genuine compares the certificate of the real VirusFix OS, whose key is private.
 *               TechFix's own certificate is public, so nothing can prove it is TechFix: genuine is then left out, and
 *               opening it sends nothing but one word.
 *   open(word)  opens the other app on that page
 *   pending()   the word this app was opened with, once
 * The word comes from a fixed form and only shows a page or starts a check, whoever sends it.
 */
final class PartnerBridge {
    static final String EXTRA = "mbOpen";
    private final Activity activity;
    private final String id, pkg, cert;
    private String pending, taken = "";
    private long takenAt;

    PartnerBridge(Activity activity, String id, String cert, String first) {
        this.activity = activity;
        this.id = "virusfix".equals(id) ? "virusfix" : "techfix";
        this.pkg = "com.martinb." + this.id;
        this.cert = cert == null ? "" : cert;
        this.pending = first == null ? "" : first;
    }

    static String word(Intent i) {
        String w = null;
        try { w = i == null ? null : i.getStringExtra(EXTRA); } catch (RuntimeException ignored) { } // a stranger's broken parcel
        return w != null && w.matches("[a-z]{1,12}") ? w : "";
    }

    @SuppressWarnings("deprecation")
    private boolean genuine() {
        try {
            PackageManager pm = activity.getPackageManager();
            byte[] want = new byte[cert.length() / 2];
            for (int i = 0; i < want.length; i++) want[i] = (byte) Integer.parseInt(cert.substring(i * 2, i * 2 + 2), 16);
            if (want.length != 32) return false;
            if (Build.VERSION.SDK_INT >= 28) return pm.hasSigningCertificate(pkg, want, PackageManager.CERT_INPUT_SHA256);
            PackageInfo p = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
            return p.signatures.length == 1 && MessageDigest.isEqual(want, MessageDigest.getInstance("SHA-256").digest(p.signatures[0].toByteArray()));
        } catch (Exception e) { return false; }
    }

    private boolean installed() {
        try { activity.getPackageManager().getPackageInfo(pkg, 0); return true; } catch (PackageManager.NameNotFoundException e) { return false; }
    }

    @JavascriptInterface
    public String state() {
        JSONObject o = new JSONObject();
        try {
            boolean in = installed();
            o.put("id", id).put("installed", in).put("platform", "android");
            if (in && !cert.isEmpty()) o.put("genuine", genuine());
        } catch (Exception ignored) { }
        return o.toString();
    }

    @JavascriptInterface
    public boolean open(String word) {
        if (!cert.isEmpty() && !genuine()) return false;
        Intent i = activity.getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null || word == null || !word.matches("[a-z]{1,12}")) return false;
        i.putExtra(EXTRA, word);
        activity.runOnUiThread(() -> { try { activity.startActivity(i); } catch (RuntimeException ignored) { } });
        return true;
    }

    synchronized void put(String word) { pending = word; }

    /** The word to keep while the system makes the window again: the page may have taken it just before it disappeared. */
    synchronized String waiting(boolean again) { return again && pending.isEmpty() && SystemClock.elapsedRealtime() - takenAt < 10000 ? taken : pending; }

    @JavascriptInterface
    public synchronized String pending() { String w = pending; pending = ""; if (!w.isEmpty()) { taken = w; takenAt = SystemClock.elapsedRealtime(); } return w; }
}
