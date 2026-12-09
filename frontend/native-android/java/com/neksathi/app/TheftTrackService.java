package com.neksathi.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

// Live trail while a LOST phone's siren is sounding. Started by
// CallMessagingService when a "device_siren" / "theft_siren" push arrives (owner
// or family sounded the lost phone, or a SIM-removal escalation), and stopped
// together with the siren (stopSos / "device_siren_stop"). While it runs it:
//   • posts the phone's location to /api/devices/{device_id}/ping every 30 s, so
//     the family sees a moving trail on the map, not just one old point, and
//   • fires a BOTH-cameras intruder capture (IntruderCaptureService) every 5 min,
//     so fresh photos of whoever has the phone keep arriving.
// It is foreground (type location) so Android keeps it alive while the app is in
// the background / the phone is locked. A safety cap stops it after 30 minutes so
// a missed "stop" push can never track or drain the battery forever.
public class TheftTrackService extends Service {
    private static final String TAG = "NekTrack";
    private static final String CHANNEL_ID = "theft_protection";   // same low channel as the capture
    private static final int NOTIF_ID = 42433;
    private static final long LOCATION_EVERY_MS = 30_000;     // 30 s
    private static final long PHOTO_EVERY_MS = 5 * 60_000;    // 5 min
    private static final long MAX_RUN_MS = 30 * 60_000;       // 30 min safety cap

    private static volatile boolean running = false;

    private HandlerThread thread;
    private Handler handler;
    private long startedAt;
    private long lastPhoto = 0;

    public static boolean isRunning() { return running; }

    public static void start(Context ctx) {
        if (running) return;
        Context app = ctx.getApplicationContext();
        if (!TheftEventSender.enabled(app)) return;   // only when protection is on
        Intent i = new Intent(app, TheftTrackService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(i);
            else app.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "track start refused: " + e);
        }
    }

    public static void stop(Context ctx) {
        try { ctx.getApplicationContext().stopService(new Intent(ctx.getApplicationContext(), TheftTrackService.class)); }
        catch (Exception ignored) {}
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (running) return START_STICKY;
        running = true;
        startedAt = System.currentTimeMillis();
        // First photo one minute in (the capture that raised the siren already took
        // one just now; no need to fire a second immediately).
        lastPhoto = startedAt - PHOTO_EVERY_MS + 60_000;
        goForeground();
        thread = new HandlerThread("nek-track");
        thread.start();
        handler = new Handler(thread.getLooper());
        handler.post(tick);
        return START_STICKY;
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            try {
                if (System.currentTimeMillis() - startedAt >= MAX_RUN_MS) {
                    Log.i(TAG, "track safety cap reached — stopping");
                    stopSelf();
                    return;
                }
                pingLocation();
                if (System.currentTimeMillis() - lastPhoto >= PHOTO_EVERY_MS) {
                    lastPhoto = System.currentTimeMillis();
                    try { IntruderCaptureService.start(TheftTrackService.this, 0); }
                    catch (Exception e) { Log.w(TAG, "trail capture failed: " + e); }
                }
            } catch (Exception e) {
                Log.w(TAG, "tick error: " + e);
            }
            if (running && handler != null) handler.postDelayed(this, LOCATION_EVERY_MS);
        }
    };

    private void pingLocation() {
        Location loc = IntruderCaptureService.lastKnownLocation(this);
        if (loc == null) return;
        SharedPreferences theft = TheftAdminReceiver.prefs(this);
        SharedPreferences auth = getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
        final String deviceId = theft.getString("device_id", "");
        final String api = auth.getString("api", "");
        final String token = auth.getString("token", "");
        if (deviceId.isEmpty() || api.isEmpty() || token.isEmpty()) return;
        final String url = api + "/devices/" + deviceId + "/ping";
        final String body = "{\"latitude\":" + loc.getLatitude() + ",\"longitude\":" + loc.getLongitude() + "}";
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(10000);
            c.setReadTimeout(12000);
            c.setRequestProperty("Authorization", "Bearer " + token);
            c.setRequestProperty("Content-Type", "application/json");
            c.setDoOutput(true);
            OutputStream os = c.getOutputStream();
            os.write(body.getBytes("UTF-8"));
            os.flush();
            os.close();
            Log.i(TAG, "trail ping -> HTTP " + c.getResponseCode());
        } catch (Exception e) {
            Log.w(TAG, "trail ping failed: " + e);
        } finally {
            if (c != null) try { c.disconnect(); } catch (Exception ignored) {}
        }
    }

    private void goForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Theft protection", NotificationManager.IMPORTANCE_LOW);
            ch.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
            ch.setSound(null, null);
            nm.createNotificationChannel(ch);
        }
        Notification n = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("Nek Sathi protection")
                .setContentText("Securing your phone…")
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_SECRET)
                .setSilent(true)
                .setOngoing(true)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
                if (IntruderCaptureService.hasLocationPermission(this))
                    type = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
                startForeground(NOTIF_ID, n, type);
            } else {
                startForeground(NOTIF_ID, n);
            }
        } catch (Exception e) {
            try { startForeground(NOTIF_ID, n); } catch (Exception ignored) {}
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        try { if (handler != null) handler.removeCallbacks(tick); } catch (Exception ignored) {}
        try { if (thread != null) thread.quitSafely(); } catch (Exception ignored) {}
        super.onDestroy();
    }
}
