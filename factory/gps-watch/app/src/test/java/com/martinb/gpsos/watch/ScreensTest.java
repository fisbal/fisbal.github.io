package com.martinb.gpsos.watch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Looper;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.io.File;
import java.io.FileOutputStream;
import java.time.Duration;

/** Every screen, painted for real and driven by taps, without a watch. Pictures land in app/build/screens. */
@RunWith(RobolectricTestRunner.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = 34, qualifiers = "w225dp-h225dp-round-xhdpi")
public class ScreensTest {
    private MainActivity a;
    private WatchView v;

    @Before
    public void up() {
        Scenes.phone();
        Phone p = Phone.I;
        p.nav = false; p.step = -1; p.routeId = ""; p.rx = p.ry = new double[0]; p.tiles = null;
        a = Robolectric.buildActivity(MainActivity.class).setup().get();
        v = a.view;
        v.measure(View.MeasureSpec.makeMeasureSpec(450, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(450, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, 450, 450);
        pump();
    }

    private void pump() {
        for (int i = 0; i < 4; i++) { try { Thread.sleep(15); } catch (InterruptedException ignored) { } Shadows.shadowOf(Looper.getMainLooper()).idle(); }
    }

    private Bitmap shot(String name) throws Exception {
        Bitmap b = Bitmap.createBitmap(450, 450, Bitmap.Config.ARGB_8888);
        for (int i = 0; i < 4; i++) { v.draw(new Canvas(b)); pump(); }
        v.draw(new Canvas(b));
        File d = new File("build/screens");
        d.mkdirs();
        try (FileOutputStream o = new FileOutputStream(new File(d, name + ".png"))) { b.compress(Bitmap.CompressFormat.PNG, 100, o); }
        return b;
    }

    private void touch(int kind, float x, float y) {
        long t = SystemClock.uptimeMillis();
        MotionEvent e = MotionEvent.obtain(t, t, kind, x, y, 0);
        v.onTouchEvent(e);
        e.recycle();
    }

    private void tap(float x, float y) { v.draw(new Canvas(Bitmap.createBitmap(450, 450, Bitmap.Config.ARGB_8888))); touch(MotionEvent.ACTION_DOWN, x, y); touch(MotionEvent.ACTION_UP, x, y); pump(); }

    private void swipe() { touch(MotionEvent.ACTION_DOWN, 60, 225); touch(MotionEvent.ACTION_MOVE, 200, 230); touch(MotionEvent.ACTION_UP, 330, 235); pump(); }

    private boolean has(Bitmap b, int colour) {
        for (int x = 0; x < 450; x += 2) for (int y = 0; y < 450; y += 2) if (b.getPixel(x, y) == colour) return true;
        return false;
    }

    @Test
    public void walk() throws Exception {
        shot("start");
        Scenes.live("");
        pump();
        assertEquals(WatchView.Screen.TURN, v.screen);
        assertTrue(Scenes.heard.toString().contains("trip"));
        shot("turn");
        tap(225, 200);
        assertEquals(WatchView.Screen.MAP, v.screen);
        for (int i = 0; i < 5; i++) shot("map");
        Bitmap m = shot("map");
        assertTrue("houses of the real map", has(m, 0xff22305a) || has(m, 0xff21315a));
        assertTrue("the way ahead", has(m, WatchView.WALK));
        tap(225, 280);
        assertEquals(2, v.zoom);
        shot("map200");
        tap(225, 190);
        tap(398, 225);
        assertEquals(WatchView.Screen.MENU, v.screen);
        shot("menu");
        tap(145, 152);
        assertFalse(Phone.I.sound);
        tap(305, 152);
        assertTrue(v.whole);
        shot("whole");
        swipe();
        assertEquals(WatchView.Screen.TURN, v.screen);
        Scenes.live(",\"d\":18,\"ds\":\"20 m\"");
        pump();
        assertTrue(Alerts.now(Phone.I));
        shot("now-20m");
        Scenes.live(",\"d\":8,\"ds\":\"10 m\"");
        pump();
        shot("now");
        v.ambient = true;
        shot("always-on");
        v.ambient = false;
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(13));
        assertTrue(Phone.I.lost());
        assertFalse("no turn is announced from an old position", Alerts.now(Phone.I));
        shot("phone-away");
        Scenes.live("");
        tap(225, 200); tap(398, 225); tap(305, 312);
        assertFalse(Phone.I.nav);
        assertEquals(WatchView.Screen.START, v.screen);
    }

    @Test
    public void drive() throws Exception {
        Scenes.live(",\"mode\":\"car\",\"m\":\"right\",\"d\":110,\"ds\":\"110 m\",\"leg\":400,\"kmh\":38,\"r\":\"Rue Saint-Paul\",\"s\":14");
        pump();
        shot("drive");
        String[][] turns = {{"turn", "slight left"}, {"turn", "sharp right"}, {"turn", "uturn"}, {"roundabout", "right"}, {"new name", "straight"}, {"off ramp", "slight right"}, {"arrive", ""}, {"turn", "sharp left"}};
        for (String[] t : turns) {
            Scenes.live(",\"mode\":\"car\",\"t\":\"" + t[0] + "\",\"m\":\"" + t[1] + "\",\"s\":14,\"d\":250,\"ds\":\"250 m\",\"lang\":\"fr\",\"r\":\"Boulevard René-Lévesque Ouest\"");
            pump();
            shot("drive-" + (t[0] + "-" + t[1]).replace(' ', '-'));
        }
        Scenes.live(",\"mode\":\"car\",\"s\":5,\"d\":90,\"m\":\"slight left\",\"lang\":\"fr\"");
        pump();
        assertTrue(Alerts.now(Phone.I));
        shot("now-fr");
        // standing 30 m before a U-turn (Martin's first try): the distance, not "now"; at the turn itself it comes
        Alerts.get(a);
        String u = ",\"mode\":\"car\",\"id\":\"r2\",\"m\":\"uturn\",\"s\":16,\"lang\":\"en\",\"ds\":\"30 m\",\"d\":";
        Scenes.live(u + "30,\"kmh\":0");
        pump();
        assertFalse("standing still is not turning", Alerts.now(Phone.I));
        shot("standing");
        Scenes.live(u + "30,\"kmh\":12");
        pump();
        assertTrue(Alerts.now(Phone.I));
        assertFalse(Alerts.here(Phone.I));
        shot("rolling");
        Scenes.live(u + "30,\"kmh\":0");
        pump();
        assertTrue("a red light does not take the turn away again", Alerts.now(Phone.I));
        Scenes.live(u + "15,\"kmh\":0");
        pump();
        assertTrue(Alerts.here(Phone.I));
        Scenes.live(u + "300,\"kmh\":30");
        pump();
        assertFalse(Alerts.now(Phone.I));
        Scenes.tell("/k/done", "{\"arrived\":true,\"r\":\"Av. Honoré-Mercier\",\"s\":\"on your left\",\"d\":\"2.0 km · 27 min\"}");
        pump();
        assertEquals(WatchView.Screen.ARRIVED, v.screen);
        shot("arrived");
        tap(225, 225);
        shot("start-fr");
        Phone.I.lang = "en";
    }

    /** The recording stops by itself after the words, and waits through a quiet start. */
    @Test
    public void listens() throws Exception {
        java.util.Random r = new java.util.Random(1);
        for (double noise : new double[]{20, 400}) {
            Ear.Cut c = new Ear.Cut();
            int at = 0;
            for (; at < 300; at++) {
                boolean voice = at > 60 && at < 130 && at % 23 > 3; // 1.2 s of nothing, then 1.4 s of words with short holes
                short[] s = new short[Ear.SLICE];
                for (int i = 0; i < s.length; i++) s[i] = (short) (r.nextGaussian() * noise + (voice ? 4000 * Math.sin(i * .2) : 0));
                if (c.end(s, s.length)) break;
            }
            assertTrue("heard the words", c.spoke);
            assertTrue("stopped one second after them, at " + at, at > 170 && at < 190);
            Ear.Cut q = new Ear.Cut();
            for (at = 0; at < 400; at++) { short[] s = new short[Ear.SLICE]; for (int i = 0; i < s.length; i++) s[i] = (short) (r.nextGaussian() * noise); if (q.end(s, s.length)) break; }
            assertFalse("noise is not a word", q.spoke);
            assertTrue(at < 260);
        }
        assertEquals((byte) 0xff, Ear.mulaw(0));
        assertEquals((byte) 0x80, Ear.mulaw(32767));
        assertEquals((byte) 0x00, Ear.mulaw(-32768));
        v.go(WatchView.Screen.HEAR);
        shot("listening");
        swipe();
        assertEquals(WatchView.Screen.START, v.screen);
        Phone.I.receive("/k/live", "{\"nav\":false,\"ear\":true}".getBytes(), null);
        assertTrue(Phone.I.ear);
        Phone.I.receive("/k/live", "{\"nav\":false}".getBytes(), null);
        assertFalse("an older phone app: the old way", Phone.I.ear);
    }

    @Test
    public void nearbyLostAndNotes() throws Exception {
        Phone.I.lat = Scenes.LAT; Phone.I.lng = Scenes.LNG; Phone.I.heading = Scenes.HEADING; Phone.I.lang = "en";
        tap(113, 322);
        assertEquals(WatchView.Screen.LIST, v.screen);
        shot("nearby");
        tap(225, 220);
        assertEquals(WatchView.Screen.WAIT, v.screen);
        shot("wait");
        assertTrue(Scenes.heard.toString().contains("go"));
        swipe();
        tap(113, 122);
        assertEquals(WatchView.Screen.NOTE, v.screen);
        shot("note");
        tap(225, 368);
        assertEquals(WatchView.Screen.START, v.screen);
        tap(337, 322);
        assertEquals(WatchView.Screen.MARK, v.screen);
        v.myLat = Scenes.LAT; v.myLng = Scenes.LNG;
        shot("mark");
        tap(225, 336);
        assertEquals(WatchView.Screen.LOST, v.screen);
        v.myLat += .004; v.compass = 20;
        shot("lost");
        assertEquals(445, WatchView.metres(Scenes.LAT, Scenes.LNG, Scenes.LAT + .004, Scenes.LNG), 2);
        assertEquals("911", a.number());
        // a short touch on SOS does nothing, three seconds open the dialer and never call
        tap(225, 374);
        assertEquals(null, dialled());
        touch(MotionEvent.ACTION_DOWN, 225, 374);
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1500));
        shot("sos");
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1700));
        touch(MotionEvent.ACTION_UP, 225, 374);
        android.content.Intent i = dialled();
        assertEquals(android.content.Intent.ACTION_DIAL, i.getAction());
        assertEquals("tel:911", i.getData().toString());
    }

    private android.content.Intent dialled() {
        for (android.content.Intent i; (i = Shadows.shadowOf(a).getNextStartedActivity()) != null; ) if (android.content.Intent.ACTION_DIAL.equals(i.getAction())) return i;
        return null;
    }
}
