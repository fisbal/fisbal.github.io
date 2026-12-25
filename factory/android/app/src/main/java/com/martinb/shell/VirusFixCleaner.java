package com.martinb.shell;

import android.app.AppOpsManager;
import android.app.admin.DevicePolicyManager;
import android.app.usage.StorageStats;
import android.app.usage.StorageStatsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Process;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * VirusFix OS, the phone clean-up. The problem people bring to repair shops: a free game or "cleaner" arrives, then
 * pop-ups, then apps nobody asked for that come back once removed. This finds which app was on the screen when a
 * pop-up appeared, and which apps hide, imitate Google, return, or can draw over the others. Read-only: Android shows
 * its own dialog for each removal. What was on the screen needs "Usage access", given by the person, and is never sent.
 */
final class VirusFixCleaner {
    private VirusFixCleaner() { }

    static boolean usageAllowed(Context c) {
        try {
            AppOpsManager a = (AppOpsManager) c.getSystemService(Context.APP_OPS_SERVICE);
            return a.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), c.getPackageName()) == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) { return false; }
    }

    /** Android 15+ refuses "Usage access" to an app that did not come from a store until the person allows "restricted settings". */
    static boolean restricted(Context c) {
        if (Build.VERSION.SDK_INT < 35 || usageAllowed(c) || VirusFixEngine.STORES.contains(installer(c, c.getPackageName()))) return false;
        try { return ((AppOpsManager) c.getSystemService(Context.APP_OPS_SERVICE)).checkOpNoThrow("android:access_restricted_settings", Process.myUid(), c.getPackageName()) != AppOpsManager.MODE_ALLOWED; }
        catch (Exception e) { return true; }
    }

    static String label(Context c, String pkg) {
        if (pkg == null || pkg.isEmpty()) return "";
        try { PackageManager pm = c.getPackageManager(); return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0))); } catch (Exception e) { return pkg; }
    }

    static String installer(Context c, String pkg) {
        try {
            PackageManager pm = c.getPackageManager();
            String s = Build.VERSION.SDK_INT >= 30 ? pm.getInstallSourceInfo(pkg).getInstallingPackageName() : pm.getInstallerPackageName(pkg);
            return s == null ? "" : s;
        } catch (Exception e) { return ""; }
    }

    private static Set<String> withIcon(Context c) {
        Set<String> s = new HashSet<>();
        for (ResolveInfo r : c.getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)) s.add(r.activityInfo.packageName);
        return s;
    }

    private static Set<String> homes(Context c) {
        Set<String> s = new HashSet<>();
        for (ResolveInfo r : c.getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0)) s.add(r.activityInfo.packageName);
        s.add("com.android.systemui");
        return s;
    }

    /** Every activity that came to the front, newest first: { pkg, label, t, over }. "over" = the app it appeared over. */
    @SuppressWarnings("deprecation")
    static JSONArray recent(Context c, int minutes) throws JSONException {
        JSONArray out = new JSONArray();
        if (!usageAllowed(c)) return out;
        long now = System.currentTimeMillis();
        UsageEvents ev = ((UsageStatsManager) c.getSystemService(Context.USAGE_STATS_SERVICE)).queryEvents(now - minutes * 60000L, now);
        Set<String> home = homes(c);
        List<JSONObject> l = new ArrayList<>();
        String front = "";
        UsageEvents.Event e = new UsageEvents.Event();
        while (ev != null && ev.hasNextEvent()) {
            ev.getNextEvent(e);
            if (e.getEventType() != UsageEvents.Event.MOVE_TO_FOREGROUND) continue;
            String p = e.getPackageName();
            if (p.equals(front)) continue;
            if (!home.contains(p) && !p.equals(c.getPackageName()))
                l.add(new JSONObject().put("pkg", p).put("label", label(c, p)).put("t", e.getTimeStamp()).put("over", front.isEmpty() || home.contains(front) || front.equals(c.getPackageName()) ? "" : label(c, front)));
            front = p;
        }
        Collections.reverse(l);
        for (int i = 0; i < l.size() && i < 25; i++) out.put(l.get(i));
        return out;
    }

    /** Every app the person can remove, with what matters for a clean-up. */
    @SuppressWarnings("deprecation")
    static JSONArray apps(Context c) throws JSONException {
        PackageManager pm = c.getPackageManager();
        AppOpsManager ops = (AppOpsManager) c.getSystemService(Context.APP_OPS_SERVICE);
        Set<String> icons = withIcon(c), admins = new HashSet<>();
        try { List<ComponentName> a = ((DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE)).getActiveAdmins(); if (a != null) for (ComponentName n : a) admins.add(n.getPackageName()); } catch (Exception ignored) { }
        boolean usage = usageAllowed(c);
        long now = System.currentTimeMillis();
        Map<String, UsageStats> used = null;
        StorageStatsManager storage = null;
        if (usage) {
            try { used = ((UsageStatsManager) c.getSystemService(Context.USAGE_STATS_SERVICE)).queryAndAggregateUsageStats(now - 365L * 86400000L, now); } catch (Exception ignored) { }
            if (Build.VERSION.SDK_INT >= 26) storage = (StorageStatsManager) c.getSystemService(Context.STORAGE_STATS_SERVICE);
        }
        track(c);
        JSONObject back = new JSONObject(VirusFixEngine.get(c).prefs().getString("back", "{}"));
        JSONArray out = new JSONArray();
        for (PackageInfo p : VirusFixEngine.installed(c)) {
            ApplicationInfo ai = p.applicationInfo;
            JSONObject o = new JSONObject().put("pkg", p.packageName).put("label", String.valueOf(pm.getApplicationLabel(ai))).put("at", p.firstInstallTime);
            String by = installer(c, p.packageName);
            o.put("by", by).put("byLabel", label(c, by)).put("store", VirusFixEngine.STORES.contains(by));
            o.put("icon", icons.contains(p.packageName) || !ai.enabled).put("admin", admins.contains(p.packageName));
            try { o.put("overlay", ops.checkOpNoThrow(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, ai.uid, p.packageName) == AppOpsManager.MODE_ALLOWED); } catch (Exception ignored) { }
            o.put("ours", ours(c, p));
            if (back.has(p.packageName)) o.put("back", back.optInt(p.packageName));
            if (used != null) { UsageStats u = used.get(p.packageName); o.put("last", u == null ? 0 : u.getLastTimeUsed()); }
            if (storage != null && Build.VERSION.SDK_INT >= 26) try { StorageStats s = storage.queryStatsForPackage(ai.storageUuid, p.packageName, Process.myUserHandle()); o.put("size", s.getAppBytes() + s.getDataBytes()); } catch (Exception ignored) { }
            out.put(o);
        }
        return out;
    }

    // Kinds of apps that most often bring pop-ups to a repair shop, after free games. Never a reason by itself.
    private static final java.util.regex.Pattern CARRIER = java.util.regex.Pattern.compile("scan|pdf|qr.?(code|reader)|clean|boost|flash.?light|torch|wallpaper|ringtone|emoji|junk|battery|nettoy|lecteur", java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern MAKER = java.util.regex.Pattern.compile("^com\\.(google|android|samsung|sec|microsoft|facebook|whatsapp)\\.|^com\\.whatsapp$");

    @SuppressWarnings("deprecation")
    private static boolean overlay(Context c, ApplicationInfo ai) {
        try { return ((AppOpsManager) c.getSystemService(Context.APP_OPS_SERVICE)).checkOpNoThrow(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, ai.uid, ai.packageName) == AppOpsManager.MODE_ALLOWED; } catch (Exception e) { return false; }
    }

    private static boolean ours(Context c, PackageInfo p) {
        if (!p.packageName.startsWith("com.martinb.")) return false; // spares the reading of every other app; the file itself decides
        byte[] h = VirusFixEngine.sha256(new java.io.File(p.applicationInfo.sourceDir));
        return h != null && VirusFixEngine.get(c).ours(p.packageName, VirusFixEngine.hex(h));
    }

    /** Wants to draw over other apps, read the screen, or install other apps. */
    private static boolean strong(Context c, String pkg) {
        try {
            PackageInfo p = c.getPackageManager().getPackageInfo(pkg, PackageManager.GET_PERMISSIONS | PackageManager.GET_SERVICES);
            if (p.requestedPermissions != null) for (String x : p.requestedPermissions) if (x.endsWith(".SYSTEM_ALERT_WINDOW") || x.endsWith(".REQUEST_INSTALL_PACKAGES") || x.endsWith(".USE_FULL_SCREEN_INTENT")) return true;
            if (p.services != null) for (android.content.pm.ServiceInfo s : p.services) if ("android.permission.BIND_ACCESSIBILITY_SERVICE".equals(s.permission)) return true;
        } catch (Exception ignored) { }
        return false;
    }

    /** The journal: what was noticed, and the person's answer when there is one. Stays on the phone. */
    static synchronized void log(Context c, String pkg, String label, String why, String answer) {
        try {
            SharedPreferences sp = VirusFixEngine.get(c).prefs();
            JSONArray old = new JSONArray(sp.getString("log", "[]")), l = new JSONArray();
            JSONObject e = null;
            if (answer != null) for (int i = 0; i < old.length() && e == null; i++) { JSONObject x = old.getJSONObject(i); if (x.optString("pkg").equals(pkg) && x.optString("why").equals(why)) e = x; }
            if (e != null) e.put("answer", answer).put("answered", System.currentTimeMillis());
            else l.put(new JSONObject().put("t", System.currentTimeMillis()).put("pkg", pkg).put("label", label).put("why", why).put("answer", answer == null ? "" : answer));
            for (int i = 0; i < old.length() && l.length() < 60; i++) l.put(old.get(i));
            sp.edit().putString("log", l.toString()).apply();
        } catch (JSONException ignored) { }
    }

    /**
     * What changed since last time: an app that hid its own icon after its arrival (the usual trick of pop-up apps),
     * and an app that came back after it was removed. Returns what deserves an alert: { pkg, label, why, by }.
     */
    static synchronized JSONArray track(Context c) throws JSONException {
        SharedPreferences sp = VirusFixEngine.get(c).prefs();
        JSONObject here = new JSONObject(sp.getString("here", "{}")), next = new JSONObject(), gone = new JSONObject(sp.getString("gone", "{}")), back = new JSONObject(sp.getString("back", "{}"));
        Set<String> icons = withIcon(c);
        Set<String> banned = sp.getStringSet("banned", new HashSet<>());
        JSONArray tell = new JSONArray();
        long now = System.currentTimeMillis();
        for (PackageInfo p : VirusFixEngine.installed(c)) {
            String k = p.packageName;
            boolean icon = icons.contains(k);
            JSONObject was = here.optJSONObject(k);
            boolean had = was != null && was.optBoolean("icon"), hid = was != null && was.optBoolean("hid");
            // The bodyguard asks "Was it you?" for what opens the door to pop-ups: an app that did not come from a store, a
            // scanner, PDF, cleaner or similar app that wants strong rights, or a right to draw over the others just given.
            boolean over = overlay(c, p.applicationInfo), knownMaker = MAKER.matcher(k).find();
            if (was != null && over && !was.optBoolean("over") && !knownMaker) tell.put(new JSONObject().put("pkg", k).put("label", label(c, k)).put("why", "over"));
            else if (was == null && here.length() > 0 && !gone.has(k) && !knownMaker && (!VirusFixEngine.STORES.contains(installer(c, k)) || (CARRIER.matcher(k + " " + label(c, k)).find() && strong(c, k))))
                { if (!ours(c, p)) tell.put(new JSONObject().put("pkg", k).put("label", label(c, k)).put("why", "new")); }
            if (had && !icon && p.applicationInfo.enabled) { hid = true; tell.put(new JSONObject().put("pkg", k).put("label", label(c, k)).put("why", "hid")); }
            if (gone.has(k)) {
                gone.remove(k);
                back.put(k, back.optInt(k) + 1);
                String by = installer(c, k);
                if (banned.contains(k) || !VirusFixEngine.STORES.contains(by)) tell.put(new JSONObject().put("pkg", k).put("label", label(c, k)).put("why", "back").put("by", label(c, by)));
            }
            next.put(k, new JSONObject().put("icon", icon).put("hid", hid && !icon).put("over", over));
        }
        for (Iterator<String> i = here.keys(); i.hasNext(); ) { String k = i.next(); if (!next.has(k)) gone.put(k, now); }
        sp.edit().putString("here", next.toString()).putString("gone", gone.toString()).putString("back", back.toString()).apply();
        return tell;
    }
}
