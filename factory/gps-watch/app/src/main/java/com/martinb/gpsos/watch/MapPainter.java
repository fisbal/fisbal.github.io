package com.martinb.gpsos.watch;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.DashPathEffect;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.os.Handler;
import android.os.HandlerThread;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * The map in the phone's night look. The ground is painted north-up into a picture on its own thread, and only painted
 * again when you have moved or zoomed; turning it with you each frame is then cheap for the battery.
 */
final class MapPainter {
    /** Side of the ground picture, in design units (the screen is 450). */
    static final int SIDE = 720;
    private static final double EARTH = 40075016.686;

    private static final class Ground { Bitmap pic; double x, y, scale; }

    private final Phone phone;
    private final Handler work;
    private Ground ground;
    private boolean busy, stale = true;
    Runnable redraw = () -> { };
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG), text = new Paint(Paint.ANTI_ALIAS_FLAG), pic = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final Path behind = new Path(), ahead = new Path();

    MapPainter(Phone phone, android.graphics.Typeface bold) {
        this.phone = phone;
        HandlerThread t = new HandlerThread("ground");
        t.start();
        work = new Handler(t.getLooper());
        text.setTypeface(bold);
        text.setTextAlign(Paint.Align.CENTER);
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setStrokeJoin(Paint.Join.ROUND);
    }

    void fresh() { stale = true; redraw.run(); }

    /** Mercator units to design units for a screen that shows `ring` metres on 150 units. */
    static double scale(double ring, double my) {
        double lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * my)));
        return 150 / ring * EARTH * Math.cos(lat);
    }

    /** Draws everything under the dial, in 450-unit design space, (x, y) in the middle. `px` = real pixels per unit. */
    void draw(Canvas c, double x, double y, double heading, double ring, int colour, float px, boolean tiles) {
        double s = scale(ring, y);
        c.drawColor(0xff0a1020);
        if (tiles) {
            Ground g = ground;
            boolean far = g == null || Math.abs(g.scale / s - 1) > .01 || Math.hypot(g.x - x, g.y - y) * s > 90;
            if (far || stale) paint(x, y, s, px);
            if (g != null) {
                float k = (float) (s / g.scale);
                c.save();
                c.translate(225, 225);
                c.rotate((float) -heading);
                c.scale(k, k);
                c.translate((float) ((g.x - x) * g.scale), (float) ((g.y - y) * g.scale));
                c.scale(1 / px, 1 / px);
                c.drawBitmap(g.pic, -g.pic.getWidth() / 2f, -g.pic.getHeight() / 2f, pic);
                c.restore();
            }
        }
        route(c, x, y, heading, s, colour);
        if (tiles) names(c, x, y, heading, s);
    }

    private void paint(double x, double y, double s, float px) {
        if (busy || phone.tiles == null) return;
        double tile = s / Tiles.Z, half = SIDE / 2f / tile;
        double cx = x * Tiles.Z, cy = y * Tiles.Z;
        List<int[]> want = new ArrayList<>();
        for (int i = (int) Math.floor(cx - half); i <= cx + half; i++) for (int j = (int) Math.floor(cy - half); j <= cy + half; j++) want.add(new int[]{i, j});
        if (want.size() > 36) return;
        want.sort((a, b) -> Double.compare(Math.hypot(a[0] + .5 - cx, a[1] + .5 - cy), Math.hypot(b[0] + .5 - cx, b[1] + .5 - cy)));
        List<int[]> at = new ArrayList<>();
        List<Tiles.Tile> got = new ArrayList<>();
        for (int[] q : want) { Tiles.Tile t = phone.tiles.get(q[0], q[1], true); if (t != null) { at.add(q); got.add(t); } }
        busy = true;
        stale = false;
        work.post(() -> {
            Ground g = new Ground();
            g.x = x; g.y = y; g.scale = s;
            int n = Math.round(SIDE * px);
            g.pic = Bitmap.createBitmap(n, n, Bitmap.Config.RGB_565);
            Canvas c = new Canvas(g.pic);
            c.drawColor(0xff0a1020);
            c.translate(n / 2f, n / 2f);
            c.scale(px, px);
            ground(c, at, got, cx, cy, tile, s);
            Phone.I.main.post(() -> { ground = g; busy = false; redraw.run(); });
        });
    }

    private void ground(Canvas c, List<int[]> at, List<Tiles.Tile> got, double cx, double cy, double tile, double s) {
        double metre = s / (EARTH * Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * cy / Tiles.Z))))); // design units in one metre
        float k = (float) (tile / Tiles.EXT); // design units in one tile unit
        Paint f = new Paint(Paint.ANTI_ALIAS_FLAG), l = new Paint(Paint.ANTI_ALIAS_FLAG);
        l.setStyle(Paint.Style.STROKE);
        l.setStrokeCap(Paint.Cap.ROUND);
        l.setStrokeJoin(Paint.Join.ROUND);
        Matrix m = new Matrix();
        // one kind at a time over all pieces, so a road never ends under the next piece's ground
        for (int pass = 0; pass < 9; pass++) for (int i = 0; i < got.size(); i++) {
            Tiles.Tile t = got.get(i);
            int[] q = at.get(i);
            c.save();
            m.setScale(k, k);
            m.postTranslate((float) ((q[0] - cx) * tile), (float) ((q[1] - cy) * tile));
            c.concat(m);
            c.clipRect(0, 0, Tiles.EXT, Tiles.EXT);
            switch (pass) {
                case 0: fill(c, f, t.land, 0xff0d1426); fill(c, f, t.green, 0xff15382a); break;
                case 1: fill(c, f, t.water, 0xff0f4a8a); line(c, l, t.water, 0xff4fb0ff, 1.5f / k); break;
                case 2: if (metre > .25) { fill(c, f, t.houses, 0xff22305a); line(c, l, t.houses, 0xff3a4c80, 1 / k); } break;
                case 3: fill(c, f, t.squares, 0xff232c42); break;
                case 4: if (metre > .25) { l.setPathEffect(new DashPathEffect(new float[]{3.2f / k, 4 / k}, 0)); l.setStrokeCap(Paint.Cap.BUTT); line(c, l, t.paths, 0xff7fa0d8, 1.8f / k); l.setPathEffect(null); l.setStrokeCap(Paint.Cap.ROUND); } break;
                case 5: for (int r = Tiles.WIDE.length - 1; r >= 0; r--) line(c, l, t.roads[r], 0xff5f7fd0, (float) Math.max(2.2 - r * .15, (Tiles.WIDE[r] + 2.4) * metre) / k); break;
                case 6: for (int r = Tiles.WIDE.length - 1; r >= 0; r--) if (Tiles.WIDE[r] * metre > 2) line(c, l, t.roads[r], 0xff323c56, (float) (Tiles.WIDE[r] * metre) / k); break;
                case 7: if (metre > .8) { l.setPathEffect(new DashPathEffect(new float[]{6.5f / k, 9 / k}, 0)); l.setStrokeCap(Paint.Cap.BUTT); for (int r = 0; r < 6; r++) line(c, l, t.mid[r], 0xffff9a2e, 1.3f / k); l.setPathEffect(null); l.setStrokeCap(Paint.Cap.ROUND); } break;
                default: line(c, l, t.rail, 0xffa3aed0, 1.2f / k);
            }
            c.restore();
        }
    }

    private static void fill(Canvas c, Paint f, Path p, int colour) { if (p.isEmpty()) return; f.setColor(colour); c.drawPath(p, f); }

    private static void line(Canvas c, Paint l, Path p, int colour, float w) { if (p.isEmpty()) return; l.setColor(colour); l.setStrokeWidth(w); c.drawPath(p, l); }

    /** The way: grey behind you, in the trip's colour ahead. */
    private void route(Canvas c, double x, double y, double heading, double s, int colour) {
        double[] rx = phone.rx, ry = phone.ry;
        if (rx.length < 2) return;
        int at = 0;
        double best = 1e18, bt = 0;
        for (int i = 0; i + 1 < rx.length; i++) {
            double dx = rx[i + 1] - rx[i], dy = ry[i + 1] - ry[i], n = dx * dx + dy * dy;
            double t = n == 0 ? 0 : Math.max(0, Math.min(1, ((x - rx[i]) * dx + (y - ry[i]) * dy) / n));
            double ex = rx[i] + t * dx - x, ey = ry[i] + t * dy - y, d = ex * ex + ey * ey;
            if (d < best) { best = d; at = i; bt = t; }
        }
        boolean on = Math.sqrt(best) * s < 60;
        float mx = (float) ((rx[at] + bt * (rx[at + 1] - rx[at]) - x) * s), my = (float) ((ry[at] + bt * (ry[at + 1] - ry[at]) - y) * s);
        behind.rewind();
        ahead.rewind();
        if (on) { run(behind, 0, at, x, y, s); behind.lineTo(mx, my); ahead.moveTo(mx, my); run2(ahead, at + 1, x, y, s); }
        else run(ahead, 0, rx.length - 1, x, y, s);
        c.save();
        c.translate(225, 225);
        c.rotate((float) -heading);
        p.setStyle(Paint.Style.STROKE);
        stroke(c, behind, 0xbf8a93ad, 7);
        int soft = colour & 0xffffff;
        stroke(c, ahead, soft | 0x1e000000, 26);
        stroke(c, ahead, soft | 0x2a000000, 19);
        stroke(c, ahead, 0xff0a0d18, 12);
        stroke(c, ahead, colour, 8);
        c.restore();
    }

    private void stroke(Canvas c, Path q, int colour, float w) { p.setColor(colour); p.setStrokeWidth(w); c.drawPath(q, p); }

    private void run(Path q, int a, int b, double x, double y, double s) {
        q.moveTo((float) ((phone.rx[a] - x) * s), (float) ((phone.ry[a] - y) * s));
        for (int i = a + 1; i <= b; i++) q.lineTo((float) ((phone.rx[i] - x) * s), (float) ((phone.ry[i] - y) * s));
    }

    /** Only as far as the edge of the dial: a 300 km trip must not be drawn to its end each frame. */
    private void run2(Path q, int a, double x, double y, double s) {
        int out = 0;
        for (int i = a; i < phone.rx.length; i++) {
            float u = (float) ((phone.rx[i] - x) * s), v = (float) ((phone.ry[i] - y) * s);
            q.lineTo(u, v);
            out = Math.hypot(u, v) > 900 ? out + 1 : 0;
            if (out > 40) break;
        }
    }

    private void names(Canvas c, double x, double y, double heading, double s) {
        double tile = s / Tiles.Z, cx = x * Tiles.Z, cy = y * Tiles.Z;
        float k = (float) (tile / Tiles.EXT);
        double reach = 260 / tile, h = Math.toRadians(heading), cos = Math.cos(h), sin = Math.sin(h);
        List<float[]> used = new ArrayList<>(Arrays.asList(new float[]{225, 225, 46}, new float[]{225, 30, 70}, new float[]{398, 225, 58}, new float[]{225, 415, 70}, new float[]{76, 225, 48}));
        List<String> said = new ArrayList<>();
        text.setTextSize(22);
        for (int i = (int) Math.floor(cx - reach); i <= cx + reach; i++) for (int j = (int) Math.floor(cy - reach); j <= cy + reach; j++) {
            Tiles.Tile t = phone.tiles == null ? null : phone.tiles.get(i, j, false);
            if (t == null) continue;
            for (Tiles.Name n : t.names) {
                if (said.size() >= 5) return;
                double u = (i - cx) * tile + n.x * k, v = (j - cy) * tile + n.y * k;
                float a = (float) (225 + u * cos + v * sin), b = (float) (225 - u * sin + v * cos);
                float half = text.measureText(n.t) / 2;
                if (n.len * k < half * 1.5 || Math.hypot(a - 225, b - 225) + half * .8 > 215 || said.contains(n.t)) continue;
                double ang = ((n.ang - heading) % 360 + 360) % 360;
                if (ang > 90 && ang < 270) ang -= 180;
                // room is kept by three circles along the word
                float ux = (float) Math.cos(Math.toRadians(ang)) * half * .7f, uy = (float) Math.sin(Math.toRadians(ang)) * half * .7f;
                boolean hit = false;
                for (float[] o : used) for (int w = -1; w <= 1 && !hit; w++) hit = Math.hypot(a + ux * w - o[0], b + uy * w - o[1]) < o[2] + 16;
                if (hit) continue;
                for (int w = -1; w <= 1; w++) used.add(new float[]{a + ux * w, b + uy * w, 20});
                said.add(n.t);
                c.save();
                c.rotate((float) ang, a, b);
                text.setStyle(Paint.Style.STROKE);
                text.setStrokeWidth(5);
                text.setStrokeJoin(Paint.Join.ROUND);
                text.setColor(0xff0a1020);
                c.drawText(n.t, a, b + 8, text);
                text.setStyle(Paint.Style.FILL);
                text.setColor(0xffffffff);
                c.drawText(n.t, a, b + 8, text);
                c.restore();
            }
        }
    }
}
