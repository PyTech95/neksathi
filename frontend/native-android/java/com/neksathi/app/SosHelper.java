package com.neksathi.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

// Sends the owner's own SOS to their family: a short confirmation vibration,
// last known location, then POST /api/me/sos {source:"volume_button"} with the
// JWT the web app saved (same prefs the native call UI uses). The backend
// decides who receives it (the family members the user chose) — this only sends
// the user's own alert. Throttled so one burst of presses sends once.
class SosHelper {
    private static final String TAG = "NekVolSos";
    private static volatile long lastSent = 0;

    // 5-second CANCEL window before a volume-button SOS actually sends, so an
    // accidental pocket triple-press doesn't fire a false alarm (D1).
    static final long ARM_MS = 5000;
    static final int CD_NOTIF = 42555;
    static final String CD_CHANNEL = "nek_sos_countdown";
    static final String ACTION_CANCEL = "com.neksathi.app.SOS_CANCEL";
    private static final Handler H = new Handler(Looper.getMainLooper());
    private static Runnable pendingSend;

    // Entry from the volume-button watcher: arm the 5s countdown (not an instant send).
    static synchronized void fire(final Context ctx) {
        long now = System.currentTimeMillis();
        if (now - lastSent < 15000) return;   // one SOS per 15s
        lastSent = now;
        if (pendingSend != null) { H.removeCallbacks(pendingSend); pendingSend = null; }
        // Confirmation buzz so the user knows presses registered.
        try {
            Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                    v.vibrate(VibrationEffect.createOneShot(250, VibrationEffect.DEFAULT_AMPLITUDE));
                else v.vibrate(250);
            }
        } catch (Exception ignored) {}
        showCountdownNotification(ctx);
        pendingSend = new Runnable() {
            @Override public void run() {
                clearCountdownNotification(ctx);
                pendingSend = null;
                fireNow(ctx);
            }
        };
        H.postDelayed(pendingSend, ARM_MS);
    }

    // Tapped CANCEL within the window (from SosCancelReceiver): abort the send.
    static synchronized void cancelPending(final Context ctx) {
        if (pendingSend != null) { H.removeCallbacks(pendingSend); pendingSend = null; }
        clearCountdownNotification(ctx);
        lastSent = 0;   // let a real SOS go immediately afterwards
        try {
            Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null) v.vibrate(80);
        } catch (Exception ignored) {}
        Log.i(TAG, "SOS cancelled within the 5s window");
    }

    private static void showCountdownNotification(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CD_CHANNEL) == null) {
                NotificationChannel ch = new NotificationChannel(CD_CHANNEL, "SOS countdown", NotificationManager.IMPORTANCE_HIGH);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }
            Intent ci = new Intent(ctx, SosCancelReceiver.class).setAction(ACTION_CANCEL);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent cancelPi = PendingIntent.getBroadcast(ctx, 0, ci, flags);
            NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CD_CHANNEL)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentTitle("🆘 Sending SOS in 5 seconds…")
                    .setContentText("Tap CANCEL if this was a mistake.")
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setOngoing(true)
                    .setTimeoutAfter(ARM_MS + 500)
                    .addAction(0, "CANCEL", cancelPi);
            nm.notify(CD_NOTIF, b.build());
        } catch (Exception e) { Log.w(TAG, "countdown notif failed: " + e); }
    }

    private static void clearCountdownNotification(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(CD_NOTIF);
        } catch (Exception ignored) {}
    }

    private static void fireNow(final Context ctx) {

        // Short "something happened" vibration — the only feedback on the
        // sender's own phone (no sound, no popup).
        try {
            Vibrator v = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null && v.hasVibrator()) {
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O)
                    v.vibrate(VibrationEffect.createOneShot(400, VibrationEffect.DEFAULT_AMPLITUDE));
                else v.vibrate(400);
            }
        } catch (Exception ignored) {}

        // Ask for a FRESH location (last-known is often null); fall back to
        // last-known and send within a few seconds either way, so the SOS is
        // never delayed waiting for GPS.
        freshLocation(ctx, 6000, new LocCb() {
            @Override public void onLocation(final Location loc) {
                new Thread(new Runnable() {
                    @Override public void run() {
                        String body = post(ctx, loc);
                        String eventId = extractId(body);
                        if (eventId != null) {
                            // Device-SMS straight from THIS phone's SIM (family see it
                            // from the user's own number). Best-effort; the server already
                            // sent push/email, so a missing SMS permission loses nothing.
                            trySendDeviceSms(ctx, body);
                            // SOS + location are out. Now capture the sender's front-camera
                            // photo and attach it to THIS event (best-effort — the SOS is
                            // never held up or lost for the camera).
                            IntruderCaptureService.startForSos(ctx, eventId);
                        } else {
                            ctx.getApplicationContext().getSharedPreferences(VolumeSosService.PREFS, Context.MODE_PRIVATE)
                                    .edit().putBoolean("pending", true).apply();
                        }
                    }
                }).start();
            }
        });
    }

    interface LocCb { void onLocation(Location loc); }

    // Request a single fresh fix from GPS + network, seeded with last-known.
    // Calls back exactly once with the best location (or last-known / null) when
    // a fix arrives or after timeoutMs, whichever comes first.
    @SuppressWarnings({"MissingPermission"})
    static void freshLocation(Context ctx, long timeoutMs, final LocCb cb) {
        if (!hasLoc(ctx)) { cb.onLocation(null); return; }
        final LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) { cb.onLocation(lastKnownLocation(ctx)); return; }
        final Location[] best = { lastKnownLocation(ctx) };
        final boolean[] done = { false };
        final Handler h = new Handler(Looper.getMainLooper());
        final android.location.LocationListener[] listeners = new android.location.LocationListener[1];
        final Runnable finish = new Runnable() {
            @Override public void run() {
                synchronized (done) {
                    if (done[0]) return;
                    done[0] = true;
                }
                try { if (listeners[0] != null) lm.removeUpdates(listeners[0]); } catch (Exception ignored) {}
                cb.onLocation(best[0]);
            }
        };
        android.location.LocationListener l = new android.location.LocationListener() {
            @Override public void onLocationChanged(Location location) {
                if (location != null) {
                    best[0] = location;
                    h.post(finish);   // got a fresh fix -> send now
                }
            }
            @Override public void onStatusChanged(String p, int s, android.os.Bundle e) {}
            @Override public void onProviderEnabled(String p) {}
            @Override public void onProviderDisabled(String p) {}
        };
        listeners[0] = l;
        try {
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER))
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 0, 0, l, Looper.getMainLooper());
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER))
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0, 0, l, Looper.getMainLooper());
        } catch (Exception e) {
            Log.w(TAG, "requestLocationUpdates failed: " + e);
        }
        h.postDelayed(finish, timeoutMs);   // don't wait forever
    }

    // Re-send an SOS that couldn't go out at the time (no network on the phone).
    static void flushPending(final Context ctx) {
        final SharedPrefsPending p = new SharedPrefsPending(ctx);
        if (!p.has()) return;
        new Thread(new Runnable() {
            @Override public void run() {
                if (post(ctx, lastKnownLocation(ctx)) != null) p.clear();
            }
        }).start();
    }

    private static class SharedPrefsPending {
        final Context c;
        SharedPrefsPending(Context c) { this.c = c.getApplicationContext(); }
        boolean has() { return c.getSharedPreferences(VolumeSosService.PREFS, Context.MODE_PRIVATE).getBoolean("pending", false); }
        void clear() { c.getSharedPreferences(VolumeSosService.PREFS, Context.MODE_PRIVATE).edit().putBoolean("pending", false).apply(); }
    }

    private static boolean hasLoc(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private static Location lastKnownLocation(Context ctx) {
        if (!hasLoc(ctx)) return null;
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return null;
            Location best = null;
            for (String prov : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    Location l = lm.getLastKnownLocation(prov);
                    if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                } catch (Exception ignored) {}
            }
            return best;
        } catch (Exception e) { return null; }
    }

    // Sends the volume-button SOS and returns the created event id (null on
    // failure), so the caller can attach a front-camera photo to that event.
    private static String post(Context ctx, Location loc) {
        SharedPreferences auth = ctx.getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
        String api = auth.getString("api", "");
        String token = auth.getString("token", "");
        if (api.isEmpty() || token.isEmpty()) {
            Log.w(TAG, "not signed in on this phone - cannot send SOS");
            return null;
        }
        StringBuilder body = new StringBuilder("{\"source\":\"volume_button\"");
        if (loc != null) body.append(",\"latitude\":").append(loc.getLatitude()).append(",\"longitude\":").append(loc.getLongitude());
        body.append("}");
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(api + "/me/sos").openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Authorization", "Bearer " + token);
            c.setRequestProperty("Content-Type", "application/json");
            c.setDoOutput(true);
            OutputStream os = c.getOutputStream();
            os.write(body.toString().getBytes("UTF-8"));
            os.flush(); os.close();
            int code = c.getResponseCode();
            Log.i(TAG, "SOS -> HTTP " + code);
            if (code < 200 || code >= 300) return null;
            return readBody(c);   // full JSON body (id + sms_targets + sms_text)
        } catch (Exception e) {
            Log.w(TAG, "SOS send failed: " + e);
            return null;
        } finally {
            if (c != null) try { c.disconnect(); } catch (Exception ignored) {}
        }
    }

    private static String readBody(HttpURLConnection c) {
        try {
            java.io.InputStream is = c.getInputStream();
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[4096]; int n;
            while ((n = is.read(buf)) != -1) bo.write(buf, 0, n);
            is.close();
            return bo.toString("UTF-8");
        } catch (Exception e) { return ""; }
    }

    // Send the SOS SMS from this phone's own SIM to the numbers the server chose
    // (sms_targets) with the ready text (sms_text). Needs SEND_SMS + balance +
    // signal; silently skips otherwise (the server path already notified them).
    private static void trySendDeviceSms(Context ctx, String json) {
        if (json == null) return;
        try {
            if (androidx.core.content.ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.SEND_SMS)
                    != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                Log.w(TAG, "no SEND_SMS permission - skipping device SMS");
                return;
            }
            org.json.JSONObject o = new org.json.JSONObject(json);
            String text = o.optString("sms_text", "");
            org.json.JSONArray arr = o.optJSONArray("sms_targets");
            if (text.isEmpty() || arr == null || arr.length() == 0) return;
            android.telephony.SmsManager sms;
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S)
                sms = ctx.getSystemService(android.telephony.SmsManager.class);
            else sms = android.telephony.SmsManager.getDefault();
            java.util.HashSet<String> done = new java.util.HashSet<>();
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject t = arr.optJSONObject(i);
                String phone = t == null ? null : t.optString("phone", "");
                if (phone == null || phone.trim().isEmpty() || !done.add(phone.trim())) continue;
                try {
                    java.util.ArrayList<String> parts = sms.divideMessage(text);
                    sms.sendMultipartTextMessage(phone.trim(), null, parts, null, null);
                } catch (Exception e) { Log.w(TAG, "device SMS to " + phone + " failed: " + e); }
            }
            Log.i(TAG, "device SMS sent to " + done.size() + " contact(s)");
        } catch (Exception e) {
            Log.w(TAG, "device SMS parse/send failed: " + e);
        }
    }

    // Pull the SOS event "id" out of the JSON response without a JSON library.
    private static String extractId(String json) {
        if (json == null) return null;
        int k = json.indexOf("\"id\"");
        if (k < 0) return null;
        int colon = json.indexOf(':', k);
        if (colon < 0) return null;
        int q1 = json.indexOf('"', colon + 1);
        if (q1 < 0) return null;
        int q2 = json.indexOf('"', q1 + 1);
        if (q2 < 0) return null;
        return json.substring(q1 + 1, q2);
    }
}
