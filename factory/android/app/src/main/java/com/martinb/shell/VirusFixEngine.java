package com.martinb.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.content.pm.ActivityInfo;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * VirusFix OS on Android: the known-malware list (same file as on PC, see virusfix/engine/engine.js) and the
 * check of one installed app. Android lets any app read other apps' packages, so the whole APK is hashed.
 * Read-only; nothing about the phone is ever sent anywhere.
 */
final class VirusFixEngine {
    static final String PREFS = "virusfix";
    private static final String FEED = "https://github.com/fisbal/fisbal.github.io/releases/download/virusfix-signatures/";
    private static final byte[] MAGIC = { 'V', 'F', 'S', 'G', '1', '\n', 0, 0 };
    private static VirusFixEngine shared;

    private final Context ctx;
    private ByteBuffer list;
    private int count;
    private long date;
    private Map<String, String[]> stalkerware;
    private final Set<String> ours = new HashSet<>(); // MartinB's own published apps: exact files (tools/our_apps.py)

    private VirusFixEngine(Context c) {
        ctx = c.getApplicationContext();
        try (InputStream in = ctx.getAssets().open("www/sig/signatures.bin")) { use(readAll(in, 64 << 20)); } catch (Exception ignored) { }
        try (InputStream in = ctx.getAssets().open("www/sig/signatures.json")) { trust(new JSONObject(new String(readAll(in, 1 << 22), "UTF-8"))); } catch (Exception ignored) { }
        ours.addAll(prefs().getStringSet("ours", new HashSet<>()));
        try (InputStream in = new FileInputStream(file())) { use(readAll(in, 64 << 20)); } catch (Exception ignored) { }
    }

    static synchronized VirusFixEngine get(Context c) {
        if (shared == null) shared = new VirusFixEngine(c);
        return shared;
    }

    SharedPreferences prefs() { return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private File file() { return new File(ctx.getFilesDir(), "vf-signatures.bin"); }
    synchronized int count() { return count; }
    synchronized long date() { return date; }

    private void trust(JSONObject m) {
        JSONArray l = m.optJSONArray("ours");
        synchronized (ours) { for (int i = 0; l != null && i < l.length(); i++) if (l.optString(i).length() == 64) ours.add(l.optString(i)); }
    }

    /** An official file of MartinB, or an app signed with VirusFix's own private key. */
    boolean ours(String pkg, String hash) {
        synchronized (ours) { if (ours.contains(hash)) return true; }
        String mine = cert(ctx.getPackageName());
        return mine.length() > 0 && mine.equals(cert(pkg));
    }

    /** Keeps the list if it is whole and newer than the one in use. */
    private synchronized boolean use(byte[] b) {
        if (b.length < 16 || !Arrays.equals(Arrays.copyOf(b, 8), MAGIC)) return false;
        ByteBuffer le = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN);
        int n = le.getInt(8);
        long d = (le.getInt(12) & 0xffffffffL) * 1000L;
        if (n < 0 || b.length != 16L + n * 8L || (list != null && d <= date)) return false;
        list = ByteBuffer.wrap(b).order(ByteOrder.BIG_ENDIAN);
        count = n;
        date = d;
        return true;
    }

    synchronized boolean known(byte[] sha256) {
        if (list == null || sha256 == null || sha256.length != 32) return false;
        long want = ByteBuffer.wrap(sha256).getLong();
        int a = 0, z = count - 1;
        while (a <= z) {
            int m = (a + z) >>> 1, c = Long.compareUnsigned(list.getLong(16 + m * 8), want);
            if (c == 0) return true;
            if (c < 0) a = m + 1; else z = m - 1;
        }
        return false;
    }

    /** Downloads today's list when there is a newer one. Never call on the main thread. */
    boolean update() {
        try {
            JSONObject m = new JSONObject(new String(fetch(FEED + "signatures.json", 1 << 22), "UTF-8"));
            trust(m);
            synchronized (ours) { prefs().edit().putStringSet("ours", new HashSet<>(ours)).apply(); }
            if (m.getLong("date") * 1000L <= date()) return false;
            byte[] b = fetch(FEED + "signatures.bin", 64 << 20);
            if (m.getInt("count") < 50000 || !hex(MessageDigest.getInstance("SHA-256").digest(b)).equals(m.getString("sha256"))) return false;
            if (!use(b)) return false;
            File t = new File(ctx.getFilesDir(), "vf-signatures.new");
            try (FileOutputStream o = new FileOutputStream(t)) { o.write(b); o.getFD().sync(); }
            return t.renameTo(file());
        } catch (Exception e) {
            return false;
        }
    }

    private static byte[] fetch(String url, int max) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) { return readAll(in, max); }
        } finally { c.disconnect(); }
    }

    private static byte[] readAll(InputStream in, int max) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream(1 << 16);
        byte[] buf = new byte[1 << 16];
        int n;
        while ((n = in.read(buf)) > 0) { o.write(buf, 0, n); if (o.size() > max) throw new IOException("too big"); }
        return o.toByteArray();
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    static byte[] sha256(File f) {
        try (InputStream in = new FileInputStream(f)) {
            MessageDigest d = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[1 << 18];
            int n;
            while ((n = in.read(buf)) > 0) d.update(buf, 0, n);
            return d.digest();
        } catch (Exception e) {
            return null;
        }
    }

    /** Echap's stalkerware list bundled with the page (virusfix/engine/stalkerware.js): package -> { name, type }. */
    private synchronized Map<String, String[]> stalkerware() {
        if (stalkerware != null) return stalkerware;
        Map<String, String[]> m = new HashMap<>();
        try (InputStream in = ctx.getAssets().open("www/engine/stalkerware.js")) {
            String s = new String(readAll(in, 4 << 20), "UTF-8");
            JSONArray l = new JSONObject(s.substring(s.indexOf('{', s.indexOf("TF_STALKERWARE")), s.lastIndexOf('}') + 1)).getJSONArray("list");
            for (int i = 0; i < l.length(); i++) {
                JSONObject e = l.getJSONObject(i);
                JSONArray p = e.getJSONArray("p");
                for (int k = 0; k < p.length(); k++) m.put(p.getString(k), new String[] { e.getString("n"), e.optString("t", "stalkerware") });
            }
        } catch (Exception ignored) { }
        return stalkerware = m;
    }

    static boolean userApp(PackageInfo p, String self) {
        return p.applicationInfo != null && !p.packageName.equals(self)
            && (p.applicationInfo.flags & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) == 0;
    }

    /** Every app the user installed. */
    @SuppressWarnings("deprecation")
    static List<PackageInfo> installed(Context c) {
        List<PackageInfo> out = new java.util.ArrayList<>();
        for (PackageInfo p : c.getPackageManager().getInstalledPackages(0)) if (userApp(p, c.getPackageName())) out.add(p);
        return out;
    }

    static final Set<String> STORES = new HashSet<>(Arrays.asList("com.android.vending", "com.sec.android.app.samsungapps", "com.huawei.appmarket",
        "com.xiaomi.market", "com.xiaomi.mipicks", "com.amazon.venezia", "com.oppo.market", "com.heytap.market", "com.bbk.appstore", "com.oneplus.market", "org.fdroid.fdroid"));

    /** One app: { pkg, label, version, store, hash, known, stalker, stalkerType, perms }. */
    @SuppressWarnings("deprecation")
    JSONObject check(PackageInfo basic) throws Exception {
        PackageManager pm = ctx.getPackageManager();
        PackageInfo p = basic;
        try { p = pm.getPackageInfo(basic.packageName, PackageManager.GET_PERMISSIONS | PackageManager.GET_SERVICES | PackageManager.GET_RECEIVERS); } catch (Exception ignored) { }
        JSONObject o = new JSONObject();
        o.put("pkg", p.packageName);
        o.put("label", String.valueOf(pm.getApplicationLabel(p.applicationInfo)));
        o.put("version", p.versionName == null ? "" : p.versionName);
        String from = null;
        try { from = Build.VERSION.SDK_INT >= 30 ? pm.getInstallSourceInfo(p.packageName).getInstallingPackageName() : pm.getInstallerPackageName(p.packageName); } catch (Exception ignored) { }
        o.put("store", from != null && STORES.contains(from));
        // The app and every extra part of it (split APKs), so a hidden add-on is checked as well.
        byte[] base = sha256(new File(p.applicationInfo.sourceDir));
        boolean hit = known(base);
        if (p.applicationInfo.splitSourceDirs != null) for (String s : p.applicationInfo.splitSourceDirs) if (!hit) hit = known(sha256(new File(s)));
        o.put("hash", base == null ? "" : hex(base));
        o.put("read", base != null);
        o.put("known", hit);
        o.put("ours", ours(p.packageName, o.getString("hash")));
        // The vaccine: the author's certificate of every virus caught here. Another app by the same author is recognised
        // even when its content is new. Not learned from store apps, nor from Android's public test key, which anyone uses.
        String cert = cert(p.packageName);
        boolean store = o.optBoolean("store");
        if (cert.length() > 0 && !store) {
            Set<String> v = new HashSet<>(prefs().getStringSet("vaccines", new HashSet<>()));
            if (hit && !TEST_KEY.equals(cert) && !cert.equals(cert(ctx.getPackageName())) && v.add(cert)) prefs().edit().putStringSet("vaccines", v).apply();
            else if (!hit && v.contains(cert)) o.put("maker", true);
        }
        if (o.optString("label").toLowerCase(java.util.Locale.ROOT).replace(" ", "").contains("virusfix") && !cert.equals(cert(ctx.getPackageName()))) o.put("fake", true);
        String[] st = stalkerware().get(p.packageName);
        if (st != null) { o.put("stalker", st[0]); o.put("stalkerType", st[1]); }
        Set<String> perms = new HashSet<>();
        if (p.requestedPermissions != null) for (String x : p.requestedPermissions) if (x.startsWith("android.permission.")) perms.add(x.substring(19));
        if (p.services != null) for (ServiceInfo s : p.services) if (s.permission != null && s.permission.startsWith("android.permission.BIND_")) perms.add(s.permission.substring(19));
        if (p.receivers != null) for (ActivityInfo a : p.receivers) if ("android.permission.BIND_DEVICE_ADMIN".equals(a.permission)) perms.add("BIND_DEVICE_ADMIN");
        o.put("perms", new JSONArray(perms));
        return o;
    }

    private static final String TEST_KEY = "a40da80a59d170caa950cf15c18c454d47a39b26989d8b640ecd745ba71bf5dc";

    /** SHA-256 of the certificate an app is signed with (its oldest one, which stays the same when a key is replaced). */
    @SuppressWarnings("deprecation")
    String cert(String pkg) {
        try {
            android.content.pm.Signature[] s;
            if (Build.VERSION.SDK_INT >= 28) {
                android.content.pm.SigningInfo i = ctx.getPackageManager().getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo;
                s = i.hasMultipleSigners() ? i.getApkContentsSigners() : i.getSigningCertificateHistory();
            } else s = ctx.getPackageManager().getPackageInfo(pkg, PackageManager.GET_SIGNATURES).signatures;
            return hex(MessageDigest.getInstance("SHA-256").digest(s[0].toByteArray()));
        } catch (Exception e) { return ""; }
    }

    /** Can this app read the screen, take over messages and act on top of others? (aBanker in engine.js) */
    static boolean trojanProfile(JSONObject app) {
        String p = app.optJSONArray("perms") == null ? "" : app.optJSONArray("perms").toString();
        return !app.optBoolean("store") && p.contains("\"BIND_ACCESSIBILITY_SERVICE\"")
            && (p.contains("\"RECEIVE_SMS\"") || p.contains("\"READ_SMS\"") || p.contains("\"BIND_NOTIFICATION_LISTENER_SERVICE\""))
            && (p.contains("\"SYSTEM_ALERT_WINDOW\"") || p.contains("\"REQUEST_INSTALL_PACKAGES\"") || p.contains("\"BIND_DEVICE_ADMIN\""));
    }
}
