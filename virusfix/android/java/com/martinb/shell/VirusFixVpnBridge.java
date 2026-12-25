package com.martinb.shell;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.VpnService;
import android.os.Build;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import com.wireguard.android.backend.GoBackend;
import com.wireguard.android.backend.Statistics;
import com.wireguard.android.backend.Tunnel;
import com.wireguard.config.BadConfigException;
import com.wireguard.config.Config;
import com.wireguard.crypto.Key;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * window.VirusFixVpn on Android. call(op, json) answers at once with the state (JSON); slow work goes on behind it
 * and shows in the next "get". The state is read from the running service and the tunnel, never from the button.
 */
public final class VirusFixVpnBridge {
    private static final int REQ_VPN = 7302, REQ_NOTE = 7303;
    // Shared by every window: the tunnel outlives the screen.
    private static GoBackend backend;
    private static final ExecutorService work = Executors.newSingleThreadExecutor();
    private static volatile boolean busy = false;
    private static volatile String error = "", exit = "";
    private static volatile long upSince = 0;

    private static final Tunnel TUNNEL = new Tunnel() {
        @Override public String getName() { return "virusfix"; }
        @Override public void onStateChange(State s) { if (s != State.UP) upSince = 0; }
    };

    private final Activity activity;
    private final VpnStore store;
    private volatile String waiting = ""; // what to start once the person has said yes to Android's question

    public VirusFixVpnBridge(Activity a) {
        activity = a;
        store = VpnStore.get(a);
        synchronized (VirusFixVpnBridge.class) { if (backend == null) backend = new GoBackend(a.getApplicationContext()); }
    }

    @JavascriptInterface
    public String call(String op, String json) {
        try {
            JSONObject p = json == null || json.isEmpty() ? new JSONObject() : new JSONObject(json);
            switch (op) {
                case "get": resume(); break;
                case "lang": store.setText("lang", p.optString("lang", "en")); break;
                case "consent": store.flag("consent", true); break;
                case "guard-on": begin("guard"); break;
                case "guard-off": waiting = ""; store.flag("wanted", false); VirusFixVpnService.stop(activity); break;
                case "tunnel-on": begin("tunnel"); break;
                case "tunnel-off": waiting = ""; tunnel(false, null); break;
                case "tunnel-save": save(p.optString("conf")); break;
                case "tunnel-delete": tunnel(false, () -> { try { store.conf(""); } catch (IOException ignored) { } }); break;
                case "tunnel-filter": store.flag("noFilter", !p.optBoolean("on", true)); break;
                case "isolate": store.choose(p.getString("pkg"), p.optBoolean("on")); break;
                case "auto-cut": store.flag("noAuto", !p.optBoolean("on", true)); break;
                case "allow": store.allow(p.getString("name"), p.optBoolean("on")); forget(); break;
                case "clear": store.clearEvents(); break;
                case "uninstall": open(new Intent(Intent.ACTION_DELETE, android.net.Uri.fromParts("package", p.getString("pkg"), null))); break;
                case "settings": open(new Intent("private-dns".equals(p.optString("which")) ? Settings.ACTION_WIRELESS_SETTINGS : Settings.ACTION_VPN_SETTINGS)); break;
                case "check-exit": checkExit(); break;
                default: return "{\"error\":\"unknown\"}";
            }
        } catch (org.json.JSONException e) {
            return "{\"error\":\"unknown\"}";
        }
        return state().toString();
    }

    private void forget() { VirusFixVpnService s = VirusFixVpnService.running; if (s != null) s.forget(); }

    // ---------- starting ----------

    private void begin(String what) {
        error = "";
        if (!store.flag("consent")) { error = "consent"; return; }
        if (what.equals("tunnel") && store.conf().isEmpty()) { error = "no-file"; return; }
        store.flag("revoked", false);
        Intent ask;
        try { ask = VpnService.prepare(activity); } catch (RuntimeException e) { error = "refused"; return; }
        if (ask == null) { go(what); return; }
        waiting = what;
        activity.runOnUiThread(() -> {
            try { activity.startActivityForResult(ask, REQ_VPN); } catch (ActivityNotFoundException | SecurityException e) { waiting = ""; error = "refused"; }
        });
    }

    /** Called by every "get": continues as soon as the person has accepted Android's question. */
    private void resume() {
        String w = waiting;
        if (w.isEmpty()) return;
        try { if (VpnService.prepare(activity) != null) return; } catch (RuntimeException e) { return; }
        waiting = "";
        go(w);
    }

    private void go(String what) {
        if (what.equals("tunnel")) { store.flag("wanted", false); VirusFixVpnService.stop(activity); tunnel(true, null); return; }
        if (Build.VERSION.SDK_INT >= 33) activity.runOnUiThread(() -> {
            if (activity.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED)
                activity.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTE);
        });
        store.flag("wanted", true);
        tunnel(false, () -> {
            try { VirusFixVpnService.start(activity.getApplicationContext()); } catch (RuntimeException e) { error = "refused"; }
        });
    }

    // ---------- the WireGuard tunnel ----------

    private void save(String text) {
        error = "";
        try {
            if (text.length() > 20000) throw new IOException("size");
            parse(text);
            store.conf(text);
            exit = "";
        } catch (BadConfigException | IOException | RuntimeException e) {
            error = "bad-file"; // never the reason's text: it can quote the private key
        }
    }

    private static Config parse(String text) throws BadConfigException, IOException {
        return Config.parse(new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    private void tunnel(boolean on, Runnable then) {
        busy = true;
        work.execute(() -> {
            try {
                exit = "";
                if (on) {
                    String text = store.conf();
                    if (!store.flag("noFilter")) text = VpnPackets.withSafeDns(text);
                    backend.setState(TUNNEL, Tunnel.State.UP, parse(text));
                    upSince = System.currentTimeMillis();
                } else if (backend.getState(TUNNEL) == Tunnel.State.UP) {
                    backend.setState(TUNNEL, Tunnel.State.DOWN, null);
                }
            } catch (Exception e) {
                if (on) error = "tunnel";
            } finally {
                if (then != null) then.run();
                busy = false;
            }
        });
    }

    /** off, connecting, on (the server answered within 3 minutes: WireGuard renews its keys every 2) or lost. */
    private String tunnelState(JSONObject out) {
        try {
            if (backend.getState(TUNNEL) != Tunnel.State.UP) return "off";
            Statistics st = backend.getStatistics(TUNNEL);
            long last = 0;
            for (Key k : st.peers()) { Statistics.PeerStats ps = st.peer(k); if (ps != null) last = Math.max(last, ps.latestHandshakeEpochMillis()); }
            VpnStore.put(out, "rx", st.totalRx());
            VpnStore.put(out, "tx", st.totalTx());
            VpnStore.put(out, "handshake", last);
            long now = System.currentTimeMillis();
            if (last > 0 && now - last < 190_000) return "on";
            return now - upSince < 15_000 ? "connecting" : last > 0 ? "idle" : "lost";
        } catch (Exception e) {
            return "off";
        }
    }

    /** What a website sees now: asked only when the person taps the button. */
    private void checkExit() {
        exit = "";
        busy = true;
        work.execute(() -> {
            try { exit = trace(new String(VpnWorldList.download("https://1.1.1.1/cdn-cgi/trace"), StandardCharsets.UTF_8)); }
            catch (IOException | RuntimeException e) { exit = "{\"error\":true}"; }
            finally { busy = false; }
        });
    }

    private static String trace(String text) {
        JSONObject o = new JSONObject();
        for (String l : text.split("\n")) {
            if (l.startsWith("ip=")) VpnStore.put(o, "ip", l.substring(3).trim());
            if (l.startsWith("loc=")) VpnStore.put(o, "country", l.substring(4).trim());
        }
        return o.toString();
    }

    private void open(Intent i) {
        activity.runOnUiThread(() -> { try { activity.startActivity(i); } catch (ActivityNotFoundException | SecurityException ignored) { } });
    }

    // ---------- state ----------

    private JSONObject state() {
        JSONObject r = new JSONObject(), g = new JSONObject(), t = new JSONObject();
        VirusFixVpnService s = VirusFixVpnService.running;
        boolean on = s != null && s.alive();
        VpnStore.put(g, "on", on);
        if (on) {
            VpnStore.put(g, "since", s.since);
            VpnStore.put(g, "asked", s.asked.get());
            VpnStore.put(g, "refused", s.refused.get());
            VpnStore.put(g, "micros", s.medianMicros());
            VpnStore.put(g, "encrypted", s.upstream.encrypted);
            VpnStore.put(g, "using", s.upstream.using);
            VpnStore.put(g, "list", s.list.available);
            VpnStore.put(g, "noNetwork", s.noNetwork);
        }
        VpnStore.put(g, "bypass", VirusFixVpnService.privateDnsBypass(activity));
        VpnStore.put(g, "names", Build.VERSION.SDK_INT >= 29); // can it say which app asked
        String conf = store.conf();
        VpnStore.put(t, "saved", !conf.isEmpty());
        VpnStore.put(t, "everything", VpnPackets.coversEverything(conf));
        VpnStore.put(t, "filter", !store.flag("noFilter"));
        VpnStore.put(t, "state", tunnelState(t));
        VpnStore.put(r, "platform", "android");
        VpnStore.put(r, "guard", g);
        VpnStore.put(r, "tunnel", t);
        VpnStore.put(r, "consent", store.flag("consent"));
        VpnStore.put(r, "revoked", store.flag("revoked"));
        VpnStore.put(r, "waiting", waiting);
        VpnStore.put(r, "busy", busy);
        VpnStore.put(r, "error", error);
        VpnStore.put(r, "events", store.events());
        VpnStore.put(r, "isolated", store.isolated());
        VpnStore.put(r, "autoCut", !store.flag("noAuto"));
        VpnStore.put(r, "blocked", store.blockedCount());
        if (!exit.isEmpty()) try { VpnStore.put(r, "exit", new JSONObject(exit)); } catch (org.json.JSONException ignored) { }
        return r;
    }
}
