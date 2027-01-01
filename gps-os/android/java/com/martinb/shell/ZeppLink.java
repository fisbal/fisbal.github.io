package com.martinb.shell;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Kelali OS only: the line to its app on an Amazfit watch (factory/gps-bip6). That app's phone half runs inside the Zepp app
 * on this same phone and can only speak HTTP, so it asks here, once a second while the watch app is open.
 * While it is closed, the watch's background part only asks if a trip has begun, and opens the app then.
 *
 * Who can reach it: programs on this phone only (the address is 127.0.0.1). None of them learns anything before the owner
 * has tapped Yes for its key. A web page can't ask at all: the X-Kelali header makes the browser ask first, and that is refused.
 */
final class ZeppLink {
    static final int PORT = 47130;
    private static final int MOST = 60;
    private final Activity act;
    private final Consumer<String> ask;
    private final SharedPreferences keys;
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final ArrayDeque<String[]> queue = new ArrayDeque<>();
    private String live;
    private volatile ServerSocket server;
    private volatile long seen = -60000;
    private volatile boolean asking;
    private String refused = "";
    private volatile String trip = "", shown = "";

    /** `ask` gets what the watch wants, as JSON. */
    ZeppLink(Activity act, Consumer<String> ask) {
        this.act = act;
        this.ask = ask;
        keys = act.getSharedPreferences("zepp-watch", Activity.MODE_PRIVATE);
        work.execute(this::serve);
    }

    /** A watch that was allowed has asked in the last 10 seconds. */
    boolean ready() { return SystemClock.elapsedRealtime() - seen < 10000; }

    /** The trip that runs now, "" when none. The watch's small background part looks at it and opens the app (q "peek" below). */
    void trip(String id) { trip = id; }

    void put(String path, String json) {
        if (!ready()) return;
        synchronized (queue) {
            if (path.equals("/k/live")) { live = json; return; } // only the newest position counts
            if (path.equals("/k/done")) live = null;
            queue.add(new String[]{path, json});
            while (queue.size() > MOST) queue.remove();
        }
    }

    void close() {
        ServerSocket s = server;
        server = null;
        work.shutdownNow();
        if (s != null) try { s.close(); } catch (IOException ignored) { }
    }

    private void serve() {
        try (ServerSocket s = new ServerSocket()) {
            s.setReuseAddress(true);
            s.bind(new java.net.InetSocketAddress(InetAddress.getByAddress(new byte[]{127, 0, 0, 1}), PORT), 8);
            server = s;
            while (!Thread.currentThread().isInterrupted()) {
                try (Socket c = s.accept()) {
                    c.setSoTimeout(1500);
                    answer(c);
                } catch (IOException | RuntimeException e) {
                    if (s.isClosed()) return;
                }
            }
        } catch (IOException ignored) {
            // the port is taken: no Amazfit link this time, everything else works
        }
    }

    private void answer(Socket c) throws IOException {
        InputStream in = new BufferedInputStream(c.getInputStream());
        String first = line(in), key = "", host = "";
        int size = 0;
        for (int i = 0; i < 60; i++) {
            String h = line(in);
            if (h.isEmpty()) break;
            int p = h.indexOf(':');
            if (p < 0) continue;
            String n = h.substring(0, p).trim().toLowerCase(Locale.ROOT), v = h.substring(p + 1).trim();
            if (n.equals("x-kelali")) key = v;
            if (n.equals("host")) host = v;
            if (n.equals("content-length")) try { size = Integer.parseInt(v); } catch (NumberFormatException e) { size = -1; }
        }
        if (!first.startsWith("POST /k ") || !host.equals("127.0.0.1:" + PORT) || !key.matches("[a-z0-9]{32}") || size < 0 || size > 4000) { reply(c, "403 Forbidden", "{}"); return; }
        byte[] b = new byte[size];
        for (int at = 0; at < size; ) { int n = in.read(b, at, size - at); if (n < 0) return; at += n; }
        JSONObject q;
        try { q = new JSONObject(new String(b, StandardCharsets.UTF_8)); } catch (JSONException e) { q = new JSONObject(); }
        if (q.optString("c").equals("peek")) { // never a question to the owner, never a sign that the watch app is open
            boolean yes = keys.getBoolean(key, false);
            reply(c, "200 OK", yes ? "{\"s\":\"yes\",\"trip\":\"" + (trip.equals(shown) ? "" : trip) + "\"}" : "{\"s\":\"no\"}");
            return;
        }
        if (!keys.getBoolean(key, false)) { reply(c, "200 OK", "{\"s\":\"" + permission(key) + "\"}"); return; }
        boolean back = !ready();
        seen = SystemClock.elapsedRealtime();
        String c1 = q.optString("c");
        // only the watch's own page says that it shows the trip (opened now, or a trip that began while it was open): closed by hand, it stays closed.
        // The part in the Zepp app goes on asking for a while when the watch app's goodbye is lost: that alone must not count.
        if (c1.equals("hello") || c1.equals("seen")) shown = trip;
        if (back) synchronized (queue) { queue.clear(); live = null; }
        if (q.has("c") && !c1.equals("seen")) ask.accept(q.toString());
        StringBuilder o = new StringBuilder("{\"s\":\"yes\",\"m\":[");
        synchronized (queue) {
            String comma = "";
            if (live != null) { o.append("[\"/k/live\",").append(live).append(']'); live = null; comma = ","; }
            for (String[] m; (m = queue.poll()) != null; comma = ",") o.append(comma).append('[').append(JSONObject.quote(m[0])).append(',').append(m[1]).append(']');
        }
        reply(c, "200 OK", o.append("]}").toString());
    }

    /** "ask" while the question is open, "no" after a refusal, until the app is opened again. */
    private String permission(String key) {
        if (key.equals(refused)) return "no";
        if (asking) return "ask";
        asking = true;
        act.runOnUiThread(() -> {
            if (act.isFinishing() || act.isDestroyed()) { asking = false; return; }
            boolean fr = "fr".equals(Locale.getDefault().getLanguage());
            new AlertDialog.Builder(act)
                    .setTitle(fr ? "Relier votre montre Amazfit ?" : "Connect your Amazfit watch?")
                    .setMessage(fr ? "Kelali OS sur votre montre demande à voir vos trajets et votre position, par l’application Zepp de ce téléphone. Si vous ne venez pas d’ouvrir Kelali OS sur la montre, touchez Non."
                            : "Kelali OS on your watch asks to see your trips and your position, through the Zepp app on this phone. If you did not just open Kelali OS on the watch, tap No.")
                    .setPositiveButton(fr ? "Oui" : "Yes", (d, w) -> keys.edit().clear().putBoolean(key, true).apply())
                    .setNegativeButton(fr ? "Non" : "No", (d, w) -> refused = key)
                    .setOnDismissListener(d -> asking = false)
                    .show();
        });
        return "ask";
    }

    private static String line(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c; (c = in.read()) >= 0 && c != '\n'; ) { if (c != '\r') b.append((char) c); if (b.length() > 2000) throw new IOException("long"); }
        return b.toString();
    }

    private static void reply(Socket c, String state, String body) throws IOException {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        c.getOutputStream().write(("HTTP/1.1 " + state + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        c.getOutputStream().write(b);
        c.getOutputStream().flush();
    }
}
