package com.martinb.shell;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;

/** Kelali OS only: "Kelali" was heard (WakeService). Lights the screen, lets the owner unlock a locked phone, then opens the app. It never goes around the lock. */
public class WakeActivity extends Activity {
    private boolean done;

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(WakeService.ID_OPEN);
        KeyguardManager k = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        if (Build.VERSION.SDK_INT < 27) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
            go(); return;
        }
        setShowWhenLocked(true); setTurnScreenOn(true);
        if (k == null || !k.isKeyguardLocked()) { go(); return; }
        k.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override public void onDismissSucceeded() { go(); }
            @Override public void onDismissCancelled() { finish(); }
            @Override public void onDismissError() { finish(); }
        });
        new Handler(Looper.getMainLooper()).postDelayed(this::finish, 30000);
    }

    private void go() {
        if (done) return;
        done = true;
        WakeService.heardAt = android.os.SystemClock.elapsedRealtime();
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }
}
