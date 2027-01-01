package com.martinb.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Looper;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlertDialog;

import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** The phone's line to an Amazfit watch (gps-os/android): who gets an answer, and who does not. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class ZeppLinkTest {
    private static final String HOST = "Host: 127.0.0.1:47130\r\n", ONE = "X-Kelali: " + "a".repeat(32) + "\r\n", TWO = "X-Kelali: " + "b".repeat(32) + "\r\n";

    private static String ask(String method, String head, String body) throws Exception {
        String[] o = {""};
        Thread t = new Thread(() -> {
            try (Socket s = new Socket("127.0.0.1", ZeppLink.PORT)) {
                byte[] b = body.getBytes(StandardCharsets.UTF_8);
                s.getOutputStream().write((method + " /k HTTP/1.1\r\n" + head + "Content-Length: " + b.length + "\r\n\r\n" + body).getBytes(StandardCharsets.UTF_8));
                o[0] = new String(s.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            } catch (java.io.IOException e) { o[0] = "closed"; }
        });
        t.start();
        t.join(5000);
        idle();
        return o[0];
    }

    private static void idle() { Shadows.shadowOf(Looper.getMainLooper()).idle(); }

    private static void tap(int button) { ShadowAlertDialog.getLatestAlertDialog().getButton(button).performClick(); idle(); }

    /** The watch app is closed: its background part hears of a trip that begins, and only once the watch has not shown it yet. */
    @Test
    public void aTripOpensTheWatch() throws Exception {
        Activity a = Robolectric.buildActivity(Activity.class).setup().get();
        List<String> got = Collections.synchronizedList(new ArrayList<>());
        ZeppLink z = new ZeppLink(a, got::add);
        Thread.sleep(400);
        String peek = "{\"c\":\"peek\"}";
        z.trip("abc");
        assertTrue("an unknown watch learns nothing", ask("POST", HOST + ONE, peek).endsWith("{\"s\":\"no\"}"));
        assertNull("and asks nothing", ShadowAlertDialog.getLatestAlertDialog());
        a.getSharedPreferences("zepp-watch", 0).edit().putBoolean("a".repeat(32), true).apply();
        assertTrue(ask("POST", HOST + ONE, peek).endsWith("{\"s\":\"yes\",\"trip\":\"abc\"}"));
        assertFalse("looking is not being open", z.ready());
        assertTrue("still not open: told again", ask("POST", HOST + ONE, peek).contains("\"abc\""));
        ask("POST", HOST + ONE, "{\"c\":\"hello\"}");
        assertTrue("the watch shows it now", ask("POST", HOST + ONE, peek).contains("\"trip\":\"\""));
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofSeconds(20));
        assertTrue("closed by hand during the trip: stays closed", ask("POST", HOST + ONE, peek).contains("\"trip\":\"\""));
        z.trip("");
        assertTrue(ask("POST", HOST + ONE, peek).contains("\"trip\":\"\""));
        z.trip("def");
        assertTrue("the next trip", ask("POST", HOST + ONE, peek).contains("\"def\""));
        ask("POST", HOST + ONE, "{}");
        assertTrue("the watch app closed and its goodbye was lost: still told", ask("POST", HOST + ONE, peek).contains("\"def\""));
        ask("POST", HOST + ONE, "{\"c\":\"seen\"}");
        assertTrue("a trip that began while it was open", ask("POST", HOST + ONE, peek).contains("\"trip\":\"\""));
        assertEquals("[{\"c\":\"hello\"}]", got.toString());
        z.close();
        Thread.sleep(200);
    }

    /** The message Google's RemoteActivityHelper 1.1.0 would send. */
    @Test
    public void theLinkForAGalaxyWatch() {
        android.content.Intent i = WearLink.remote("node1", "com.samsung.android.app.watchmanager");
        assertEquals("com.google.android.wearable.intent.action.REMOTE_INTENT", i.getAction());
        assertEquals("com.samsung.android.app.watchmanager", i.getPackage());
        assertEquals("node1", i.getStringExtra("com.google.android.wearable.intent.extra.NODE_ID"));
        android.content.Intent t = i.getParcelableExtra("com.google.android.wearable.intent.extra.INTENT");
        assertEquals("kelali://trip", t.getDataString());
        assertTrue(t.hasCategory(android.content.Intent.CATEGORY_BROWSABLE));
    }

    @Test
    public void onlyTheAllowedWatch() throws Exception {
        Activity a = Robolectric.buildActivity(Activity.class).setup().get();
        List<String> got = Collections.synchronizedList(new ArrayList<>());
        ZeppLink z = new ZeppLink(a, got::add);
        Thread.sleep(400);
        assertTrue("no key", ask("POST", HOST, "{}").contains("403"));
        assertTrue("a web page asking first", ask("OPTIONS", HOST + ONE, "").contains("403"));
        assertTrue("another name for this phone", ask("POST", "Host: evil.example:47130\r\n" + ONE, "{}").contains("403"));
        assertNull(ShadowAlertDialog.getLatestAlertDialog());

        z.put("/k/msg", "{\"t\":\"private\"}");
        assertTrue(ask("POST", HOST + ONE, "{\"c\":\"hello\"}").endsWith("{\"s\":\"ask\"}"));
        assertTrue("nothing is done before the yes", got.isEmpty());
        assertFalse(z.ready());
        assertNotNull(ShadowAlertDialog.getLatestAlertDialog());
        tap(AlertDialog.BUTTON_NEGATIVE);
        assertTrue(ask("POST", HOST + ONE, "{}").endsWith("{\"s\":\"no\"}"));

        ask("POST", HOST + TWO, "{}");
        tap(AlertDialog.BUTTON_POSITIVE);
        assertTrue(ask("POST", HOST + TWO, "{\"c\":\"hello\"}").endsWith("{\"s\":\"yes\",\"m\":[]}"));
        assertEquals("[{\"c\":\"hello\"}]", got.toString());
        assertTrue(z.ready());
        z.put("/k/live", "{\"d\":1}");
        z.put("/k/live", "{\"d\":2}");
        z.put("/k/msg", "{\"t\":\"Où ?\"}");
        assertTrue("the newest position, then the rest", ask("POST", HOST + TWO, "{}").replace("\\/", "/").endsWith("\"m\":[[\"/k/live\",{\"d\":2}],[\"/k/msg\",{\"t\":\"Où ?\"}]]}"));
        assertTrue("sent once", ask("POST", HOST + TWO, "not json").endsWith("\"m\":[]}"));
        assertTrue("the other one still gets nothing", ask("POST", HOST + ONE, "{}").endsWith("{\"s\":\"no\"}"));
        z.close();
        Thread.sleep(200);
        assertEquals("closed", ask("POST", HOST + TWO, "{}"));

        ZeppLink again = new ZeppLink(a, got::add);
        Thread.sleep(400);
        assertTrue("the yes is remembered", ask("POST", HOST + TWO, "{}").contains("\"yes\""));
        again.close();
    }
}
