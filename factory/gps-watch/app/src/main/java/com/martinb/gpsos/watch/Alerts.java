package com.martinb.gpsos.watch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.core.app.NotificationCompat;
import androidx.wear.ongoing.OngoingActivity;
import androidx.wear.ongoing.Status;

/** The buzz at each turn and the trip's card, also while the watch shows its own face. */
final class Alerts implements Phone.Ui {
    private static final String LIVE = "trip", BEGIN = "begin";
    private static final int ID = 1, OPEN = 2;
    private static Alerts one;
    private final Context app;
    private final NotificationManager nm;
    private String buzzed = "", carded = "";
    /** True while the app itself is on the screen. */
    boolean visible;
    private long asked; // when the phone asked to open the app
    private boolean came; // and it has been on the screen since

    static Alerts get(Context c) {
        if (one == null) { one = new Alerts(c.getApplicationContext()); Phone.I.add(one); }
        return one;
    }

    private Alerts(Context app) {
        this.app = app;
        nm = app.getSystemService(NotificationManager.class);
        boolean fr = Phone.I.fr();
        NotificationChannel ch = new NotificationChannel(LIVE, fr ? "Trajet en cours" : "Trip in progress", NotificationManager.IMPORTANCE_LOW);
        nm.createNotificationChannel(ch);
        ch = new NotificationChannel(BEGIN, fr ? "Début d’un trajet" : "Start of a trip", NotificationManager.IMPORTANCE_HIGH);
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
    }

    /**
     * When the big turn screen and its buzz come: on foot at 25 m, by car in the last 8 seconds or 60 m.
     * A car that stands still gets it only at the turn itself. Once shown, it stays until the turn is done or far again.
     */
    static boolean now(Phone p) {
        if (!p.nav || p.lost() || p.type.equals("arrive") || p.type.equals("depart") || straight(p)) return false;
        boolean shown = one != null && key(p).equals(one.buzzed);
        if (p.mode.equals("foot")) return p.metres <= (shown ? 40 : 25);
        if (p.mode.equals("bike")) return p.metres <= (shown ? 65 : 45);
        boolean still = p.kmh >= 0 && p.kmh < 5;
        return here(p) || p.metres <= 60 && (shown || !still) || !still && p.secs >= 0 && p.secs <= 8;
    }

    /** Close enough to say "now"; before that the turn screen gives the distance, the same as on the phone. */
    static boolean here(Phone p) { return p.metres <= (p.mode.equals("foot") ? 12 : p.mode.equals("bike") ? 15 : 20); }

    private static String key(Phone p) { return p.tid + "/" + p.step; }

    static boolean straight(Phone p) { return !p.type.contains("round") && !p.type.contains("rotary") && (p.mod.isEmpty() || p.mod.equals("straight")); }

    @Override
    public void changed(String what) {
        Phone p = Phone.I;
        if (what.equals("open")) {
            p.main.removeCallbacks(knock);
            asked = SystemClock.elapsedRealtime();
            came = visible;
            // screen off: the card opens the app at once (Android's full-screen card), while the phone's link waits until the wrist moves
            PowerManager pm = app.getSystemService(PowerManager.class);
            if (pm != null && !pm.isInteractive()) knock(); else p.main.postDelayed(knock, 4000);
            return;
        }
        if (what.equals("end") || what.equals("arrived")) {
            buzzed = carded = "";
            shown();
            nm.cancel(ID);
            if (what.equals("arrived")) buzz(new long[]{0, 120, 90, 120, 90, 320});
            return;
        }
        if (!p.nav) return;
        String k = key(p);
        if (now(p) && !k.equals(buzzed)) {
            buzzed = k;
            // two short = left, one long = right, three short = anything else (a roundabout, a U-turn)
            boolean round = p.type.contains("round") || p.type.contains("rotary") || p.mod.equals("uturn");
            buzz(round ? new long[]{0, 130, 110, 130, 110, 130} : p.mod.contains("left") ? new long[]{0, 180, 140, 180} : new long[]{0, 650});
            light();
        }
        if (!k.equals(carded)) { carded = k; card(p); }
    }

    /** The phone has asked Wear OS to open the app (kelali://trip). Screen off, or still not there after 4 seconds: a card with a buzz, one tap opens it. */
    private final Runnable knock = this::knock;

    @SuppressLint("MissingPermission")
    private void knock() {
        if (visible || Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        PendingIntent open = PendingIntent.getActivity(app, 0, new Intent(app, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        nm.notify(OPEN, new NotificationCompat.Builder(app, BEGIN)
                .setSmallIcon(R.drawable.ic_logo)
                .setContentTitle(Phone.I.nav ? Phone.I.l("Your trip has started", "Votre trajet commence") : Phone.I.l("Kelali OS is open on your phone", "Kelali OS est ouvert sur votre téléphone"))
                .setContentText(Phone.I.l("Tap to see it here", "Touchez pour le voir ici"))
                .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                .setColor(0xffd9a941) // the gold of the logo
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(open)
                .setFullScreenIntent(open, true) // screen off: Android opens the app itself
                .build());
    }

    void came() { came = true; }

    /** A sleeping watch can hand over the phone's link a minute late. Already opened for this trip and closed by hand: it stays closed. */
    boolean late() { return !visible && came && asked > 0 && SystemClock.elapsedRealtime() - asked < 600000; }

    /** The app is on the screen, or the trip is over: no card needed. */
    void shown() { Phone.I.main.removeCallbacks(knock); nm.cancel(OPEN); }

    private void buzz(long[] t) {
        Vibrator v = app.getSystemService(Vibrator.class);
        if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createWaveform(t, -1));
    }

    /** The screen lights up for the turn, when the app is the one shown. */
    @SuppressWarnings("deprecation")
    private void light() {
        if (!visible) return;
        PowerManager pm = app.getSystemService(PowerManager.class);
        try {
            pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "kelali:turn").acquire(5000);
        } catch (RuntimeException ignored) { }
    }

    @SuppressLint("MissingPermission")
    void card(Phone p) {
        if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        PendingIntent open = PendingIntent.getActivity(app, 0, new Intent(app, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String words = Words.turn(p, p.type, p.mod);
        NotificationCompat.Builder b = new NotificationCompat.Builder(app, LIVE)
                .setSmallIcon(R.drawable.ic_logo)
                .setContentTitle(words)
                .setContentText(p.road)
                .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                .setColor(0xffd9a941) // the gold of the logo
                .setOngoing(true)
                .setSilent(true)
                .setContentIntent(open);
        new OngoingActivity.Builder(app, ID, b)
                .setStaticIcon(R.drawable.ic_logo)
                .setTouchIntent(open)
                .setStatus(new Status.Builder().addTemplate(p.road.isEmpty() ? words : p.road).build())
                .build().apply(app);
        nm.notify(ID, b.build());
    }
}
