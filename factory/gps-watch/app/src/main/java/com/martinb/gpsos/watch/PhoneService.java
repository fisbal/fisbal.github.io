package com.martinb.gpsos.watch;

import com.google.android.gms.wearable.MessageEvent;
import com.google.android.gms.wearable.WearableListenerService;

/** Google's watch link wakes this up for each message of the phone, also when the app is not on the screen. */
public final class PhoneService extends WearableListenerService {
    @Override
    public void onMessageReceived(MessageEvent e) {
        Phone p = Phone.I;
        p.main.post(() -> {
            p.connect(this);
            Alerts.get(this);
            p.receive(e.getPath(), e.getData(), e.getSourceNodeId());
        });
    }
}
