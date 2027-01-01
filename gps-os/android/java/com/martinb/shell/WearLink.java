package com.martinb.shell;

import android.app.Activity;
import android.app.Application;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.google.android.gms.wearable.CapabilityClient;
import com.google.android.gms.wearable.CapabilityInfo;
import com.google.android.gms.wearable.MessageClient;
import com.google.android.gms.wearable.Node;
import com.google.android.gms.wearable.Wearable;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPOutputStream;

/**
 * Kelali OS only: window.MBWear, the line to the app on a Wear OS watch (factory/gps-watch), over Google's own watch link.
 * An Amazfit watch gets the same messages through ZeppLink. Nothing goes to a server. On a phone without Google (Huawei) or without a watch every call quietly does nothing.
 *
 *   MBWear.ready()               is a watch with the app in reach?
 *   MBWear.send(path, json)      "/k/live", "/k/trip", "/k/list", "/k/msg", "/k/done"
 *   MBWear.tile(x, y, base64)    one zoom 14 map tile, cut in pieces the link accepts
 *   MBWear.trip(id)              a trip has begun ("" = none): the watch opens its app by itself
 * What the watch asks comes back as window.__mbWear({c: ...}); a sentence said to the watch as {c: "ear", a: base64}.
 */
public final class WearLink implements MessageClient.OnMessageReceivedListener, CapabilityClient.OnCapabilityChangedListener, Application.ActivityLifecycleCallbacks {
    private static final String WATCH = "kelali_watch";
    private static final int PIECE = 80000; // a message may hold about 100 KB
    private final Activity act;
    private final WebView web;
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private volatile String[] nodes = {};
    private final ZeppLink zepp;
    private boolean gone;

    public WearLink(Activity act, WebView web) {
        this.act = act;
        this.web = web;
        zepp = new ZeppLink(act, this::tell);
        web.addJavascriptInterface(new WakeBridge(act), "MBWake"); // "open when I say Kelali" (WakeService)
        try {
            Wearable.getMessageClient(act).addListener(this);
            Wearable.getCapabilityClient(act).addListener(this, WATCH);
            look();
            act.getApplication().registerActivityLifecycleCallbacks(this);
        } catch (RuntimeException | LinkageError ignored) { }
    }

    private void look() {
        Wearable.getCapabilityClient(act).getCapability(WATCH, CapabilityClient.FILTER_REACHABLE)
                .addOnSuccessListener(this::onCapabilityChanged).addOnFailureListener(e -> { });
    }

    @Override
    public void onCapabilityChanged(CapabilityInfo c) {
        nodes = c.getNodes().stream().map(Node::getId).toArray(String[]::new);
    }

    @Override
    public void onMessageReceived(com.google.android.gms.wearable.MessageEvent e) {
        boolean ear = "/k/ear".equals(e.getPath());
        if (!ear && !"/k/cmd".equals(e.getPath())) return;
        String from = e.getSourceNodeId();
        if (!Arrays.asList(nodes).contains(from)) { String[] n = Arrays.copyOf(nodes, nodes.length + 1); n[nodes.length] = from; nodes = n; }
        if (ear) { tell("{\"c\":\"ear\",\"a\":\"" + Base64.encodeToString(e.getData(), Base64.NO_WRAP) + "\"}"); return; }
        String json;
        try { json = new JSONObject(new String(e.getData(), StandardCharsets.UTF_8)).toString(); } catch (org.json.JSONException x) { return; }
        tell(json);
    }

    private void tell(String json) {
        act.runOnUiThread(() -> { if (!gone) web.evaluateJavascript("window.__mbWear&&__mbWear(" + json.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + ")", null); });
    }

    @JavascriptInterface
    public boolean ready() { return nodes.length > 0 || zepp.ready(); }

    @JavascriptInterface
    public void send(String path, String json) {
        if (path == null || !path.startsWith("/k/")) return;
        out(path, json.getBytes(StandardCharsets.UTF_8));
        zepp.put(path, json);
    }

    @JavascriptInterface
    public void trip(String id) {
        String t = id == null ? "" : id.replaceAll("[^A-Za-z0-9]", "");
        zepp.trip(t);
        if (!t.isEmpty()) try { open(); } catch (RuntimeException | LinkageError ignored) { }
    }

    /**
     * Opens the app on the watch. Wear OS lets no app come to the front by itself, but the watch's own app on this phone may open a link
     * there: the same message as Google's RemoteActivityHelper (androidx.wear:wear-remote-interactions 1.1.0), without its libraries.
     */
    private void open() {
        out("/k/open", new byte[0]); // if the link below does not open anything, the watch shows a card to tap (Alerts.java)
        for (String n : nodes) {
            Wearable.getNodeClient(act).getCompanionPackageForNode(n).addOnCompleteListener(r -> {
                String p = r.isSuccessful() ? r.getResult() : null;
                try { act.sendBroadcast(remote(n, p == null || p.isEmpty() ? "com.google.android.wearable.app" : p)); } catch (RuntimeException ignored) { }
            });
        }
    }

    static Intent remote(String node, String companion) {
        return new Intent("com.google.android.wearable.intent.action.REMOTE_INTENT").setPackage(companion)
                .putExtra("com.google.android.wearable.intent.extra.INTENT", new Intent(Intent.ACTION_VIEW, Uri.parse("kelali://trip")).addCategory(Intent.CATEGORY_BROWSABLE))
                .putExtra("com.google.android.wearable.intent.extra.NODE_ID", node);
    }

    @JavascriptInterface
    public void tile(int x, int y, String base64) {
        work.execute(() -> {
            try {
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                try (GZIPOutputStream z = new GZIPOutputStream(o)) { z.write(Base64.decode(base64, Base64.DEFAULT)); }
                byte[] b = o.toByteArray();
                int n = Math.max(1, (b.length + PIECE - 1) / PIECE);
                for (int i = 0; i < n; i++) out("/k/tile/" + x + "/" + y + "/" + i + "/" + n + "/z", Arrays.copyOfRange(b, i * PIECE, Math.min(b.length, (i + 1) * PIECE)));
            } catch (java.io.IOException | RuntimeException ignored) { }
        });
    }

    private void out(String path, byte[] data) {
        for (String n : nodes) try {
            Wearable.getMessageClient(act).sendMessage(n, path, data).addOnFailureListener(e -> { try { look(); } catch (RuntimeException ignored) { } });
        } catch (RuntimeException ignored) { }
    }

    @Override
    public void onActivityDestroyed(Activity a) {
        if (a != act) return;
        gone = true;
        zepp.close();
        try {
            Wearable.getMessageClient(act).removeListener(this);
            Wearable.getCapabilityClient(act).removeListener(this, WATCH);
        } catch (RuntimeException ignored) { }
        act.getApplication().unregisterActivityLifecycleCallbacks(this);
        work.shutdown();
    }

    @Override public void onActivityCreated(Activity a, Bundle b) { }
    @Override public void onActivityStarted(Activity a) { }
    @Override public void onActivityResumed(Activity a) { if (a == act) try { look(); } catch (RuntimeException | LinkageError ignored) { } }
    @Override public void onActivityPaused(Activity a) { }
    @Override public void onActivityStopped(Activity a) { }
    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { }
}
