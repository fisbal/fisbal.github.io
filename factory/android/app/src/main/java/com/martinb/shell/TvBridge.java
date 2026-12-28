package com.martinb.shell;

import android.app.Activity;
import android.app.Presentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.hardware.display.DisplayManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

/**
 * "Show on TV" (apps.json android.tv, Table Games OS): while the phone is connected to a TV (Smart View, Cast, a cable), the TV
 * normally copies the phone. Android lets an app draw something else there (android.app.Presentation): here a second page of the
 * same app, ?tv=..., full screen, while the phone keeps the player's own page and cards.
 *
 * Phone page: MBTv.status() "off" (no TV) / "found" / "on"; choose() opens the phone's list of TVs; start(code); stop(); send(json).
 * The answers come as window.__mbTv("status") and __mbTv("say", json). TV page: MBTvScreen.say(json), and window.__mbTvIn(json).
 */
public class TvBridge {
    static final String TAG = "MBTv";
    private final Activity act;
    private final WebView phone;
    private final String home;
    private final boolean keepOn;
    private final DisplayManager displays;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile Screen screen;
    private boolean closed = false;

    TvBridge(Activity act, WebView phone, String home, boolean keepOn) {
        this.act = act;
        this.phone = phone;
        this.home = home;
        this.keepOn = keepOn;
        displays = (DisplayManager) act.getSystemService(Context.DISPLAY_SERVICE);
        displays.registerDisplayListener(listener, main);
    }

    private final DisplayManager.DisplayListener listener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int id) { news(); }
        @Override public void onDisplayChanged(int id) { }
        @Override public void onDisplayRemoved(int id) {
            Screen s = screen;
            if (s != null && s.getDisplay().getDisplayId() == id) hide();
            else news();
        }
    };

    /** The TV, as Android names it for this purpose: never the phone's own screen. */
    private Display find() {
        for (Display d : displays.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION))
            if (d.getDisplayId() != Display.DEFAULT_DISPLAY && d.isValid()) return d;
        return null;
    }

    @JavascriptInterface
    public String status() {
        return screen != null ? "on" : find() != null ? "found" : "off";
    }

    /** Every screen Android sees, in words: shown by the page when the TV copies the phone but cannot be drawn on. */
    @JavascriptInterface
    public String info() {
        StringBuilder b = new StringBuilder();
        for (Display d : displays.getDisplays()) {
            if (b.length() > 0) b.append(" | ");
            b.append(d.getDisplayId()).append(' ').append(d.getName()).append(" 0x").append(Integer.toHexString(d.getFlags()));
        }
        return b + " · " + android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL + ", Android " + android.os.Build.VERSION.RELEASE;
    }

    @JavascriptInterface
    public boolean choose() {
        Intent[] ways = {
                // Samsung's Smart View list; it is not in every version, hence the others
                new Intent("com.samsung.wfd.LAUNCH_WFD_PICKER_DLG"),
                new Intent().setClassName("com.samsung.android.smartmirroring", "com.samsung.android.smartmirroring.CastingActivity"),
                new Intent("android.settings.CAST_SETTINGS"),
                new Intent("android.settings.WIFI_DISPLAY_SETTINGS"),
        };
        boolean samsung = "samsung".equalsIgnoreCase(android.os.Build.MANUFACTURER);
        for (int i = samsung ? 0 : 2; i < ways.length; i++) {
            try {
                act.startActivity(ways[i]);
                Log.i(TAG, "list of TVs: way " + i);
                return true;
            } catch (RuntimeException e) {
                Log.i(TAG, "way " + i + " is not on this phone");
            }
        }
        return false;
    }

    /** `code`: the table the TV watches by itself; empty: this phone sends it everything. */
    @JavascriptInterface
    public void start(String code) {
        final String table = code == null ? "" : code.replaceAll("[^A-Za-z0-9]", "");
        main.post(() -> {
            Display d = find();
            if (closed || d == null || act.isFinishing()) { news(); return; }
            if (screen != null) hide();
            try {
                Screen s = new Screen(d, home + "?mute=1&tv=" + (table.isEmpty() ? "app" : table));
                s.setOnDismissListener(x -> { if (screen == s) { screen = null; after(); } });
                s.show();
                screen = s;
                // the phone sends the picture: when it sleeps, the TV goes dark
                act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                Log.i(TAG, "shown on " + d.getName());
            } catch (RuntimeException e) { // the TV went away in between
                Log.w(TAG, "not shown", e);
                screen = null;
            }
            news();
        });
    }

    @JavascriptInterface
    public void stop() { main.post(this::hide); }

    @JavascriptInterface
    public void send(String json) {
        if (json == null) return;
        main.post(() -> { Screen s = screen; if (s != null) s.tell(json); });
    }

    private void hide() {
        Screen s = screen;
        screen = null;
        if (s == null) return;
        try { s.dismiss(); } catch (RuntimeException ignored) { }
        after();
    }

    private void after() {
        if (!keepOn) act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        Log.i(TAG, "off the TV");
        news();
    }

    private void news() { js("status", null); }

    private void js(String kind, String data) {
        main.post(() -> {
            if (!closed) phone.evaluateJavascript("window.__mbTv&&__mbTv('" + kind + "'" + (data == null ? "" : "," + JSONObject.quote(data)) + ")", null);
        });
    }

    void close() {
        displays.unregisterDisplayListener(listener);
        hide();
        closed = true;
    }

    /** What the TV page may call. */
    private final class Said {
        @JavascriptInterface
        public void say(String json) { if (json != null) js("say", json); }
    }

    private final class Screen extends Presentation {
        private final String url;
        private WebView web;

        Screen(Display d, String url) {
            super(act, d, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
            this.url = url;
        }

        @SuppressWarnings("deprecation")
        @Override
        protected void onCreate(Bundle state) {
            super.onCreate(state);
            if (getWindow() != null) {
                getWindow().setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT);
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
                getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
            }
            web = new WebView(getContext());
            web.setBackgroundColor(Color.parseColor("#0B0A08"));
            web.setKeepScreenOn(true);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            s.setTextZoom(100);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                    .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(act)).build();
            web.addJavascriptInterface(new Said(), "MBTvScreen");
            web.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return loader.shouldInterceptRequest(r.getUrl()); }

                /** The TV stays on the app's own page. */
                @Override
                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                    return !home.startsWith("https://" + r.getUrl().getHost() + "/");
                }

                @Override
                public void onPageFinished(WebView v, String u) { Log.i(TAG, "page ready " + u); }

                /** Without memory for two pages, the TV goes back to copying the phone. */
                @Override
                public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                    main.post(TvBridge.this::hide);
                    return true;
                }
            });
            setContentView(web);
            web.loadUrl(url);
        }

        void tell(String json) {
            if (web != null) web.evaluateJavascript("window.__mbTvIn&&__mbTvIn(" + JSONObject.quote(json) + ")", null);
        }

        @Override
        public void onDetachedFromWindow() {
            super.onDetachedFromWindow();
            if (web != null) { web.destroy(); web = null; }
        }
    }
}
