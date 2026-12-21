package com.neksathi.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.telephony.SmsManager;
import android.util.Log;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;

// Shared device-SMS sender. Takes a backend JSON response that carries
// "sms_targets" ([{phone}]) + "sms_text" and sends the SMS from THIS phone's own
// SIM, so the family see the alert from the user's own number — no gateway, no
// DLT. Used by both SOS (SosHelper) and theft (IntruderCaptureService). Needs the
// SEND_SMS permission + SIM balance + signal; silently skips otherwise, because
// the server has already sent push/email.
class SmsSend {
    private static final String TAG = "NekSms";

    static void fromResponse(Context ctx, String json) {
        if (ctx == null || json == null) return;
        try {
            if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.SEND_SMS)
                    != PackageManager.PERMISSION_GRANTED) {
                Log.w(TAG, "no SEND_SMS permission - skipping device SMS");
                return;
            }
            JSONObject o = new JSONObject(json);
            String text = o.optString("sms_text", "");
            JSONArray arr = o.optJSONArray("sms_targets");
            if (text.isEmpty() || arr == null || arr.length() == 0) return;

            SmsManager sms;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) sms = ctx.getSystemService(SmsManager.class);
            else sms = SmsManager.getDefault();

            HashSet<String> done = new HashSet<>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject t = arr.optJSONObject(i);
                String phone = t == null ? null : t.optString("phone", "");
                if (phone == null || phone.trim().isEmpty() || !done.add(phone.trim())) continue;
                try {
                    ArrayList<String> parts = sms.divideMessage(text);
                    sms.sendMultipartTextMessage(phone.trim(), null, parts, null, null);
                } catch (Exception e) { Log.w(TAG, "device SMS to " + phone + " failed: " + e); }
            }
            Log.i(TAG, "device SMS sent to " + done.size() + " contact(s)");
        } catch (Exception e) {
            Log.w(TAG, "device SMS parse/send failed: " + e);
        }
    }
}
