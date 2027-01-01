package com.martinb.gpsos.watch;

import android.content.Context;
import android.graphics.Path;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/**
 * The real map, zoom 14 pieces of OpenStreetMap data (OpenMapTiles layout), asked from the phone, which has them saved:
 * so the map works where there is no signal. Kept on the watch for the next time.
 */
final class Tiles {
    static final int Z = 1 << 14, EXT = 4096;
    /** Road widths in metres, as on the phone. */
    static final String[] CLASS = {"motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service"};
    static final float[] WIDE = {12, 12, 12, 11, 9.5f, 8, 4.5f};
    private static final long KEEP = 80L << 20;

    static final class Name { String t; float x, y, ang, len; }

    static final class Tile {
        final Path water = new Path(), green = new Path(), land = new Path(), houses = new Path(), squares = new Path(), paths = new Path(), rail = new Path();
        final Path[] roads = new Path[CLASS.length], mid = new Path[CLASS.length];
        final List<Name> names = new ArrayList<>();
        boolean empty = true;
        Tile() { for (int i = 0; i < roads.length; i++) { roads[i] = new Path(); mid[i] = new Path(); } }
    }

    private final File dir;
    private final Handler work;
    private final Map<Integer, Tile> mem = new LinkedHashMap<Integer, Tile>(32, .75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<Integer, Tile> e) { return size() > 40; }
    };
    private final Map<Integer, Long> asked = new HashMap<>();
    private final Map<Integer, byte[][]> parts = new HashMap<>();
    private final Map<Integer, Boolean> reading = new HashMap<>();
    Runnable fresh = () -> { };

    Tiles(Context c) {
        dir = new File(c.getFilesDir(), "map");
        dir.mkdirs();
        HandlerThread t = new HandlerThread("map", android.os.Process.THREAD_PRIORITY_BACKGROUND);
        t.start();
        work = new Handler(t.getLooper());
        work.post(this::tidy);
    }

    private static int key(int x, int y) { return x * Z + y; }

    /** The tile if it is ready; if not, it is read from the watch, or asked from the phone (`may`), and `fresh` runs later. Main thread. */
    Tile get(int x, int y, boolean may) {
        int k = key(x, y);
        synchronized (mem) { Tile t = mem.get(k); if (t != null) return t; }
        if (reading.containsKey(k)) { if (may && Boolean.FALSE.equals(reading.get(k))) request(x, y); return null; }
        reading.put(k, true);
        File f = new File(dir, x + "_" + y);
        work.post(() -> {
            Tile t = null;
            try { if (f.exists()) { t = parse(unzip(Files.readAllBytes(f.toPath()))); f.setLastModified(System.currentTimeMillis()); } } catch (IOException | RuntimeException e) { f.delete(); }
            Tile got = t;
            if (got != null) synchronized (mem) { mem.put(k, got); }
            Phone.I.main.post(() -> { if (got == null) reading.put(k, false); else reading.remove(k); fresh.run(); });
        });
        return null;
    }

    /** Two questions at a time: the phone's link is slow, and the pieces near you are asked first. */
    private void request(int x, int y) {
        long now = SystemClock.elapsedRealtime();
        int k = key(x, y), open = 0;
        for (long t : asked.values()) if (now - t < 15000) open++;
        Long t = asked.get(k);
        if (open >= 2 || t != null && now - t < 15000) return;
        asked.put(k, now);
        Phone.I.ask("tile", "x", x, "y", y);
    }

    /** "/k/tile/x/y/i/n/r": one piece of a tile. Main thread. */
    void piece(String[] p, byte[] data) {
        int x = Integer.parseInt(p[3]), y = Integer.parseInt(p[4]), i = Integer.parseInt(p[5]), n = Integer.parseInt(p[6]), k = key(x, y);
        if (n < 1 || n > 100 || i < 0 || i >= n || x < 0 || y < 0 || x >= Z || y >= Z) return;
        byte[][] b = parts.get(k);
        if (b == null || b.length != n) parts.put(k, b = new byte[n][]);
        b[i] = data == null ? new byte[0] : data;
        asked.put(k, SystemClock.elapsedRealtime());
        for (byte[] q : b) if (q == null) return;
        parts.remove(k);
        asked.remove(k);
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (byte[] q : b) o.write(q, 0, q.length);
        byte[] zip = o.toByteArray();
        work.post(() -> {
            Tile t;
            try {
                t = parse(unzip(zip));
                File tmp = new File(dir, x + "_" + y + ".new");
                Files.write(tmp.toPath(), zip);
                tmp.renameTo(new File(dir, x + "_" + y));
            } catch (IOException | RuntimeException e) { return; }
            synchronized (mem) { mem.put(k, t); }
            Phone.I.main.post(() -> { reading.remove(k); fresh.run(); });
        });
    }

    private void tidy() {
        File[] f = dir.listFiles();
        if (f == null) return;
        long sum = 0;
        Arrays.sort(f, Comparator.comparingLong(File::lastModified).reversed());
        for (File q : f) { sum += q.length(); if (sum > KEEP || q.getName().endsWith(".new")) q.delete(); }
    }

    private static byte[] unzip(byte[] b) throws IOException {
        if (b.length < 2 || (b[0] & 255) != 0x1f || (b[1] & 255) != 0x8b) return b;
        try (InputStream in = new GZIPInputStream(new ByteArrayInputStream(b))) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(b.length * 3);
            byte[] buf = new byte[16384];
            for (int n; (n = in.read(buf)) > 0; ) o.write(buf, 0, n);
            return o.toByteArray();
        }
    }

    /* ---------- Mapbox Vector Tile, read by hand: only the layers the watch draws ---------- */
    private static final class Pb {
        final byte[] b; int p, end;
        Pb(byte[] b, int p, int end) { this.b = b; this.p = p; this.end = end; }
        long var() { long v = 0; int s = 0; while (true) { byte c = b[p++]; v |= (long) (c & 127) << s; if (c >= 0) return v; s += 7; } }
        Pb sub() { int n = (int) var(); Pb q = new Pb(b, p, p + n); p += n; return q; }
        void skip(int wire) { if (wire == 0) var(); else if (wire == 1) p += 8; else if (wire == 2) { int n = (int) var(); p += n; } else if (wire == 5) p += 4; else throw new IllegalStateException(); }
        String str() { String s = new String(b, p, end - p, StandardCharsets.UTF_8); p = end; return s; }
    }

    static Tile parse(byte[] data) {
        Tile t = new Tile();
        Pb f = new Pb(data, 0, data.length);
        while (f.p < f.end) {
            int tag = (int) f.var();
            if (tag >> 3 == 3 && (tag & 7) == 2) layer(f.sub(), t); else f.skip(tag & 7);
        }
        return t;
    }

    private static void layer(Pb l, Tile t) {
        String name = "";
        int ext = EXT;
        List<Pb> feats = new ArrayList<>();
        List<String> keys = new ArrayList<>(), vals = new ArrayList<>();
        while (l.p < l.end) {
            int tag = (int) l.var();
            switch (tag >> 3) {
                case 1: name = l.sub().str(); break;
                case 2: feats.add(l.sub()); break;
                case 3: keys.add(l.sub().str()); break;
                case 4: {
                    Pb v = l.sub(); String s = "";
                    while (v.p < v.end) { int g = (int) v.var(), w = g & 7; if (w == 2) s = v.sub().str(); else if (w == 0) { long n = v.var(); s = String.valueOf(g >> 3 == 6 ? (n >>> 1) ^ -(n & 1) : n); } else v.skip(w); }
                    vals.add(s); break;
                }
                case 5: ext = (int) l.var(); break;
                default: l.skip(tag & 7);
            }
        }
        if (!Arrays.asList("water", "landcover", "park", "landuse", "building", "transportation", "transportation_name").contains(name)) return;
        float k = (float) EXT / ext;
        t.empty = false;
        for (Pb f : feats) {
            int type = 0;
            Pb geo = null, tags = null;
            while (f.p < f.end) {
                int tag = (int) f.var();
                switch (tag >> 3) { case 2: tags = f.sub(); break; case 3: type = (int) f.var(); break; case 4: geo = f.sub(); break; default: f.skip(tag & 7); }
            }
            if (geo == null) continue;
            String cls = "", nm = "", brunnel = "", oneway = "", sub = "";
            while (tags != null && tags.p < tags.end) {
                String a = keys.get((int) tags.var()), v = vals.get((int) tags.var());
                switch (a) { case "class": cls = v; break; case "name": nm = v; break; case "brunnel": brunnel = v; break; case "oneway": oneway = v; break; case "subclass": sub = v; break; default: break; }
            }
            switch (name) {
                case "water": if (!brunnel.equals("tunnel")) draw(geo, t.water, type, k); break;
                case "landcover": case "park": if (type == 3) draw(geo, t.green, type, k); break;
                case "landuse": if (type == 3) draw(geo, t.land, type, k); break;
                case "building": draw(geo, t.houses, type, k); break;
                case "transportation":
                    if (type == 3) { draw(geo, t.squares, type, k); break; }
                    if (brunnel.equals("tunnel")) break;
                    if (cls.equals("path") || cls.equals("track")) { draw(geo, t.paths, type, k); break; }
                    if (cls.equals("rail")) { draw(geo, t.rail, type, k); break; }
                    for (int i = 0; i < CLASS.length; i++) if (CLASS[i].equals(cls)) {
                        int at = geo.p;
                        draw(geo, t.roads[i], type, k);
                        if (i < 6 && !oneway.equals("1")) { geo.p = at; draw(geo, t.mid[i], type, k); }
                    }
                    break;
                case "transportation_name":
                    if (!nm.isEmpty() && type == 2 && !cls.equals("service") && !cls.equals("path") && !cls.equals("track") && !cls.equals("rail")) name(geo, nm, t, k);
                    break;
                default: break;
            }
        }
    }

    private static void draw(Pb g, Path out, int type, float k) {
        int x = 0, y = 0;
        while (g.p < g.end) {
            int c = (int) g.var(), n = c >> 3;
            if ((c & 7) == 7) { if (type == 3) out.close(); continue; }
            for (int i = 0; i < n; i++) {
                int dx = (int) g.var(), dy = (int) g.var();
                x += (dx >>> 1) ^ -(dx & 1); y += (dy >>> 1) ^ -(dy & 1);
                if ((c & 7) == 1) out.moveTo(x * k, y * k); else out.lineTo(x * k, y * k);
            }
        }
    }

    /** A street's name goes on its longest straight piece. */
    private static void name(Pb g, String nm, Tile t, float k) {
        int x = 0, y = 0;
        float px = 0, py = 0, sx = 0, sy = 0, dir = 0, best = 0;
        boolean open = false;
        Name b = new Name();
        b.t = nm;
        while (g.p < g.end) {
            int c = (int) g.var(), n = c >> 3;
            for (int i = 0; i < n && (c & 7) != 7; i++) {
                int dx = (int) g.var(), dy = (int) g.var();
                x += (dx >>> 1) ^ -(dx & 1); y += (dy >>> 1) ^ -(dy & 1);
                float qx = x * k, qy = y * k;
                if ((c & 7) == 1) { open = false; sx = px = qx; sy = py = qy; continue; }
                float d = (float) Math.toDegrees(Math.atan2(qy - py, qx - px));
                if (open && Math.abs(((d - dir + 540) % 360) - 180) > 12) { sx = px; sy = py; open = false; }
                if (!open) { dir = d; open = true; }
                float len = (float) Math.hypot(qx - sx, qy - sy);
                if (len > best) { best = len; b.x = (qx + sx) / 2; b.y = (qy + sy) / 2; b.ang = (float) Math.toDegrees(Math.atan2(qy - sy, qx - sx)); b.len = len; }
                px = qx; py = qy;
            }
        }
        if (best > 0) t.names.add(b);
    }
}
