package com.martinb.shell;

import android.content.Intent;
import android.net.Uri;
import android.webkit.JavascriptInterface;

/**
 * A link opens the app (apps.json "android.link", Table Games OS): https://fisbal.github.io/TableGamesOS/play/?t=CODE. build.py writes the
 * filter in that app's manifest only, and /.well-known/assetlinks.json on the website tells Android that the app and the address belong together.
 *   window.MBLink.take()   the code in the link, once ('' = nothing new)
 *   MBLinkTake()           called in the page when a link comes while the app is running
 * Anybody can write a link: only a short code gets through, never an address or a text.
 */
final class LinkBridge {
    private final String path;
    private String code = "";

    LinkBridge(String path) { this.path = path; }

    /** Keeps the code of a link. False = the app was opened in another way, or again from the list of recent apps with an old link. */
    synchronized boolean put(Intent i) {
        try {
            if (i == null || !Intent.ACTION_VIEW.equals(i.getAction()) || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
            Uri u = i.getData();
            if (u == null || !u.isHierarchical() || !"fisbal.github.io".equals(u.getHost()) || !path.equals(u.getPath())) return false;
            String t = u.getQueryParameter("t");
            if (t == null || !t.matches("[A-Za-z0-9]{4,6}")) return false;
            code = t.toUpperCase(java.util.Locale.ROOT);
            return true;
        } catch (RuntimeException e) { return false; } // a stranger's broken link
    }

    @JavascriptInterface
    public synchronized String take() {
        String c = code;
        code = "";
        return c;
    }
}
