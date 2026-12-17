package com.neksathi.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.NotificationCompat;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

// Intercepts "incoming_call" data pushes and shows a full-screen, ringing call
// notification even when the app is backgrounded or killed. A "call_cancel"
// push (another family member answered first, or the caller hung up) silences
// this phone. Every other push is passed through to Capacitor's normal handling.
public class CallMessagingService extends MessagingService {
    public static final String CHANNEL_ID = "incoming_calls";
    public static final int CALL_NOTIF_ID = 42424;
    // High-importance channel for visible safety alerts (intruder / theft / family).
    // Matches the channel the backend targets for non-call pushes (nek_alerts_v2).
    public static final String ALERT_CHANNEL_ID = "nek_alerts_v2";
    public static final int THEFT_NOTIF_ID_BASE = 42600;

    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        Map<String, String> data = remoteMessage.getData();
        String type = data != null ? data.get("type") : null;
        if ("incoming_call".equals(type)) {
            // When the app is already on screen, the in-app call UI handles it.
            if (!MainActivity.isForeground) {
                showIncomingCall(data.get("call_id"), data.get("number_plate"), data.get("kind"), data.get("tag_type"));
            }
        } else if ("call_cancel".equals(type)) {
            // Simul-ring: someone else in the family picked up → stop ringing
            // here and close the native call screen if it is showing.
            cancelCall(this);
        } else if ("sos".equals(type)) {
            // A family member raised an SOS → sound a loud siren on THIS phone's
            // lock screen (not just a quiet notification). When the app is open
            // the in-app FamilyAlarm handles the siren instead (so we don't
            // double-ring); here we only cover the locked / app-closed case.
            if (!MainActivity.isForeground) {
                showSosAlert(data);
            }
        } else if ("sos_cancel".equals(type)) {
            // Someone marked the SOS handled ("I'm safe" / "Mark resolved") →
            // stop the siren on every family phone that is ringing for it.
            stopSos(this);
        } else if ("device_siren".equals(type) || "theft_siren".equals(type)) {
            // Loud siren over the lock screen on THIS phone:
            //   device_siren = the owner sounded their own (lost) phone remotely,
            //                  or a SIM-removal escalation on the phone itself;
            //   theft_siren  = a family member's phone must ring because someone's
            //                  phone was lost / its SIM was pulled.
            // (Previously there was no case for these, so the phone stayed silent.)
            showDeviceSiren(data);
        } else if ("device_siren_stop".equals(type)) {
            // "Stop siren" / "Mark safe" / "Unlock" from the portal.
            stopSos(this);
        } else if ("device_lock".equals(type)) {
            // Remote "Lock" — actually lock the screen via device admin (was only
            // a DB flag before, so the phone never physically locked).
            TheftAdminReceiver.lockNow(this);
        } else if ("theft".equals(type) || "intruder".equals(type)) {
            // A VISIBLE heads-up alert for an intruder / theft event — on the owner's
            // own phone AND on every family phone. The companion "theft_siren" data
            // push raises the full-screen siren screen (app foreground), and FCM does
            // NOT auto-display a notification-block message while the app is in the
            // foreground — it routes it here instead. There was no case for "theft"
            // before, so it fell through to super and nothing was shown: the user saw
            // "only the siren, no notification". Build the alert ourselves so it shows
            // in every state (foreground, background, killed).
            showTheftAlert(data);
        } else {
            super.onMessageReceived(remoteMessage);
        }
    }

    public static final String SOS_CHANNEL_ID = "sos_siren";
    public static final int SOS_NOTIF_ID = 42425;
    // Safety cap so a siren never runs forever if the "resolved" push is missed
    // (poor network). Normal stop is the sos_cancel push or the app opening.
    private static final long SOS_MAX_MS = 180000;   // 3 minutes
    // A theft / lost-phone DEVICE siren should ring until the FAMILY stops it (a
    // device_siren_stop push, "Unlock"/"Mark safe" in the portal, or the on-phone
    // "Stop siren" action), not auto-stop after 3 minutes like a family SOS. This
    // long backstop only guards against a missed "stop" push draining the battery.
    private static final long DEVICE_SIREN_MAX_MS = 30 * 60000;   // 30 minutes
    // True only while an SOS siren is actually ringing — so a stray sos_cancel
    // (or MainActivity.onResume) can never stop an unrelated incoming-call ring.
    private static volatile boolean sosActive = false;
    // True while a THEFT / SIM-removal / lost-phone "device siren" is ringing.
    // Unlike a family SOS (whose siren the in-app FamilyAlarm takes over), a device
    // siren has no in-app takeover, so bringing the app to the foreground must NOT
    // silence it — otherwise it dies after ~1s (the "siren only blips" bug).
    private static volatile boolean deviceSirenActive = false;

    // Loud SOS alert for the lock screen / app-closed case: play a distinct siren
    // (SirenPlayer) and raise the full-screen SosAlertActivity directly over the
    // lock screen, where the member can Call Police / Ambulance, See location, Mute
    // or Mark resolved. It keeps ringing until an action is taken, the SOS is marked
    // handled (a "sos_cancel" push -> stopSos), the app is opened
    // (MainActivity.onResume -> stopSos), or the 3-minute safety cap.
    private void showSosAlert(Map<String, String> data) {
        createSosChannel();
        sosActive = true;
        SirenPlayer.start(this);   // distinct looping siren + vibration (alarm stream)

        String who = data.get("sender_name");
        if (who == null || who.isEmpty()) who = data.get("title");
        String msg = data.get("message");
        String sosId = data.get("sos_id");
        String loc = data.get("location");   // "lat,lng" or ""
        String lat = "", lng = "";
        if (loc != null && loc.contains(",")) {
            String[] p = loc.split(",", 2);
            lat = p[0].trim();
            lng = p.length > 1 ? p[1].trim() : "";
        }

        // Full-screen SOS screen (its own activity, so opening the app / answering a
        // call never collides with it). Fired both via startActivity (screen on) and
        // as a full-screen-intent notification (screen off / locked).
        Intent act = new Intent(this, SosAlertActivity.class);
        act.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        act.putExtra(SosAlertActivity.EXTRA_SOS_ID, sosId == null ? "" : sosId);
        act.putExtra(SosAlertActivity.EXTRA_WHO, who == null ? "" : who);
        act.putExtra(SosAlertActivity.EXTRA_MSG, msg == null ? "" : msg);
        act.putExtra(SosAlertActivity.EXTRA_LAT, lat);
        act.putExtra(SosAlertActivity.EXTRA_LNG, lng);
        act.putExtra(SosAlertActivity.EXTRA_POLICE, emptyTo(data.get("police_number"), "112"));
        act.putExtra(SosAlertActivity.EXTRA_AMBULANCE, emptyTo(data.get("ambulance_number"), "108"));
        act.putExtra(SosAlertActivity.EXTRA_HAS_PHOTO, "1".equals(data.get("has_photo")));

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent fsPI = PendingIntent.getActivity(this, 8, act, piFlags);

        String t = (data.get("title") == null || data.get("title").isEmpty()) ? "🆘 Family SOS" : data.get("title");
        String m = (msg == null || msg.isEmpty()) ? "A family member needs help — tap to respond" : msg;

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, SOS_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(t)
                .setContentText(m)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setOngoing(true)
                .setAutoCancel(false)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setFullScreenIntent(fsPI, true)
                .setContentIntent(fsPI);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(SOS_NOTIF_ID, b.build());
        try { startActivity(act); } catch (Exception e) { /* full-screen intent covers the locked case */ }

        // Safety cap — stop even if the "resolved" push never arrives.
        final Context appCtx = getApplicationContext();
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
            @Override public void run() { stopSos(appCtx); }
        }, SOS_MAX_MS);
    }

    private static String emptyTo(String v, String dflt) { return (v == null || v.isEmpty()) ? dflt : v; }

    // Loud siren + full-screen alert for a remote "sound siren" or a theft event on
    // THIS phone: the owner sounding a lost phone, a SIM-removal escalation, or a
    // family member's phone ringing because someone's phone was lost. Reuses the SOS
    // siren plumbing (SirenPlayer + the bypass-DnD SOS channel + sosActive), so the
    // phone screams over the lock screen and opening the app (MainActivity.onResume
    // -> stopSos) or a "device_siren_stop" push silences it; capped at SOS_MAX_MS.
    private void showDeviceSiren(Map<String, String> data) {
        createSosChannel();
        sosActive = true;
        deviceSirenActive = true;   // keep ringing even when the app is opened
        SirenPlayer.start(this);   // looping alarm-stream siren + vibration
        // Live trail while the lost phone screams: location every 30 s + a fresh
        // both-cameras photo every 5 min, until the siren is stopped.
        try { TheftTrackService.start(this); } catch (Exception ignored) {}

        String title = emptyTo(data.get("title"), "🔊 Nek Sathi siren");
        String msg = emptyTo(data.get("message"), "Theft / SIM alert — tap Stop to silence the siren.");

        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 9, open, piFlags);

        // Explicit "Stop siren" action — the device siren no longer stops just by
        // opening the app, so give the user a clear way to silence it.
        Intent stopI = new Intent(this, CallActionReceiver.class);
        stopI.setAction("com.neksathi.app.STOP_SIREN");
        stopI.putExtra("stop_siren", true);
        PendingIntent stopPi = PendingIntent.getBroadcast(this, 91, stopI, piFlags);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, SOS_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(msg)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setOngoing(true)
                .setAutoCancel(false)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .addAction(0, "Stop siren", stopPi)
                .setFullScreenIntent(pi, true)
                .setContentIntent(pi);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(SOS_NOTIF_ID, b.build());

        // Safety cap — stop even if the "stop" push never arrives (poor network).
        // Longer than a family SOS: a lost-phone siren rings until the family stops it.
        final Context appCtx = getApplicationContext();
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
            @Override public void run() { stopSos(appCtx); }
        }, DEVICE_SIREN_MAX_MS);
    }

    // Stop the SOS siren, clear its notification, and close the SOS screen if it is
    // showing. Guarded by sosActive so it is a no-op (and never touches an incoming-
    // call ring) when no SOS is ringing.
    public static void stopSos(Context ctx) {
        if (!sosActive) return;
        sosActive = false;
        deviceSirenActive = false;
        SirenPlayer.stop();
        // Stop the lost-phone live trail (no-op for a family SOS, which never starts it).
        try { TheftTrackService.stop(ctx); } catch (Exception ignored) {}
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(SOS_NOTIF_ID);
        final SosAlertActivity showing = SosAlertActivity.current;
        if (showing != null) {
            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override public void run() { try { showing.finish(); } catch (Exception ignored) {} }
            });
        }
    }

    // Called when the app comes to the foreground. A FAMILY SOS siren hands off to
    // the in-app FamilyAlarm, so stop it here to avoid double-ringing. A theft /
    // SIM / lost-phone DEVICE siren has no in-app takeover, so it must keep ringing
    // (the user stops it with the notification's "Stop siren" action, a
    // device_siren_stop push, or the safety cap) — never silence it on foreground.
    public static void onAppForeground(Context ctx) {
        if (deviceSirenActive) return;
        stopSos(ctx);
    }

    private void createSosChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (nm.getNotificationChannel(SOS_CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        SOS_CHANNEL_ID, "Family SOS siren", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Loud siren when a family member raises an SOS");
                ch.enableVibration(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                ch.setSound(null, null);   // the siren is the looping RingPlayer
                ch.setBypassDnd(true);
                nm.createNotificationChannel(ch);
            }
        }
    }

    // Build and post a visible heads-up notification for a theft / intruder alert.
    // Used so the alert shows even when the app is in the foreground (siren screen),
    // where FCM would otherwise swallow the notification-block copy.
    private void showTheftAlert(Map<String, String> data) {
        createAlertChannel();
        String title = emptyTo(data.get("title"), "🚨 Nek Sathi alert");
        String msg = emptyTo(data.get("message"),
                "Open Nek Sathi \u2192 Family to see the intruder photo & location.");

        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        String url = data.get("action_url");
        if (url != null && !url.isEmpty()) open.putExtra("action_url", url);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        // Unique request code + notification id so the siren notification and repeated
        // alerts never overwrite each other.
        int uid = (int) (System.currentTimeMillis() % 100000);
        PendingIntent pi = PendingIntent.getActivity(this, 300 + (uid % 50), open, piFlags);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(msg)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(msg))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(pi);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(THEFT_NOTIF_ID_BASE + (uid % 20), b.build());
    }

    private void createAlertChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (nm.getNotificationChannel(ALERT_CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        ALERT_CHANNEL_ID, "Safety alerts", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Intruder, theft and family safety alerts");
                ch.enableVibration(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private void showIncomingCall(String callId, String plate, String kind, String tagType) {
        createChannel();
        RingPlayer.start(this);

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) piFlags |= PendingIntent.FLAG_IMMUTABLE;

        Intent callUi = new Intent(this, IncomingCallActivity.class);
        callUi.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        callUi.putExtra(IncomingCallActivity.EXTRA_CALL_ID, callId == null ? "" : callId);
        callUi.putExtra(IncomingCallActivity.EXTRA_PLATE, plate == null ? "" : plate);
        callUi.putExtra(IncomingCallActivity.EXTRA_KIND, kind == null ? "" : kind);
        callUi.putExtra(IncomingCallActivity.EXTRA_TAG_TYPE, tagType == null ? "" : tagType);
        PendingIntent callUiPI = PendingIntent.getActivity(this, 0, callUi, piFlags);

        Intent declineIntent = new Intent(this, CallActionReceiver.class);
        declineIntent.setAction("DECLINE");
        declineIntent.putExtra("call_id", callId == null ? "" : callId);
        PendingIntent declinePI = PendingIntent.getBroadcast(this, 1, declineIntent, piFlags);

        Intent answerIntent = new Intent(this, MainActivity.class);
        answerIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        answerIntent.putExtra("call_id", callId == null ? "" : callId);
        answerIntent.putExtra("answer", true);
        PendingIntent answerPI = PendingIntent.getActivity(this, 2, answerIntent, piFlags);

        String who = (plate == null || plate.isEmpty()) ? "your vehicle" : plate;

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("Incoming call")
                .setContentText("Someone is calling about " + who)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setOngoing(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setFullScreenIntent(callUiPI, true)
                .setContentIntent(callUiPI)
                .addAction(R.mipmap.ic_launcher, "Answer", answerPI)
                .addAction(R.mipmap.ic_launcher, "Decline", declinePI);

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify(CALL_NOTIF_ID, b.build());

        // Also try to open the full-screen call UI directly (works when the screen
        // is on and "Display over other apps" is allowed; the full-screen intent
        // covers the locked / screen-off case).
        try { startActivity(callUi); } catch (Exception e) { /* fall back to full-screen intent */ }

        // Auto-dismiss + stop ring after the call ring window (45s), matching the
        // backend's CALL_RING_TIMEOUT_SEC.
        final Context appCtx = getApplicationContext();
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
            @Override
            public void run() {
                // Ring window over: stop ringing AND close the full-screen call UI
                // (not just the notification), so nothing lingers on the lock screen.
                cancelCall(appCtx);
            }
        }, 45000);
    }

    // Stop the ringtone, clear the incoming-call notification, and close the
    // native full-screen call screen if it is open — from anywhere. Called when
    // the in-app (web) call UI takes over, when the user acts on the call, or
    // when a "call_cancel" push says another family member already answered.
    public static void cancelCall(Context ctx) {
        RingPlayer.stop();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(CALL_NOTIF_ID);
        final IncomingCallActivity showing = IncomingCallActivity.current;
        if (showing != null) {
            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override public void run() {
                    try { showing.finish(); } catch (Exception ignored) {}
                }
            });
        }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID, "Incoming calls", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Nek Sathi incoming voice calls");
                ch.enableVibration(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                ch.setSound(null, null); // ring is handled by RingPlayer's looping player
                ch.setBypassDnd(true);
                nm.createNotificationChannel(ch);
            }
        }
    }
}
