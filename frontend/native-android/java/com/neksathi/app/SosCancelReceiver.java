package com.neksathi.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// Fired by the "CANCEL" action on the 5-second SOS countdown notification — aborts
// the pending volume-button SOS so an accidental press doesn't alert the family.
public class SosCancelReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent != null && SosHelper.ACTION_CANCEL.equals(intent.getAction())) {
            SosHelper.cancelPending(ctx);
        }
    }
}
