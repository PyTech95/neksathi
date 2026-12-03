package com.neksathi.app;

import android.app.Activity;
import android.view.View;
import android.view.ViewGroup;

import androidx.core.graphics.Insets;
import androidx.core.view.OnApplyWindowInsetsListener;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

// Keeps a native screen clear of the phone's own bars.
//
// From Android 15 a screen is drawn edge to edge: under the status bar at the
// top and under the navigation bar (the three buttons, or the gesture line) at
// the bottom. Without this the last button of a screen sits under that bar and
// cannot be read or pressed. Here the screen's own layout gets that much extra
// padding, so its background still fills the whole screen and its content does not.
//
// On older Android the system already keeps the screen between the bars and
// reports nothing to add, so this changes nothing there.
final class SystemBars {

    private SystemBars() { }

    // Call right after setContentView().
    static void keepClear(Activity activity) {
        if (activity == null) return;
        View content = activity.findViewById(android.R.id.content);
        if (!(content instanceof ViewGroup)) return;
        ViewGroup holder = (ViewGroup) content;
        if (holder.getChildCount() == 0) return;
        final View root = holder.getChildAt(0);
        final int left = root.getPaddingLeft();
        final int top = root.getPaddingTop();
        final int right = root.getPaddingRight();
        final int bottom = root.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(root, new OnApplyWindowInsetsListener() {
            @Override
            public WindowInsetsCompat onApplyWindowInsets(View v, WindowInsetsCompat insets) {
                Insets bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                v.setPadding(left + bars.left, top + bars.top, right + bars.right, bottom + bars.bottom);
                return insets;
            }
        });
        ViewCompat.requestApplyInsets(root);
    }
}
