package com.martinb.gpsos.watch;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import com.google.android.gms.wearable.Node;
import com.google.android.gms.wearable.Wearable;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * What the phone says, and what the watch asks. The phone (gps-os/watch.js through WearLink.java) sends:
 *   /k/live  once a second while a trip runs: the next turn, the position, the arrival time
 *   /k/trip  the line of the route (when it changes, or when the watch asks)
 *   /k/list  places to choose from   /k/msg  one sentence   /k/done  the trip has ended
 *   /k/tile/x/y/i/n/r  piece i of n of a zoom 14 map tile (gzip), from the phone's saved maps
 * The watch sends /k/cmd, and /k/ear: one spoken sentence, recorded by Ear.java.
 */
final class Phone {
    interface Ui { void changed(String what); }

    /** One place of a list. */
    static final class Place { String name, sub, kind; double lat, lng; boolean at; int i; }

    /** Sends one message to the phone; the tests put their own here. */
    interface Out { void send(String path, byte[] data); }

    static final Phone I = new Phone();

    final Handler main = new Handler(Looper.getMainLooper());
    private final List<Ui> uis = new ArrayList<>();
    Out out;
    Tiles tiles;
    private String node;

    // the trip
    boolean nav;
    String mode = "foot", type = "", mod = "", dist = "", road = "", toward = "", eta = "", km = "", thenMod = "", thenDist = "", tid = "", phrase = "";
    double metres, leg, secs = -1, kmh = -1, lat = Double.NaN, lng, heading;
    int step = -1;
    boolean sound = true, weak, ear; // ear: this phone can find a spoken place by itself (gps-os/hear.js)
    String lang = Locale.getDefault().getLanguage();
    long liveAt, heardAt;
    // its line, as Mercator numbers 0..1
    double[] rx = new double[0], ry = rx;
    String routeId = "";
    private String askedRoute = "";
    private long askedAt;
    // answers
    List<Place> list = Collections.emptyList();
    String listTitle = "", msg = "", doneRoad = "", doneSide = "", doneTotal = "";
    boolean arrived;

    void add(Ui u) { uis.add(u); }

    void remove(Ui u) { uis.remove(u); }

    private void tell(String what) { for (Ui u : new ArrayList<>(uis)) u.changed(what); }

    boolean fr() { return lang.startsWith("fr"); }

    String l(String en, String fr) { return fr() ? fr : en; }

    boolean car() { return !mode.equals("foot") && !mode.equals("bike"); }

    /** A distance the phone stopped confirming must not stay on the wrist as if it were true. */
    boolean lost() { return nav && SystemClock.elapsedRealtime() - liveAt > 12000; }

    static double mx(double lng) { return (lng + 180) / 360; }

    static double my(double lat) { double a = Math.toRadians(lat), t = Math.tan(a); return (1 - Math.log(t + Math.sqrt(1 + t * t)) / Math.PI) / 2; }

    /* ---------- from the phone (main thread) ---------- */
    void receive(String path, byte[] data, String from) {
        if (from != null) node = from;
        if (!path.equals("/k/live")) heardAt = SystemClock.elapsedRealtime();
        try {
            if (path.startsWith("/k/tile/")) {
                if (tiles != null) tiles.piece(path.split("/"), data);
                return;
            }
            JSONObject j = data == null || data.length == 0 ? new JSONObject() : new JSONObject(new String(data, StandardCharsets.UTF_8));
            switch (path) {
                case "/k/live": live(j); break;
                case "/k/trip": trip(j); break;
                case "/k/list": places(j); break;
                case "/k/msg": msg = j.optString("t"); tell("msg"); break;
                case "/k/done": done(j); break;
                case "/k/open": tell("open"); break;
                default: break;
            }
        } catch (JSONException | RuntimeException ignored) {
            // a message from another version of the phone app: the next one comes in a second
        }
    }

    private void live(JSONObject j) {
        boolean was = nav;
        int old = step;
        String oldId = tid;
        nav = j.optBoolean("nav");
        lang = j.optString("lang", lang);
        mode = j.optString("mode", mode);
        sound = j.optBoolean("snd", true);
        ear = j.optBoolean("ear", ear && nav);
        if (!Double.isNaN(j.optDouble("lat"))) { lat = j.optDouble("lat"); lng = j.optDouble("lng"); }
        heading = j.optDouble("h", heading);
        kmh = j.optDouble("kmh", -1);
        weak = j.optBoolean("weak");
        liveAt = SystemClock.elapsedRealtime();
        if (nav) {
            type = j.optString("t"); mod = j.optString("m"); dist = j.optString("ds"); metres = j.optDouble("d", 0); leg = j.optDouble("leg", 0);
            secs = j.optDouble("s", -1); road = j.optString("r"); toward = j.optString("tw"); eta = j.optString("eta"); km = j.optString("km");
            thenMod = j.optString("nm"); thenDist = j.optString("nd"); tid = j.optString("id"); step = j.optInt("i"); phrase = j.optString("say");
            arrived = false;
            long now = SystemClock.elapsedRealtime();
            if (!tid.equals(routeId) && (!tid.equals(askedRoute) || now - askedAt > 5000)) { askedRoute = tid; askedAt = now; ask("trip"); }
        } else {
            step = -1;
        }
        tell(nav && !was ? "start" : !nav && was ? "end" : nav && (step != old || !tid.equals(oldId)) ? "step" : "live");
    }

    private void trip(JSONObject j) {
        String g = j.optString("g");
        List<double[]> p = new ArrayList<>();
        int i = 0, la = 0, lo = 0;
        while (i < g.length()) { // the usual "encoded polyline", 5 decimals
            int[] d = new int[2];
            for (int k = 0; k < 2; k++) {
                int shift = 0, b, v = 0;
                do { b = g.charAt(i++) - 63; v |= (b & 31) << shift; shift += 5; } while (b >= 32);
                d[k] = (v & 1) != 0 ? ~(v >> 1) : v >> 1;
            }
            la += d[0]; lo += d[1];
            p.add(new double[]{mx(lo / 1e5), my(la / 1e5)});
        }
        rx = new double[p.size()];
        ry = new double[p.size()];
        for (int k = 0; k < rx.length; k++) { rx[k] = p.get(k)[0]; ry[k] = p.get(k)[1]; }
        routeId = j.optString("id");
        tell("trip");
    }

    private void places(JSONObject j) {
        List<Place> l = new ArrayList<>();
        JSONArray a = j.optJSONArray("l");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            Place p = new Place();
            p.name = o.optString("n"); p.sub = o.optString("s"); p.kind = o.optString("k"); p.i = i;
            p.at = o.has("la"); p.lat = o.optDouble("la"); p.lng = o.optDouble("lo");
            l.add(p);
        }
        list = l;
        listTitle = j.optString("t");
        tell("list");
    }

    private void done(JSONObject j) {
        arrived = j.optBoolean("arrived");
        doneRoad = j.optString("r"); doneSide = j.optString("s"); doneTotal = j.optString("d");
        boolean was = nav;
        nav = false; step = -1; rx = ry = new double[0]; routeId = "";
        if (arrived) tell("arrived"); else if (was) tell("end");
    }

    /* ---------- to the phone ---------- */
    void ask(String c, Object... more) {
        JSONObject j = new JSONObject();
        try {
            j.put("c", c);
            for (int i = 0; i + 1 < more.length; i += 2) j.put((String) more[i], more[i + 1]);
        } catch (JSONException ignored) { }
        byte[] b = j.toString().getBytes(StandardCharsets.UTF_8);
        if (out != null) out.send("/k/cmd", b);
    }

    void voice(byte[] sound) { if (out != null) out.send("/k/ear", sound); }

    /** The real way out: the phone that has the app, and if Google's link can't name it, any phone in reach. */
    void connect(Context c) {
        Context app = c.getApplicationContext();
        if (tiles == null) tiles = new Tiles(app);
        if (out != null) return;
        out = (path, data) -> {
            if (node != null) Wearable.getMessageClient(app).sendMessage(node, path, data).addOnFailureListener(e -> { node = null; find(app, path, data); });
            else find(app, path, data);
        };
    }

    private void find(Context app, String path, byte[] data) {
        try {
            Wearable.getNodeClient(app).getConnectedNodes().addOnSuccessListener(nodes -> {
                if (nodes.isEmpty()) tell("nophone");
                for (Node n : nodes) Wearable.getMessageClient(app).sendMessage(n.getId(), path, data);
            }).addOnFailureListener(e -> tell("nophone"));
        } catch (RuntimeException e) {
            tell("nophone");
        }
    }
}
