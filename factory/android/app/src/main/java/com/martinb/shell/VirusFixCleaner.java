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
            if (back.has(p.packageName)) o.put("back", back.optInt(p.packageName));
            if (used != null) { UsageStats u = used.get(p.packageName); o.put("last", u == null ? 0 : u.getLastTimeUsed()); }
            if (storage != null && Build.VERSION.SDK_INT >= 26) try { StorageStats s = storage.queryStatsForPackage(ai.storageUuid, p.packageName, Process.myUserHandle()); o.put("size", s.getAppBytes() + s.getDataBytes()); } catch (Exception ignored) { }
            out.put(o);
        }
        return out;
    }

    /**
     * What changed since last time: an app that hid its own icon after its arrival (the usual trick of pop-up apps),
     * and an app that came back after it was removed. Returns what deserves an alert: { pkg, label, why, by }.
     */
    static synchronized JSONArray track(Context c) throws JSONException {
        SharedPreferences sp = VirusFixEngine.get(c).prefs();
        JSONObject here = new JSONObject(sp.getString("here", "{}")), next = new JSONObject(), gone = new JSONObject(sp.getString("gone", "{}")), back = new JSONObject(sp.getString("back", "{}"));
        Set<String> icons = withIcon(c);
        JSONArray tell = new JSONArray();
        long now = System.currentTimeMillis();
        for (PackageInfo p : VirusFixEngine.installed(c)) {
            String k = p.packageName;
            boolean icon = icons.contains(k);
            JSONObject was = here.optJSONObject(k);
            boolean had = was != null && was.optBoolean("icon"), hid = was != null && was.optBoolean("hid");
            if (had && !icon && p.applicationInfo.enabled) { hid = true; tell.put(new JSONObject().put("pkg", k).put("label", label(c, k)).put("why", "hid")); }
            if (gone.has(k)) {
                gone.remove(k);
                back.put(k, back.optInt(k) + 1);
                String by = installer(c, k);
                if (!VirusFixEngine.STORES.contains(by)) tell.put(new JSONObject().put("pkg", k).put("label", label(c, k)).put("why", "back").put("by", label(c, by)));
            }
            next.put(k, new JSONObject().put("icon", icon).put("hid", hid && !icon));
        }
        for (Iterator<String> i = here.keys(); i.hasNext(); ) { String k = i.next(); if (!next.has(k)) gone.put(k, now); }
        sp.edit().putString("here", next.toString()).putString("gone", gone.toString()).putString("back", back.toString()).apply();
        return tell;
    }
}
