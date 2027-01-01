package com.martinb.shell;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.ContactsContract;
import android.provider.MediaStore;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * MartinB app shell: a gold window bar (minimize, full screen, close) above the app's web content.
 * The app itself is untouched: it is served offline from assets/www/, or loaded from its web address.
 */
public class MainActivity extends Activity {
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final int BAR = Color.parseColor("#0B0A08");
    private static final int GOLD = Color.parseColor("#D4AD62");
    private static final int INK = Color.parseColor("#F3EFE6");
    private static final int REQ_FILE = 42;
    private static final int REQ_CAMERA = 43;
    private static final int REQ_LOCATION = 44;
    private static final int REQ_CONTACT = 45;
    private static final int REQ_MIC = 46;
    private static final int REQ_LANE_CAMERA = 49;

    private WebView web;
    private ImageButton maxButton;
    private String appName = "MartinB";
    private String home;
    private String appHost;
    private boolean local = true;
    private boolean immersive = false;
    private boolean diagnostics = false;
    private PartnerBridge partner; // TechFix and VirusFix OS only
    private boolean antivirus = false; // apps.json android.antivirus (VirusFix OS)
    private boolean mail = false;
    private boolean voice = false;
    private boolean watch = false;
    private boolean wear = false;
    private boolean vpn = false;
    // Apps that use the device position (mb-config.json location:true, e.g. GPS OS). Off for every other app.
    private boolean location = false;
    private GpsBridge gps; // same apps: the satellite receiver itself, for phones without Google services (GpsBridge.java)
    private boolean background = false; // apps.json android.background: keep running out of sight while the page asks (MBKeepAlive)
    private volatile boolean keepAlive = false;
    private volatile String keepTitle = null, keepText = null;
    private boolean front = false; // the app is on the screen
    private static long pageGoneAt = 0; // when the page's process last ended by itself (GPS OS)
    private boolean keepOn = false; // keepScreenOn: the screen never sleeps while the app is in front (GPS on the road)
    private GeolocationPermissions.Callback geoCallback;
    private String geoOrigin;
    private boolean microphone = false; // apps.json android.microphone: the page may use the microphone (Table Games OS voice chat)
    private PermissionRequest micRequest;
    private boolean camera = false; // apps.json android.camera: the page may use the camera, pictures only, no sound (GPS OS lane test)
    private PermissionRequest camRequest;
    private boolean tvAllowed = false;
    private VoiceBridge voiceBridge;
    private LinkBridge link; // apps.json android.link: an address of the website that opens this app (Table Games OS)
    private TvBridge tv; // apps.json android.tv: a second page on the TV the phone is connected to (Table Games OS)
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraPhoto;
    private Updater updater;
    private VirusFixBridge virusFix;
    private LinearLayout updateStrip;
    private TextView updateText, updateGo;
    private boolean updateShown = false;
    private boolean updateSilent;
    private Runnable updateWords; // writes the update bar again when the language changes
    private ImageButton minButton, closeButton;
    private WatchBridge watchBridge;
    // The words around the page follow the page's language (<html lang>), or the phone's when the page names none.
    private volatile boolean french = "fr".equals(java.util.Locale.getDefault().getLanguage());

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        JSONObject cfg = readConfig();
        appName = cfg.optString("name", appName);
        String url = cfg.optString("url", "");
        local = url.isEmpty();
        home = local ? "https://" + ASSET_HOST + "/www/" + cfg.optString("entry", "index.html") : url;
        appHost = Uri.parse(home).getHost();
        immersive = cfg.optBoolean("immersive", false);
        diagnostics = cfg.optBoolean("diagnostics", false);
        antivirus = cfg.optBoolean("antivirus", false);
        // TechFix and VirusFix OS: each can open the other. A restored window keeps only a word its page had not taken yet.
        if (local && (diagnostics || antivirus) && !cfg.optString("partner", "").isEmpty())
            partner = new PartnerBridge(this, cfg.optString("partner"), cfg.optString("partnerCert", ""), state == null ? PartnerBridge.word(getIntent()) : state.getString(PartnerBridge.EXTRA, ""));
        mail = cfg.optBoolean("mail", false);
        voice = cfg.optBoolean("voice", false);
        watch = cfg.optBoolean("watch", false);
        wear = cfg.optBoolean("wear", false);
        vpn = cfg.optBoolean("vpn", false);
        location = cfg.optBoolean("location", false);
        keepOn = cfg.optBoolean("keepScreenOn", false);
        background = cfg.optBoolean("background", false);
        microphone = cfg.optBoolean("microphone", false);
        camera = cfg.optBoolean("camera", false);
        tvAllowed = cfg.optBoolean("tv", false);
        if (local && !cfg.optString("link", "").isEmpty()) {
            link = new LinkBridge(cfg.optString("link"));
            if (state == null) link.put(getIntent()); // a window that Android recreates has followed its link already
        }
        if (keepOn) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BAR);
        root.addView(buildBar(), new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(44)));
        root.addView(buildUpdateStrip(), new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        if (keepOn) web.setKeepScreenOn(true);
        int bg = BAR;
        try { bg = Color.parseColor(cfg.optString("bg", "#0B0A08")); } catch (IllegalArgumentException ignored) { }
        web.setBackgroundColor(bg);
        root.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        setupWebView();
        // Android can recreate the window before the page had loaded (a theme, font or size change just after the start).
        // Nothing was saved then, and restoring nothing leaves a black screen for good: load the page instead.
        android.webkit.WebBackForwardList back = state == null ? null : web.restoreState(state);
        if (back == null || back.getSize() == 0) { if (state != null) android.util.Log.i("MBShell", "nothing to restore, page loaded again"); web.loadUrl(home); }
        applyImmersive();

        // The app updates itself: checks for a new version now and every 6 hours.
        String testFeed = Updater.testFeed(getIntent());
        updater = new Updater(this, testFeed != null ? testFeed : cfg.optString("update", ""),
                testFeed != null && getIntent().getBooleanExtra("mbUpdateAuto", false), new Updater.Listener() {
            @Override public void onReady(String version, boolean silent) { showUpdateReady(version, silent); }
            @Override public void onConfirm(Intent screen) {
                try { startActivity(screen); } catch (Exception e) { updater.stopped(Updater.NO_ANSWER); }
            }
            @Override public void onStopped(int why) { showUpdateStopped(why); }
            @Override public void onPhase() { if (virusFix != null) virusFix.updateChanged(updater); }
        });
        updater.testAsk = testFeed != null && getIntent().getBooleanExtra("mbUpdateAsk", false);
        UpdateReceiver.updater = updater;
        if (testFeed != null && getIntent().getBooleanExtra("mbUpdateTable", false))
            web.postDelayed(() -> { if (web != null) web.evaluateJavascript("MBKeepAlive.set(true,'Test','Test')", null); }, 20000);
        updater.checkIfDue(true);
    }

    // ---------- Language ----------

    /** Every word this shell shows goes through here: never a text in one language only. */
    private String say(String en, String fr) { return french ? fr : en; }

    /** Answers the page's language, and tells MBNative.lang() each time the page changes it (apps with their own language button). */
    private static final String LANG_WATCH =
            "(function(){var d=document.documentElement;if(!window.__mbLang&&window.MBNative&&MBNative.lang){window.__mbLang=1;" +
            "new MutationObserver(function(){MBNative.lang(d.lang||'')}).observe(d,{attributes:true,attributeFilter:['lang']})}" +
            "return d.lang||''})()";

    private void askLanguage() {
        if (web != null) web.evaluateJavascript(LANG_WATCH, r -> pageLanguage(r == null || r.equals("null") ? "" : r.replace("\"", "")));
    }

    private void pageLanguage(String tag) {
        String l = tag.trim().isEmpty() ? java.util.Locale.getDefault().getLanguage() : tag.trim().toLowerCase(java.util.Locale.ROOT);
        boolean fr = l.equals("fr") || l.startsWith("fr-");
        if (fr == french) return;
        french = fr;
        barWords();
        if (updateWords != null) updateWords.run();
        if (watchBridge != null) watchBridge.name(french);
    }

    /** What the screen reader says for the buttons of the gold bar, and the update button's own word. */
    private void barWords() {
        minButton.setContentDescription(say("Minimize", "Réduire"));
        maxButton.setContentDescription(say("Full screen", "Plein écran"));
        closeButton.setContentDescription(say("Close", "Fermer"));
        updateGo.setText(say("Update", "Mettre à jour"));
        updateGo.setContentDescription(say("Update now", "Mettre à jour maintenant"));
    }

    /** The text of the update bar, kept as a recipe so that it can be written again in the other language. */
    private void updateSays(Runnable words) { updateWords = words; words.run(); }

    // ---------- Self-update ----------

    private View buildUpdateStrip() {
        updateStrip = new LinearLayout(this);
        updateStrip.setOrientation(LinearLayout.HORIZONTAL);
        updateStrip.setGravity(Gravity.CENTER_VERTICAL);
        updateStrip.setBackgroundColor(Color.parseColor("#1A160E"));
        updateStrip.setPadding(dp(12), dp(6), dp(8), dp(6));
        updateStrip.setVisibility(View.GONE);

        updateText = new TextView(this);
        updateText.setTextColor(INK);
        updateText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        updateStrip.addView(updateText, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView go = new TextView(this);
        go.setTextColor(BAR);
        go.setTypeface(Typeface.DEFAULT_BOLD);
        go.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        go.setBackgroundColor(GOLD);
        go.setPadding(dp(14), dp(7), dp(14), dp(7));
        // no button while Android is installing: it comes back if the install stops (showUpdateStopped)
        go.setOnClickListener(v -> { updateSays(() -> updateText.setText(say("Installing… The app will close. Open it again after.", "Installation… L'app va se fermer. Rouvre-la après."))); go.setVisibility(View.GONE); updater.install(); });
        updateStrip.addView(go);
        updateGo = go;
        barWords();
        return updateStrip;
    }

    /** The app's own "Update" button: the same as the one in the bar. */
    Updater updater() { return updater; }
    void installUpdate() { if (updater != null && updater.hasUpdate()) updateGo.performClick(); }

    private void showUpdateReady(String version, boolean silent) {
        updateSilent = silent;
        updateSays(() -> updateText.setText(silent
                ? say("Version " + version + " is ready. It installs by itself when you leave the app.", "Version " + version + " prête. Elle s'installe toute seule quand tu quittes l'app.")
                : say("Version " + version + " is ready. One tap is enough, your data is kept.", "Version " + version + " prête. Une touche suffit, tes données sont gardées.")));
        updateGo.setVisibility(View.VISIBLE);
        updateShown = true;
        placeUpdateStrip();
    }

    private void showUpdateStopped(int why) {
        // Samsung's Auto Blocker stops updates of every app that does not come from a store, without telling the app
        updateSays(() -> {
            String samsung = "samsung".equalsIgnoreCase(Build.MANUFACTURER)
                    ? say(" If it is still blocked: Settings › Security and privacy › Auto Blocker, turn it off.", " Si ça bloque encore : Paramètres › Sécurité et confidentialité › Blocage automatique, désactive-le.") : "";
            updateText.setText(why == PackageInstaller.STATUS_FAILURE_BLOCKED
                    ? say("Android blocked the install.", "Android a bloqué l'installation.") + samsung
                    : why == PackageInstaller.STATUS_FAILURE_STORAGE
                    ? say("Not enough space on the phone for the update.", "Pas assez de place sur le téléphone pour la mise à jour.")
                    : why == PackageInstaller.STATUS_FAILURE_ABORTED || why == Updater.NO_ANSWER
                    ? say("Update not finished. Tap the button, then accept Android's question.", "Mise à jour pas terminée. Touche le bouton, puis accepte la question d'Android.") + samsung
                    : say("Can't update right now. Try again in a moment.", "Mise à jour impossible pour l'instant. Réessaie dans un moment."));
        });
        updateGo.setVisibility(View.VISIBLE);
    }

    /** Installing restarts the app: not offered while the page must keep running (a host's restart closes the table for all). */
    private void placeUpdateStrip() {
        if (!updateShown) return;
        boolean show = !(background && keepAlive);
        updateStrip.setVisibility(show ? View.VISIBLE : View.GONE);
        android.util.Log.i(Updater.TAG, "update bar " + (show ? "shown" : "hidden"));
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Leaving the app: a downloaded update installs quietly (Android 12+, after the first confirmed update).
        // Not while the page keeps running out of sight: installing closes the app (it would end a game table, or a trip in GPS OS).
        if (staying()) return;
        if (updater != null && updater.hasUpdate() && !isChangingConfigurations() && updater.canInstallSilently()) updater.install();
    }

    // ---------- The gold window bar ----------

    private View buildBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(BAR);
        bar.setPadding(dp(12), 0, dp(2), 0);

        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        icon.setContentDescription(null);
        LinearLayout.LayoutParams ilp = new LinearLayout.LayoutParams(dp(24), dp(24));
        ilp.rightMargin = dp(10);
        bar.addView(icon, ilp);

        TextView title = new TextView(this);
        title.setText(brandedName(appName));
        title.setTextColor(INK);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setTypeface(Typeface.create(Typeface.SERIF, Typeface.BOLD));
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        bar.addView(title, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        minButton = barButton(R.drawable.mb_min, v -> moveTaskToBack(true)); // named in barWords()
        bar.addView(minButton);
        maxButton = barButton(immersive ? R.drawable.mb_restore : R.drawable.mb_max, v -> {
            immersive = !immersive;
            applyImmersive();
        });
        bar.addView(maxButton);
        closeButton = barButton(R.drawable.mb_close, v -> finishAndRemoveTask());
        bar.addView(closeButton);
        return bar;
    }

    private ImageButton barButton(int drawable, View.OnClickListener onClick) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(drawable);
        b.setScaleType(ImageView.ScaleType.CENTER);
        TypedValue tv = new TypedValue();
        if (getTheme().resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, tv, true)) b.setBackgroundResource(tv.resourceId);
        else b.setBackgroundColor(Color.TRANSPARENT);
        b.setOnClickListener(onClick);
        b.setLayoutParams(new LinearLayout.LayoutParams(dp(46), dp(44)));
        return b;
    }

    /** Descriptor in white, "OS" in gold, like every MartinB logo. */
    private CharSequence brandedName(String name) {
        SpannableString s = new SpannableString(name);
        int i = name.lastIndexOf("OS");
        boolean wordEnd = i > 0 && (i + 2 == name.length() || name.charAt(i + 2) == ' ');
        if (wordEnd) s.setSpan(new ForegroundColorSpan(GOLD), i, i + 2, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return s;
    }

    @SuppressWarnings("deprecation")
    private void applyImmersive() {
        View decor = getWindow().getDecorView();
        if (immersive) {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        } else {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
        if (maxButton != null) maxButton.setImageResource(immersive ? R.drawable.mb_restore : R.drawable.mb_max);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && immersive) applyImmersive();
    }

    // ---------- Web content ----------

    private void setupWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(location);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setSupportMultipleWindows(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        if (local) web.addJavascriptInterface(new Bridge(), "MBNative");
        // TechFix only (mb-config.json diagnostics:true): real phone readings + open the exact Settings screen for a fix.
        if (local && diagnostics) web.addJavascriptInterface(new TechFixBridge(this), "TechFixAndroid");
        // VirusFix OS only (mb-config.json antivirus:true): the TechFix phone checks above, plus its own malware scan.
        if (local && antivirus) {
            web.addJavascriptInterface(new TechFixBridge(this), "TechFixAndroid");
            virusFix = new VirusFixBridge(this, web);
            web.addJavascriptInterface(virusFix, "VirusFixAndroid");
            PageWatch.start(this, web);
        }
        if (partner != null) web.addJavascriptInterface(partner, "MBPartner");
        if (link != null) web.addJavascriptInterface(link, "MBLink");
        // Office In 1 only (mb-config.json mail:true): In 1 Mail reads and sends real mail by IMAP/SMTP (app password).
        if (local && mail) web.addJavascriptInterface(new MailBridge(web), "MBMail");
        // Apps with a narrator only (mb-config.json voice:true): reads text aloud with the phone's text-to-speech.
        if (local && voice) {
            voiceBridge = new VoiceBridge(this, web, location);
            web.addJavascriptInterface(voiceBridge, "MBVoice");
        }
        // Apps that talk to a smartwatch only (mb-config.json watch:true): a live card the watch copies (WatchBridge.java).
        if (local && watch) { watchBridge = new WatchBridge(this, french); web.addJavascriptInterface(watchBridge, "MBWatch"); }
        if (local && location) {
            gps = new GpsBridge(this, web);
            web.addJavascriptInterface(gps, "MBGps");
        }
        if (local && background) web.addJavascriptInterface(new KeepAliveBridge(), "MBKeepAlive");
        // Trial copies only (build.py MB_TEST): .github/scripts/tv-test.mjs drives the pages over USB debugging.
        if (getPackageName().endsWith(".test")) WebView.setWebContentsDebuggingEnabled(true);
        if (local && tvAllowed) {
            tv = new TvBridge(this, web, home, keepOn);
            web.addJavascriptInterface(tv, "MBTv");
        }
        if (local && camera) web.addJavascriptInterface(new HeatBridge(), "MBHeat");
        // Kelali OS only (mb-config.json wear:true): the line to its app on a Wear OS watch (gps-os/android). Found by name, as below.
        if (local && wear) {
            try {
                web.addJavascriptInterface(Class.forName("com.martinb.shell.WearLink").getConstructor(Activity.class, WebView.class).newInstance(this, web), "MBWear");
            } catch (ReflectiveOperationException | LinkageError ignored) { }
        }
        // VirusFix only (mb-config.json vpn:true): its VPN. The class exists only in that app's build, so it is found by name.
        if (local && vpn) {
            try {
                web.addJavascriptInterface(Class.forName("com.martinb.shell.VirusFixVpnBridge").getConstructor(Activity.class).newInstance(this), "VirusFixVpn");
            } catch (ReflectiveOperationException | LinkageError ignored) {
                // No VPN in this build: the page sees no bridge and says so.
            }
        }

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return local ? loader.shouldInterceptRequest(request.getUrl()) : null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme();
                if ((scheme.equals("http") || scheme.equals("https")) && appHost != null && appHost.equals(u.getHost())) return false;
                openOutside(u);
                return true;
            }

            /** VirusFix OS and GPS OS: the page's process ended (memory, or PageWatch ended it because it was stuck): open the page in a new one. */
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                if (!antivirus && !location) return false; // Android's own way: the app closes
                // GPS OS: a map that closes on the road is worse than one that loads again; the page finds its trip back by
                // itself. Twice within 20 seconds is no accident any more: then Android closes the app.
                long now = android.os.SystemClock.elapsedRealtime();
                if (!antivirus && pageGoneAt != 0 && now - pageGoneAt < 20000) return false;
                pageGoneAt = now;
                newPage(view);
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (local) view.evaluateJavascript(SAVE_PATCH, null);
                askLanguage();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            // navigator.geolocation: only for apps that declare location, and only after Android's own permission dialog.
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!location) { callback.invoke(origin, false, false); return; }
                if (hasLocationPermission()) { callback.invoke(origin, true, false); return; }
                if (geoCallback != null) geoCallback.invoke(geoOrigin, false, false);
                geoCallback = callback;
                geoOrigin = origin;
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
            }

            // getUserMedia: the microphone or the camera, one at a time, only for apps that declare it (apps.json), only for
            // the app's own page, and only after Android's own permission dialog.
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                String[] want = request.getResources();
                if (camera && local && ASSET_HOST.equals(request.getOrigin().getHost())
                        && want.length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(want[0])) {
                    if (hasCameraPermission()) { request.grant(want); return; }
                    if (camRequest != null) camRequest.deny();
                    camRequest = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_LANE_CAMERA);
                    return;
                }
                boolean mic = microphone && local && ASSET_HOST.equals(request.getOrigin().getHost())
                        && want.length == 1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(want[0]);
                if (!mic) { request.deny(); return; }
                if (hasMicPermission()) { request.grant(want); return; }
                if (micRequest != null) micRequest.deny();
                micRequest = request;
                requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (request == micRequest) micRequest = null;
                if (request == camRequest) camRequest = null;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                // <input capture> ("Photo rapide" in ProDFos' scanner, also inside Office In 1): open the camera,
                // not the file picker (Martin, 2026-11-16: the scanner did not work in the Office In 1 app).
                if (params.isCaptureEnabled() && wantsImages(params)) {
                    Intent camera = cameraIntent();
                    if (camera != null) {
                        try {
                            startActivityForResult(camera, REQ_CAMERA);
                            return true;
                        } catch (ActivityNotFoundException | SecurityException e) {
                            cameraPhoto = null;
                        }
                    }
                }
                try {
                    startActivityForResult(pickIntent(params), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> {
            if (url.startsWith("blob:") || url.startsWith("data:")) {
                String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
                if (local) web.evaluateJavascript("window.__mbSave&&window.__mbSave(" + JSONObject.quote(url) + "," + JSONObject.quote(name) + ")", null);
            } else {
                openOutside(Uri.parse(url));
            }
        });
    }

    /** VirusFix OS and GPS OS: gives up a page whose process ended or can't be ended, and opens a new window with a new page. */
    void newPage(WebView view) {
        if (view != web) return;
        web = null;
        ViewGroup p = (ViewGroup) view.getParent();
        if (p != null) p.removeView(view);
        view.destroy();
        if (!isFinishing()) recreate();
    }

    /** True when the page asks for pictures (accept="image/*", or nothing said). */
    private static boolean wantsImages(WebChromeClient.FileChooserParams params) {
        String[] accept = params.getAcceptTypes();
        if (accept == null) return true;
        boolean any = false;
        for (String a : accept) for (String t : a.split(",")) {
            t = t.trim().toLowerCase(java.util.Locale.ROOT);
            if (t.isEmpty()) continue;
            any = true;
            if (t.startsWith("image/") || t.equals(".jpg") || t.equals(".jpeg") || t.equals(".png")) return true;
        }
        return !any;
    }

    /** The phone's camera app, writing the full-size photo into this app's cache (no camera permission needed:
        the camera app takes the picture). Null when there is no camera app. */
    private Intent cameraIntent() {
        try {
            File dir = new File(getCacheDir(), "camera");
            if (!dir.isDirectory() && !dir.mkdirs()) return null;
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) if (f.lastModified() < System.currentTimeMillis() - 86_400_000L) f.delete();
            File photo = new File(dir, "photo-" + System.currentTimeMillis() + ".jpg");
            cameraPhoto = FileProvider.getUriForFile(this, getPackageName() + ".files", photo);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, cameraPhoto);
            i.setClipData(android.content.ClipData.newRawUri("photo", cameraPhoto));
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return i;
        } catch (RuntimeException e) {
            cameraPhoto = null;
            return null;
        }
    }

    /* The file picker for an <input type=file>. WebView's own createIntent() takes the first accept
       entry as the MIME type, so accept=".json,..." asks Android for files of type ".json": none match
       and every file is greyed out. Filter only on real MIME types (image/*, ...); when the page lists
       file extensions, show every file and let the page check the content. */
    private Intent pickIntent(WebChromeClient.FileChooserParams params) {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        java.util.ArrayList<String> mimes = new java.util.ArrayList<>();
        boolean anyFile = false;
        String[] accept = params.getAcceptTypes();
        if (accept != null) for (String a : accept) {
            for (String t : a.split(",")) {
                t = t.trim().toLowerCase(java.util.Locale.ROOT);
                if (t.isEmpty()) continue;
                if (t.contains("/")) mimes.add(t); else anyFile = true;
            }
        }
        if (anyFile || mimes.isEmpty()) i.setType("*/*");
        else if (mimes.size() == 1) i.setType(mimes.get(0));
        else { i.setType("*/*"); i.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0])); }
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        return Intent.createChooser(i, null);
    }

    private void openOutside(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, say("No app can open this link.", "Aucune app ne peut ouvrir ce lien."), Toast.LENGTH_SHORT).show();
        }
    }

    /** Lets the app's "save file" buttons (blob or data links with a download name) write into Downloads. */
    private static final String SAVE_PATCH =
            "(function(){if(window.__mbSave)return;" +
            "window.__mbSave=function(href,name){fetch(href).then(function(r){return r.blob()}).then(function(b){" +
            "var fr=new FileReader();fr.onload=function(){MBNative.save(name||'',b.type||'application/octet-stream',String(fr.result).split(',')[1]||'')};fr.readAsDataURL(b)})" +
            ".catch(function(){MBNative.fail()})};" +
            "var orig=HTMLAnchorElement.prototype.click;" +
            "HTMLAnchorElement.prototype.click=function(){var h=this.href||'';" +
            "if(this.hasAttribute('download')&&(h.indexOf('blob:')===0||h.indexOf('data:')===0)){window.__mbSave(h,this.getAttribute('download'));return}" +
            "return orig.apply(this,arguments)};" +
            "document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[download]');if(!a)return;var h=a.href||'';" +
            "if(h.indexOf('blob:')===0||h.indexOf('data:')===0){e.preventDefault();window.__mbSave(h,a.getAttribute('download'))}},true)})();";

    /** Page side: MBKeepAlive.set(true, "Title", "Text") while it must keep running out of sight, set(false) after. */
    private final class KeepAliveBridge {
        @JavascriptInterface
        public void set(boolean on, String title, String text) {
            keepAlive = on;
            keepTitle = title;
            keepText = text;
            runOnUiThread(() -> {
                if (!on) KeepAliveService.stop(MainActivity.this);
                else if (location && front) stay(); // a trip: from its start, while Android surely allows it
                placeUpdateStrip();
                // the trip ended out of sight: a moment for the last words, then the app rests like any other
                if (!on && location && !front && web != null) web.postDelayed(() -> { if (!front && !staying()) rest(); }, 20000);
            });
        }
    }

    /** Page side: MBHeat.read() = {"c":31.2,"status":0,"charging":true}: battery temperature in °C, Android's own heat level
     *  (0 none .. 6 shutdown, -1 unknown before Android 10). GPS OS rests its camera with it when the phone is warm. */
    private final class HeatBridge {
        @JavascriptInterface
        public String read() {
            org.json.JSONObject r = new org.json.JSONObject();
            try {
                Intent b = registerReceiver(null, new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                if (b != null) {
                    int t = b.getIntExtra("temperature", Integer.MIN_VALUE);
                    if (t != Integer.MIN_VALUE) r.put("c", t / 10.0);
                    r.put("charging", b.getIntExtra("plugged", 0) != 0);
                }
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
                r.put("status", Build.VERSION.SDK_INT >= 29 && pm != null ? pm.getCurrentThermalStatus() : -1);
            } catch (Exception ignored) {
                // Nothing readable: the page treats missing values as unknown and keeps the camera off.
            }
            return r.toString();
        }
    }

    private final class Bridge {
        /** The page changed its language (LANG_WATCH). */
        @JavascriptInterface
        public void lang(String tag) { runOnUiThread(() -> pageLanguage(tag == null ? "" : tag)); }

        @JavascriptInterface
        public void save(String name, String mime, String base64) {
            String clean = (name.isEmpty() ? say("file", "fichier") : name).replaceAll("[\\\\/:*?\"<>|]", "_");
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String where;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, clean);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + appName);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new IllegalStateException("no uri");
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out == null) throw new IllegalStateException("no stream");
                        out.write(data);
                    }
                    where = say("Downloads/", "Téléchargements/") + appName;
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir == null) throw new IllegalStateException("no dir");
                    try (FileOutputStream out = new FileOutputStream(new File(dir, clean))) { out.write(data); }
                    where = dir.getAbsolutePath();
                }
                final String msg = say("Saved: ", "Enregistré : ") + clean + " (" + where + ")";
                runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                fail();
            }
        }

        /** Opens the phone's own contact picker (no contacts permission needed: Android grants only the one picked).
         *  The answer comes back as window.__mbContact(name, number), or __mbContact(null, null) when cancelled. */
        @JavascriptInterface
        public void pickContact() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI), REQ_CONTACT);
                } catch (ActivityNotFoundException e) {
                    sendContact(null, null);
                }
            });
        }

        @JavascriptInterface
        public void fail() {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, say("Could not save this file.", "Impossible d'enregistrer ce fichier."), Toast.LENGTH_LONG).show());
        }
    }

    private boolean hasCameraPermission() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasMicPermission() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_LOCATION && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocationPermission(), false);
            geoCallback = null;
            geoOrigin = null;
            return;
        }
        if (requestCode == GpsBridge.REQ_PRECISE) {
            if (gps != null) gps.answered();
            return;
        }
        if (requestCode == REQ_LANE_CAMERA) {
            PermissionRequest request = camRequest;
            camRequest = null;
            if (request != null && hasCameraPermission()) request.grant(request.getResources());
            else if (request != null) request.deny();
            return;
        }
        if (requestCode == REQ_MIC) {
            PermissionRequest request = micRequest;
            micRequest = null;
            if (request != null && hasMicPermission()) request.grant(request.getResources());
            else if (request != null) request.deny();
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_CAMERA && fileCallback != null) {
            boolean taken = resultCode == RESULT_OK && cameraPhoto != null;
            fileCallback.onReceiveValue(taken ? new Uri[]{cameraPhoto} : null);
            fileCallback = null;
            cameraPhoto = null;
            return;
        }
        if (requestCode == REQ_FILE && fileCallback != null) {
            Uri[] picked = null;
            if (resultCode == RESULT_OK && data != null && data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                picked = new Uri[data.getClipData().getItemCount()];
                for (int k = 0; k < picked.length; k++) picked[k] = data.getClipData().getItemAt(k).getUri();
            } else {
                picked = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            }
            fileCallback.onReceiveValue(picked);
            fileCallback = null;
            return;
        }
        if (requestCode == REQ_CONTACT) {
            String name = null, number = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                String[] cols = {ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER};
                try (Cursor c = getContentResolver().query(data.getData(), cols, null, null, null)) {
                    if (c != null && c.moveToFirst()) { name = c.getString(0); number = c.getString(1); }
                } catch (Exception ignored) { }
            }
            sendContact(name, number);
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private void sendContact(String name, String number) {
        if (web == null) return;
        String js = "window.__mbContact&&window.__mbContact(" + (name == null ? "null" : JSONObject.quote(name)) + "," + (number == null ? "null" : JSONObject.quote(number)) + ")";
        web.post(() -> { if (web != null) web.evaluateJavascript(js, null); });
    }

    // ---------- Lifecycle ----------

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    /** The page keeps running out of sight. An app that follows the position (GPS OS on a trip) needs the permission for it. */
    private boolean staying() {
        return background && keepAlive && (!location || hasLocationPermission());
    }

    private void stay() {
        if (staying()) KeepAliveService.start(this, keepTitle != null ? keepTitle : appName, keepText != null ? keepText : "", location);
    }

    @Override
    protected void onPause() {
        super.onPause();
        front = false;
        if (staying()) {
            // The page keeps running (game table, live links, a trip in GPS OS behind the music app); a foreground service
            // keeps Android from freezing it. Started here, while the app is still visible, which Android allows.
            // On a trip the directions go on too: the voice is not stopped.
            if (voiceBridge != null && !location) voiceBridge.stop();
            stay();
            return;
        }
        rest();
    }

    private void rest() {
        if (voiceBridge != null) voiceBridge.stop();
        if (gps != null) gps.front(false);
        if (web != null) { web.onPause(); web.pauseTimers(); }
    }

    /** Opened again while already running: the other half of the pair may name a page (PartnerBridge). */
    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (link != null && link.put(i) && web != null) web.evaluateJavascript("window.MBLinkTake&&MBLinkTake()", null);
        String w = partner == null ? "" : PartnerBridge.word(i);
        if (w.isEmpty()) return;
        partner.put(w); // it waits here: a page still loading takes it when it is ready
        if (web != null) web.evaluateJavascript("window.MBPartnerTake&&MBPartnerTake()", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        front = true;
        if (location && staying()) stay(); // a trip goes on, in front or not
        else if (background) KeepAliveService.stop(this);
        if (web != null) { web.resumeTimers(); web.onResume(); relayoutWeb(); }
        if (gps != null) gps.front(true);
        askLanguage();
        // set again on every return to the app, on the window and on the page view itself, so nothing can drop it
        if (keepOn) { getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); if (web != null) web.setKeepScreenOn(true); }
        if (immersive) applyImmersive();
        if (updater != null) { updater.backInFront(); updater.checkIfDue(false); }
    }

    // Turning the phone (or coming back to the app turned another way) sometimes leaves the page laid out at the
    // old size: the map then fills only part of the screen and is cut on one side. Re-measure the page a few times.
    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        relayoutWeb();
    }

    private void relayoutWeb() {
        if (web == null) return;
        Runnable fix = () -> {
            if (web == null) return;
            web.requestLayout();
            web.invalidate();
            web.evaluateJavascript("try{window.dispatchEvent(new Event('resize'))}catch(e){}", null);
        };
        web.post(fix);
        web.postDelayed(fix, 400);
        web.postDelayed(fix, 1200);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
        if (partner != null) out.putString(PartnerBridge.EXTRA, partner.waiting());
    }

    @Override
    protected void onDestroy() {
        if (updater != null) updater.close();
        if (tv != null) { tv.close(); tv = null; }
        if (gps != null) { gps.close(); gps = null; }
        if (background) KeepAliveService.stop(this);
        if (voiceBridge != null) { voiceBridge.shutdown(); voiceBridge = null; }
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }

    // ---------- Helpers ----------

    private JSONObject readConfig() {
        try (InputStream in = getAssets().open("mb-config.json")) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            int n;
            while ((n = in.read(b)) > 0) buf.write(b, 0, n);
            return new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
