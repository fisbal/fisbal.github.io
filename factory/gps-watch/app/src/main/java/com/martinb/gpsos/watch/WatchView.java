package com.martinb.gpsos.watch;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.view.HapticFeedbackConstants;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;

import androidx.core.graphics.PathParser;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;

/** Every screen of the watch, drawn by hand in the approved design: 450 units across, whatever the watch's pixels. */
@SuppressLint("ViewConstructor")
final class WatchView extends View {
    enum Screen { START, TURN, MAP, MENU, LIST, LOST, MARK, ARRIVED, HEAR, WAIT, NOTE }

    /** What the screens can ask the activity to do. */
    interface Host {
        void speak();
        void leave();
        void dial();
        void sensors(boolean on);
        void mark();
        void hush();
        void enough();
        float loud();
    }

    static final int WALK = 0xffff4fd8, BIKE = 0xff2fe6ff, CAR = 0xffff8a1f, AMBER = 0xffffb257, SOFT = 0xffc7d2ee, BUTTON = 0xff16213f, RED = 0xffe5231d, GREEN = 0xff3ddc84, DIM = 0xffaeb8d0;
    static final double[] RINGS = {50, 100, 200, 500, 1000};
    private static final int W5 = 0, W6 = 1, W7 = 2, W8 = 3, W9 = 4;

    private final Phone ph;
    private final Host host;
    private final Typeface[] face = new Typeface[5];
    private final Paint t = new Paint(Paint.ANTI_ALIAS_FLAG), p = new Paint(Paint.ANTI_ALIAS_FLAG), shade = new Paint();
    final MapPainter map;
    private static final class Hit { RectF r; Runnable run; Hit(RectF r, Runnable run) { this.r = r; this.run = run; } }
    private final List<Hit> hits = new ArrayList<>();

    Screen screen = Screen.START;
    boolean ambient, whole;
    int zoom = 1;
    String waiting = "", note = "";
    private long waitFrom;
    // where the watch itself is (Lost), and the saved start
    double myLat = Double.NaN, myLng, myAcc = 999, compass = Double.NaN, startLat = Double.NaN, startLng;
    private double x, y, h;
    private boolean placed;
    private long frame;
    private float scroll, downX, downY, lastY;
    private boolean moved;
    private long sosFrom;

    WatchView(Context c, Phone phone, Host host) {
        super(c);
        ph = phone;
        this.host = host;
        int[] w = {500, 600, 700, 800, 900};
        for (int i = 0; i < 5; i++) face[i] = new Typeface.Builder(c.getAssets(), "figtree.ttf").setFontVariationSettings("'wght' " + w[i]).setWeight(w[i]).build();
        map = new MapPainter(phone, face[W8]);
        map.redraw = this::postInvalidateOnAnimation;
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setStrokeJoin(Paint.Join.ROUND);
        shade.setShader(new LinearGradient(0, 0, 0, 450, new int[]{0xff000000, 0xff000000, 0, 0, 0xff000000, 0xff000000}, new float[]{0, .17f, .23f, .70f, .92f, 1}, Shader.TileMode.CLAMP));
        setFocusable(true);
        setFocusableInTouchMode(true);
    }

    /* ---------- going from screen to screen ---------- */
    void go(Screen s) {
        if (s == Screen.WAIT) waitFrom = SystemClock.elapsedRealtime();
        if (s != screen) scroll = 0;
        if (screen == Screen.HEAR && s != Screen.HEAR) host.hush();
        setKeepScreenOn(s == Screen.HEAR || s == Screen.WAIT);
        screen = s;
        host.sensors(s == Screen.LOST || s == Screen.LIST || s == Screen.MARK);
        if (s != Screen.MAP) whole = false;
        invalidate();
    }

    void wait(String words) { waiting = words; go(Screen.WAIT); }

    void note(String words) { note = words; go(Screen.NOTE); }

    Screen home() { return ph.nav ? Screen.TURN : Screen.START; }

    void back() {
        switch (screen) {
            case START: case TURN: host.leave(); break;
            case MENU: go(ph.nav ? Screen.MAP : Screen.START); break;
            case MARK: go(Double.isNaN(startLat) ? home() : Screen.LOST); break;
            default: go(home());
        }
    }

    private void want(String words, String cmd, Object... more) { ph.ask(cmd, more); wait(words); }

    int colour() { return ph.mode.equals("foot") ? WALK : ph.mode.equals("bike") ? BIKE : CAR; }

    /* ---------- drawing ---------- */
    private float k, ox, oy;

    @Override
    protected void onDraw(Canvas c) {
        k = Math.min(getWidth(), getHeight()) / 450f;
        ox = (getWidth() - 450 * k) / 2;
        oy = (getHeight() - 450 * k) / 2;
        hits.clear();
        c.drawColor(0xff000000);
        c.save();
        c.translate(ox, oy);
        c.scale(k, k);
        String spoken;
        if (ambient) { dim(c); spoken = ""; }
        else switch (screen) {
            case START: start(c); spoken = ph.l("Where to?", "Où aller ?"); break;
            case TURN: if (Alerts.now(ph)) now(c); else turn(c); spoken = Words.turn(ph, ph.type, ph.mod) + ", " + ph.dist + ", " + ph.road; break;
            case MAP: if (Alerts.now(ph) && !whole) now(c); else mapScreen(c); spoken = ph.l("Map", "Carte"); break;
            case MENU: menu(c); spoken = "Menu"; break;
            case LIST: list(c); spoken = ph.listTitle; break;
            case LOST: lost(c); spoken = ph.l("Back to start", "Retour au départ"); break;
            case MARK: mark(c); spoken = ph.l("Save this spot", "Retenir ce lieu"); break;
            case ARRIVED: arrived(c); spoken = ph.l("Arrived", "Arrivé"); break;
            case HEAR: hear(c); spoken = ph.l("I am listening", "J’écoute"); break;
            case WAIT: waitScreen(c); spoken = waiting; break;
            default: noteScreen(c); spoken = note;
        }
        c.restore();
        if (!spoken.contentEquals(getContentDescription() == null ? "" : getContentDescription())) setContentDescription(spoken);
    }

    /** One line of text, its box starting at `top` with height `lh`, made smaller when the round edge leaves too little room. */
    private void line(Canvas c, String s, float top, float size, float lh, int weight, int colour) { line(c, s, 225, top, size, lh, weight, colour, 0); }

    private void line(Canvas c, String s, float cx, float top, float size, float lh, int weight, int colour, float room) {
        t.setTypeface(face[weight]);
        t.setColor(colour);
        t.setTextAlign(Paint.Align.CENTER);
        t.setTextSize(size);
        if (room <= 0) {
            float far = Math.max(Math.abs(top - 225), Math.abs(top + lh - 225));
            room = 2 * (float) Math.sqrt(Math.max(0, 212 * 212 - far * far)) - 12;
        }
        float w = t.measureText(s), min = Math.max(20, size * .62f);
        if (w > room) {
            t.setTextSize(Math.max(min, size * room / w * .985f));
            while (s.length() > 4 && t.measureText(s) > room) s = s.substring(0, s.length() - 2).trim() + "…";
        }
        Paint.FontMetrics m = t.getFontMetrics();
        c.drawText(s, cx, top + lh / 2 - (m.ascent + m.descent) / 2, t);
    }

    private static String clock(Context c) {
        return DateFormat.format(DateFormat.is24HourFormat(c) ? "HH:mm" : "h:mm", Calendar.getInstance()).toString();
    }

    private void time(Canvas c, float top, int colour) { line(c, clock(getContext()), top, 26, 30, W7, colour); }

    /** The ring at the edge: how close the next turn is. */
    private void ring(Canvas c, int colour, int back, float part, float w) {
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(w);
        float r = 225 - w / 2 - 2;
        RectF o = new RectF(225 - r, 225 - r, 225 + r, 225 + r);
        p.setColor(back);
        c.drawOval(o, p);
        if (part > 0) { p.setColor(colour); c.drawArc(o, -90, 360 * Math.min(1, part), false, p); }
    }

    private static Path path(String d) { return PathParser.createPathFromPathData(d); }

    private static String circle(float x, float y, float r) { return "M" + (x - r) + " " + y + " A" + r + " " + r + " 0 1 1 " + (x + r) + " " + y + " A" + r + " " + r + " 0 1 1 " + (x - r) + " " + y + " "; }

    private static final Path HOME = path("M6 21 L22 7 L38 21 M11 18 V37 H33 V18"), WORK = path("M6 15 H38 V36 H6 Z M16 15 V9 H28 V15 M6 25 H38"),
            NEAR = path("M22 40 C12 28 9 23 9 17 A13 13 0 0 1 35 17 C35 23 32 28 22 40 Z " + circle(22, 17, 4.5f)), BACK = path("M14 8 L6 16 L14 24 M7 16 H27 A10 10 0 0 1 27 36 H14"),
            MIC = path("M15 11 A7 7 0 0 1 29 11 V20 A7 7 0 0 1 15 20 Z M8 21 A14 14 0 0 0 36 21 M22 35 V41"), SOUND = path("M6 17 H13 L23 9 V35 L13 27 H6 Z M29 16 A9 9 0 0 1 29 28 M34 10 A17 17 0 0 1 34 34"),
            MUTED = path("M6 17 H13 L23 9 V35 L13 27 H6 Z M29 17 L39 27 M39 17 L29 27"), ROUTE = path(circle(10, 35, 4.5f) + circle(34, 9, 4.5f) + "M15 35 H27 A7 7 0 0 0 27 22 H17 A7 7 0 0 1 17 9 H29"),
            LOST = path(circle(22, 22, 16) + "M29 15 L25 25 L15 29 L19 19 Z"), END = path("M11 11 L33 33 M33 11 L11 33"),
            CAFE = path("M8 15 H31 V26 A9 9 0 0 1 22 35 H17 A9 9 0 0 1 8 26 Z M31 18 H34 A5 5 0 0 1 34 28 H30 M15 5 V9 M23 5 V9"), PHARM = path("M17 7 H27 V17 H37 V27 H27 V37 H17 V27 H7 V17 H17 Z"),
            BREAD = path("M9 20 A7 7 0 0 1 13 8 H31 A7 7 0 0 1 35 20 V36 H9 Z"), FORK = path("M12 6 V16 A5 5 0 0 0 22 16 V6 M17 6 V38 M31 38 V6 C26 9 25 17 26 24 H31"), BAG = path("M9 15 H35 L37 38 H7 Z M15 15 V13 A7 7 0 0 1 29 13 V15"),
            NEEDLE = path("M19 4 L31 32 L19 25 L7 32 Z"), PIN = path("M65 120 C35 84 25 68 25 49 A40 40 0 0 1 105 49 C105 68 95 84 65 120 Z"), TICK = path("M47 50 L60 63 L84 37"), BIG = path("M75 12 L122 128 L75 102 L28 128 Z");

    private void icon(Canvas c, Path q, float cx, float cy, float size, int colour, float w) {
        c.save();
        c.translate(cx - size / 2, cy - size / 2);
        c.scale(size / 44, size / 44);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(w);
        p.setColor(colour);
        c.drawPath(q, p);
        c.restore();
    }

    /** The turn arrow in a 120-unit box, for every kind of turn. */
    static Path arrow(String type, String mod, float w) {
        Path stem = new Path(), head = new Path();
        boolean left = mod.contains("left");
        float tipX, tipY, dir;
        if (type.contains("round") || type.contains("rotary")) {
            stem.addPath(path(circle(60, 68, 20)));
            stem.moveTo(60, 116); stem.lineTo(60, 88);
            stem.moveTo(60, 48); stem.lineTo(60, 34);
            tipX = 60; tipY = 2; dir = 0; w *= .75f;
        } else if (type.equals("arrive")) {
            Path pin = path("M60 116 C36 84 24 68 24 46 A36 36 0 0 1 96 46 C96 68 84 84 60 116 Z");
            Path hole = new Path();
            hole.addCircle(60, 46, 14, Path.Direction.CW);
            pin.op(hole, Path.Op.DIFFERENCE);
            return pin;
        } else if (mod.equals("uturn")) {
            stem.addPath(path("M90 112 V44 A25 25 0 0 0 40 44 V68"));
            tipX = 40; tipY = 104; dir = 180;
        } else {
            float a = mod.startsWith("slight") ? 45 : mod.startsWith("sharp") ? 135 : mod.contains("left") || mod.contains("right") ? 90 : 0;
            if (a == 0) { stem.moveTo(60, 112); stem.lineTo(60, 44); tipX = 60; tipY = 6; dir = 0; }
            else if (a == 90) { stem = path("M34 112 V62 Q34 42 54 42 H80"); tipX = 110; tipY = 42; dir = 90; }
            else if (a == 45) { stem = path("M42 112 V80 Q42 70 49 63 L72 40"); tipX = 96; tipY = 16; dir = 45; }
            else { stem = path("M36 112 V38 Q36 20 50 32 L76 62"); tipX = 97; tipY = 87; dir = 136; }
            if (left) { android.graphics.Matrix m = new android.graphics.Matrix(); m.setScale(-1, 1, 60, 0); stem.transform(m); tipX = 120 - tipX; dir = -dir; }
        }
        head.moveTo(0, 0); head.lineTo(32, 34); head.lineTo(-32, 34); head.close();
        android.graphics.Matrix m = new android.graphics.Matrix();
        m.setRotate(dir);
        m.postTranslate(tipX, tipY);
        head.transform(m);
        Paint s = new Paint();
        s.setStyle(Paint.Style.STROKE); s.setStrokeWidth(w); s.setStrokeCap(Paint.Cap.ROUND); s.setStrokeJoin(Paint.Join.ROUND);
        Path out = new Path(), soft = new Path();
        s.getFillPath(stem, out);
        s.setStrokeWidth(6);
        s.getFillPath(head, soft);
        out.op(head, Path.Op.UNION);
        out.op(soft, Path.Op.UNION);
        return out;
    }

    private void arrow(Canvas c, String type, String mod, float cx, float cy, float size, int colour, float w) {
        c.save();
        c.translate(cx - size / 2, cy - size / 2);
        c.scale(size / 120, size / 120);
        p.setStyle(Paint.Style.FILL);
        p.setColor(colour);
        c.drawPath(arrow(type, mod, w), p);
        c.restore();
    }

    private void tap(float l, float top, float r, float b, Runnable run) { hits.add(new Hit(new RectF(l, top, r, b), run)); }

    private void disc(Canvas c, float cx, float cy, float d, Path ic, String name, int back, int fore, float font, Runnable run) {
        p.setStyle(Paint.Style.FILL);
        p.setColor(back);
        c.drawCircle(cx, cy, d / 2, p);
        float i = d < 130 ? 46 : 54, lh = font + 4, all = i + 4 + lh;
        icon(c, ic, cx, cy - all / 2 + i / 2, i, fore, 4);
        line(c, name, cx, cy + all / 2 - lh, font, lh, W7, fore, d - 14);
        tap(cx - d / 2, cy - d / 2, cx + d / 2, cy + d / 2, run);
    }

    private void start(Canvas c) {
        time(c, 20, SOFT);
        disc(c, 113, 122, 116, HOME, ph.l("Home", "Maison"), BUTTON, -1, 21, () -> want(ph.l("Finding the way home", "Je cherche le chemin de la maison"), "home"));
        disc(c, 337, 122, 116, WORK, ph.l("Work", "Travail"), BUTTON, -1, 21, () -> want(ph.l("Finding the way to work", "Je cherche le chemin du travail"), "work"));
        disc(c, 113, 322, 116, NEAR, ph.l("Nearby", "Autour"), BUTTON, -1, 21, () -> want(ph.l("Looking around you", "Je regarde autour de vous"), "near"));
        disc(c, 337, 322, 116, BACK, ph.l("Go back", "Retour"), BUTTON, -1, 21, () -> go(Double.isNaN(startLat) ? Screen.MARK : Screen.LOST));
        p.setStyle(Paint.Style.FILL);
        p.setColor(WALK);
        c.drawCircle(225, 222, 62, p);
        icon(c, MIC, 225, 222, 70, 0xff1a0616, 4.4f);
        tap(163, 160, 287, 284, host::speak);
        line(c, ph.l("Where to?", "Où aller ?"), 392, 27, 32, W8, -1);
    }

    private float close() {
        double all = Math.min(ph.leg > 0 ? ph.leg : 1e9, ph.mode.equals("foot") ? 210 : ph.mode.equals("bike") ? 500 : 1200);
        return (float) Math.max(.02, Math.min(1, 1 - ph.metres / Math.max(all, 30)));
    }

    private void turn(Canvas c) {
        int col = colour();
        boolean gone = ph.lost();
        ring(c, col, (col & 0xffffff) | 0x2e000000, gone ? 0 : close(), 12);
        time(c, 26, SOFT);
        arrow(c, ph.type, ph.mod, 225, 132, 140, gone ? 0xff5b6684 : col, 17);
        line(c, ph.dist, 208, 92, 92, W8, gone ? 0xff5b6684 : -1);
        line(c, ph.road, 302, 32, 37, W7, gone ? 0xff5b6684 : -1);
        if (gone) line(c, ph.l("Phone not in reach", "Téléphone hors de portée"), 360, 24, 30, W7, AMBER);
        else if (ph.car()) speed(c);
        else then(c, 379);
        tap(0, 0, 450, 450, () -> go(Screen.MAP));
    }

    private void speed(Canvas c) {
        if (ph.kmh < 0) return;
        String n = String.valueOf(Math.round(ph.kmh));
        t.setTypeface(face[W8]); t.setTextSize(46);
        float a = t.measureText(n);
        t.setTypeface(face[W7]); t.setTextSize(24);
        float b = t.measureText("km/h"), l = 225 - (a + 8 + b) / 2;
        t.setTextAlign(Paint.Align.LEFT);
        t.setColor(SOFT);
        c.drawText("km/h", l + a + 8, 398, t);
        t.setTypeface(face[W8]); t.setTextSize(46); t.setColor(-1);
        c.drawText(n, l, 398, t);
    }

    /** "then ↱ 22 m" */
    private void then(Canvas c, float cy) {
        if (ph.thenDist.isEmpty() || ph.type.equals("arrive")) return;
        String word = ph.l("then", "puis");
        t.setTypeface(face[W7]); t.setTextSize(26); t.setColor(SOFT); t.setTextAlign(Paint.Align.LEFT);
        float a = t.measureText(word), b = t.measureText(ph.thenDist), l = 225 - (a + b + 56) / 2;
        c.drawText(word, l, cy + 9, t);
        c.drawText(ph.thenDist, l + a + 56, cy + 9, t);
        arrow(c, ph.thenMod.equals("arrive") ? "arrive" : "", ph.thenMod, l + a + 28, cy, 36, SOFT, 18);
    }

    private void now(Canvas c) {
        int col = colour();
        ring(c, col, col, 1, 22);
        p.setStyle(Paint.Style.FILL);
        p.setColor(col);
        c.drawCircle(225, 146, 92, p);
        arrow(c, ph.type, ph.mod, 225, 146, 122, 0xff1a0616, 19);
        line(c, Words.turn(ph, ph.type, ph.mod), 246, 56, 62, W8, -1);
        line(c, Alerts.here(ph) || ph.dist.isEmpty() ? ph.l("now", "maintenant") : ph.l("in ", "dans ") + ph.dist, 308, 40, 44, W8, col);
        then(c, 379);
        tap(0, 0, 450, 450, () -> go(screen == Screen.TURN ? Screen.MAP : Screen.TURN));
    }

    /** The place on the map slides to each new position instead of jumping. */
    private void slide() {
        if (Double.isNaN(ph.lat)) return;
        double tx = Phone.mx(ph.lng), ty = Phone.my(ph.lat), th = ph.heading;
        long n = SystemClock.uptimeMillis();
        double d = Math.hypot(tx - x, ty - y), turn = ((th - h + 540) % 360 + 360) % 360 - 180;
        if (!placed || d > 2e-5) { x = tx; y = ty; h = th; placed = true; frame = n; return; }
        double f = Math.min(1, (n - frame) / 350.0);
        frame = n;
        x += (tx - x) * f; y += (ty - y) * f; h = ((h + turn * f) % 360 + 360) % 360;
        if (d > 1e-9 || Math.abs(turn) > .7) postInvalidateDelayed(50);
    }

    private void mapScreen(Canvas c) {
        slide();
        int col = colour();
        double ring = RINGS[zoom], mx = x, my = y, hd = h;
        if (whole && ph.rx.length > 1) {
            double a = 1, b = 0, d = 1, e = 0;
            for (int i = 0; i < ph.rx.length; i++) { a = Math.min(a, ph.rx[i]); b = Math.max(b, ph.rx[i]); d = Math.min(d, ph.ry[i]); e = Math.max(e, ph.ry[i]); }
            mx = (a + b) / 2; my = (d + e) / 2; hd = 0;
            ring = 150 * MapPainter.scale(1, my) / 150 * Math.max(Math.max(b - a, e - d), 1e-7) / 250;
        }
        map.draw(c, mx, my, hd, ring, col, k, ring <= 1300);
        c.drawRect(0, 0, 450, 450, shade);
        p.setStyle(Paint.Style.STROKE);
        if (!whole) {
            p.setColor(0xffdfe8ff); p.setStrokeWidth(3);
            p.setPathEffect(new android.graphics.DashPathEffect(new float[]{.1f, 11}, 0));
            c.drawCircle(225, 225, 150, p);
            p.setPathEffect(null);
        }
        float px = 225, py = 225;
        if (whole) { double s = MapPainter.scale(ring, my); px += (float) ((x - mx) * s); py += (float) ((y - my) * s); }
        p.setStyle(Paint.Style.FILL); p.setColor(0xff05070d);
        float r = whole ? 20 : 31;
        c.drawCircle(px, py, r, p);
        p.setStyle(Paint.Style.STROKE); p.setColor(ph.lost() ? 0xff5b6684 : col); p.setStrokeWidth(4);
        c.drawCircle(px, py, r, p);
        c.save();
        c.translate(px, py);
        if (whole) { c.rotate((float) h); c.scale(.65f, .65f); }
        p.setStyle(Paint.Style.FILL); p.setColor(-1);
        c.drawPath(path("M0 -19 L14 15 L0 7 L-14 15 Z"), p);
        c.restore();
        c.save();
        c.translate(68, 86);
        c.rotate((float) -hd);
        p.setColor(0xffff4136);
        c.drawPath(path("M0 -15 L13 13 L0 7 L-13 13 Z"), p);
        c.restore();
        if (!whole) {
            String m = ring < 1000 ? (int) ring + " m" : "1 km";
            t.setTypeface(face[W7]); t.setTextSize(24);
            float w = t.measureText(m);
            p.setColor(0xd905070d);
            c.drawRoundRect(new RectF(38, 208, 56 + w, 241), 10, 10, p);
            t.setTextAlign(Paint.Align.LEFT); t.setColor(-1);
            c.drawText(m, 47, 233, t);
        }
        if (ph.nav) {
            t.setTypeface(face[W8]); t.setTextSize(50);
            String d = ph.lost() ? "—" : ph.dist;
            float w = t.measureText(d), l = 225 - (w + 64) / 2;
            arrow(c, ph.type, ph.mod, l + 27, 44, 54, col, 18);
            t.setTextAlign(Paint.Align.LEFT); t.setColor(-1);
            c.drawText(d, l + 64, 62, t);
            line(c, ph.eta, 364, 34, 38, W8, AMBER);
            line(c, ph.km, 402, 24, 28, W6, -1);
        }
        p.setStyle(Paint.Style.FILL); p.setColor(0xe60a1020);
        c.drawCircle(398, 225, 44, p);
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(2); p.setColor(0xff5f7fd0);
        c.drawCircle(398, 225, 43, p);
        icon(c, path("M9 12 H35 M9 22 H35 M9 32 H35"), 398, 225, 40, -1, 4.6f);
        tap(345, 172, 450, 278, () -> go(Screen.MENU));
        tap(0, 0, 450, 130, () -> go(Screen.TURN));
        if (whole) tap(0, 130, 450, 450, () -> { whole = false; invalidate(); });
        else { tap(100, 130, 345, 225, () -> zoom(-1)); tap(100, 225, 345, 345, () -> zoom(1)); }
    }

    void zoom(int by) {
        int z = Math.max(0, Math.min(RINGS.length - 1, zoom + by));
        whole = false;
        if (z != zoom) { zoom = z; performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK); }
        invalidate();
    }

    private void menu(Canvas c) {
        time(c, 16, SOFT);
        disc(c, 145, 152, 148, ph.sound ? SOUND : MUTED, ph.sound ? ph.l("Sound on", "Son activé") : ph.l("Muted", "Son coupé"), BUTTON, -1, 24, () -> { ph.sound = !ph.sound; ph.ask("sound", "on", ph.sound); invalidate(); });
        disc(c, 305, 152, 148, ROUTE, ph.l("Full route", "Trajet entier"), BUTTON, -1, 24, () -> { go(Screen.MAP); whole = true; invalidate(); });
        disc(c, 145, 312, 148, LOST, ph.l("Lost?", "Perdu ?"), BUTTON, AMBER, 24, () -> go(Double.isNaN(startLat) ? Screen.MARK : Screen.LOST));
        disc(c, 305, 312, 148, END, ph.l("End", "Terminer"), RED, -1, 24, () -> want(ph.l("Ending the trip", "Fin du trajet"), "end"));
    }

    private static Path of(String kind) {
        switch (kind) {
            case "home": return HOME;
            case "work": return WORK;
            case "cafe": return CAFE;
            case "bakery": return BREAD;
            case "pharmacy": case "hospital": case "clinic": return PHARM;
            case "restaurant": case "fast_food": case "food_court": case "bar": case "pub": return FORK;
            case "supermarket": case "grocery": case "convenience": case "mall": return BAG;
            default: return NEAR;
        }
    }

    private void list(Canvas c) {
        int n = ph.list.size();
        scroll = Math.max(0, Math.min(scroll, Math.max(0, n * 104 - 312)));
        c.save();
        c.clipRect(0, 66, 450, 450);
        double la = Double.isNaN(myLat) ? ph.lat : myLat, lo = Double.isNaN(myLat) ? ph.lng : myLng, hd = Double.isNaN(compass) ? ph.heading : compass;
        for (int i = 0; i < n; i++) {
            Phone.Place q = ph.list.get(i);
            float top = 74 + i * 104 - scroll, mid = top + 48;
            if (top > 440 || top < -96) continue;
            float far = Math.min(200, Math.max(0, Math.abs(mid - 225) + 20)), w = Math.max(250, Math.min(414, 2 * (float) Math.sqrt(225 * 225 - far * far) - 20)), l = 225 - w / 2;
            p.setStyle(Paint.Style.FILL); p.setColor(BUTTON);
            c.drawRoundRect(new RectF(l, top, l + w, top + 96), 48, 48, p);
            icon(c, of(q.kind), l + 41, mid, 46, 0xff8fc2ff, 4);
            float end = l + w - (q.at ? 70 : 24);
            left(c, q.name, l + 76, mid - 5, 26, -1, end - l - 76);
            left(c, q.sub, l + 76, mid + 26, 24, AMBER, end - l - 76);
            if (q.at && !Double.isNaN(la)) {
                c.save();
                c.rotate((float) (bearing(la, lo, q.lat, q.lng) - hd), l + w - 39, mid);
                c.translate(l + w - 58, mid - 19);
                p.setColor(-1);
                c.drawPath(NEEDLE, p);
                c.restore();
            }
            tap(l, Math.max(66, top), l + w, top + 96, () -> want(ph.l("Finding the way", "Je cherche le chemin"), "go", "i", q.i));
        }
        c.restore();
        line(c, ph.listTitle, 26, 30, 36, W8, -1);
    }

    private void left(Canvas c, String s, float l, float base, float size, int colour, float room) {
        t.setTypeface(face[W7]); t.setTextAlign(Paint.Align.LEFT); t.setColor(colour); t.setTextSize(size);
        float w = t.measureText(s);
        if (w > room) t.setTextSize(Math.max(20, size * room / w * .985f));
        while (s.length() > 4 && t.measureText(s) > room) s = s.substring(0, s.length() - 2).trim() + "…";
        c.drawText(s, l, base, t);
    }

    static double bearing(double a, double b, double c, double d) {
        double k = Math.toRadians(d - b), p = Math.toRadians(a), q = Math.toRadians(c);
        return (Math.toDegrees(Math.atan2(Math.sin(k) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(k))) + 360) % 360;
    }

    static double metres(double a, double b, double c, double d) {
        double x = Math.sin(Math.toRadians(c - a) / 2), y = Math.sin(Math.toRadians(d - b) / 2);
        return 12742017.6 * Math.asin(Math.sqrt(x * x + Math.cos(Math.toRadians(a)) * Math.cos(Math.toRadians(c)) * y * y));
    }

    String far(double m) { return m >= 1000 ? String.format(ph.fr() ? java.util.Locale.CANADA_FRENCH : java.util.Locale.US, m >= 10000 ? "%.0f km" : "%.1f km", m / 1000) : Math.round(m / 10) * 10 + " m"; }

    private void lost(Canvas c) {
        boolean me = !Double.isNaN(myLat), way = me && !Double.isNaN(compass);
        if (way) {
            double turn = bearing(myLat, myLng, startLat, startLng) - compass, n = Math.toRadians(-compass);
            line(c, "N", 225 + 104 * (float) Math.sin(n), 109 - 104 * (float) Math.cos(n), 27, 34, W8, 0xffff5a4f, 60);
            c.save();
            c.translate(163, 64);
            c.scale(124 / 150f, 124 / 150f);
            c.rotate((float) turn, 75, 75);
            p.setStyle(Paint.Style.FILL_AND_STROKE); p.setStrokeWidth(8); p.setColor(AMBER);
            c.drawPath(BIG, p);
            c.restore();
            p.setStyle(Paint.Style.FILL);
        } else icon(c, LOST, 225, 126, 110, AMBER, 3);
        line(c, me ? far(metres(myLat, myLng, startLat, startLng)) : ph.l("Finding you", "Je vous cherche"), 206, me ? 72 : 40, 74, W8, -1);
        // a straight line is not a path: say so
        line(c, me ? ph.l("straight line to start", "du départ, en ligne droite") : ph.l("stay in the open", "restez à découvert"), 280, 26, 34, W7, SOFT);
        tap(60, 200, 390, 318, () -> go(Screen.MARK));
        float held = sosFrom == 0 ? 0 : Math.min(1, (SystemClock.uptimeMillis() - sosFrom) / 3000f);
        RectF b = new RectF(137, 326, 313, 422);
        p.setStyle(Paint.Style.FILL); p.setColor(RED);
        c.drawRoundRect(b, 48, 48, p);
        if (held > 0) {
            c.save();
            c.clipRect(137, 326, 137 + 176 * held, 422);
            p.setColor(0xff8c0d09);
            c.drawRoundRect(b, 48, 48, p);
            c.restore();
            postInvalidateOnAnimation();
        }
        line(c, "SOS", 225, 334, 38, 40, W9, -1, 150);
        line(c, ph.l("hold 3 sec", "tenir 3 s"), 225, 376, 21, 25, W7, -1, 150);
    }

    private final RectF sos = new RectF(137, 326, 313, 422);

    private final Runnable call = this::callHelp;

    private void callHelp() { sosFrom = 0; performHapticFeedback(HapticFeedbackConstants.LONG_PRESS); host.dial(); invalidate(); }

    private void mark(Canvas c) {
        boolean me = !Double.isNaN(myLat);
        icon(c, NEAR, 225, 90, 84, AMBER, 3.4f);
        line(c, ph.l("Save this spot", "Retenir ce lieu"), 144, 38, 44, W8, -1);
        line(c, ph.l("An arrow will bring", "Une flèche vous"), 194, 25, 31, W7, SOFT);
        line(c, ph.l("you back here", "ramènera ici"), 225, 25, 31, W7, SOFT);
        p.setStyle(Paint.Style.FILL); p.setColor(me ? AMBER : BUTTON);
        c.drawRoundRect(new RectF(105, 286, 345, 386), 50, 50, p);
        line(c, me ? ph.l("Save", "Retenir") : ph.l("Finding you", "Je vous cherche"), 225, 286, me ? 36 : 28, 100, W8, me ? 0xff241300 : SOFT, 220);
        if (me) tap(105, 286, 345, 386, host::mark);
    }

    private void arrived(Canvas c) {
        ring(c, GREEN, GREEN, 1, 12);
        c.save();
        c.translate(160, 46);
        p.setStyle(Paint.Style.FILL); p.setColor(GREEN);
        c.drawPath(PIN, p);
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(11); p.setColor(0xff00240f);
        c.drawPath(TICK, p);
        c.restore();
        line(c, ph.l("Arrived", "Arrivé"), 184, 54, 54, W8, -1);
        line(c, ph.doneRoad, 240, 29, 36, W7, -1);
        line(c, ph.doneSide, 278, 26, 32, W7, GREEN);
        line(c, ph.doneTotal, 344, 27, 32, W7, SOFT);
        tap(0, 0, 450, 450, () -> go(Screen.START));
    }

    private final float[] waves = new float[90];
    private int wave;

    /** The voice runs around the edge of the watch while the person speaks. */
    private void hear(Canvas c) {
        waves[wave = (wave + 1) % waves.length] = host.loud();
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(6);
        for (int i = 0; i < 45; i++) { // newest at the bottom, older ones climb up both sides
            float v = waves[(wave - i + waves.length) % waves.length], h = 7 + 34 * v;
            p.setColor((int) (110 + 145 * v) << 24 | WALK & 0xffffff);
            for (int s = -1; s < 2; s += 2) { c.save(); c.rotate(s * (2 + i * 4), 225, 225); c.drawLine(225, 441, 225, 441 - h, p); c.restore(); }
        }
        line(c, ph.l("I am listening", "J’écoute"), 96, 38, 44, W8, -1);
        line(c, ph.l("Say a place, English or French", "Dites un lieu, français ou anglais"), 142, 23, 30, W6, SOFT);
        p.setStyle(Paint.Style.FILL);
        p.setColor(0x33ff4fd8); c.drawCircle(225, 268, 64 + 26 * host.loud(), p);
        p.setColor(WALK); c.drawCircle(225, 268, 58, p);
        icon(c, MIC, 225, 268, 62, 0xff1a0616, 4.4f);
        tap(150, 193, 300, 343, host::enough);
        postInvalidateDelayed(33);
    }

    private void waitScreen(Canvas c) {
        long ms = SystemClock.elapsedRealtime() - waitFrom;
        // no answer at all: the phone app is closed. An answer but no trip yet: a slow connection gets more time.
        if (ms > (ph.heardAt >= waitFrom ? 30000 : 8000)) { note(ph.l("Open Kelali OS on your phone", "Ouvrez Kelali OS sur votre téléphone")); return; }
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(12); p.setColor(0xff2a1430);
        c.drawCircle(225, 160, 48, p);
        p.setColor(WALK);
        c.drawArc(new RectF(177, 112, 273, 208), ms * .36f % 360, 90, false, p);
        words(c, waiting, 250, 34);
        postInvalidateDelayed(40);
    }

    private void noteScreen(Canvas c) {
        icon(c, path("M14 4 H30 A3 3 0 0 1 33 7 V37 A3 3 0 0 1 30 40 H14 A3 3 0 0 1 11 37 V7 A3 3 0 0 1 14 4 Z M20 34 H24"), 225, 100, 84, AMBER, 3);
        words(c, note, 166, 32);
        p.setStyle(Paint.Style.FILL); p.setColor(BUTTON);
        c.drawRoundRect(new RectF(145, 320, 305, 416), 48, 48, p);
        line(c, "OK", 225, 320, 34, 96, W8, -1, 140);
        tap(145, 320, 305, 416, () -> go(home()));
    }

    /** A sentence over several lines. */
    private void words(Canvas c, String s, float top, float size) {
        t.setTypeface(face[W8]); t.setTextSize(size);
        StringBuilder b = new StringBuilder();
        List<String> out = new ArrayList<>();
        for (String w : s.split(" ")) {
            if (b.length() > 0 && t.measureText(b + " " + w) > 350) { out.add(b.toString()); b.setLength(0); }
            if (b.length() > 0) b.append(' ');
            b.append(w);
        }
        out.add(b.toString());
        for (int i = 0; i < out.size() && i < 4; i++) line(c, out.get(i), top + i * (size + 7), size, size + 7, W8, -1);
    }

    /** Always-on: a few thin lines on black, no distance, because nothing may be out of date on this screen. */
    private void dim(Canvas c) {
        time(c, 26, DIM);
        if (!ph.nav || ph.lost()) { line(c, "Kelali OS", 206, 32, 38, W5, DIM); return; }
        c.save();
        c.translate(165, 76);
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(4); p.setColor(DIM);
        c.drawPath(arrow(ph.type, ph.mod, 18), p);
        c.restore();
        line(c, Words.turn(ph, ph.type, ph.mod), 212, 44, 50, W5, DIM);
        line(c, ph.road, 264, 29, 36, W5, DIM);
        line(c, ph.l("Arrive ", "Arrivée ") + ph.eta, 352, 26, 32, W5, 0xffa9824f);
    }

    /* ---------- fingers, the bezel and the crown ---------- */
    @SuppressLint("ClickableViewAccessibility")
    @Override
    public boolean onTouchEvent(MotionEvent e) {
        float ex = (e.getX() - ox) / k, ey = (e.getY() - oy) / k;
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = ex; downY = lastY = ey; moved = false;
                if (screen == Screen.LOST && !ambient && sos.contains(ex, ey)) { sosFrom = SystemClock.uptimeMillis(); postDelayed(call, 3000); invalidate(); }
                return true;
            case MotionEvent.ACTION_MOVE:
                if (Math.hypot(ex - downX, ey - downY) > 18) moved = true;
                if (sosFrom != 0 && !sos.contains(ex, ey)) letGo();
                if (moved && screen == Screen.LIST && Math.abs(ey - downY) > Math.abs(ex - downX)) { scroll -= ey - lastY; invalidate(); }
                lastY = ey;
                return true;
            case MotionEvent.ACTION_UP:
                letGo();
                if (ex - downX > 90 && Math.abs(ey - downY) < (ex - downX) * .7) { back(); return true; }
                if (!moved && !ambient) for (int i = 0; i < hits.size(); i++) if (hits.get(i).r.contains(ex, ey)) {
                    Runnable r = hits.get(i).run;
                    performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                    r.run();
                    break;
                }
                return true;
            case MotionEvent.ACTION_CANCEL: letGo(); return true;
            default: return super.onTouchEvent(e);
        }
    }

    private void letGo() { if (sosFrom != 0) { sosFrom = 0; removeCallbacks(call); invalidate(); } }

    private float turned;

    @Override
    public boolean onGenericMotionEvent(MotionEvent e) {
        if (e.getAction() != MotionEvent.ACTION_SCROLL || !e.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER)) return super.onGenericMotionEvent(e);
        float d = -e.getAxisValue(MotionEvent.AXIS_SCROLL);
        if (screen == Screen.LIST) { scroll += d * ViewConfiguration.get(getContext()).getScaledVerticalScrollFactor() / k; invalidate(); return true; }
        if (screen != Screen.MAP) return false;
        turned += d;
        if (Math.abs(turned) >= 1) { zoom(turned > 0 ? 1 : -1); turned = 0; }
        return true;
    }
}
