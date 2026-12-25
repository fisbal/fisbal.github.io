package com.martinb.shell;

import android.app.Activity;
import android.os.Build;
import android.util.Log;
import android.view.View;
import android.webkit.WebView;

/**
 * VirusFix OS only: makes sure its page is really there. Android draws a page in a separate process, and that process can
 * stop answering; loading the page again would use the same stuck process. So this asks the page for a sign of life after
 * every start, and ends the process when none comes; MainActivity then opens the page in a new one (onRenderProcessGone).
 */
final class PageWatch implements Runnable {
    private static final int EVERY = 1000, FIRST = 6, MOST = 4;
    private static int ended; // in a row, so a page that can never start does not loop for ever

    private final Activity activity;
    private final WebView web;
    private int seconds; // counted only while the app is on the screen
    private boolean alive;

    private PageWatch(Activity activity, WebView web) { this.activity = activity; this.web = web; }

    static void start(Activity activity, WebView web) {
        PageWatch w = new PageWatch(activity, web);
        web.postDelayed(w, EVERY);
    }

    @Override public void run() {
        if (alive || activity.isFinishing() || activity.isDestroyed()) return;
        if (web.getWindowVisibility() != View.VISIBLE) { web.postDelayed(this, EVERY); return; }
        if (++seconds > FIRST * (ended + 1)) {
            if (ended >= MOST) return;
            ended++;
            boolean done = false;
            if (Build.VERSION.SDK_INT >= 29 && web.getWebViewRenderProcess() != null) done = web.getWebViewRenderProcess().terminate();
            Log.w("VirusFix", "page not ready, its process is ended: " + done);
            // Android can't end a process that had not finished starting: without its page it lets it go by itself.
            if (!done && activity instanceof MainActivity) { ((MainActivity) activity).newPage(web); return; }
            seconds = 0;
            web.postDelayed(this, EVERY); // only matters if the window was not replaced
            return;
        }
        web.evaluateJavascript("!!document.querySelector('#main *')", v -> { if ("true".equals(v)) { alive = true; ended = 0; } });
        web.postDelayed(this, EVERY);
    }
}
