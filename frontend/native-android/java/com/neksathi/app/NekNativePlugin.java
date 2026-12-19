package com.neksathi.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CameraMetadata;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.telephony.SmsManager;

import androidx.activity.result.ActivityResult;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.fragment.app.FragmentActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

// Bridge between the web app and the native pieces: the "Call setup" screen,
// call-state hints, the auth hand-off for native HTTP calls, and the anti-theft
// (Device Admin + intruder capture) configuration.
@CapacitorPlugin(name = "NekNative")
public class NekNativePlugin extends Plugin {

    // ------------------------------------------------------------------ calls --

    @PluginMethod
    public void openCallSetup(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), CallSetupActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            call.reject("could not open call setup");
            return;
        }
        call.resolve();
    }

    // Which of the setup permissions are on. The web app opens the setup screen at
    // app start whenever one of them is off ("Allow Nek Sathi to protect you").
    @PluginMethod
    public void setupStatus(PluginCall call) {
        JSObject r = new JSObject();
        boolean all = true;
        try {
            for (String k : CallSetupActivity.keys()) {
                boolean ok = CallSetupActivity.isOk(getContext(), k);
                r.put(k, ok);
                if (!ok) all = false;
            }
            long shown = getContext().getSharedPreferences(CallSetupActivity.PREFS, Context.MODE_PRIVATE).getLong("shown_at", 0L);
            r.put("shownAt", shown);
        } catch (Exception e) { /* report what we have */ }
        r.put("allOk", all);
        call.resolve(r);
    }

    // Called by the web app when a call ends — if we answered over the lock
    // screen, go back to the lock screen instead of lingering on the app.
    @PluginMethod
    public void callEnded(PluginCall call) {
        try {
            final Activity a = getActivity();
            if (a instanceof MainActivity) {
                a.runOnUiThread(new Runnable() {
                    @Override public void run() { ((MainActivity) a).onCallEnded(); }
                });
            }
        } catch (Exception e) { /* ignore */ }
        call.resolve();
    }

    // Called by the web app the moment the WebRTC call is connected — remove the
    // native "Connecting…" screen that was masking the web-view boot.
    @PluginMethod
    public void callConnected(PluginCall call) {
        try {
            final Activity a = getActivity();
            if (a instanceof MainActivity) {
                a.runOnUiThread(new Runnable() {
                    @Override public void run() { ((MainActivity) a).hideConnectingOverlay(); }
                });
            }
        } catch (Exception e) { /* ignore */ }
        call.resolve();
    }

    // Web pushes its API base + bearer token so native code (lock-screen Decline,
    // intruder report) can call the backend directly.
    @PluginMethod
    public void setCallAuth(PluginCall call) {
        try {
            CallApi.saveAuth(getContext(), call.getString("api", ""), call.getString("token", ""));
        } catch (Exception e) { /* ignore */ }
        call.resolve();
    }

    // ------------------------------------------------------------- anti-theft --

    private ComponentName adminComponent() {
        return new ComponentName(getContext(), TheftAdminReceiver.class);
    }

    // {device_id, threshold, enabled}: which backend device record is this phone
    // and after how many wrong unlocks to capture.
    @PluginMethod
    public void setTheftConfig(PluginCall call) {
        try {
            SharedPreferences sp = TheftAdminReceiver.prefs(getContext());
            SharedPreferences.Editor ed = sp.edit();
            if (call.getData().has("device_id")) ed.putString("device_id", call.getString("device_id", ""));
            if (call.getData().has("threshold")) ed.putInt("threshold", Math.max(1, Math.min(10, call.getInt("threshold", 2))));
            if (call.getData().has("enabled")) ed.putBoolean("enabled", call.getBoolean("enabled", true));
            ed.apply();
        } catch (Exception e) { /* ignore */ }
        getTheftStatus(call);
    }

    // Everything the settings screen needs to show what is still missing.
    @PluginMethod
    public void getTheftStatus(PluginCall call) {
        Context ctx = getContext();
        JSObject o = new JSObject();
        try {
            SharedPreferences sp = TheftAdminReceiver.prefs(ctx);
            DevicePolicyManager dpm = (DevicePolicyManager) ctx.getSystemService(Context.DEVICE_POLICY_SERVICE);
            boolean admin = dpm != null && dpm.isAdminActive(adminComponent());
            boolean camera = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
            boolean location = IntruderCaptureService.hasLocationPermission(ctx);
            boolean overlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(ctx);
            SharedPreferences auth = ctx.getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
            boolean hasAuth = !auth.getString("token", "").isEmpty() && !auth.getString("api", "").isEmpty();
            o.put("supported", true);
            o.put("admin_active", admin);
            o.put("camera", camera);
            o.put("location", location);
            o.put("overlay", overlay);
            o.put("auth", hasAuth);
            o.put("enabled", sp.getBoolean("enabled", false));
            o.put("device_id", sp.getString("device_id", ""));
            o.put("threshold", sp.getInt("threshold", 2));
            o.put("failed", sp.getInt("failed", 0));
            o.put("last_report", sp.getLong("last_report", 0));
            o.put("pending", !sp.getString("pending", "").isEmpty());
            o.put("sdk", Build.VERSION.SDK_INT);
            // Re-send a capture that could not be uploaded (phone was offline).
            IntruderCaptureService.flushPending(ctx);
        } catch (Exception e) {
            o.put("supported", false);
            o.put("error", String.valueOf(e));
        }
        call.resolve(o);
    }

    // Runtime permissions the capture needs (camera + location).
    @PluginMethod
    public void requestTheftPermissions(PluginCall call) {
        try {
            Activity a = getActivity();
            if (a != null) {
                ActivityCompat.requestPermissions(a, new String[]{
                        Manifest.permission.CAMERA,
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION}, 7731);
            }
        } catch (Exception e) { /* ignore */ }
        call.resolve();
    }

    // Send an SOS SMS straight from THIS phone's SIM, so the family see it from
    // the user's own number (no gateway, no DLT template). Needs the SEND_SMS
    // runtime permission + SIM balance + signal. Returns {permission, sent, failed}
    // so the web layer can fall back to the server/gateway path when it can't send.
    @PluginMethod
    public void sendSms(PluginCall call) {
        JSObject res = new JSObject();
        int sent = 0, failed = 0;
        try {
            String text = call.getString("text", "");
            JSArray arr = call.getArray("numbers");
            java.util.List<String> numbers = new java.util.ArrayList<>();
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String n = arr.optString(i, "");
                    if (n != null && !n.trim().isEmpty()) numbers.add(n.trim());
                }
            }
            if (text == null || text.isEmpty() || numbers.isEmpty()) {
                res.put("permission", true); res.put("sent", 0); res.put("failed", 0);
                call.resolve(res);
                return;
            }
            // Must have SEND_SMS. If not granted, ask for it and tell the caller we
            // couldn't send this time (it will use the server/gateway fallback).
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.SEND_SMS)
                    != PackageManager.PERMISSION_GRANTED) {
                Activity a = getActivity();
                if (a != null) {
                    ActivityCompat.requestPermissions(a, new String[]{Manifest.permission.SEND_SMS}, 7742);
                }
                res.put("permission", false); res.put("sent", 0); res.put("failed", numbers.size());
                call.resolve(res);
                return;
            }
            SmsManager sms;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                sms = getContext().getSystemService(SmsManager.class);
            } else {
                sms = SmsManager.getDefault();
            }
            for (String n : numbers) {
                try {
                    java.util.ArrayList<String> parts = sms.divideMessage(text);
                    sms.sendMultipartTextMessage(n, null, parts, null, null);
                    sent++;
                } catch (Exception e) {
                    failed++;
                }
            }
            res.put("permission", true); res.put("sent", sent); res.put("failed", failed);
            call.resolve(res);
        } catch (Exception e) {
            res.put("error", String.valueOf(e.getMessage()));
            res.put("sent", sent); res.put("failed", failed);
            call.resolve(res);
        }
    }

    // Does this phone already have the SEND_SMS permission?
    @PluginMethod
    public void hasSmsPermission(PluginCall call) {
        JSObject r = new JSObject();
        boolean ok = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.SEND_SMS)
                == PackageManager.PERMISSION_GRANTED;
        r.put("granted", ok);
        call.resolve(r);
    }

    // Opens Android's "Activate device admin" screen for Nek Sathi.
    @PluginMethod
    public void openDeviceAdmin(PluginCall call) {
        try {
            Intent i = new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN);
            i.putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent());
            i.putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "Needed so Nek Sathi can notice wrong unlock attempts, photograph the intruder and alert your family.");
            Activity a = getActivity();
            if (a != null) a.startActivity(i); else { i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); }
        } catch (Exception e) {
            call.reject("could not open device admin settings");
            return;
        }
        call.resolve();
    }

    // Turns device admin off again (user disables protection in the app).
    @PluginMethod
    public void removeDeviceAdmin(PluginCall call) {
        try {
            DevicePolicyManager dpm = (DevicePolicyManager) getContext().getSystemService(Context.DEVICE_POLICY_SERVICE);
            if (dpm != null && dpm.isAdminActive(adminComponent())) dpm.removeActiveAdmin(adminComponent());
            TheftAdminReceiver.prefs(getContext()).edit().putBoolean("enabled", false).apply();
        } catch (Exception e) { /* ignore */ }
        getTheftStatus(call);
    }

    // Opens the device's Location settings so the user can turn GPS back on
    // (used when the app finds location is off while sharing status / SOS).
    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            try {
                Intent i2 = new Intent(Settings.ACTION_SETTINGS);
                i2.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i2);
            } catch (Exception e2) {
                call.reject("could not open location settings");
                return;
            }
        }
        call.resolve();
    }

    // "Display over other apps" — lets Android start our capture service / call
    // screen from the background (needed on Android 10+).
    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            call.reject("could not open overlay settings");
            return;
        }
        call.resolve();
    }

    // -------------------------------------------------------------- torch --

    // Turn the rear flashlight (torch) on or off. Uses CameraManager.setTorchMode
    // (API 23+), which needs no CAMERA permission. Prefers a flash-capable rear
    // camera, falling back to the first flash-capable camera.
    @PluginMethod
    public void setTorch(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        try {
            CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) { call.reject("camera service unavailable"); return; }
            String camId = null, anyFlashId = null;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics ch = cm.getCameraCharacteristics(id);
                Boolean hasFlash = ch.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                if (!Boolean.TRUE.equals(hasFlash)) continue;
                if (anyFlashId == null) anyFlashId = id;
                Integer facing = ch.get(CameraCharacteristics.LENS_FACING);
                if (facing == null || facing == CameraMetadata.LENS_FACING_BACK) { camId = id; break; }
            }
            if (camId == null) camId = anyFlashId;
            if (camId == null) { call.reject("no flashlight on this device"); return; }
            cm.setTorchMode(camId, on);
            JSObject ret = new JSObject();
            ret.put("on", on);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("torch failed: " + e.getMessage());
        }
    }

    // ------------------------------------------------ background location --

    // Start / stop the opt-in background location-sharing foreground service.
    @PluginMethod
    public void startLocationService(PluginCall call) {
        try {
            LocationService.setEnabled(getContext(), true);
            JSObject ret = new JSObject();
            ret.put("running", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("could not start location sharing: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopLocationService(PluginCall call) {
        try {
            LocationService.setEnabled(getContext(), false);
            JSObject ret = new JSObject();
            ret.put("running", false);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("could not stop location sharing: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getLocationServiceStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", LocationService.isEnabled(getContext()));
        call.resolve(ret);
    }

    // Set / clear the vehicle whose live track the background location service
    // also feeds while a drive is active (empty vehicleId clears it). Only has
    // an effect while background location sharing is already running.
    @PluginMethod
    public void setDriveVehicle(PluginCall call) {
        try {
            String vid = call.getString("vehicleId", "");
            LocationService.setDriveVehicle(getContext(), vid);
            call.resolve();
        } catch (Exception e) {
            call.reject("could not set drive vehicle: " + e.getMessage());
        }
    }

    // ---------------------------------------------------------- volume SOS --

    // Turn the opt-in "volume-up x3 = SOS" protection on or off for this phone.
    @PluginMethod
    public void setVolumeSos(PluginCall call) {
        try {
            boolean on = call.getBoolean("enabled", Boolean.TRUE);
            VolumeSosService.setEnabled(getContext(), on);
            // Turning it ON needs CAMERA (silent auto front-camera photo) + location
            // so the capture has them when the volume keys are pressed later. Ask now,
            // while an Activity is in the foreground — otherwise the auto photo is
            // silently skipped because nothing ever prompts for the camera.
            if (on) {
                Activity a = getActivity();
                if (a != null) {
                    java.util.List<String> ask = new java.util.ArrayList<>();
                    if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
                        ask.add(Manifest.permission.CAMERA);
                    if (!IntruderCaptureService.hasLocationPermission(getContext())) {
                        ask.add(Manifest.permission.ACCESS_FINE_LOCATION);
                        ask.add(Manifest.permission.ACCESS_COARSE_LOCATION);
                    }
                    if (!ask.isEmpty())
                        ActivityCompat.requestPermissions(a, ask.toArray(new String[0]), 7732);
                }
            }
        } catch (Exception e) { /* ignore */ }
        getVolumeSosStatus(call);
    }

    @PluginMethod
    public void getVolumeSosStatus(PluginCall call) {
        JSObject o = new JSObject();
        try {
            Context ctx = getContext();
            boolean enabled = VolumeSosService.isEnabled(ctx);
            SharedPreferences auth = ctx.getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
            boolean hasAuth = !auth.getString("token", "").isEmpty() && !auth.getString("api", "").isEmpty();
            boolean location = IntruderCaptureService.hasLocationPermission(ctx);
            boolean camera = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
            boolean pending = ctx.getSharedPreferences(VolumeSosService.PREFS, Context.MODE_PRIVATE).getBoolean("pending", false);
            if (enabled) SosHelper.flushPending(ctx);
            o.put("supported", true);
            o.put("enabled", enabled);
            o.put("running", enabled);
            o.put("auth", hasAuth);
            o.put("location", location);
            o.put("camera", camera);
            o.put("pending", pending);
        } catch (Exception e) {
            o.put("supported", false);
            o.put("error", String.valueOf(e));
        }
        call.resolve(o);
    }

    // Fire the SOS pipeline once (vibration + location + POST /me/sos) so the
    // user can confirm their family receives it, without pressing the keys.
    @PluginMethod
    public void testVolumeSos(PluginCall call) {
        try { SosHelper.fire(getContext()); } catch (Exception e) { /* ignore */ }
        call.resolve();
    }

    // Silent front-camera capture for an SOS raised from inside the app. The
    // native service captures + uploads the photo to the given SOS event, and
    // only when the phone is unlocked (it skips itself on a locked screen).
    @PluginMethod
    public void captureSosPhoto(PluginCall call) {
        String eventId = call.getString("eventId", null);
        if (eventId == null || eventId.isEmpty()) { call.reject("eventId required"); return; }
        try { IntruderCaptureService.startForSos(getContext(), eventId); } catch (Exception e) { /* SOS already sent */ }
        call.resolve();
    }

    // ------------------------------------------ SOS lock-screen display help --

    // What's still missing for the full-screen SOS alert to pop over the lock
    // screen (vs. only a notification + siren): the Android-14 full-screen-intent
    // permission and a battery-optimization exemption. The web shows a helper card.
    @PluginMethod
    public void getSosDisplayStatus(PluginCall call) {
        JSObject o = new JSObject();
        try {
            Context ctx = getContext();
            boolean fsi = true;   // pre-Android-14 it is granted by default
            if (Build.VERSION.SDK_INT >= 34) {
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                fsi = nm != null && nm.canUseFullScreenIntent();
            }
            boolean battOk = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                battOk = pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
            }
            // Android 13+: if notifications are blocked the SOS alert can't show at
            // all (no heads-up, no full-screen). Surface it so the helper card can
            // prompt the user to turn notifications on.
            boolean notifOk = true;
            try {
                NotificationManager nm2 = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                notifOk = nm2 == null || nm2.areNotificationsEnabled();
            } catch (Exception ignored) {}
            o.put("supported", true);
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("manufacturer", Build.MANUFACTURER);
            o.put("full_screen_intent", fsi);
            o.put("battery_unrestricted", battOk);
            o.put("notifications_enabled", notifOk);
        } catch (Exception e) {
            o.put("supported", false);
            o.put("error", String.valueOf(e));
        }
        call.resolve(o);
    }

    // Android 14+: the "Full-screen notifications" permission screen for this app;
    // older: the app's notification settings.
    @PluginMethod
    public void openFullScreenIntentSettings(PluginCall call) {
        try {
            Intent i;
            if (Build.VERSION.SDK_INT >= 34) {
                i = new Intent("android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT",
                        Uri.parse("package:" + getContext().getPackageName()));
            } else {
                i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            openAppInfoSettings(call);
            return;
        }
        call.resolve();
    }

    // The app's system details page — where the OEM "show on lock screen",
    // "display pop-up in background" and autostart toggles live (names vary).
    @PluginMethod
    public void openAppInfoSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            call.reject("could not open app settings");
            return;
        }
        call.resolve();
    }

    // Ask Android to exempt Nek Sathi from battery optimization (so the lock-screen
    // alert / background work isn't killed).
    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            try {
                Intent i2 = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                i2.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i2);
            } catch (Exception e2) {
                call.reject("could not open battery settings");
                return;
            }
        }
        call.resolve();
    }

    // ----------------------------------------------- incoming-call ringtone (pt 12) --

    private SharedPreferences ringPrefs() {
        return getContext().getApplicationContext().getSharedPreferences(CallApi.PREFS, Context.MODE_PRIVATE);
    }

    // Current ringtone choice: {mode: default|siren|custom, uri, title}.
    @PluginMethod
    public void getRingtone(PluginCall call) {
        SharedPreferences sp = ringPrefs();
        JSObject o = new JSObject();
        String mode = sp.getString("ringtone_mode", "default");
        String uri = sp.getString("ringtone_uri", "");
        o.put("mode", mode);
        o.put("uri", uri);
        String own = sp.getString("ringtone_title", "");
        if ("custom".equals(mode) && own != null && !own.isEmpty()) {
            o.put("title", own);                       // a file picked from the phone: its own name
        } else if ("custom".equals(mode) && !uri.isEmpty()) {
            try { o.put("title", RingtoneManager.getRingtone(getContext(), Uri.parse(uri)).getTitle(getContext())); } catch (Exception ignored) {}
        }
        call.resolve(o);
    }

    // Set the ringtone mode: "default" (system ringtone), "siren" (Nek Sathi
    // siren) or "custom" (uri supplied, usually via pickCustomRingtone).
    @PluginMethod
    public void setRingtone(PluginCall call) {
        String mode = call.getString("mode", "default");
        if (!"default".equals(mode) && !"siren".equals(mode) && !"custom".equals(mode)) mode = "default";
        SharedPreferences.Editor ed = ringPrefs().edit().putString("ringtone_mode", mode);
        if (call.getData().has("uri")) ed.putString("ringtone_uri", call.getString("uri", ""));
        ed.apply();
        JSObject o = new JSObject();
        o.put("mode", mode);
        call.resolve(o);
    }

    // Open the system ringtone picker; the chosen tone becomes the custom ringtone.
    // Resolves {mode:"custom", uri, title} or {cancelled:true}.
    @PluginMethod
    public void pickCustomRingtone(PluginCall call) {
        try {
            Intent intent = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER);
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE,
                    RingtoneManager.TYPE_RINGTONE | RingtoneManager.TYPE_NOTIFICATION | RingtoneManager.TYPE_ALARM);
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Choose a Nek Sathi ringtone");
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true);
            intent.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false);
            String cur = ringPrefs().getString("ringtone_uri", "");
            if (!cur.isEmpty()) {
                try { intent.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, Uri.parse(cur)); } catch (Exception ignored) {}
            }
            startActivityForResult(call, intent, "ringtoneResult");
        } catch (Exception e) {
            call.reject("could not open ringtone picker");
        }
    }

    @ActivityCallback
    private void ringtoneResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject o = new JSObject();
        try {
            Intent data = result.getData();
            Uri uri = data != null ? data.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI) : null;
            if (uri != null) {
                ringPrefs().edit().putString("ringtone_mode", "custom").putString("ringtone_uri", uri.toString()).remove("ringtone_title").apply();
                o.put("mode", "custom");
                o.put("uri", uri.toString());
                try { o.put("title", RingtoneManager.getRingtone(getContext(), uri).getTitle(getContext())); } catch (Exception ignored) {}
            } else {
                o.put("mode", ringPrefs().getString("ringtone_mode", "default"));
                o.put("cancelled", true);
            }
        } catch (Exception e) {
            o.put("error", String.valueOf(e));
        }
        call.resolve(o);
    }

    // ------------------------------------------- own alert sound (from a file) --
    // Pick any audio file on the phone. It is saved where the notification system
    // can play it (long MP3 / WAV cut to 30 s) and a channel is made that rings
    // with it. Resolves {channel, uri, title, cut} or {cancelled:true} or
    // {error:"too_big"|"failed"}. With forCall:true it becomes the incoming-call
    // ringtone instead (no channel).
    @PluginMethod
    public void pickAlertSound(PluginCall call) {
        try {
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.setType("audio/*");
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            startActivityForResult(call, intent, "alertSoundResult");
        } catch (Exception e) {
            call.reject("could not open the file picker");
        }
    }

    @ActivityCallback
    private void alertSoundResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        final Uri src = (result.getResultCode() == Activity.RESULT_OK && data != null) ? data.getData() : null;
        if (src == null) {
            JSObject o = new JSObject();
            o.put("cancelled", true);
            call.resolve(o);
            return;
        }
        final boolean forCall = Boolean.TRUE.equals(call.getBoolean("forCall", false));
        final Context ctx = getContext().getApplicationContext();
        new Thread(() -> {
            JSObject o = new JSObject();
            try {
                AlertSounds.Saved s = AlertSounds.save(ctx, src);
                if (forCall) {
                    ringPrefs().edit().putString("ringtone_mode", "custom").putString("ringtone_uri", s.uri.toString())
                            .putString("ringtone_title", s.title).apply();
                    o.put("mode", "custom");
                } else {
                    AlertSounds.makeChannel(ctx, s.channel, s.uri, s.title);
                    o.put("channel", s.channel);
                }
                o.put("uri", s.uri.toString());
                o.put("title", s.title);
                o.put("cut", s.cut);
            } catch (AlertSounds.TooBig e) {
                o.put("error", "too_big");
            } catch (Exception e) {
                o.put("error", "failed");
                o.put("detail", String.valueOf(e));
            }
            call.resolve(o);
        }, "nek-alert-sound").start();
    }

    // Play a sound once: {raw:"siren"} (bundled), {channel:"nek_cus_…"} (own
    // sound of a channel) or {uri}. alert:true plays it as a notification (used
    // when an alert arrives while the app is open), else as a preview.
    @PluginMethod
    public void previewSound(PluginCall call) {
        Context c = getContext();
        Uri u = null;
        String raw = call.getString("raw", "");
        String ch = call.getString("channel", "");
        String uri = call.getString("uri", "");
        try {
            if (raw != null && !raw.isEmpty()) {
                int id = c.getResources().getIdentifier(raw, "raw", c.getPackageName());
                if (id != 0) u = Uri.parse("android.resource://" + c.getPackageName() + "/" + id);
            } else if (ch != null && !ch.isEmpty()) {
                u = AlertSounds.channelSound(c, ch);
            } else if (uri != null && !uri.isEmpty()) {
                u = Uri.parse(uri);
            }
        } catch (Exception ignored) { }
        JSObject o = new JSObject();
        if (u == null) {
            o.put("played", false);
            call.resolve(o);
            return;
        }
        boolean alert = Boolean.TRUE.equals(call.getBoolean("alert", false));
        Integer max = call.getInt("maxMs", alert ? 30000 : 15000);
        AlertSounds.play(c, u, alert, max != null ? max : 15000);
        o.put("played", true);
        call.resolve(o);
    }

    // Ring for an incoming call while the app is open, with the same ringtone
    // as the lock-screen call (phone's ringtone, siren or own sound).
    @PluginMethod
    public void startCallRing(PluginCall call) {
        try { RingPlayer.start(getContext()); } catch (Exception ignored) { }
        call.resolve();
    }

    @PluginMethod
    public void stopCallRing(PluginCall call) {
        try { RingPlayer.stop(); } catch (Exception ignored) { }
        call.resolve();
    }

    @PluginMethod
    public void stopSound(PluginCall call) {
        AlertSounds.stop();
        call.resolve();
    }

    // Is this channel (own sound) on this phone? {exists}
    @PluginMethod
    public void hasSoundChannel(PluginCall call) {
        JSObject o = new JSObject();
        o.put("exists", AlertSounds.channelSound(getContext(), call.getString("channel", "")) != null);
        call.resolve(o);
    }

    // Runs the whole capture pipeline once (photo + location + upload) so the
    // user can verify it from the app without locking the phone.
    @PluginMethod
    public void testIntruderCapture(PluginCall call) {
        try {
            int n = Math.max(1, TheftAdminReceiver.prefs(getContext()).getInt("threshold", 2));
            IntruderCaptureService.start(getContext(), n);
        } catch (Exception e) {
            call.reject("could not start capture");
            return;
        }
        call.resolve();
    }

    // ---- Files and sharing ------------------------------------------------
    // A download link does nothing inside the app's web view, and the web
    // share sheet is not there either. These do it the Android way.

    // Save a file the app made: {data (base64 or data: URL), name, mime,
    // open?, toast?} -> {uri, name, folder}. Saved in Downloads/Nek Sathi.
    @PluginMethod
    public void saveFile(PluginCall call) {
        final String data = call.getString("data", "");
        final String mime = call.getString("mime", "application/octet-stream");
        final String name = FileSaver.cleanName(call.getString("name", ""), "neksathi-file");
        final boolean open = Boolean.TRUE.equals(call.getBoolean("open", false));
        final String toast = call.getString("toast", "");
        if (data == null || data.isEmpty()) {
            call.reject("nothing to save");
            return;
        }
        new Thread(() -> {
            try {
                Uri uri = FileSaver.saveToDownloads(getContext(), FileSaver.decode(data), name, mime);
                Activity a = getActivity();
                if (a != null) {
                    a.runOnUiThread(() -> {
                        if (toast != null && !toast.isEmpty()) {
                            android.widget.Toast.makeText(getContext(), toast, android.widget.Toast.LENGTH_LONG).show();
                        }
                        if (open) openUri(uri, mime);
                    });
                }
                JSObject r = new JSObject();
                r.put("uri", uri.toString());
                r.put("name", name);
                r.put("folder", FileSaver.folderLabel());
                call.resolve(r);
            } catch (Exception e) {
                call.reject("could not save the file");
            }
        }).start();
    }

    private void openUri(Uri uri, String mime) {
        try {
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Activity a = getActivity();
            if (a != null) a.startActivity(view);
            else {
                view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(view);
            }
        } catch (Exception ignored) {
            // no app on the phone opens this type: the toast already says where it is
        }
    }

    // The phone's share sheet with a text (a link, a message): {text, title?, subject?}
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty()) {
            call.reject("nothing to share");
            return;
        }
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, text);
        String subject = call.getString("subject", "");
        if (subject != null && !subject.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, subject);
        try {
            Activity a = getActivity();
            Intent chooser = Intent.createChooser(send, call.getString("title", "Share"));
            if (a != null) a.startActivity(chooser);
            else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("no app to share with");
        }
    }

    // The share sheet with a file: {data, name, mime, text?, title?}
    @PluginMethod
    public void shareFile(PluginCall call) {
        final String data = call.getString("data", "");
        final String mime = call.getString("mime", "application/octet-stream");
        final String name = FileSaver.cleanName(call.getString("name", ""), "neksathi-file");
        final String text = call.getString("text", "");
        final String title = call.getString("title", "Share");
        if (data == null || data.isEmpty()) {
            call.reject("nothing to share");
            return;
        }
        new Thread(() -> {
            try {
                Uri uri = FileSaver.cacheForShare(getContext(), FileSaver.decode(data), name);
                Activity a = getActivity();
                if (a == null) {
                    call.reject("app not ready");
                    return;
                }
                a.runOnUiThread(() -> {
                    try {
                        Intent send = new Intent(Intent.ACTION_SEND);
                        send.setType(mime);
                        send.putExtra(Intent.EXTRA_STREAM, uri);
                        if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
                        send.setClipData(android.content.ClipData.newRawUri(name, uri));
                        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        a.startActivity(Intent.createChooser(send, title));
                        call.resolve();
                    } catch (Exception e) {
                        call.reject("no app to share with");
                    }
                });
            } catch (Exception e) {
                call.reject("could not share the file");
            }
        }).start();
    }

    // ---- Torch (flash light) ------------------------------------------------
    // {mode: "on" | "off" | "sos"}. "sos" blinks the back flash so people nearby
    // can see where help is needed; it stops by itself after two minutes.
    private final android.os.Handler torchHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable torchBlink;
    private boolean torchLit = false;

    private String torchCameraId() throws Exception {
        android.hardware.camera2.CameraManager cm = (android.hardware.camera2.CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
        for (String id : cm.getCameraIdList()) {
            android.hardware.camera2.CameraCharacteristics c = cm.getCameraCharacteristics(id);
            Boolean flash = c.get(android.hardware.camera2.CameraCharacteristics.FLASH_INFO_AVAILABLE);
            Integer facing = c.get(android.hardware.camera2.CameraCharacteristics.LENS_FACING);
            if (Boolean.TRUE.equals(flash) && facing != null && facing == android.hardware.camera2.CameraCharacteristics.LENS_FACING_BACK) return id;
        }
        return null;
    }

    private void setTorch(boolean on) {
        if (android.os.Build.VERSION.SDK_INT < 23) return;
        try {
            String id = torchCameraId();
            if (id == null) return;
            android.hardware.camera2.CameraManager cm = (android.hardware.camera2.CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            cm.setTorchMode(id, on);
            torchLit = on;
        } catch (Exception ignored) {
            // the camera is in use (a photo is being taken): the next blink tries again
        }
    }

    private void stopTorch() {
        if (torchBlink != null) torchHandler.removeCallbacks(torchBlink);
        torchBlink = null;
        setTorch(false);
    }

    // ------------------------------------------------------------------
    // Play Install Referrer: what the Play Store link carried when this app
    // was installed. A new sticker's scan page sends "claim=<serial>", so the
    // app can open "Activate my QR" on that sticker at its first start.
    // Resolves { referrer: "" } when there is none or Play cannot be asked.
    // ------------------------------------------------------------------
    @PluginMethod
    public void installReferrer(final PluginCall call) {
        final boolean[] answered = { false };
        try {
            final com.android.installreferrer.api.InstallReferrerClient client =
                    com.android.installreferrer.api.InstallReferrerClient.newBuilder(getContext()).build();
            client.startConnection(new com.android.installreferrer.api.InstallReferrerStateListener() {
                @Override
                public void onInstallReferrerSetupFinished(int responseCode) {
                    String ref = "";
                    try {
                        if (responseCode == com.android.installreferrer.api.InstallReferrerClient.InstallReferrerResponse.OK) {
                            String got = client.getInstallReferrer().getInstallReferrer();
                            if (got != null) ref = got;
                        }
                    } catch (Throwable ignored) { }
                    try { client.endConnection(); } catch (Throwable ignored) { }
                    if (answered[0]) return;
                    answered[0] = true;
                    JSObject out = new JSObject();
                    out.put("referrer", ref);
                    call.resolve(out);
                }

                @Override
                public void onInstallReferrerServiceDisconnected() { }
            });
        } catch (Throwable t) {
            if (answered[0]) return;
            answered[0] = true;
            JSObject out = new JSObject();
            out.put("referrer", "");
            call.resolve(out);
        }
    }

    @PluginMethod
    public void torch(PluginCall call) {
        String mode = call.getString("mode", "off");
        if (android.os.Build.VERSION.SDK_INT < 23) {
            call.reject("flash light not available");
            return;
        }
        try {
            if (torchCameraId() == null) {
                call.reject("no flash light on this phone");
                return;
            }
        } catch (Exception e) {
            call.reject("flash light not available");
            return;
        }
        stopTorch();
        if ("on".equals(mode)) {
            setTorch(true);
        } else if ("sos".equals(mode)) {
            final long until = System.currentTimeMillis() + 120000L;
            torchBlink = new Runnable() {
                @Override public void run() {
                    if (System.currentTimeMillis() > until) { stopTorch(); return; }
                    setTorch(!torchLit);
                    torchHandler.postDelayed(this, 350);
                }
            };
            torchHandler.post(torchBlink);
        }
        JSObject r = new JSObject();
        r.put("mode", mode);
        call.resolve(r);
    }

    // ------------------------------------------------------- fingerprint / face lock --
    // The phone's own fingerprint or face unlock opens the app after the first sign-in.
    // Nothing about the fingerprint or the face reaches the app: Android only says yes or no.
    // Face unlock is offered by Android only on phones where it is safe enough (class 2 or 3);
    // on other phones the fingerprint is used. The phone's PIN or pattern is the fallback.

    private static final int BIO_KINDS = BiometricManager.Authenticators.BIOMETRIC_WEAK;

    @PluginMethod
    public void biometricStatus(PluginCall call) {
        JSObject r = new JSObject();
        String reason = "unavailable";
        boolean ok = false;
        try {
            int s = BiometricManager.from(getContext()).canAuthenticate(BIO_KINDS);
            if (s == BiometricManager.BIOMETRIC_SUCCESS) { ok = true; reason = "ok"; }
            else if (s == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) reason = "none_enrolled";
            else if (s == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) reason = "no_hardware";
        } catch (Throwable e) { /* unavailable */ }
        r.put("available", ok);
        r.put("reason", reason);
        call.resolve(r);
    }

    @PluginMethod
    public void biometricCheck(final PluginCall call) {
        final Activity a = getActivity();
        if (!(a instanceof FragmentActivity)) { call.reject("unavailable", "unavailable"); return; }
        final String title = call.getString("title", "Nek Sathi");
        final String subtitle = call.getString("subtitle", "");
        a.runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) a, ContextCompat.getMainExecutor(a),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                                JSObject r = new JSObject();
                                r.put("ok", true);
                                call.resolve(r);
                            }
                            @Override public void onAuthenticationError(int code, CharSequence text) {
                                String why = (code == BiometricPrompt.ERROR_LOCKOUT || code == BiometricPrompt.ERROR_LOCKOUT_PERMANENT) ? "lockout"
                                    : (code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                                       || code == BiometricPrompt.ERROR_CANCELED) ? "cancel" : "error";
                                call.reject(String.valueOf(text), why);
                            }
                            // onAuthenticationFailed (a finger that did not match): the system lets the person try again.
                        });
                    BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setAllowedAuthenticators(BIO_KINDS | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                    if (subtitle != null && subtitle.length() > 0) info.setSubtitle(subtitle);
                    prompt.authenticate(info.build());
                } catch (Throwable e) {
                    call.reject("unavailable", "unavailable");
                }
            }
        });
    }
}
