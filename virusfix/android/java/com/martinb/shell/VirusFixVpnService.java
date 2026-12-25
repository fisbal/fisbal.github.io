package com.martinb.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.system.OsConstants;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * VirusFix Guard: a VPN that ends on the phone itself. Only the phone's DNS questions ("where is this site?")
 * pass through it; everything else keeps its normal path, so the internet stays as fast as before.
 *   Spider: feels every question, names the app that asked, and checks the site against the world list.
 *   Lion:   a dangerous site gets no address, so the connection never starts; an app the person has cut off
 *           gets no address at all.
 * Allowed questions leave encrypted (VpnUpstream). Nothing about the sites visited is stored or sent to VirusFix.
 */
public class VirusFixVpnService extends VpnService implements VpnUpstream.Net {
    /** Can it say which app asked? Android 10 has the call, but its own look-up service hides the app behind it. */
    static final boolean NAMES = Build.VERSION.SDK_INT >= 30;
    static final String STOP = "com.martinb.shell.VPN_STOP";
    private static final String CH_ON = "vf_guard", CH_ALERT = "vf_guard_alert";
    private static final int NOTE = 7311, CUT_AFTER = 3;
    private static final String ADDRESS = "10.111.222.1", DNS = "10.111.222.2", LIST_HOST = "fisbal.github.io";

    static volatile VirusFixVpnService running;

    final long since = System.currentTimeMillis();
    final AtomicLong asked = new AtomicLong(), refused = new AtomicLong();
    volatile VpnUpstream upstream;
    volatile VpnWorldList list;
    volatile boolean noNetwork = false;

    private volatile ParcelFileDescriptor tun;
    private FileOutputStream out;
    private ThreadPoolExecutor pool, listPool;
    private VpnStore store;
    private ConnectivityManager cm;
    private ConnectivityManager.NetworkCallback watch;
    private volatile Set<String> browsers = Collections.emptySet();
    private final AtomicInteger alertId = new AtomicInteger(7400);
    private final long[] speeds = new long[101];
    private int speedAt = 0, speedCount = 0;

    private static final class Kept { byte[] dns; long until; }
    private final Map<String, Kept> cache = new LinkedHashMap<String, Kept>(256, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, Kept> e) { return size() > 2000; }
    };

    // ---------- start and stop ----------

    static void start(Context c) {
        Intent i = new Intent(c, VirusFixVpnService.class);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    }

    static void stop(Context c) {
        VirusFixVpnService s = running;
        if (s != null) s.shut();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        store = VpnStore.get(this);
        foreground();
        if (intent != null && STOP.equals(intent.getAction())) {
            store.flag("wanted", false);
            shut();
            return START_NOT_STICKY;
        }
        if (tun != null) return START_STICKY;
        if (prepare(this) != null || !open()) { // the person has not approved the VPN, or gave it to another app
            shut();
            return START_NOT_STICKY;
        }
        running = this;
        return START_STICKY;
    }

    private boolean open() {
        cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        upstream = new VpnUpstream(this);
        list = new VpnWorldList(new File(getFilesDir(), "worldlist"));
        browsers = findBrowsers();
        try {
            Builder b = new Builder()
                    .setSession("VirusFix Guard")
                    .addAddress(ADDRESS, 32)
                    .addDnsServer(DNS)
                    .addRoute(DNS, 32)
                    .setMtu(4096)
                    .setBlocking(true)
                    // Without these two lines Android would stop all IPv6 traffic, which this VPN does not carry.
                    .allowFamily(OsConstants.AF_INET)
                    .allowFamily(OsConstants.AF_INET6)
                    .setConfigureIntent(openApp());
            if (Build.VERSION.SDK_INT >= 29) b.setMetered(false);
            tun = b.establish();
        } catch (RuntimeException e) {
            tun = null;
        }
        if (tun == null) return false;
        out = new FileOutputStream(tun.getFileDescriptor());
        pool = new ThreadPoolExecutor(16, 16, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(512), new ThreadPoolExecutor.DiscardOldestPolicy());
        pool.allowCoreThreadTimeOut(true);
        listPool = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32), new ThreadPoolExecutor.DiscardOldestPolicy());
        final ParcelFileDescriptor mine = tun;
        Thread t = new Thread(() -> read(mine), "vf-guard");
        t.setPriority(Thread.MAX_PRIORITY);
        t.start();
        watch = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) {
                noNetwork = false;
                fresh();
                NetworkCapabilities c = cm.getNetworkCapabilities(n);
                VpnWorldList l = list;
                if (l != null && c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) l.preload();
            }
            @Override public void onLost(Network n) { fresh(); }
        };
        try {
            cm.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), watch);
        } catch (RuntimeException e) { watch = null; }
        return true;
    }

    private void fresh() {
        VpnUpstream u = upstream;
        if (u != null) u.reset();
        synchronized (cache) { cache.clear(); }
    }

    private synchronized void shut() {
        if (running == this) running = null;
        ParcelFileDescriptor t = tun;
        tun = null;
        if (t != null) try { t.close(); } catch (IOException ignored) { }
        if (watch != null) { try { cm.unregisterNetworkCallback(watch); } catch (RuntimeException ignored) { } watch = null; }
        if (pool != null) pool.shutdownNow();
        if (listPool != null) listPool.shutdownNow();
        if (list != null) list.close();
        if (upstream != null) upstream.reset();
        stopForeground(true);
        stopSelf();
    }

    /** Another VPN app took over, or the person switched it off in Android's settings: say so, never pretend. */
    @Override
    public void onRevoke() {
        VpnStore.get(this).flag("wanted", false);
        VpnStore.get(this).flag("revoked", true);
        shut();
    }

    @Override
    public void onDestroy() {
        if (tun != null) shut();
        super.onDestroy();
    }

    boolean alive() { return tun != null; }

    // ---------- the tunnel ----------

    private void read(ParcelFileDescriptor mine) {
        byte[] buf = new byte[4096];
        try (FileInputStream in = new FileInputStream(mine.getFileDescriptor())) {
            while (tun == mine) {
                int n = in.read(buf);
                if (n < 0) break;
                if (n == 0) continue;
                final VpnPackets.Query q = VpnPackets.parse(buf, n);
                if (q != null) {
                    final long at = System.nanoTime();
                    // The list's own address gets its own thread: every other question may be waiting for it.
                    (q.name.equals(LIST_HOST) ? listPool : pool).execute(() -> answer(q, at));
                } else {
                    byte[] reset = VpnPackets.tcpReset(buf, n);
                    if (reset != null) write(reset);
                }
            }
        } catch (IOException | RuntimeException ignored) { }
        if (tun == mine) shut(); // the tunnel broke: stop, so the screen says "off"
    }

    private void write(byte[] packet) {
        FileOutputStream o = out;
        if (tun == null || o == null) return;
        try { synchronized (o) { o.write(packet); } } catch (IOException ignored) { }
    }

    private void answer(VpnPackets.Query q, long at) {
        try {
            byte[] dns = resolve(q, at);
            if (dns != null) write(VpnPackets.reply(q, dns));
        } catch (RuntimeException e) {
            write(VpnPackets.reply(q, VpnPackets.refuse(q, 2)));
        }
    }

    private byte[] resolve(VpnPackets.Query q, long at) {
        asked.incrementAndGet();
        int uid = owner(q);
        if (q.name.equals(LIST_HOST)) return forward(q, uid, false);
        if (uid >= 0 && uid != Process.myUid()) {
            String[] pkgs = getPackageManager().getPackagesForUid(uid);
            if (pkgs != null) for (String p : pkgs) if (store.isIsolated(p)) { refused.incrementAndGet(); return VpnPackets.refuse(q, 3); }
        }
        boolean local = VpnPackets.isLocalName(q.name);
        if (!local && !store.isAllowed(q.name)) {
            String hit = list.find(q.name);
            if (hit != null) {
                speed(System.nanoTime() - at);
                caught(q.name, uid, "list");
                return VpnPackets.refuse(q, 3);
            }
        }
        speed(System.nanoTime() - at);
        return forward(q, uid, local);
    }

    private byte[] forward(VpnPackets.Query q, int uid, boolean local) {
        String key = q.type + " " + q.name;
        synchronized (cache) {
            Kept k = cache.get(key);
            if (k != null && k.until > System.currentTimeMillis()) {
                byte[] r = k.dns.clone();
                r[0] = q.dns[0]; r[1] = q.dns[1];
                return r;
            }
        }
        VpnUpstream.Result r = upstream.ask(q.dns, local);
        noNetwork = r == null;
        if (r == null) return VpnPackets.refuse(q, 2);
        VpnPackets.Answer a = VpnPackets.readAnswer(r.dns);
        // How the filtering services say "dangerous": Quad9 answers "no such name" with no authority record, Cloudflare 0.0.0.0.
        if (a != null && r.filtering && !store.isAllowed(q.name)
                && (r.by.equals("Quad9") ? a.rcode == 3 && !a.authority : a.nullAddress)) {
            caught(q.name, uid, r.by);
            return VpnPackets.refuse(q, 3);
        }
        if (a != null) VpnPackets.shorten(r.dns);
        if (a != null && a.ttl > 0 && (a.rcode == 0 || a.rcode == 3)) {
            Kept k = new Kept();
            k.dns = r.dns;
            k.until = System.currentTimeMillis() + Math.min(a.ttl, 300) * 1000L;
            synchronized (cache) { cache.put(key, k); }
        }
        return r.dns;
    }

    void forget() { synchronized (cache) { cache.clear(); } }

    // ---------- Spider: which app asked ----------

    private int owner(VpnPackets.Query q) {
        if (!NAMES) return -1;
        try {
            return cm.getConnectionOwnerUid(OsConstants.IPPROTO_UDP,
                    new InetSocketAddress(InetAddress.getByAddress(q.src), q.srcPort),
                    new InetSocketAddress(InetAddress.getByAddress(q.dst), 53));
        } catch (UnknownHostException | RuntimeException e) {
            return -1;
        }
    }

    private Set<String> findBrowsers() {
        Set<String> s = new HashSet<>();
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).addCategory(Intent.CATEGORY_BROWSABLE);
            for (android.content.pm.ResolveInfo r : getPackageManager().queryIntentActivities(i, PackageManager.MATCH_ALL)) s.add(r.activityInfo.packageName);
        } catch (RuntimeException ignored) { }
        return s;
    }

    private void caught(String name, int uid, String by) {
        refused.incrementAndGet();
        String pkg = "", label = "";
        boolean system = false;
        PackageManager pm = getPackageManager();
        String[] pkgs = uid >= Process.FIRST_APPLICATION_UID ? pm.getPackagesForUid(uid) : null;
        if (pkgs != null && pkgs.length > 0) {
            pkg = pkgs[0];
            try { ApplicationInfo ai = pm.getApplicationInfo(pkg, 0); label = String.valueOf(pm.getApplicationLabel(ai)); system = (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0; }
            catch (PackageManager.NameNotFoundException e) { label = pkg; }
        }
        boolean browser = browsers.contains(pkg);
        boolean fresh = store.blocked(name, pkg, label, browser, by);
        // Lion: an app that keeps calling dangerous sites loses its access by itself. A browser only follows its
        // user, and a system app may carry the phone's own services, so those are only reported.
        if (!pkg.isEmpty() && !browser && !system && store.mayCut(pkg) && store.calls(pkg) >= CUT_AFTER) cutOff(this, pkg, label);
        else if (fresh) alert(name, label, browser);
    }

    /** Cuts an app off and says so. Also for the virus scan (VirusFixJob), when it finds a known virus on the phone.
     *  Works while the Guard is on. False when the person chose to let this app connect. */
    static boolean cutOff(Context c, String pkg, String label) {
        VpnStore store = VpnStore.get(c);
        if (!NAMES || pkg.equals(c.getPackageName()) || !store.mayCut(pkg)) return false;
        store.isolate(pkg, true);
        VirusFixVpnService s = running;
        if (s != null) {
            String[] t = VpnTexts.of(store.text("lang", "en"));
            s.post(t[6].replace("{app}", label), t[7]);
        }
        return true;
    }

    private synchronized void speed(long nanos) {
        speeds[speedAt] = nanos;
        speedAt = (speedAt + 1) % speeds.length;
        if (speedCount < speeds.length) speedCount++;
    }

    /** Median time of the last 101 checks, in microseconds (0: fewer than 20, too few to call typical). */
    synchronized long medianMicros() {
        if (speedCount < 20) return 0;
        long[] a = java.util.Arrays.copyOf(speeds, speedCount);
        java.util.Arrays.sort(a);
        return Math.max(1, a[speedCount / 2] / 1000);
    }

    // ---------- the network underneath ----------

    @Override
    public List<InetAddress> networkDns() {
        List<InetAddress> r = new ArrayList<>();
        try {
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities c = cm.getNetworkCapabilities(n);
                if (c == null || !c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) || !c.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) continue;
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp == null) continue;
                boolean mobile = c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
                List<InetAddress> dns = lp.getDnsServers();
                if (mobile) r.addAll(dns); else r.addAll(0, dns);
            }
        } catch (RuntimeException ignored) { }
        return r.size() > 4 ? r.subList(0, 4) : r;
    }

    @Override public boolean protect(Socket s) { return super.protect(s); }
    @Override public boolean protect(DatagramSocket s) { return super.protect(s); }

    /** Android's "Private DNS" with a chosen provider goes around every VPN filter. */
    static boolean privateDnsBypass(Context c) {
        if (Build.VERSION.SDK_INT < 28) return false;
        try {
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(CONNECTIVITY_SERVICE);
            for (Network n : cm.getAllNetworks()) {
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp != null && lp.getPrivateDnsServerName() != null) return true;
            }
        } catch (RuntimeException ignored) { }
        return false;
    }

    // ---------- notifications ----------

    private PendingIntent openApp() {
        return PendingIntent.getActivity(this, 1, new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification.Builder note(String channel, String name, int importance) {
        if (Build.VERSION.SDK_INT < 26) return new Notification.Builder(this).setSmallIcon(getApplicationInfo().icon).setContentIntent(openApp());
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel ch = new NotificationChannel(channel, name, importance);
        ch.setShowBadge(CH_ALERT.equals(channel));
        nm.createNotificationChannel(ch);
        return new Notification.Builder(this, channel).setSmallIcon(getApplicationInfo().icon).setContentIntent(openApp());
    }

    private void foreground() {
        String[] t = VpnTexts.of(store.text("lang", "en"));
        // No "Stop" button here: the Guard is turned off in the app, where the owner proves it is them.
        Notification n = note(CH_ON, "VirusFix Guard", NotificationManager.IMPORTANCE_LOW)
                .setContentTitle(t[0]).setContentText(t[1]).setOngoing(true).build();
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTE, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED);
            else startForeground(NOTE, n);
        } catch (RuntimeException ignored) { }
    }

    private void alert(String name, String app, boolean browser) {
        try {
            String[] t = VpnTexts.of(store.text("lang", "en"));
            boolean known = !app.isEmpty() && !browser;
            post(known ? t[4].replace("{app}", app) : t[5], name);
        } catch (RuntimeException ignored) { }
    }

    private void post(String title, String text) {
        try {
            Notification n = note(CH_ALERT, VpnTexts.of(store.text("lang", "en"))[3], NotificationManager.IMPORTANCE_HIGH)
                    .setContentTitle(title).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build();
            int id = alertId.incrementAndGet();
            ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(7400 + id % 8, n);
        } catch (RuntimeException ignored) { }
    }
}
