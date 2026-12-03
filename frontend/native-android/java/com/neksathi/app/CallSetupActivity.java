package com.neksathi.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

// "Allow Nek Sathi to protect you": every permission SOS, family alerts and
// lock-screen calls need, on one screen. Shown at the first app open and again
// at any app open while one of them is off (see NekNativePlugin.setupStatus).
// "Allow all" walks through them one after another: the system pop-ups first,
// then each settings page; coming back moves on to the next one.
public class CallSetupActivity extends Activity {

    static final String PREFS = "nek_setup";
    private static final int REQ_BASIC = 2001;
    private static final int REQ_BACKGROUND = 2002;

    private static final String[][] STEPS = {
            // key, title, why
            {"notif", "Notifications", "So alerts, SOS and calls can reach you."},
            {"location", "Location", "Sent with your SOS and shown to your family."},
            {"bg_location", "Location: allow all the time", "So your family sees where you are and your SOS has your location even when the app is closed."},
            {"cam_mic", "Camera and microphone", "For the SOS photo, scanning QR codes and calls."},
            {"fullscreen", "Full-screen alerts", "So an SOS or a call shows on the lock screen, like a phone call."},
            {"overlay", "Display over other apps", "So an alert can open while you use another app."},
            {"battery", "Battery: don't restrict", "So the phone doesn't stop Nek Sathi in the background."},
            {"autostart", "Auto-start", "Some phones (Xiaomi, Oppo, Vivo, Samsung…) need this so alerts arrive when the app is closed."},
    };

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, TextView> statusViews = new HashMap<>();
    private final Map<String, Button> buttons = new HashMap<>();
    private final Set<String> tried = new HashSet<>();
    private boolean autoRun = false;
    private boolean waitingReturn = false;

    // ------------------------------------------------------------- checks

    static List<String> keys() {
        List<String> out = new ArrayList<>();
        for (String[] s : STEPS) {
            String k = s[0];
            if (k.equals("bg_location") && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) continue;
            if (k.equals("fullscreen") && Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) continue;
            if ((k.equals("overlay") || k.equals("battery")) && Build.VERSION.SDK_INT < Build.VERSION_CODES.M) continue;
            out.add(k);
        }
        return out;
    }

    private static boolean granted(Context c, String perm) {
        return ContextCompat.checkSelfPermission(c, perm) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean isOk(Context c, String key) {
        try {
            switch (key) {
                case "notif":
                    return NotificationManagerCompat.from(c).areNotificationsEnabled();
                case "location":
                    return granted(c, Manifest.permission.ACCESS_FINE_LOCATION);
                case "bg_location":
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
                        return granted(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION);
                    return true;
                case "cam_mic":
                    return granted(c, Manifest.permission.CAMERA) && granted(c, Manifest.permission.RECORD_AUDIO);
                case "fullscreen":
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
                        return nm != null && nm.canUseFullScreenIntent();
                    }
                    return true;
                case "overlay":
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) return Settings.canDrawOverlays(c);
                    return true;
                case "battery":
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
                        return pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName());
                    }
                    return true;
                case "autostart":
                    // Android can't tell whether the phone maker's auto-start switch is on:
                    // it counts as done once the person has opened that page.
                    return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("autostart_opened", false);
                default:
                    return true;
            }
        } catch (Exception e) {
            return true;
        }
    }

    static boolean allOk(Context c) {
        for (String k : keys()) if (!isOk(c, k)) return false;
        return true;
    }

    // ------------------------------------------------------------- screen

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_call_setup);
        SystemBars.keepClear(this);      // not under the status bar or the navigation bar
        LinearLayout list = (LinearLayout) findViewById(R.id.setup_rows);
        int n = 1;
        for (String[] s : STEPS) {
            final String key = s[0];
            if (!keys().contains(key)) continue;
            list.addView(buildRow(n++ + ". " + s[1], s[2], key));
        }
        findViewById(R.id.btn_allow_all).setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { autoRun = true; tried.clear(); next(); }
        });
        findViewById(R.id.btn_done).setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { finish(); }
        });
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putLong("shown_at", System.currentTimeMillis()).apply();
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private View buildRow(String title, String why, final String key) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundColor(0xFF15151F);
        card.setPadding(dp(16), dp(14), dp(16), dp(14));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(10);
        card.setLayoutParams(lp);

        TextView t = new TextView(this);
        t.setText(title);
        t.setTextColor(0xFFFFFFFF);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(t);

        TextView w = new TextView(this);
        w.setText(why);
        w.setTextColor(0xFFB6B6C6);
        w.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        w.setPadding(0, dp(2), 0, 0);
        card.addView(w);

        TextView st = new TextView(this);
        st.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        st.setTypeface(Typeface.DEFAULT_BOLD);
        st.setPadding(0, dp(6), 0, 0);
        card.addView(st);
        statusViews.put(key, st);

        Button b = new Button(this);
        b.setAllCaps(false);
        b.setTextColor(0xFFFFFFFF);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(48));
        bp.topMargin = dp(8);
        b.setLayoutParams(bp);
        b.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { autoRun = false; act(key); }
        });
        card.addView(b);
        buttons.put(key, b);
        return card;
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
        if (autoRun && waitingReturn) {
            waitingReturn = false;
            handler.postDelayed(new Runnable() { @Override public void run() { next(); } }, 400);
        }
    }

    private void refresh() {
        int done = 0;
        List<String> ks = keys();
        for (String k : ks) {
            boolean ok = isOk(this, k);
            if (ok) done++;
            TextView st = statusViews.get(k);
            Button b = buttons.get(k);
            if (st != null) {
                st.setText(ok ? "✓ On" : "Off");
                st.setTextColor(ok ? 0xFF22C55E : 0xFFFF5A74);
            }
            if (b != null) {
                b.setText(ok ? "Done" : (k.equals("autostart") ? "Open settings" : "Allow"));
                b.setEnabled(!ok);
                b.setBackgroundTintList(ColorStateList.valueOf(ok ? 0xFF2A2A38 : 0xFFE92546));
            }
        }
        boolean all = done == ks.size();
        TextView p = (TextView) findViewById(R.id.setup_progress);
        if (p != null) p.setText(all ? "All set. You are protected." : done + " of " + ks.size() + " on");
        Button allBtn = (Button) findViewById(R.id.btn_allow_all);
        if (allBtn != null) allBtn.setVisibility(all ? View.GONE : View.VISIBLE);
        Button doneBtn = (Button) findViewById(R.id.btn_done);
        if (doneBtn != null) {
            doneBtn.setText(all ? "Done" : "Later");
            doneBtn.setBackgroundTintList(ColorStateList.valueOf(all ? 0xFF16A34A : 0xFF2A2A38));
        }
    }

    // "Allow all": the next step that is still off and not yet tried in this run.
    private void next() {
        if (!autoRun) return;
        for (String k : keys()) {
            if (isOk(this, k) || tried.contains(k)) continue;
            if (k.equals("bg_location") && !isOk(this, "location")) { tried.add(k); continue; }
            if (isRuntime(k)) {
                // Ask every missing system permission in one go (one pop-up after another).
                for (String r : new String[]{"notif", "location", "cam_mic"}) tried.add(r);
                requestRuntime();
                return;
            }
            tried.add(k);
            act(k);
            return;
        }
        autoRun = false;
        refresh();
    }

    private static boolean isRuntime(String k) {
        return k.equals("location") || k.equals("cam_mic")
                || (k.equals("notif") && Build.VERSION.SDK_INT >= 33);
    }

    private void requestRuntime() {
        List<String> ask = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33 && !granted(this, "android.permission.POST_NOTIFICATIONS"))
            ask.add("android.permission.POST_NOTIFICATIONS");
        if (!granted(this, Manifest.permission.ACCESS_FINE_LOCATION)) {
            ask.add(Manifest.permission.ACCESS_FINE_LOCATION);
            ask.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (!granted(this, Manifest.permission.CAMERA)) ask.add(Manifest.permission.CAMERA);
        if (!granted(this, Manifest.permission.RECORD_AUDIO)) ask.add(Manifest.permission.RECORD_AUDIO);
        if (ask.isEmpty()) { handler.post(new Runnable() { @Override public void run() { next(); } }); return; }
        markAsked(ask);
        ActivityCompat.requestPermissions(this, ask.toArray(new String[0]), REQ_BASIC);
    }

    private void markAsked(List<String> perms) {
        SharedPreferences.Editor e = getSharedPreferences(PREFS, MODE_PRIVATE).edit();
        for (String p : perms) e.putBoolean("asked_" + p, true);
        e.apply();
    }

    // A permission the person refused for good can only be switched on in the app's settings.
    private boolean blocked(String perm) {
        boolean asked = getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("asked_" + perm, false);
        return asked && !granted(this, perm) && !ActivityCompat.shouldShowRequestPermissionRationale(this, perm);
    }

    private void act(String key) {
        switch (key) {
            case "notif":
                if (Build.VERSION.SDK_INT >= 33 && !granted(this, "android.permission.POST_NOTIFICATIONS")
                        && !blocked("android.permission.POST_NOTIFICATIONS")) {
                    List<String> a = new ArrayList<>();
                    a.add("android.permission.POST_NOTIFICATIONS");
                    markAsked(a);
                    ActivityCompat.requestPermissions(this, a.toArray(new String[0]), REQ_BASIC);
                    return;
                }
                openSettings(notificationSettings());
                return;
            case "location":
                askOrOpen(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION});
                return;
            case "cam_mic":
                askOrOpen(new String[]{Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO});
                return;
            case "bg_location":
                if (!isOk(this, "location")) { act("location"); return; }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    List<String> a = new ArrayList<>();
                    a.add(Manifest.permission.ACCESS_BACKGROUND_LOCATION);
                    if (blocked(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) { openSettings(appDetails()); return; }
                    markAsked(a);
                    // Android 11+ opens the location settings page where the person picks
                    // "Allow all the time"; the answer comes back in onRequestPermissionsResult.
                    ActivityCompat.requestPermissions(this, a.toArray(new String[0]), REQ_BACKGROUND);
                }
                return;
            case "fullscreen":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    Intent i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                    i.setData(Uri.fromParts("package", getPackageName(), null));
                    openSettings(i);
                }
                return;
            case "overlay":
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                    openSettings(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                return;
            case "battery":
                openSettings(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                return;
            case "autostart":
                getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("autostart_opened", true).apply();
                openAutostart();
                return;
            default:
        }
    }

    private void askOrOpen(String[] perms) {
        boolean anyBlocked = false;
        List<String> ask = new ArrayList<>();
        for (String p : perms) {
            if (granted(this, p)) continue;
            if (blocked(p)) anyBlocked = true;
            ask.add(p);
        }
        if (ask.isEmpty()) { refresh(); return; }
        if (anyBlocked) { openSettings(appDetails()); return; }
        markAsked(ask);
        ActivityCompat.requestPermissions(this, ask.toArray(new String[0]), REQ_BASIC);
    }

    private Intent notificationSettings() {
        Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
        i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
        return i;
    }

    private Intent appDetails() {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
    }

    private void openSettings(Intent i) {
        try {
            waitingReturn = true;
            startActivity(i);
        } catch (Exception e) {
            try { startActivity(appDetails()); } catch (Exception ignored) { waitingReturn = false; }
        }
    }

    private void openAutostart() {
        String[][] comps = {
                {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
                {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
                {"com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"},
                {"com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
                {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
                {"com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"},
                {"com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"},
                {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
                {"com.letv.android.letvsafe", "com.letv.android.letvsafe.AutobootManageActivity"}
        };
        for (String[] c : comps) {
            try {
                Intent i = new Intent();
                i.setComponent(new ComponentName(c[0], c[1]));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                waitingReturn = true;
                startActivity(i);
                return;
            } catch (Exception e) { /* try the next phone maker */ }
        }
        openSettings(appDetails());
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        refresh();
        if (autoRun) {
            waitingReturn = false;
            handler.postDelayed(new Runnable() { @Override public void run() { next(); } }, 300);
        }
    }
}
