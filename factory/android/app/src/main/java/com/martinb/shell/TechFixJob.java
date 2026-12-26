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
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.BatteryManager;
import android.os.Build;

/**
 * TechFix, out of sight: every ~15 minutes (Android picks the moment; while the phone charges it isn't asleep, so
 * the checks keep coming) it looks at the charge. Plugged in for 30 minutes with the battery gaining 2 % or less —
 * or losing charge, or getting too hot — it warns once per plug-in, with the tap opening TechFix's faulty-part test.
 * No permanent service, nothing sent anywhere; only TechFix carries it (mbTfJob).
 */
public class TechFixJob extends JobService {
    private static final int ID = 7401;
    private static final String CHANNEL = "techfix_watch";
    static final String PREFS = "techfix_watch";

    static void schedule(Context c, boolean on) {
        JobScheduler js = (JobScheduler) c.getSystemService(JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        if (!on) { js.cancel(ID); return; }
        if (js.getPendingJob(ID) == null)
            js.schedule(new JobInfo.Builder(ID, new ComponentName(c, TechFixJob.class)).setPeriodic(15 * 60000L).setPersisted(true).build());
    }

    static boolean scheduled(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(JOB_SCHEDULER_SERVICE);
        return js != null && js.getPendingJob(ID) != null;
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        try { check(this); } catch (Exception ignored) { }
        return false; // quick read, done
    }

    @Override
    public boolean onStopJob(JobParameters params) { return false; }

    static void check(Context c) {
        Intent b = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b == null) return;
        int level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        if (level < 0 || scale <= 0) return;
        double pct = level * 100.0 / scale;
        boolean plugged = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) > 0;
        double temp = b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) / 10.0;
        SharedPreferences sp = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        long now = System.currentTimeMillis();
        track(c, pct, plugged);
        if (!plugged) { sp.edit().putLong("plugAt", 0).putBoolean("told", false).putBoolean("toldHot", false).apply(); return; }
        long at = sp.getLong("plugAt", 0);
        // A plug-in we didn't see begin (or one older than 12 h): start counting from now.
        if (at == 0 || now - at > 12 * 3600000L) { sp.edit().putLong("plugAt", now).putFloat("plugLevel", (float) pct).putBoolean("told", false).apply(); return; }
        float from = sp.getFloat("plugLevel", (float) pct);
        long mins = (now - at) / 60000;
        String lang = sp.getString("lang", java.util.Locale.getDefault().getLanguage());
        if (!sp.getBoolean("told", false) && mins >= 30 && pct < 95 && pct - from <= 2) {
            boolean losing = pct < from - 1;
            notify(c, 7402, lang, losing ? "losing" : "stuck", (int) Math.round(from), (int) Math.round(pct), mins);
            sp.edit().putBoolean("told", true).putString("pendingOpen", "charge-test").apply();
        }
        if (!sp.getBoolean("toldHot", false) && temp >= 43) {
            notify(c, 7403, lang, "hot", (int) Math.round(temp), 0, 0);
            sp.edit().putBoolean("toldHot", true).putString("pendingOpen", "charge").apply();
        }
    }

    /** Charge cycles counted by TechFix: every percent gained adds up; 100 % = 1 cycle.
     *  Phones that report their own count (Android 14+) don't need it; the others get this real tally. */
    static synchronized void track(Context c, double pct, boolean plugged) {
        SharedPreferences sp = c.getSharedPreferences(PREFS, MODE_PRIVATE);
        SharedPreferences.Editor e = sp.edit();
        if (sp.getLong("cycleSince", 0) == 0) e.putLong("cycleSince", System.currentTimeMillis());
        float last = sp.getFloat("cycleLast", -1f);
        // The battery level only ever goes up by being charged, so any rise counts — even one that happened
        // between two checks (the phone charged while TechFix wasn't looking).
        if (last >= 0 && pct > last) e.putFloat("cycleSum", sp.getFloat("cycleSum", 0f) + (float) (pct - last));
        e.putFloat("cycleLast", (float) pct).apply();
    }

    private static String text(String lang, String what, int a, int b, long mins) {
        boolean fr = "fr".equals(lang), es = "es".equals(lang), pt = "pt".equals(lang), de = "de".equals(lang);
        String dur = mins >= 60 ? (mins / 60) + " h " + (mins % 60) + " min" : mins + " min";
        switch (what) {
            case "losing":
                return fr ? "Branché depuis " + dur + " et la batterie BAISSE (" + a + " % → " + b + " %). Touche pour trouver la pièce en cause."
                    : es ? "Conectado desde hace " + dur + " y la batería BAJA (" + a + " % → " + b + " %). Toca para encontrar la pieza que falla."
                    : pt ? "Conectado há " + dur + " e a bateria está CAINDO (" + a + " % → " + b + " %). Toque para encontrar a peça com defeito."
                    : de ? "Seit " + dur + " angeschlossen und der Akku SINKT (" + a + " % → " + b + " %). Tippen, um das defekte Teil zu finden."
                    : "Plugged in for " + dur + " and the battery is DROPPING (" + a + " % → " + b + " %). Tap to find the faulty part.";
            case "stuck":
                return fr ? "Branché depuis " + dur + " : " + a + " % → " + b + " %. Le téléphone ne charge pas correctement. Touche pour trouver la pièce en cause."
                    : es ? "Conectado desde hace " + dur + ": " + a + " % → " + b + " %. El teléfono no carga bien. Toca para encontrar la pieza que falla."
                    : pt ? "Conectado há " + dur + ": " + a + " % → " + b + " %. O celular não está carregando direito. Toque para encontrar a peça com defeito."
                    : de ? "Seit " + dur + " angeschlossen: " + a + " % → " + b + " %. Das Handy lädt nicht richtig. Tippen, um das defekte Teil zu finden."
                    : "Plugged in for " + dur + ": " + a + " % → " + b + " %. The phone isn't charging properly. Tap to find the faulty part.";
            default:
                return fr ? "Le téléphone chauffe en charge (" + a + " °C) : il ralentit la charge. Retire l'étui et mets-le au frais."
                    : es ? "El teléfono se calienta al cargar (" + a + " °C): frena la carga. Quita la funda y ponlo en un lugar fresco."
                    : pt ? "O celular está esquentando ao carregar (" + a + " °C): a carga fica lenta. Tire a capinha e deixe num lugar fresco."
                    : de ? "Das Handy wird beim Laden heiß (" + a + " °C) und lädt langsamer. Hülle abnehmen und kühl lagern."
                    : "The phone is getting hot while charging (" + a + " °C), so it slows the charge. Take off the case and keep it cool.";
        }
    }

    private static void notify(Context c, int id, String lang, String what, int a, int b, long mins) {
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        boolean fr = "fr".equals(lang);
        Notification.Builder n;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, fr ? "Surveillance TechFix" : "TechFix watch", NotificationManager.IMPORTANCE_DEFAULT));
            n = new Notification.Builder(c, CHANNEL);
        } else n = new Notification.Builder(c);
        String title = "hot".equals(what) ? (fr ? "TechFix : téléphone trop chaud" : "TechFix: phone too hot") : (fr ? "TechFix : la charge ne monte pas" : "TechFix: the charge isn't going up");
        String body = text(lang, what, a, b, mins);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        n.setSmallIcon(android.R.drawable.stat_sys_warning).setContentTitle(title).setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body)).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        nm.notify(id, n.build());
    }
}
