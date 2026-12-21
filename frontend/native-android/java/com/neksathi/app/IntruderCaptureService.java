package com.neksathi.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.location.Location;
import android.location.LocationManager;
import android.media.Image;
import android.media.ImageReader;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.util.Size;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicBoolean;

// Anti-theft capture engine. Started by TheftAdminReceiver after N wrong unlock
// attempts, by SimStateReceiver on SIM removal, by the live-trail TheftTrackService
// every few minutes while a lost phone's siren is sounding, or by the app's
// "Test capture now" button:
//   1. becomes a foreground service (Android only lets a foreground service use
//      the camera while the app is in the background / the phone is locked),
//   2. grabs the last known location,
//   3. takes a FRONT-camera photo, then a BACK-camera photo, with Camera2 (no
//      preview surface needed) — one capture after the other, since a phone
//      cannot open both cameras at once,
//   4. POSTs {photo_base64, photo_back_base64, attempt_count, latitude, longitude}
//      to /api/devices/{device_id}/intruder with the JWT the web app saved via
//      NekNativePlugin.setCallAuth (same prefs the native call UI uses),
//   5. stops itself. The backend then alerts owner + family circle + admin.
// If the upload fails (no network on a stolen phone), the payload is kept in
// prefs and re-sent the next time the app runs (flushPending).
//
// SOS mode ("sos") is time-critical, so it captures the FRONT camera only.
public class IntruderCaptureService extends Service {
    private static final String TAG = "NekTheft";
    private static final String CHANNEL_ID = "theft_protection";
    private static final int NOTIF_ID = 42431;
    private static final long CAMERA_TIMEOUT_MS = 10000;   // per camera
    // The very first front-camera frames are usually black / badly exposed; keep a
    // frame only after auto-exposure has had BOTH enough time AND enough frames to
    // settle. (Raised from 1800ms — some phones produced an all-black capture.)
    private static final long AE_WARMUP_MS = 2600;
    private static final int MIN_FRAMES = 5;
    // A frame whose average brightness (0..255) is below this is treated as "black"
    // (lens against a dark surface, or exposure not settled). We keep trying for a
    // brighter frame and, failing that, send the brightest one we got — never a
    // pure-black frame when a usable one was available. The BACK camera gets a
    // longer settle + retry window, because it is the one that comes out black.
    private static final int MIN_LUMA = 30;

    private HandlerThread thread;
    private Handler handler;

    // ---- per-camera capture state (reset at the start of each capture stage) ---
    private CameraDevice camera;
    private CameraCaptureSession session;
    private ImageReader reader;
    private long sessionStart;
    private int framesSeen = 0;
    // The brightest frame seen this stage (and its brightness), so a dark/black
    // capture is replaced by the best frame the camera managed, not the first one.
    private volatile byte[] bestFrame = null;
    private volatile int bestLuma = -1;
    private int stageFacing = CameraCharacteristics.LENS_FACING_FRONT;
    // The newest decoded frame, kept as a guaranteed fallback: if AE warm-up never
    // fully settles before the hard timeout (or the camera errors mid-stream) we
    // still send this instead of nothing — a slightly dark selfie beats no photo.
    private volatile byte[] lastFrame = null;
    private AtomicBoolean stageDone = new AtomicBoolean(false);
    private Runnable stageTimeout;

    private int attempt = 1;
    private String mode = "intruder";   // "intruder" (default) or "sos"
    private String sosEventId = null;    // set in "sos" mode

    // Called once per capture stage with the chosen JPEG (or null on failure).
    private interface Cap { void done(byte[] jpeg); }

    public static void start(Context ctx, int attemptCount) {
        Context app = ctx.getApplicationContext();
        Intent i = new Intent(app, IntruderCaptureService.class);
        i.putExtra("attempt", attemptCount);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(i);
            else app.startService(i);
        } catch (Exception e) {
            // Background start refused (no "display over other apps" permission on
            // Android 12+). Still report the attempt — without a photo — directly.
            Log.w(TAG, "startForegroundService refused: " + e);
            final Context c = app;
            final int n = attemptCount;
            new Thread(new Runnable() {
                @Override public void run() { upload(c, null, null, n, lastKnownLocation(c)); }
            }).start();
        }
    }

    // Capture the sender's front-camera photo for a volume-button SOS and attach
    // it to the already-sent SOS event (reuses the same foreground-camera engine
    // as the intruder capture). Best-effort: a blocked background camera
    // (Android 12+) or a refused service start just means the SOS has no photo.
    public static void startForSos(Context ctx, String sosEventId) {
        if (sosEventId == null || sosEventId.isEmpty()) return;
        Context app = ctx.getApplicationContext();
        // Try the front photo even on a locked screen — the same foreground-service
        // camera start that the theft capture uses works there when "Display over
        // other apps" is granted, which is exactly when a quick SOS fires. If the
        // start is refused (permission off), the catch below just skips the photo;
        // the SOS alert + location already went out on their own.
        Intent i = new Intent(app, IntruderCaptureService.class);
        i.putExtra("mode", "sos");
        i.putExtra("sos_event_id", sosEventId);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(i);
            else app.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "SOS photo capture couldn't start (SOS already sent): " + e);
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        attempt = intent != null ? intent.getIntExtra("attempt", 1) : 1;
        mode = (intent != null && "sos".equals(intent.getStringExtra("mode"))) ? "sos" : "intruder";
        sosEventId = intent != null ? intent.getStringExtra("sos_event_id") : null;
        goForeground();
        thread = new HandlerThread("nek-theft");
        thread.start();
        handler = new Handler(thread.getLooper());
        final Location loc = lastKnownLocation(this);
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "camera permission missing - reporting without photo");
            finishUpload(null, null, loc);
            return START_NOT_STICKY;
        }
        // Stage 1: FRONT camera. In SOS mode we stop there (time-critical); for an
        // intruder / SIM / lost-phone capture we then take the BACK camera too.
        captureFacing(CameraCharacteristics.LENS_FACING_FRONT, new Cap() {
            @Override public void done(final byte[] front) {
                if ("sos".equals(mode) || !hasCamera(CameraCharacteristics.LENS_FACING_BACK)) {
                    finishUpload(front, null, loc);
                    return;
                }
                captureFacing(CameraCharacteristics.LENS_FACING_BACK, new Cap() {
                    @Override public void done(byte[] back) { finishUpload(front, back, loc); }
                });
            }
        });
        return START_NOT_STICKY;
    }

    // ---- foreground notification (kept off the lock screen) -----------------
    private void goForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Theft protection", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown briefly while Nek Sathi records a failed unlock attempt");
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
                int type = 0;
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
                    type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                if (hasLocationPermission(this))
                    type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
                if (type == 0) type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
                startForeground(NOTIF_ID, n, type);
            } else {
                startForeground(NOTIF_ID, n);
            }
        } catch (Exception e) {
            Log.w(TAG, "startForeground failed: " + e);
            try { startForeground(NOTIF_ID, n); } catch (Exception ignored) {}
        }
    }

    // ---- camera: capture one still from the given facing -----------------------
    // Guarantees cb.done(...) is called exactly once (bytes may be null on failure).
    private boolean hasCamera(int facing) {
        try {
            CameraManager cm = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return false;
            for (String id : cm.getCameraIdList()) {
                Integer f = cm.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING);
                if (f != null && f == facing) return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private void captureFacing(final int facing, final Cap cb) {
        // reset per-stage state
        camera = null; session = null; reader = null;
        framesSeen = 0; lastFrame = null; sessionStart = 0;
        bestFrame = null; bestLuma = -1; stageFacing = facing;
        stageDone = new AtomicBoolean(false);
        final Cap once = new Cap() {
            @Override public void done(byte[] jpeg) {
                if (!stageDone.compareAndSet(false, true)) return;
                if (stageTimeout != null && handler != null) handler.removeCallbacks(stageTimeout);
                closeCamera();
                cb.done(jpeg);
            }
        };
        // Hard stop: whatever the camera does, finish this stage within the timeout.
        stageTimeout = new Runnable() {
            @Override public void run() { once.done(bestFrame != null ? bestFrame : lastFrame); }   // best we captured
        };
        handler.postDelayed(stageTimeout, CAMERA_TIMEOUT_MS);
        try {
            openCameraForFacing(facing, once);
        } catch (Exception e) {
            Log.w(TAG, "camera open failed (" + facing + "): " + e);
            once.done(lastFrame);
        }
    }

    private void openCameraForFacing(final int facing, final Cap once) throws Exception {
        final CameraManager cm = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
        if (cm == null) throw new IllegalStateException("no camera manager");
        String match = null, any = null;
        CameraCharacteristics chosen = null, anyCc = null;
        for (String id : cm.getCameraIdList()) {
            CameraCharacteristics cc = cm.getCameraCharacteristics(id);
            Integer f = cc.get(CameraCharacteristics.LENS_FACING);
            if (any == null) { any = id; anyCc = cc; }
            if (f != null && f == facing) { match = id; chosen = cc; break; }
        }
        // For the FRONT stage fall back to any camera (one-camera phones); for the
        // BACK stage only use a real back camera (onStartCommand already checked it
        // exists), so we never duplicate the front shot as the "back" one.
        final String camId = match != null ? match
                : (facing == CameraCharacteristics.LENS_FACING_FRONT ? any : null);
        if (camId == null) { once.done(null); return; }
        if (chosen == null) chosen = anyCc;
        if (chosen == null) { once.done(null); return; }

        Size size = pickSize(chosen);
        Integer so = chosen.get(CameraCharacteristics.SENSOR_ORIENTATION);
        final int orientation = so == null ? 0 : so;

        // About -1 EV so a face close to the front camera doesn't blow out to white.
        int ev = 0;
        try {
            android.util.Range<Integer> evRange = chosen.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE);
            android.util.Rational evStep = chosen.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP);
            if (evRange != null && evStep != null && evStep.floatValue() > 0) {
                ev = (int) Math.round(-1.0 / evStep.floatValue());
                ev = Math.max(evRange.getLower(), Math.min(evRange.getUpper(), ev));
            }
        } catch (Exception ignored) {}
        final int aeComp = ev;
        final int thisFacing = facing;

        reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.JPEG, 2);
        reader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
            @Override public void onImageAvailable(ImageReader r) {
                Image img = null;
                try {
                    img = r.acquireLatestImage();
                    if (img == null) return;
                    framesSeen++;
                    ByteBuffer buf = img.getPlanes()[0].getBuffer();
                    byte[] bytes = new byte[buf.remaining()];
                    buf.get(bytes);
                    lastFrame = bytes;   // keep newest frame as a guaranteed fallback
                    int luma = brightness(bytes);
                    if (luma > bestLuma) { bestLuma = luma; bestFrame = bytes; }   // keep the brightest
                    // Let auto-exposure settle before committing to a frame, so we don't
                    // save an initial black / unexposed one. SOS is time-critical, so it
                    // settles for less time + fewer frames than the intruder shot. The
                    // BACK camera gets a longer settle + a longer window to find a
                    // non-black frame, because it is the one that tends to come out dark.
                    boolean back = stageFacing == CameraCharacteristics.LENS_FACING_BACK;
                    boolean sos = "sos".equals(mode);
                    long warmMs = sos ? 1400L : (back ? 3200L : AE_WARMUP_MS);
                    int minFrames = sos ? 3 : (back ? 7 : MIN_FRAMES);
                    long maxMs = sos ? 2500L : (back ? 6500L : 4500L);   // keep trying for a bright frame up to here
                    long elapsed = System.currentTimeMillis() - sessionStart;
                    boolean warmed = elapsed >= warmMs && framesSeen >= minFrames;
                    // Accept once warmed up AND the best frame is bright enough; else keep
                    // going until maxMs, then send the brightest frame we managed (not black).
                    if (warmed && (bestLuma >= MIN_LUMA || elapsed >= maxMs)) {
                        once.done(bestFrame != null ? bestFrame : bytes);
                    }
                } catch (Exception e) {
                    Log.w(TAG, "image read failed: " + e);
                } finally {
                    if (img != null) try { img.close(); } catch (Exception ignored) {}
                }
            }
        }, handler);

        cm.openCamera(camId, new CameraDevice.StateCallback() {
            @Override public void onOpened(CameraDevice cam) {
                camera = cam;
                try {
                    cam.createCaptureSession(Collections.singletonList(reader.getSurface()), new CameraCaptureSession.StateCallback() {
                        @Override public void onConfigured(CameraCaptureSession s) {
                            session = s;
                            try {
                                CaptureRequest.Builder b = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                b.addTarget(reader.getSurface());
                                b.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
                                b.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                                b.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                                b.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO);
                                // A face right in front of the front camera tends to blow out
                                // to white; pull exposure down ~1 EV so the intruder is visible.
                                if (aeComp != 0 && thisFacing == CameraCharacteristics.LENS_FACING_FRONT)
                                    b.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, aeComp);
                                b.set(CaptureRequest.JPEG_ORIENTATION, orientation);
                                b.set(CaptureRequest.JPEG_QUALITY, (byte) 85);
                                sessionStart = System.currentTimeMillis();
                                // Repeating JPEG frames: the first ones warm up exposure,
                                // the listener keeps the first frame after AE_WARMUP_MS.
                                s.setRepeatingRequest(b.build(), null, handler);
                            } catch (Exception e) {
                                Log.w(TAG, "capture request failed: " + e);
                                once.done(lastFrame);
                            }
                        }
                        @Override public void onConfigureFailed(CameraCaptureSession s) { once.done(lastFrame); }
                    }, handler);
                } catch (Exception e) {
                    Log.w(TAG, "session failed: " + e);
                    once.done(lastFrame);
                }
            }
            @Override public void onDisconnected(CameraDevice cam) { once.done(lastFrame); }
            @Override public void onError(CameraDevice cam, int error) {
                Log.w(TAG, "camera error " + error);
                once.done(lastFrame);
            }
        }, handler);
    }

    private void closeCamera() {
        try { if (session != null) session.close(); } catch (Exception ignored) {}
        try { if (camera != null) camera.close(); } catch (Exception ignored) {}
        try { if (reader != null) reader.close(); } catch (Exception ignored) {}
        session = null; camera = null; reader = null;
    }

    // Average brightness (0..255) of a JPEG, from a heavily down-sampled decode so
    // it is cheap to run on every frame. Used to reject black / unexposed frames.
    private static int brightness(byte[] jpeg) {
        if (jpeg == null || jpeg.length == 0) return 0;
        Bitmap bm = null;
        try {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = 16;   // e.g. a 1280px shot decodes to ~80px
            bm = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length, o);
            if (bm == null) return 0;
            int w = bm.getWidth(), h = bm.getHeight();
            long sum = 0; int n = 0;
            for (int y = 0; y < h; y += 2) {
                for (int x = 0; x < w; x += 2) {
                    int p = bm.getPixel(x, y);
                    int r = (p >> 16) & 0xff, g = (p >> 8) & 0xff, b = p & 0xff;
                    sum += (r * 299 + g * 587 + b * 114) / 1000;   // luma
                    n++;
                }
            }
            return n > 0 ? (int) (sum / n) : 0;
        } catch (Throwable e) {
            return 0;
        } finally {
            if (bm != null) try { bm.recycle(); } catch (Exception ignored) {}
        }
    }

    // Smallest JPEG size with width >= 640 (enough to recognise a face, small
    // enough to upload from a weak mobile connection); else the largest available.
    private static Size pickSize(CameraCharacteristics cc) {
        StreamConfigurationMap map = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
        Size[] sizes = map != null ? map.getOutputSizes(ImageFormat.JPEG) : null;
        if (sizes == null || sizes.length == 0) return new Size(640, 480);
        Size best = null, largest = sizes[0];
        for (Size s : sizes) {
            if ((long) s.getWidth() * s.getHeight() > (long) largest.getWidth() * largest.getHeight()) largest = s;
            if (s.getWidth() >= 640 && (best == null || (long) s.getWidth() * s.getHeight() < (long) best.getWidth() * best.getHeight())) best = s;
        }
        return best != null ? best : largest;
    }

    // ---- finish: upload, stop --------------------------------------------------
    private final AtomicBoolean finished = new AtomicBoolean(false);

    private void finishUpload(final byte[] frontJpeg, final byte[] backJpeg, final Location loc) {
        if (!finished.compareAndSet(false, true)) return;
        closeCamera();
        final Context app = getApplicationContext();
        final int n = attempt;
        final String m = mode;
        final String evId = sosEventId;
        new Thread(new Runnable() {
            @Override public void run() {
                String front = encode(frontJpeg);
                String back = encode(backJpeg);
                if ("sos".equals(m)) {
                    // No photo (camera blocked/timed out) -> nothing to attach; the
                    // SOS alert + location already went out.
                    Log.i(TAG, "SOS front-camera capture finished, photo=" + (front != null) + " event=" + evId);
                    if (front != null) uploadSos(app, front, evId);
                } else {
                    Log.i(TAG, "intruder capture finished, front=" + (front != null) + " back=" + (back != null));
                    upload(app, front, back, n, loc);
                }
                new Handler(Looper.getMainLooper()).post(new Runnable() {
                    @Override public void run() {
                        try { stopForeground(true); } catch (Exception ignored) {}
                        stopSelf();
                    }
                });
            }
        }).start();
    }

    private static String encode(byte[] jpeg) {
        return jpeg == null ? null : "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP);
    }

    @Override
    public void onDestroy() {
        try { if (thread != null) thread.quitSafely(); } catch (Exception ignored) {}
        super.onDestroy();
    }

    // ---- location -------------------------------------------------------------
    static boolean hasLocationPermission(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static Location lastKnownLocation(Context ctx) {
        if (!hasLocationPermission(ctx)) return null;
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return null;
            Location best = null;
            for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    Location l = lm.getLastKnownLocation(p);
                    if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                } catch (Exception ignored) {}
            }
            return best;
        } catch (Exception e) {
            return null;
        }
    }

    // ---- upload ---------------------------------------------------------------
    // Payload for POST /api/devices/{device_id}/intruder (see backend IntruderIn).
    private static String payloadJson(String photo, String photoBack, int attempt, Location loc) {
        StringBuilder sb = new StringBuilder("{");
        sb.append("\"attempt_count\":").append(Math.max(1, Math.min(50, attempt)));
        if (loc != null) {
            sb.append(",\"latitude\":").append(loc.getLatitude());
            sb.append(",\"longitude\":").append(loc.getLongitude());
        }
        if (photo != null) sb.append(",\"photo_base64\":\"").append(photo).append("\"");
        if (photoBack != null) sb.append(",\"photo_back_base64\":\"").append(photoBack).append("\"");
        sb.append("}");
        return sb.toString();
    }

    static void upload(Context ctx, String photo, String photoBack, int attempt, Location loc) {
        SharedPreferences theft = TheftAdminReceiver.prefs(ctx);
        SharedPreferences auth = ctx.getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
        String deviceId = theft.getString("device_id", "");
        String api = auth.getString("api", "");
        String token = auth.getString("token", "");
        String body = payloadJson(photo, photoBack, attempt, loc);
        if (deviceId.isEmpty() || api.isEmpty() || token.isEmpty()) {
            Log.w(TAG, "not configured (device_id/api/token missing) - keeping capture for later");
            theft.edit().putString("pending", body).apply();
            return;
        }
        String resp = post(api + "/devices/" + deviceId + "/intruder", token, body);
        if (resp == null) {
            theft.edit().putString("pending", body).apply();
        } else {
            theft.edit().remove("pending").putLong("last_report", System.currentTimeMillis()).apply();
            // Also device-SMS the family from the owner's own SIM (no gateway/DLT),
            // just like SOS. Best-effort; needs SEND_SMS + balance + signal.
            SmsSend.fromResponse(ctx, resp);
        }
    }

    // Attach the SOS selfie to the event the volume-button alert already created
    // (POST /api/me/sos-events/{event_id}/photo). Best-effort: no retry — the SOS
    // itself already went out; the photo is an add-on.
    static void uploadSos(Context ctx, String photo, String eventId) {
        if (photo == null || eventId == null || eventId.isEmpty()) return;
        SharedPreferences auth = ctx.getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
        String api = auth.getString("api", "");
        String token = auth.getString("token", "");
        if (api.isEmpty() || token.isEmpty()) return;
        String body = "{\"photo_base64\":\"" + photo + "\"}";
        post(api + "/me/sos-events/" + eventId + "/photo", token, body);
    }

    // Re-send a capture that could not be uploaded at the time (called when the
    // app comes to the foreground via NekNativePlugin.getTheftStatus).
    static void flushPending(final Context ctx) {
        final SharedPreferences theft = TheftAdminReceiver.prefs(ctx);
        final String body = theft.getString("pending", "");
        if (body.isEmpty()) return;
        new Thread(new Runnable() {
            @Override public void run() {
                SharedPreferences auth = ctx.getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
                String deviceId = theft.getString("device_id", "");
                String api = auth.getString("api", "");
                String token = auth.getString("token", "");
                if (deviceId.isEmpty() || api.isEmpty() || token.isEmpty()) return;
                if (post(api + "/devices/" + deviceId + "/intruder", token, body) != null) {
                    theft.edit().remove("pending").putLong("last_report", System.currentTimeMillis()).apply();
                }
            }
        }).start();
    }

    // Returns the response body on success (2xx), else null. The body carries
    // sms_targets + sms_text so the caller can device-SMS the family.
    private static String post(String url, String token, String json) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Authorization", "Bearer " + token);
            c.setRequestProperty("Content-Type", "application/json");
            c.setDoOutput(true);
            OutputStream os = c.getOutputStream();
            os.write(json.getBytes("UTF-8"));
            os.flush();
            os.close();
            int code = c.getResponseCode();
            Log.i(TAG, "intruder report -> HTTP " + code);
            if (code < 200 || code >= 300) return null;
            return readBody(c);
        } catch (Exception e) {
            Log.w(TAG, "intruder report failed: " + e);
            return null;
        } finally {
            if (c != null) try { c.disconnect(); } catch (Exception ignored) {}
        }
    }

    private static String readBody(HttpURLConnection c) {
        try {
            java.io.BufferedReader r = new java.io.BufferedReader(
                    new java.io.InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            r.close();
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }
}
