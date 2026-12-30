package com.martinb.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Keeps an app alive while it is in the background, for apps that set apps.json android.background
 * (Table Games OS: the host's phone runs the game table for everyone, so it must not stop when the
 * host glances at another app; GPS OS: a trip goes on behind the music app or a phone call). Started only while the page says it needs it (MBKeepAlive.set(true)),
 * and only for as long as the app is out of sight; it shows a quiet notification that brings the app back.
 */
public class KeepAliveService extends Service {
    private static final String CHANNEL = "mb_keepalive";
    private static final int ID = 7301;

    // Android ends the whole app when a service it promised to show is stopped before it could show itself: leaving the app and coming
    // back within a moment did that (a link, a question of Android's, a quick look elsewhere). So a stop waits for the start. Main thread only.
    // Never reset the count when the service ends: the end of the old one can arrive after the start of the next one.
    private static int starting = 0;
    private static boolean wanted = false;

    /** location: the app follows the position (GPS OS). Android then wants a service of the "location" kind. It is started the plain
     *  way, the app being in front: if Android ever refuses to show it, the app goes on and only rests out of sight. */
    static void start(Context c, String title, String text, boolean location) {
        Intent i = new Intent(c, KeepAliveService.class).putExtra("title", title).putExtra("text", text).putExtra("location", location);
        try {
            wanted = true;
            if (Build.VERSION.SDK_INT >= 26 && !location) c.startForegroundService(i);
            else c.startService(i);
            starting++;
        } catch (Exception ignored) {
            // Android refused (e.g. background start limits): the app simply pauses as before.
        }
    }

    static void stop(Context c) {
        wanted = false;
        if (starting > 0) return; // onStartCommand sees that nobody wants it any more
        try { c.stopService(new Intent(c, KeepAliveService.class)); } catch (Exception ignored) { }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String title = intent != null ? intent.getStringExtra("title") : null;
        String text = intent != null ? intent.getStringExtra("text") : null;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            if (nm != null && nm.getNotificationChannel(CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, title != null ? title : "App", NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            b = new Notification.Builder(this, CHANNEL);
        } else {
            b = new Notification.Builder(this);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = b.setSmallIcon(getApplicationInfo().icon)
                .setContentTitle(title != null ? title : "")
                .setContentText(text != null ? text : "")
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
        try {
            if (intent != null && intent.getBooleanExtra("location", false)) {
                if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
                else startForeground(ID, n);
            } else if (Build.VERSION.SDK_INT >= 34) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(ID, n);
        } catch (Exception e) {
            android.util.Log.w("MBShell", "keep alive refused", e);
            stopSelf();
        }
        if (starting > 0) starting--;
        if (!wanted && starting == 0) stopSelf();
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Swiped away from recent apps: the user closed it, so let it go.
        stop(this);
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
