package com.martinb.shell;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * What the VPN remembers, in the app's private folder that Android never copies to a cloud backup (the
 * WireGuard file holds a private key). Only refused names are written down, never the sites that were allowed.
 */
final class VpnStore {
    private static VpnStore one;
    private final File file, conf;
    private JSONObject d;

    static synchronized VpnStore get(Context c) {
        if (one == null) one = new VpnStore(c.getApplicationContext());
        return one;
    }

    private VpnStore(Context c) {
        File dir = new File(c.getNoBackupFilesDir(), "vpn");
        dir.mkdirs();
        file = new File(dir, "state.json");
        conf = new File(dir, "tunnel.conf");
        try { d = new JSONObject(read(file)); } catch (JSONException | IOException e) { d = new JSONObject(); }
    }

    private static String read(File f) throws IOException { return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8); }

    private static void write(File f, String s) throws IOException {
        File tmp = new File(f.getPath() + ".new");
        try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(s.getBytes(StandardCharsets.UTF_8)); o.getFD().sync(); }
        if (!tmp.renameTo(f)) throw new IOException("rename");
    }

    private void save() { try { write(file, d.toString()); } catch (IOException ignored) { } }

    synchronized boolean flag(String k) { return d.optBoolean(k, false); }
    synchronized void flag(String k, boolean v) { put(d, k, v); save(); }
    synchronized String text(String k, String fallback) { return d.optString(k, fallback); }
    synchronized void setText(String k, String v) { put(d, k, v); save(); }

    synchronized JSONArray events() { return copy(d.optJSONArray("events")); }
    synchronized JSONArray isolated() { return copy(d.optJSONArray("isolated")); }

    synchronized boolean isIsolated(String pkg) { return pkg != null && indexOf(d.optJSONArray("isolated"), pkg) >= 0; }
    synchronized boolean isAllowed(String name) { return indexOf(d.optJSONArray("allowed"), name) >= 0; }

    synchronized void isolate(String pkg, boolean on) { list("isolated", pkg, on); }
    synchronized void allow(String name, boolean on) {
        list("allowed", name, on);
        JSONArray a = d.optJSONArray("events"), out = new JSONArray();
        for (int i = 0; on && a != null && i < a.length(); i++) if (!name.equals(a.optJSONObject(i).optString("name"))) out.put(a.opt(i));
        if (on) { put(d, "events", out); save(); }
    }

    private void list(String k, String v, boolean on) {
        JSONArray a = d.optJSONArray(k), out = new JSONArray();
        for (int i = 0; a != null && i < a.length(); i++) if (!v.equals(a.optString(i))) out.put(a.optString(i));
        if (on) out.put(v);
        put(d, k, out);
        save();
    }

    /** One line per app and refused name, with a counter. Returns true when this pair is new. */
    synchronized boolean blocked(String name, String pkg, String label, boolean browser, String by) {
        put(d, "blocked", d.optLong("blocked") + 1);
        JSONArray a = d.optJSONArray("events"), out = new JSONArray();
        JSONObject e = null;
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject x = a.optJSONObject(i);
            if (e == null && x != null && name.equals(x.optString("name")) && pkg.equals(x.optString("pkg"))) e = x;
        }
        boolean fresh = e == null;
        if (fresh) {
            e = new JSONObject();
            put(e, "name", name); put(e, "pkg", pkg); put(e, "app", label); put(e, "browser", browser); put(e, "first", System.currentTimeMillis());
        }
        put(e, "by", by);
        // An app that gets no address asks again at once, several times: that is one call, not many.
        long now = System.currentTimeMillis();
        if (now - e.optLong("c") > 60_000) { put(e, "n", e.optInt("n") + 1); put(e, "c", now); }
        put(e, "t", now);
        out.put(e);
        for (int i = 0; a != null && i < a.length() && out.length() < 60; i++) if (a.opt(i) != e) out.put(a.opt(i));
        put(d, "events", out);
        save();
        return fresh;
    }

    /** How many separate times this app called dangerous sites. */
    synchronized int calls(String pkg) {
        JSONArray a = d.optJSONArray("events");
        int n = 0;
        for (int i = 0; a != null && i < a.length(); i++) if (pkg.equals(a.optJSONObject(i).optString("pkg"))) n += a.optJSONObject(i).optInt("n");
        return n;
    }

    /** The person's own choice always wins: an app they let connect is never cut off again by itself. */
    synchronized void choose(String pkg, boolean cut) { isolate(pkg, cut); list("trusted", pkg, !cut); }
    synchronized boolean mayCut(String pkg) { return !d.optBoolean("noAuto") && indexOf(d.optJSONArray("trusted"), pkg) < 0 && !isIsolated(pkg); }

    synchronized void clearEvents() { d.remove("events"); save(); }
    synchronized long blockedCount() { return d.optLong("blocked"); }

    synchronized String conf() { try { return conf.isFile() ? read(conf) : ""; } catch (IOException e) { return ""; } }
    synchronized void conf(String s) throws IOException { if (s == null || s.isEmpty()) conf.delete(); else write(conf, s); }

    private static int indexOf(JSONArray a, String v) {
        for (int i = 0; a != null && i < a.length(); i++) if (v.equals(a.optString(i))) return i;
        return -1;
    }
    private static JSONArray copy(JSONArray a) { try { return a == null ? new JSONArray() : new JSONArray(a.toString()); } catch (JSONException e) { return new JSONArray(); } }
    static void put(JSONObject o, String k, Object v) { try { o.put(k, v); } catch (JSONException ignored) { } }
}
