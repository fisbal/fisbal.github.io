package com.martinb.gpsos.watch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Point;
import android.os.SystemClock;
import android.util.Log;
import android.view.MotionEvent;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;

/** The app on a real Wear OS (virtual round watch), touched through the screen like a finger would. */
@RunWith(AndroidJUnit4.class)
public class WatchTest {
    private ActivityScenario<MainActivity> s;
    private WatchView v;
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Before
    public void open() {
        for (String p : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}) InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(app.getPackageName(), p);
        if (android.os.Build.VERSION.SDK_INT >= 33) InstrumentationRegistry.getInstrumentation().getUiAutomation().grantRuntimePermission(app.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        Scenes.phone();
        s = ActivityScenario.launch(MainActivity.class);
        s.onActivity(a -> v = a.view);
        // just after starting, Wear OS can still hold a screen of its own over the app: it would swallow the first tap
        for (int i = 0; i < 300 && !v.hasWindowFocus(); i++) SystemClock.sleep(200);
        assertTrue("the app can be touched", v.hasWindowFocus());
        SystemClock.sleep(1500);
    }

    @After
    public void close() { main(() -> Scenes.tell("/k/done", "{}")); s.close(); }

    private void main(Runnable r) { InstrumentationRegistry.getInstrumentation().runOnMainSync(r); SystemClock.sleep(300); }

    private void finger(int kind, long down, float x, float y) {
        int[] at = new int[2];
        v.getLocationOnScreen(at);
        float k = v.getWidth() / 450f;
        MotionEvent e = MotionEvent.obtain(down, SystemClock.uptimeMillis(), kind, at[0] + x * k, at[1] + y * k, 0);
        e.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);
        InstrumentationRegistry.getInstrumentation().getUiAutomation().injectInputEvent(e, true);
        e.recycle();
    }

    private void tap(float x, float y) { long t = SystemClock.uptimeMillis(); finger(MotionEvent.ACTION_DOWN, t, x, y); SystemClock.sleep(60); finger(MotionEvent.ACTION_UP, t, x, y); SystemClock.sleep(700); note("tap " + x + "," + y); }

    private void note(String what) { Log.i("KelaliTest", what + " -> " + v.screen + " ambient=" + v.ambient + " focus=" + v.hasWindowFocus() + " size=" + v.getWidth() + "x" + v.getHeight() + " shown=" + v.isShown()); }

    private void swipe() { long t = SystemClock.uptimeMillis(); finger(MotionEvent.ACTION_DOWN, t, 80, 225); for (int x = 120; x < 360; x += 40) { SystemClock.sleep(16); finger(MotionEvent.ACTION_MOVE, t, x, 228); } finger(MotionEvent.ACTION_UP, t, 360, 228); SystemClock.sleep(700); }

    private void shot(String name) throws Exception {
        Bitmap b = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        File d = app.getExternalFilesDir("screens");
        try (FileOutputStream o = new FileOutputStream(new File(d, name + ".png"))) { b.compress(Bitmap.CompressFormat.PNG, 100, o); }
    }

    @Test
    public void aWalk() throws Exception {
        assertTrue("a watch", app.getPackageManager().hasSystemFeature("android.hardware.type.watch"));
        shot("1-start");
        main(() -> Scenes.live(""));
        assertEquals(WatchView.Screen.TURN, v.screen);
        shot("2-turn");
        assertTrue("the trip's card", app.getSystemService(NotificationManager.class).getActiveNotifications().length > 0);
        tap(225, 200);
        if (v.screen != WatchView.Screen.MAP) shot("90-first-tap"); // what was in the way?
        assertEquals(WatchView.Screen.MAP, v.screen);
        for (int i = 0; i < 8; i++) { main(() -> Scenes.live("")); SystemClock.sleep(500); }
        shot("3-map");
        // walking: how long does each picture take on this (slow, virtual) watch?
        long t = SystemClock.uptimeMillis();
        for (int i = 1; i <= 10; i++) { double k = i * 2e-5; main(() -> Scenes.live(",\"lat\":" + (Scenes.LAT + k) + ",\"lng\":" + (Scenes.LNG + k))); }
        Log.i("KelaliTest", "ten steps in " + (SystemClock.uptimeMillis() - t) + " ms");
        shot("4-map-moved");
        tap(398, 225);
        assertEquals(WatchView.Screen.MENU, v.screen);
        shot("5-menu");
        tap(305, 152);
        assertTrue(v.whole);
        SystemClock.sleep(1500);
        shot("6-full-route");
        swipe();
        assertEquals(WatchView.Screen.TURN, v.screen);
        main(() -> Scenes.live(",\"d\":18,\"ds\":\"20 m\""));
        shot("7-now");
        main(() -> Scenes.tell("/k/done", "{\"arrived\":true,\"r\":\"Av. Honoré-Mercier\",\"s\":\"on your left\",\"d\":\"2.0 km · 27 min\"}"));
        assertEquals(WatchView.Screen.ARRIVED, v.screen);
        shot("8-arrived");
        tap(225, 225);
        assertEquals(WatchView.Screen.START, v.screen);
    }

    private boolean onScreen(int seconds) { for (int i = 0; i < seconds * 5; i++) { if (Alerts.get(app).visible) return true; SystemClock.sleep(200); } return false; }

    private void home() {
        InstrumentationRegistry.getInstrumentation().getUiAutomation().performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME);
        for (int i = 0; i < 50 && Alerts.get(app).visible; i++) SystemClock.sleep(200);
        assertFalse("the watch face is back", Alerts.get(app).visible);
    }

    /** A trip begins on the phone while the watch shows its own face. */
    @Test
    public void aTripOpensTheApp() throws Exception {
        home();
        main(() -> Scenes.live(""));
        InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d kelali://trip").close();
        assertTrue("the phone's link opens the app", onScreen(15));
        SystemClock.sleep(1500);
        shot("11-opened-by-the-phone");
        home();
        main(() -> Scenes.tell("/k/open", "{}"));
        SystemClock.sleep(6000);
        boolean card = false;
        for (android.service.notification.StatusBarNotification n : app.getSystemService(NotificationManager.class).getActiveNotifications()) card |= n.getId() == 2;
        shot("12-card");
        Log.i("KelaliTest", "without the link: card=" + card + " open=" + Alerts.get(app).visible);
        assertTrue("without the link: a card, or the app itself", card || Alerts.get(app).visible);
    }

    private void shell(String c) throws Exception { try (java.io.InputStream in = new android.os.ParcelFileDescriptor.AutoCloseInputStream(InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(c))) { while (in.read() >= 0); } }

    /** The same with the screen off, as on a wrist: at once, without the wait for the phone's link. That link, handed over late, opens nothing twice. */
    @Test
    public void aTripWakesTheWatch() throws Exception {
        home();
        android.os.PowerManager pm = app.getSystemService(android.os.PowerManager.class);
        shell("input keyevent KEYCODE_SLEEP");
        for (int i = 0; i < 50 && pm.isInteractive(); i++) SystemClock.sleep(200);
        assertFalse("the screen is off", pm.isInteractive());
        main(() -> Scenes.live(""));
        long t = SystemClock.uptimeMillis();
        main(() -> Scenes.tell("/k/open", "{}"));
        boolean card = false;
        while (!card && !Alerts.get(app).visible && SystemClock.uptimeMillis() - t < 2500) {
            for (android.service.notification.StatusBarNotification n : app.getSystemService(NotificationManager.class).getActiveNotifications()) card |= n.getId() == 2;
            SystemClock.sleep(50);
        }
        boolean open = onScreen(5);
        Log.i("KelaliTest", "screen off: " + (SystemClock.uptimeMillis() - t) + " ms, card=" + card + " open=" + open);
        assertTrue("screen off: at once", card || open);
        shell("input keyevent KEYCODE_WAKEUP");
        SystemClock.sleep(1500);
        shot("13-woken");
        if (!open) return;
        home();
        shell("am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d kelali://trip");
        SystemClock.sleep(4000);
        assertFalse("closed by hand: a late link does not open it again", Alerts.get(app).visible);
    }

    @Test
    public void nearbyAndBack() throws Exception {
        main(() -> { Phone.I.lat = Scenes.LAT; Phone.I.lng = Scenes.LNG; });
        tap(113, 322);
        assertEquals(WatchView.Screen.LIST, v.screen);
        shot("9-nearby");
        swipe();
        assertEquals(WatchView.Screen.START, v.screen);
        tap(337, 322);
        assertTrue(v.screen == WatchView.Screen.MARK || v.screen == WatchView.Screen.LOST);
        main(() -> { v.myLat = Scenes.LAT; v.myLng = Scenes.LNG; v.invalidate(); });
        if (v.screen == WatchView.Screen.MARK) { tap(225, 336); assertEquals(WatchView.Screen.LOST, v.screen); }
        main(() -> { v.myLat = Scenes.LAT + .004; v.compass = 20; v.invalidate(); });
        shot("10-lost");
    }
}
