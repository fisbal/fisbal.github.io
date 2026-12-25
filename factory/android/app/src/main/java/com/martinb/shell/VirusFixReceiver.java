package com.martinb.shell;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * VirusFix OS, the bodyguard's question "Was it you?". "Yes" is written in the journal with its date: the app is let
 * through and stays watched. ("Remove" on the same alert opens Android's own uninstall dialog.) Not reachable by other apps.
 */
public class VirusFixReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String pkg = i.getStringExtra("pkg");
        if (pkg == null) return;
        VirusFixCleaner.log(c, pkg, i.getStringExtra("label"), i.getStringExtra("why"), "yes");
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(i.getIntExtra("id", 0));
    }
}
