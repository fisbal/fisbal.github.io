package com.martinb.shell;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.BatteryManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import java.util.Locale;

/**
 * Kelali OS only, and only after the owner turned it on: waits for the word "Kelali" and opens the app (WakeActivity).
 * The sound is looked at in memory, here on the phone (WakeNet), and forgotten at once: never kept, never sent.
 * The microphone is open only while it may listen: on the charger, or always if the owner chose that; never while the app is
 * in front, during a call, or with a battery under 20 %. Android shows its own microphone sign while it is open, and our notification stays.
 */
public class WakeService extends Service {
    static final String PREFS = "wake", ASK = "wake_ask", QUIET = "wake_on", OPEN = "wake_open";
    static final int ID = 7411, ID_ASK = 7412, ID_OPEN = 7413;
    private static final int PIECE = 3200; // 0.2 s

    static volatile boolean running, listening, front;
    static volatile long tryUntil, heardAt = -1; // elapsedRealtime
    static volatile int heard;
    /** Learning the owner's voice: it counts the good ones, LEARN are needed. */
    static final int LEARN = 4; static volatile boolean teaching; static volatile int learned;
    static java.io.File mine(Context c) { return new java.io.File(c.getNoBackupFilesDir(), "kelali-mine.bin"); }

    private volatile boolean alive;
    private Thread ear;
    private String shown = "";
    private final Object bell = new Object();
    private final BroadcastReceiver power = new BroadcastReceiver() { @Override public void onReceive(Context c, Intent i) {
        look();
        // "on the charger" can arrive a moment before the battery itself says so
        android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper()); h.postDelayed(WakeService.this::look, 1500); h.postDelayed(WakeService.this::look, 5000);
    } };

    /** Opens the app itself, as its icon does. */
    static Intent app(Context c) { return c.getPackageManager().getLaunchIntentForPackage(c.getPackageName()).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP); }
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, MODE_PRIVATE); }
    static boolean wanted(Context c) { return prefs(c).getBoolean("on", false); }
    static boolean mic(Context c) { return c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED; }
    static String say(Context c, String en, String fr) { String l = prefs(c).getString("lang", ""); return (l.isEmpty() ? Locale.getDefault().getLanguage() : l).startsWith("fr") ? fr : en; }

    /** Android lets a service open the microphone only if it was started from the app on the screen, or from a tap on a notification. */
    static boolean begin(Context c) {
        if (!wanted(c) || !mic(c)) return false;
        try { c.startForegroundService(new Intent(c, WakeService.class)); return true; }
        catch (RuntimeException | NoSuchMethodError e) {
            if (Build.VERSION.SDK_INT < 26) { c.startService(new Intent(c, WakeService.class)); return true; }
            Log.w("MBWake", "not started", e); return false;
        }
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        if (!show() || !wanted(this) || !mic(this)) { stopSelf(); return START_NOT_STICKY; }
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(ID_ASK);
        if (!alive) {
            alive = running = true;
            IntentFilter f = new IntentFilter(Intent.ACTION_POWER_CONNECTED); f.addAction(Intent.ACTION_POWER_DISCONNECTED); f.addAction(Intent.ACTION_BATTERY_LOW); f.addAction(Intent.ACTION_BATTERY_OKAY);
            registerReceiver(power, f);
            ear = new Thread(this::run, "kelali-ear"); ear.start();
        } else look();
        return START_NOT_STICKY;
    }

    void look() { synchronized (bell) { bell.notifyAll(); } }
    static volatile WakeService self;
    static void changed() { WakeService s = self; if (s != null) s.look(); }

    @Override public void onCreate() { super.onCreate(); self = this; }

    @Override
    public void onDestroy() {
        if (alive) try { unregisterReceiver(power); } catch (RuntimeException ignored) { }
        alive = running = listening = false; self = null; look();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }

    /** May it listen now? */
    private boolean may() {
        if (SystemClock.elapsedRealtime() < tryUntil) return true;
        if (front) return false;
        AudioManager a = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (a != null && a.getMode() != AudioManager.MODE_NORMAL) return false;
        Intent b = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        boolean plugged = b != null && b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
        if (plugged) return true;
        int level = b == null ? 100 : b.getIntExtra(BatteryManager.EXTRA_LEVEL, 100) * 100 / Math.max(1, b.getIntExtra(BatteryManager.EXTRA_SCALE, 100));
        return prefs(this).getBoolean("always", false) && level >= 20;
    }

    private void run() {
        WakeNet net;
        try { net = new WakeNet(getAssets().open("www/wake/kelali.bin")); } catch (java.io.IOException | RuntimeException e) { Log.e("MBWake", "no word file", e); stopSelf(); return; }
        int wait = 2000;
        while (alive) {
            boolean ok = !may() || listen(net); show();
            wait = ok ? 2000 : Math.min(60000, wait * 2); // the microphone could not be opened: less and less often
            synchronized (bell) { if (alive) try { bell.wait(ok && !may() ? 60000 : wait); } catch (InterruptedException e) { return; } }
        }
    }

    /** Listens until it may not any more. False: no microphone. */
    @SuppressLint("MissingPermission")
    private boolean listen(WakeNet net) {
        AudioRecord r = null; PowerManager.WakeLock lock = null;
        try {
            int size = Math.max(WakeNet.RATE * 2 * 2, AudioRecord.getMinBufferSize(WakeNet.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT));
            r = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, WakeNet.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size);
            if (r.getState() != AudioRecord.STATE_INITIALIZED) return false;
            lock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kelali:ear");
            lock.setReferenceCounted(false); lock.acquire(600000);
            r.startRecording();
            if (r.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) return false;
            net.clear(); net.load(mine(this)); listening = true; show();
            java.util.ArrayList<float[][]> words = new java.util.ArrayList<>();
            // Trial copies only (build.py MB_TEST, wake-test.yml): a virtual phone has no voice near it, so a file takes the place of the sound.
            java.io.File f = new java.io.File(getExternalFilesDir(null), "say.raw");
            java.io.InputStream trial = getPackageName().endsWith(".test") && f.exists() ? new java.io.BufferedInputStream(new java.io.FileInputStream(f)) : null;
            short[] s = new short[PIECE]; int turn = 0; long quiet = 0;
            while (alive) {
                int n = r.read(s, 0, PIECE);
                if (n < 0) return false;
                if (trial != null) for (int i = 0, b; i < n && (b = trial.read()) >= 0; i++) s[i] = (short) (b | trial.read() << 8);
                boolean yes = net.hear(s, n);
                if (teaching) { if (net.caught != null && SystemClock.elapsedRealtime() > quiet) { quiet = SystemClock.elapsedRealtime() + 700; learn(net, words); } net.caught = null; }
                else if (yes && SystemClock.elapsedRealtime() > quiet) { quiet = SystemClock.elapsedRealtime() + 3000; net.clear(); said(); }
                if (++turn % 5 == 0 && !may()) break;             // once a second
                if (turn % 1500 == 0) lock.acquire(600000);      // every 5 minutes
            }
            return true;
        } catch (RuntimeException | java.io.IOException e) {
            Log.w("MBWake", "microphone", e); return false;
        } finally {
            listening = false;
            if (r != null) { try { r.stop(); } catch (RuntimeException ignored) { } r.release(); }
            if (lock != null && lock.isHeld()) lock.release();
        }
    }

    /** One more "Kelali" of the owner. One that does not sound like the others (a cough, another word) is dropped. */
    private void learn(WakeNet net, java.util.ArrayList<float[][]> words) throws java.io.IOException {
        if (learned == 0) words.clear(); // begun again
        words.add(net.caught);
        if (words.size() >= 3) {
            int odd = -1; float most = .35f;
            for (int i = 0; i < words.size(); i++) {
                float f = 0; for (int j = 0; j < words.size(); j++) if (i != j) f += WakeNet.far(words.get(i), words.get(j));
                if ((f /= words.size() - 1) > most) { most = f; odd = i; }
            }
            if (odd >= 0) words.remove(odd);
        }
        if (words.size() >= LEARN) { net.keep(mine(this), words.toArray(new float[0][][])); net.load(mine(this)); net.clear(); teaching = false; }
        learned = words.size(); Log.i("MBWake", "learned " + learned);
    }

    private void said() {
        heard++; Log.i("MBWake", "heard");
        if (front) return; // the owner tries it, with the app open: the page shows that it was heard
        heardAt = SystemClock.elapsedRealtime();
        Intent go = new Intent(this, WakeActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION);
        if (Build.VERSION.SDK_INT < 29 || Settings.canDrawOverlays(this)) try { startActivity(go); return; } catch (RuntimeException e) { Log.w("MBWake", "not opened", e); }
        // Without that permission Android opens it only from a screen that is off; else it shows this card to tap.
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        channel(nm, OPEN, say(this, "Open when you say “Kelali”", "Ouvrir quand vous dites « Kelali »"), NotificationManager.IMPORTANCE_HIGH);
        PendingIntent p = PendingIntent.getActivity(this, 2, go, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder n = card(this, OPEN); if (Build.VERSION.SDK_INT >= 26) n.setTimeoutAfter(10000);
        // Full screen only from a dark one: with the screen on Android shows the card, and would open it later, when the owner turns the screen off.
        if (!((PowerManager) getSystemService(POWER_SERVICE)).isInteractive()) n.setFullScreenIntent(p, true);
        nm.notify(ID_OPEN, n.setContentTitle(say(this, "I heard “Kelali”", "J’ai entendu « Kelali »")).setContentText(say(this, "Tap to open Kelali OS", "Touchez pour ouvrir Kelali OS"))
                .setContentIntent(p).setAutoCancel(true).setCategory(Notification.CATEGORY_REMINDER).build());
    }

    /** The notification Android wants as long as the service is there (it must come within seconds of the start, or Android ends the app).
     *  Written once and then left alone: writing it again would bring it back after the owner swiped it away. "Hide this" opens Android's own
     *  switch for it; the listening goes on without it, and Android's microphone sign still shows when the microphone is open. */
    private synchronized boolean show() {
        if (running && !alive) return false;
        String t = say(this, "Say “Kelali” to open the app", "Dites « Kelali » pour ouvrir l’application");
        if (t.equals(shown)) return true;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        channel(nm, QUIET, say(this, "Listening for “Kelali”", "Écoute du mot « Kelali »"), NotificationManager.IMPORTANCE_LOW);
        PendingIntent p = PendingIntent.getActivity(this, 1, app(this), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = card(this, QUIET).setContentTitle(t).setContentText(say(this, "Only on this phone. No sound is kept or sent.", "Seulement sur ce téléphone. Aucun son n’est gardé ni envoyé."))
                .setContentIntent(p).setOngoing(true).setShowWhen(false).setVisibility(Notification.VISIBILITY_SECRET); // not on the lock screen
        if (Build.VERSION.SDK_INT >= 26) b.addAction(new Notification.Action.Builder(null, say(this, "Hide this", "Masquer"), PendingIntent.getActivity(this, 4, hide(this), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
        Notification n = b.build();
        if (!shown.isEmpty()) { nm.notify(ID, n); shown = t; return true; }
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE); else startForeground(ID, n);
            shown = t; return true;
        } catch (RuntimeException e) { Log.w("MBWake", "refused", e); ask(this); return false; }
    }

    /** Android's page with the switch of this one notification (the cards to tap have their own). */
    static Intent hide(Context c) {
        return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.getPackageName()).putExtra(Settings.EXTRA_CHANNEL_ID, QUIET).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }
    static boolean hidden(Context c) {
        if (Build.VERSION.SDK_INT < 26) return true; // no such switch there
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE); NotificationChannel ch = nm.getNotificationChannel(QUIET);
        return !nm.areNotificationsEnabled() || ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    /** After a restart of the phone or an update Android wants one tap before the microphone may be used again. */
    static void ask(Context c) {
        if (!wanted(c) || !mic(c) || running) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
        channel(nm, ASK, say(c, "Listen again after a restart", "Reprendre l’écoute après un redémarrage"), NotificationManager.IMPORTANCE_DEFAULT);
        Intent i = new Intent(c, WakeService.class); int f = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent p = Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(c, 3, i, f) : PendingIntent.getService(c, 3, i, f);
        nm.notify(ID_ASK, card(c, ASK).setContentTitle(say(c, "Tap to listen for “Kelali” again", "Touchez pour réécouter le mot « Kelali »")).setContentText(say(c, "Android asks for this after a restart or an update.", "Android le demande après un redémarrage ou une mise à jour.")).setContentIntent(p).setAutoCancel(true).build());
    }

    private static void channel(NotificationManager nm, String id, String name, int how) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel ch = new NotificationChannel(id, name, how); ch.setShowBadge(false); if (how == NotificationManager.IMPORTANCE_DEFAULT) ch.setSound(null, null);
        nm.createNotificationChannel(ch);
    }

    @SuppressWarnings("deprecation")
    private static Notification.Builder card(Context c, String channel) {
        return (Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, channel) : new Notification.Builder(c)).setSmallIcon(c.getApplicationInfo().icon);
    }
}
