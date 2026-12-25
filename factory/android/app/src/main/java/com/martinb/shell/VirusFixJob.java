package com.martinb.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;

/**
 * VirusFix OS, out of sight: about every 15 minutes (Android decides the exact moment, later when the phone sleeps)
 * each newly installed or updated app is compared with the known-malware and spy-app lists. No permanent service,
 * so the battery is spared. The list itself is refreshed about twice a day.
 */
public class VirusFixJob extends JobService {
    private static final int ID = 7301;
    private static final String CHANNEL = "virusfix_alerts";
    private volatile boolean stopped;

    static boolean scheduled(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(JOB_SCHEDULER_SERVICE);
        return js != null && js.getPendingJob(ID) != null;
    }

    static void schedule(Context c, boolean on) {
        JobScheduler js = (JobScheduler) c.getSystemService(JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        if (!on) { js.cancel(ID); return; }
        if (js.getPendingJob(ID) == null)
            js.schedule(new JobInfo.Builder(ID, new ComponentName(c, VirusFixJob.class)).setPeriodic(15 * 60000L).setPersisted(true).build());
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        stopped = false;
        new Thread(() -> {
            boolean again = false;
            try { work(); } catch (Exception e) { again = false; }
            if (!stopped) jobFinished(params, again);
        }, "virusfix-job").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { stopped = true; return false; }

    private void work() throws Exception {
        VirusFixEngine e = VirusFixEngine.get(this);
        SharedPreferences sp = e.prefs();
        long now = System.currentTimeMillis();
        boolean fresh = false;
        if (now - sp.getLong("listAt", 0) > 12 * 3600000L && e.update()) fresh = true;
        if (now - sp.getLong("listAt", 0) > 12 * 3600000L) sp.edit().putLong("listAt", now).apply();
        // A newer list is a reason to look at every app again.
        JSONObject seen = fresh ? new JSONObject() : new JSONObject(sp.getString("seen", "{}")), next = new JSONObject();
        List<PackageInfo> apps = VirusFixEngine.installed(this);
        HashSet<String> told = new HashSet<>(sp.getStringSet("told", new HashSet<>()));
        for (PackageInfo p : apps) {
            if (stopped) return;
            if (seen.optLong(p.packageName, 0) == p.lastUpdateTime) { next.put(p.packageName, p.lastUpdateTime); continue; }
            JSONObject a = e.check(p);
            next.put(p.packageName, p.lastUpdateTime);
            String why = a.optBoolean("known") ? "known" : a.optBoolean("fake") ? "fake" : a.optBoolean("maker") ? "maker" : a.has("stalker") && !"watchware".equals(a.optString("stalkerType")) ? "spy" : VirusFixEngine.trojanProfile(a) ? "trojan" : null;
            String key = p.packageName + ":" + a.optString("hash") + ":" + why;
            if (why != null && told.add(key)) alert(this, a.optString("label"), why, p.packageName.hashCode(), sp.getString("lang", "en"));
        }
        org.json.JSONArray changed = VirusFixCleaner.track(this);
        for (int i = 0; i < changed.length(); i++) {
            JSONObject x = changed.getJSONObject(i);
            alert(this, x.optString("label"), x.getString("why"), x.getString("pkg").hashCode() + 1, sp.getString("lang", "en"));
        }
        sp.edit().putString("seen", next.toString()).putStringSet("told", told).putLong("jobAt", now).apply();
    }

    private static final Map<String, String[]> TEXT = new HashMap<>();
    static {
        TEXT.put("known", new String[] { "Virus found: %s", "This app is on the known-malware list. Tap to remove it.", "Virus trouvé : %s", "Cette application est sur la liste des virus connus. Touche pour l'enlever." });
        TEXT.put("maker", new String[] { "Dangerous app: %s", "Made by the same author as a virus caught on this phone. Tap to remove it.", "Application dangereuse : %s", "Du même auteur qu'un virus attrapé sur ce téléphone. Touche pour l'enlever." });
        TEXT.put("fake", new String[] { "Fake VirusFix: %s", "It uses our name but is not ours. Tap to remove it.", "Faux VirusFix : %s", "Elle utilise notre nom mais n'est pas la nôtre. Touche pour l'enlever." });
        TEXT.put("hid", new String[] { "%s just hid its icon", "Apps that cause pop-ups do this. Tap to see it and remove it.", "%s vient de cacher son icône", "Les applis à pop-ups font ça. Touche pour la voir et l'enlever." });
        TEXT.put("back", new String[] { "%s came back", "You removed it, and something installed it again. Tap to see which app.", "%s est revenue", "Tu l'avais enlevée, et quelque chose l'a réinstallée. Touche pour voir quelle appli." });
        TEXT.put("test", new String[] { "VirusFix can warn you", "This is only a test. An alert will look like this.", "VirusFix peut t'avertir", "Ce n'est qu'un essai. Une alerte ressemblera à ceci." });
        TEXT.put("spy", new String[] { "Spy app found: %s", "This app can follow what you do. Tap to see what to do.", "Application espionne trouvée : %s", "Cette application peut suivre ce que tu fais. Touche pour voir quoi faire." });
        TEXT.put("trojan", new String[] { "Careful with %s", "It can read your screen and your messages, and did not come from a store.", "Prudence avec %s", "Elle peut lire ton écran et tes messages, et ne vient pas d'une boutique." });
    }

    static void alert(Context c, String app, String why, int id, String lang) {
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        int i = "fr".equals(lang) ? 2 : 0;
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, i == 2 ? "Alertes de sécurité" : "Security alerts", NotificationManager.IMPORTANCE_HIGH));
            b = new Notification.Builder(c, CHANNEL);
        } else b = new Notification.Builder(c);
        String[] t = TEXT.get(why);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        b.setSmallIcon(android.R.drawable.stat_sys_warning).setContentTitle(String.format(t[i], app)).setContentText(t[i + 1])
            .setStyle(new Notification.BigTextStyle().bigText(t[i + 1])).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        nm.notify(id, b.build());
    }
}
