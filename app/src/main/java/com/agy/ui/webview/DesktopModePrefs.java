package com.agy.ui.webview;

import android.content.Context;
import android.content.SharedPreferences;

/** Persists the user's desktop mode preference. */
public final class DesktopModePrefs {

    private static final String PREFS = "agy_prefs";
    private static final String KEY_DESKTOP_MODE = "desktop_mode";
    private static final int TABLET_MIN_SMALLEST_WIDTH_DP = 600;

    private DesktopModePrefs() {
    }

    public static boolean isTablet(Context context) {
        if (context == null || context.getResources() == null
                || context.getResources().getConfiguration() == null) {
            return false;
        }
        return context.getResources().getConfiguration().smallestScreenWidthDp >= TABLET_MIN_SMALLEST_WIDTH_DP;
    }

    public static boolean isDesktopMode(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (prefs.contains(KEY_DESKTOP_MODE)) {
            return prefs.getBoolean(KEY_DESKTOP_MODE, false);
        }
        return isTablet(context);
    }

    public static void setDesktopMode(Context context, boolean enabled) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(KEY_DESKTOP_MODE, enabled).apply();
    }
}
