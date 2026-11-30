package com.neksathi.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.SystemClock;

// Keeps volume-button SOS alive across OEM battery kills.
//
// Many Indian-market OEMs (Xiaomi/Redmi/POCO, Vivo, Oppo/Realme, some Samsung)
// "freeze" a backgrounded app after some hours of inactivity and kill its
// foreground service, and then block START_STICKY from restarting it. The result
// the user reported: volume-SOS switches itself off on its own after ~24h, even
// though nothing in the app turns it off.
//
// This watchdog fires roughly every 20 minutes via AlarmManager (which keeps
// working across Doze with setAndAllowWhileIdle) and re-arms VolumeSosService if
// it SHOULD be on but was killed. It reschedules itself on every fire, is started
// whenever volume-SOS is switched on, and is re-armed after reboot (BootReceiver).
public class VolumeSosWatchdog extends BroadcastReceiver {
    private static final String ACTION = "com.neksathi.app.VOLSOS_WATCHDOG";
    private static final long INTERVAL_MS = 20 * 60 * 1000; // ~20 min

    @Override
    public void onReceive(Context ctx, Intent intent) {
        try {
            // Idempotent: if volume-SOS is meant to be on, (re)start the service.
            if (VolumeSosService.isEnabled(ctx)) {
                VolumeSosService.setEnabled(ctx, true);
            }
        } catch (Exception ignored) {}
        schedule(ctx); // keep the heartbeat going no matter what
    }

    private static PendingIntent pending(Context ctx) {
        Intent i = new Intent(ctx.getApplicationContext(), VolumeSosWatchdog.class);
        i.setAction(ACTION);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx.getApplicationContext(), 0, i, flags);
    }

    public static void schedule(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            long at = SystemClock.elapsedRealtime() + INTERVAL_MS;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending(ctx));
            } else {
                am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending(ctx));
            }
        } catch (Exception ignored) {}
    }

    public static void cancel(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) am.cancel(pending(ctx));
        } catch (Exception ignored) {}
    }
}
