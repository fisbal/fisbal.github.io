package com.martinb.shell;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/**
 * Apps that talk to a smartwatch only (mb-config.json watch:true, e.g. GPS OS): window.MBWatch shows the app's live
 * card as a phone notification. Android and Wear OS (and most other watches through their phone app) copy phone
 * notifications to the watch, so the next turn, the distance and an SOS position appear on the wrist, and the watch
 * buzzes for each alert.
 *
 *   MBWatch.allow()                         asks for the notification permission (Android 13+); true if granted
 *   MBWatch.show(title, text, alert)        one card, updated in place; alert=true makes the phone and watch buzz
 *   MBWatch.showTurn(title, text, alert, png)  the same card with a picture (a big turn arrow, PNG as a data URL)
 *   MBWatch.clear()                         removes the card
 */
final class WatchBridge {
    static final int REQ_NOTIFY = 46;
    private static final String QUIET = "mb_watch_live", LOUD = "mb_watch_alert";
    private static final int ID = 7101;
    private final Activity act;

    WatchBridge(Activity act, boolean fr) {
        this.act = act;
        name(fr);
    }

    /** The two kinds of notifications as Android's settings list them. Made again under the same id, Android only changes the words. */
    void name(boolean fr) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = act.getSystemService(NotificationManager.class);
            if (nm != null) {
                NotificationChannel q = new NotificationChannel(QUIET, fr ? "Carte en direct (montre)" : "Live card (watch)", NotificationManager.IMPORTANCE_LOW);
                q.setDescription(fr ? "Prochaine étape et distance, aussi sur votre montre" : "Next step and distance, also shown on your watch");
                NotificationChannel l = new NotificationChannel(LOUD, fr ? "Alertes (montre)" : "Alerts (watch)", NotificationManager.IMPORTANCE_HIGH);
                l.setDescription(fr ? "Virages, arrivée et SOS : le téléphone et la montre vibrent" : "Turns, arrival and SOS: the phone and watch buzz");
                l.enableVibration(true);
                l.setVibrationPattern(new long[]{0, 220, 120, 220});
                nm.createNotificationChannel(q);
                nm.createNotificationChannel(l);
            }
        }
    }

    private boolean granted() {
        return Build.VERSION.SDK_INT < 33 || act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    @JavascriptInterface
    public boolean allow() {
        if (granted()) return true;
        act.runOnUiThread(() -> act.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY));
        return false;
    }

    @JavascriptInterface
    public void show(String title, String text, boolean alert) {
        post(title, text, alert, null);
    }

    @JavascriptInterface
    public void showTurn(String title, String text, boolean alert, String png) {
        Bitmap pic = null;
        try {
            String b64 = png == null ? "" : png.substring(png.indexOf(',') + 1);
            byte[] raw = Base64.decode(b64, Base64.DEFAULT);
            pic = BitmapFactory.decodeByteArray(raw, 0, raw.length);
        } catch (Exception ignored) { }
        post(title, text, alert, pic);
    }

    private void post(String title, String text, boolean alert, Bitmap pic) {
        if (!granted()) return;
        Intent open = new Intent(act, act.getClass()).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent tap = PendingIntent.getActivity(act, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(act, alert ? LOUD : QUIET)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle(title == null ? "" : title)
                .setContentText(text == null ? "" : text)
                .setStyle(pic != null
                        ? new NotificationCompat.BigPictureStyle().bigPicture(pic).setBigContentTitle(title == null ? "" : title).setSummaryText(text == null ? "" : text)
                        : new NotificationCompat.BigTextStyle().bigText(text == null ? "" : text))
                .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
                .setPriority(alert ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_LOW)
                .setOnlyAlertOnce(!alert)
                .setSilent(!alert)
                .setAutoCancel(false)
                .setContentIntent(tap);
        if (pic != null) b.setLargeIcon(pic);
        if (alert) b.setVibrate(new long[]{0, 220, 120, 220});
        try {
            NotificationManagerCompat.from(act).notify(ID, b.build());
        } catch (SecurityException ignored) { }
    }

    @JavascriptInterface
    public void clear() {
        NotificationManagerCompat.from(act).cancel(ID);
    }
}
