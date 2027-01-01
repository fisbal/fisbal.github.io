package com.martinb.gpsos.watch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.GeomagneticField;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognizerIntent;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.wear.ambient.AmbientLifecycleObserver;
import androidx.wear.ambient.AmbientLifecycleObserverKt;

import java.util.ArrayList;
import java.util.Locale;

/** Kelali OS on a round watch. The trip is planned and followed by the phone; the watch shows it, buzzes, and knows the way back by itself. */
public final class MainActivity extends ComponentActivity implements WatchView.Host, Phone.Ui {
    private static final long DAY = 24L * 3600 * 1000;
    private final Phone ph = Phone.I;
    WatchView view;
    private SharedPreferences store;
    private SensorManager sensors;
    private LocationManager places;
    private boolean sensing;
    private ActivityResultLauncher<Intent> voice;
    private ActivityResultLauncher<String[]> perm;
    private ActivityResultLauncher<String> cards, mic;
    final Ear ear = new Ear();

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ph.connect(this);
        wake(getIntent());
        store = getSharedPreferences("kelali", MODE_PRIVATE);
        sensors = getSystemService(SensorManager.class);
        places = getSystemService(LocationManager.class);
        ph.lang = store.getString("lang", ph.lang);
        view = new WatchView(this, ph, this);
        ph.tiles.fresh = view.map::fresh;
        if (System.currentTimeMillis() - store.getLong("startAt", 0) < DAY) { view.startLat = store.getFloat("startLat", Float.NaN); view.startLng = store.getFloat("startLng", 0); }
        if (ph.nav) view.screen = WatchView.Screen.TURN;
        setContentView(view);
        view.requestFocus();
        voice = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), r -> {
            ArrayList<String> said = r.getData() == null ? null : r.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (said != null && !said.isEmpty()) { ph.ask("say", "q", said.get(0)); view.wait("“" + said.get(0) + "”"); }
        });
        perm = registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), r -> {
            if (Boolean.TRUE.equals(r.get(Manifest.permission.ACCESS_FINE_LOCATION)) || Boolean.TRUE.equals(r.get(Manifest.permission.ACCESS_COARSE_LOCATION))) listen();
            else if (view.screen == WatchView.Screen.LOST || view.screen == WatchView.Screen.MARK) view.note(ph.l("Allow location to find the way back", "Autorisez la position pour retrouver le chemin"));
        });
        cards = registerForActivityResult(new ActivityResultContracts.RequestPermission(), ok -> { if (ok && ph.nav) Alerts.get(this).card(ph); });
        mic = registerForActivityResult(new ActivityResultContracts.RequestPermission(), ok -> { if (ok) record(); else view.note(ph.l("Allow the microphone to say a place", "Autorisez le micro pour dire un lieu")); });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) { @Override public void handleOnBackPressed() { view.back(); } });
        // the always-on part of Wear OS is a library of the watch itself: without it the app still works, the screen just goes off
        try { getLifecycle().addObserver(AmbientLifecycleObserverKt.AmbientLifecycleObserver(this, getMainExecutor(), new AmbientLifecycleObserver.AmbientLifecycleCallback() {
            @Override public void onEnterAmbient(AmbientLifecycleObserver.AmbientDetails d) { ambient(true); }
            @Override public void onUpdateAmbient() { view.invalidate(); }
            @Override public void onExitAmbient() { ambient(false); }
        })); } catch (LinkageError ignored) { }
    }

    @Override
    protected void onNewIntent(Intent i) { super.onNewIntent(i); if (Intent.ACTION_VIEW.equals(i.getAction()) && Alerts.get(this).late()) moveTaskToBack(true); else wake(i); }

    /** Opened by the phone at the start of a trip: the screen lights up too. Only for that moment. */
    private void wake(Intent i) {
        if (i == null || !Intent.ACTION_VIEW.equals(i.getAction())) return;
        setTurnScreenOn(true);
        ph.main.postDelayed(() -> setTurnScreenOn(false), 5000);
    }

    void ambient(boolean on) {
        view.ambient = on;
        if (on) quiet(); else if (sensing) { sensing = false; sensors(true); }
        view.invalidate();
    }

    @Override
    protected void onStart() {
        super.onStart();
        ph.add(this);
        Alerts.get(this).visible = true;
        Alerts.get(this).came();
        Alerts.get(this).shown();
        ph.ask("hello", "ear", 1);
        if (!ph.nav && view.screen == WatchView.Screen.TURN) view.go(WatchView.Screen.START);
        if (ph.nav && view.screen == WatchView.Screen.START) view.go(WatchView.Screen.TURN);
        view.go(view.screen);
        tick();
    }

    @Override
    protected void onStop() {
        super.onStop();
        ph.remove(this);
        Alerts.get(this).visible = false;
        ph.main.removeCallbacks(clock);
        if (view.screen == WatchView.Screen.HEAR) view.go(view.home());
        quiet();
    }

    /** The clock on the screen, and a distance the phone no longer confirms, also change without a message. */
    private final Runnable clock = this::tick;

    private void tick() {
        ph.main.removeCallbacks(clock);
        if (!view.ambient) view.invalidate();
        ph.main.postDelayed(clock, ph.nav ? 5000 : 10000);
    }

    /* ---------- news from the phone ---------- */
    @Override
    public void changed(String what) {
        WatchView.Screen s = view.screen;
        switch (what) {
            case "start":
                store.edit().putString("lang", ph.lang).apply();
                if (ph.mode.equals("foot") && !Double.isNaN(ph.lat) && Double.isNaN(view.startLat)) keep(ph.lat, ph.lng);
                view.zoom = ph.car() ? 2 : 1;
                view.go(WatchView.Screen.TURN);
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !store.getBoolean("asked", false)) {
                    store.edit().putBoolean("asked", true).apply();
                    cards.launch(Manifest.permission.POST_NOTIFICATIONS);
                }
                break;
            case "end": if (s != WatchView.Screen.LOST && s != WatchView.Screen.MARK && s != WatchView.Screen.LIST) view.go(WatchView.Screen.START); break;
            case "arrived": view.go(WatchView.Screen.ARRIVED); break;
            case "list": if (ph.list.isEmpty()) view.note(ph.l("Nothing found", "Rien trouvé")); else view.go(WatchView.Screen.LIST); break;
            case "msg": view.note(ph.msg); break;
            case "nophone": if (s == WatchView.Screen.WAIT) view.note(ph.l("Your phone is not connected", "Votre téléphone n’est pas connecté")); break;
            case "step": view.invalidate(); break;
            default: if (!view.ambient) view.invalidate(); // always-on: only a new turn changes the picture
        }
    }

    /* ---------- what the screens ask ---------- */
    @Override
    public void speak() {
        if (ph.ear) { // Kelali OS on the phone listens itself: French and English at once, and only real places
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) record(); else mic.launch(Manifest.permission.RECORD_AUDIO);
            return;
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, ph.fr() ? "fr-CA" : ph.lang.startsWith("en") ? "en-CA" : Locale.getDefault().toLanguageTag())
                .putExtra(RecognizerIntent.EXTRA_PROMPT, ph.l("Where to?", "Où aller ?"));
        try { voice.launch(i); } catch (RuntimeException e) { view.note(ph.l("This watch can't listen to speech", "Cette montre ne peut pas écouter")); }
    }

    private void record() {
        if (ear.busy()) return;
        ph.ask("mic"); // the phone gets ready while you speak
        view.go(WatchView.Screen.HEAR);
        ear.listen(sound -> {
            if (view.screen != WatchView.Screen.HEAR) return;
            if (sound == null) { view.note(ph.l("The microphone is busy. Try again.", "Le micro est occupé. Réessayez.")); return; }
            if (sound.length == 0) { view.note(ph.l("I did not hear a place", "Je n’ai pas entendu de lieu")); return; }
            ph.voice(sound);
            view.wait(ph.l("Looking for the place", "Je cherche le lieu"));
        });
    }

    @Override
    public void hush() { ear.stop(); }

    @Override
    public void enough() { ear.enough(); }

    @Override
    public float loud() { return ear.level; }

    @Override
    public void leave() { moveTaskToBack(true); }

    /** 911 in the Americas, 112 elsewhere, as in the phone app. Only opens the dialer with the number in it: you press Call. */
    String number() {
        double lng = !Double.isNaN(view.myLat) ? view.myLng : !Double.isNaN(ph.lat) ? ph.lng : Double.NaN;
        if (Double.isNaN(lng)) { String c = Locale.getDefault().getCountry(); return c.equals("CA") || c.equals("US") || c.equals("CR") || c.equals("MX") ? "911" : "112"; }
        return lng < -30 && lng > -170 ? "911" : "112";
    }

    @Override
    public void dial() {
        Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + number())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { startActivity(i); } catch (RuntimeException e) { view.note(ph.l("Call " + number() + " with your phone", "Appelez le " + number() + " avec votre téléphone")); }
    }

    @Override
    public void mark() { keep(view.myLat, view.myLng); view.go(WatchView.Screen.LOST); }

    private void keep(double lat, double lng) {
        view.startLat = lat; view.startLng = lng;
        store.edit().putLong("startAt", System.currentTimeMillis()).putFloat("startLat", (float) lat).putFloat("startLng", (float) lng).apply();
    }

    /* ---------- the watch's own position and compass, only while a screen needs them ---------- */
    @Override
    public void sensors(boolean on) {
        if (on == sensing) return;
        if (!on) { sensing = false; quiet(); return; }
        sensing = true;
        Sensor r = sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
        if (r != null) sensors.registerListener(turn, r, SensorManager.SENSOR_DELAY_UI);
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) listen();
        else if (view.screen != WatchView.Screen.LIST) perm.launch(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION});
    }

    private void quiet() {
        sensors.unregisterListener(turn);
        places.removeUpdates(fix);
    }

    @SuppressLint("MissingPermission")
    private void listen() {
        for (String s : new String[]{LocationManager.GPS_PROVIDER, LocationManager.FUSED_PROVIDER}) try {
            if (!places.getAllProviders().contains(s)) continue;
            Location l = places.getLastKnownLocation(s);
            if (l != null && System.currentTimeMillis() - l.getTime() < 30000) fix.onLocationChanged(l);
            places.requestLocationUpdates(s, 1000, 0, fix, getMainLooper());
        } catch (RuntimeException ignored) { }
    }

    private final LocationListener fix = new LocationListener() {
        private long at;
        @Override public void onLocationChanged(Location l) {
            double acc = l.hasAccuracy() ? l.getAccuracy() : 999;
            if (acc > 100) return;
            if (acc > view.myAcc * 2 + 10 && l.getTime() - at < 10000) return; // the better of the two sources wins
            at = l.getTime();
            view.myLat = l.getLatitude(); view.myLng = l.getLongitude(); view.myAcc = acc;
            view.invalidate();
        }
        @Override public void onProviderDisabled(String s) { }
        @Override public void onProviderEnabled(String s) { }
        @SuppressWarnings("deprecation") @Override public void onStatusChanged(String s, int i, Bundle b) { }
    };

    private final SensorEventListener turn = new SensorEventListener() {
        private final float[] m = new float[9], o = new float[3];
        @Override public void onSensorChanged(SensorEvent e) {
            SensorManager.getRotationMatrixFromVector(m, e.values);
            SensorManager.getOrientation(m, o);
            double la = Double.isNaN(view.myLat) ? ph.lat : view.myLat, lo = Double.isNaN(view.myLat) ? ph.lng : view.myLng;
            double off = Double.isNaN(la) ? 0 : new GeomagneticField((float) la, (float) lo, 0, System.currentTimeMillis()).getDeclination();
            double h = Math.toDegrees(o[0]) + off, was = view.compass;
            double d = Double.isNaN(was) ? 999 : ((h - was + 540) % 360 + 360) % 360 - 180;
            view.compass = Double.isNaN(was) ? (h + 360) % 360 : ((was + d * .25) % 360 + 360) % 360;
            if (Math.abs(d) > 1) view.invalidate();
        }
        @Override public void onAccuracyChanged(Sensor s, int a) { }
    };
}
