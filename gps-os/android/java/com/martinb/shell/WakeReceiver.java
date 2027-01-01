package com.martinb.shell;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Kelali OS only: after a restart or an update, asks for the one tap that Android wants (WakeService.ask). Does nothing when the word is off. */
public class WakeReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String a = i.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) WakeService.ask(c);
    }
}
