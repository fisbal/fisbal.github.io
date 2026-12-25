package com.martinb.shell;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * The daily world list of dangerous sites (the one shield.js reads): h/XX.txt holds, for the site names whose
 * SHA-256 starts with XX, the next 14 hex digits. Only those two letters are ever asked for, so the list's
 * server never learns which site was looked up. Kept on the phone for a day; an old copy beats none.
 */
final class VpnWorldList {
    private static final String FEED = "https://fisbal.github.io/oi1/shield/h/";
    private static final long DAY = 86_400_000L, RETRY = 60_000L, WAIT = 400L;

    private static final class Shard { long[] keys; long at; }

    private final File dir;
    private final Map<String, Shard> shards = new ConcurrentHashMap<>();
    private final Map<String, Future<Shard>> jobs = new HashMap<>();
    private final ExecutorService loader = Executors.newFixedThreadPool(4);
    private final Map<String, Long> failed = new ConcurrentHashMap<>();
    /** False when the list a look-up needed is not on the phone and its download failed. */
    volatile boolean available = true;

    VpnWorldList(File dir) { this.dir = dir; }

    /** The listed name (the host itself or a parent), or null. */
    String find(String host) {
        for (String key : VpnPackets.hostKeys(host)) {
            String h = sha256(key);
            Shard s = shard(h.substring(0, 2));
            if (s != null && Arrays.binarySearch(s.keys, Long.parseLong(h.substring(2, 16), 16)) >= 0) return key;
        }
        return null;
    }

    /** The list for these two letters. A copy on the phone answers at once, even an old one (a new one is then
     *  fetched behind it); with no copy at all the question waits a moment at most, never for a slow network. */
    private Shard shard(String prefix) {
        Shard s = shards.get(prefix);
        if (s == null) {
            File f = new File(dir, "h-" + prefix + ".txt");
            if (f.isFile()) {
                try (InputStream in = new FileInputStream(f)) { s = read(in, f.lastModified()); shards.put(prefix, s); } catch (IOException ignored) { }
            }
        }
        if (s == null || System.currentTimeMillis() - s.at > DAY) {
            Future<Shard> f = refresh(prefix);
            if (s == null && f != null) {
                try { s = f.get(WAIT, TimeUnit.MILLISECONDS); }
                catch (ExecutionException | TimeoutException e) { s = null; }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }
        }
        // Still on its way is not missing: only a failed download is reported.
        if (s != null) available = true; else if (failed.containsKey(prefix)) available = false;
        return s;
    }

    private Future<Shard> refresh(String prefix) {
        synchronized (jobs) {
            Future<Shard> f = jobs.get(prefix);
            if (f != null && !f.isDone()) return f;
            Long bad = failed.get(prefix);
            if (bad != null && System.currentTimeMillis() - bad < RETRY) return null;
            try { f = loader.submit(() -> fetch(prefix)); } catch (java.util.concurrent.RejectedExecutionException e) { return null; }
            jobs.put(prefix, f);
            return f;
        }
    }

    private Shard fetch(String prefix) throws IOException {
        try {
            long now = System.currentTimeMillis();
            byte[] raw = download(FEED + prefix + ".txt");
            Shard fresh = read(new java.io.ByteArrayInputStream(raw), now);
            if (fresh.keys.length == 0) throw new IOException("empty list");
            dir.mkdirs();
            File f = new File(dir, "h-" + prefix + ".txt"), tmp = new File(dir, f.getName() + ".new");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(raw); }
            if (!tmp.renameTo(f)) tmp.delete();
            shards.put(prefix, fresh);
            failed.remove(prefix);
            return fresh;
        } catch (IOException | RuntimeException e) {
            failed.put(prefix, System.currentTimeMillis());
            throw e;
        }
    }

    /** On Wi-Fi: the whole list in advance, so later checks never wait for the network. */
    void preload() {
        for (int i = 0; i < 256; i++) {
            String p = "" + Character.forDigit(i >> 4, 16) + Character.forDigit(i & 15, 16);
            File f = new File(dir, "h-" + p + ".txt");
            if (!f.isFile() || System.currentTimeMillis() - f.lastModified() > DAY) refresh(p);
        }
    }

    void close() { loader.shutdownNow(); }

    static long[] parse(InputStream in) throws IOException {
        long[] a = new long[4096];
        int n = 0;
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.US_ASCII));
        for (String line; (line = r.readLine()) != null; ) {
            line = line.trim();
            if (line.length() != 14) continue;
            try {
                long v = Long.parseLong(line, 16);
                if (n == a.length) a = Arrays.copyOf(a, n * 2);
                a[n++] = v;
            } catch (NumberFormatException ignored) { }
        }
        a = Arrays.copyOf(a, n);
        Arrays.sort(a);
        return a;
    }

    private static Shard read(InputStream in, long at) throws IOException {
        Shard s = new Shard();
        s.keys = parse(in);
        s.at = at;
        return s;
    }

    static byte[] download(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(4000);
            c.setReadTimeout(6000);
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            try (InputStream in = c.getInputStream()) {
                for (int n; (n = in.read(buf)) > 0; ) {
                    out.write(buf, 0, n);
                    if (out.size() > 8 << 20) throw new IOException("too big");
                }
            }
            return out.toByteArray();
        } finally {
            c.disconnect();
        }
    }

    static String sha256(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(64);
            for (byte b : d) sb.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
