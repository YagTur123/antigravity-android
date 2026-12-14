package com.agy.core;

import android.content.Context;
import android.content.SharedPreferences;

import com.agy.runtime.RuntimeConfig;

import java.util.Locale;

/** Cross-component state shared by the service, the bridge and the UI. */
public final class CoreRuntimeState {

    public static final String UI_MODE_LEGACY = "legacy";
    public static final String UI_MODE_UNIFIED = "unified";
    private static final String UI_MODE_PREFS = "agy_ui_mode_prefs";
    private static final String KEY_REQUESTED_UI_MODE = "requested_ui_mode";

    private CoreRuntimeState() {
    }

    /** Published once the core answers on its loopback port. */
    public static volatile String serverUrl = null;
    public static volatile int httpsPort = RuntimeConfig.DEFAULT_HTTPS_PORT;
    public static volatile String csrfToken = null;

    /** Fail-closed startup error, surfaced to the UI instead of a hung splash. */
    public static volatile String lastError = null;
    /** True while an unexpected exit is being auto-restarted (transient, not fatal). */
    public static volatile boolean restarting = false;
    /** Bumped on every successful ready; the UI reloads the app when it changes. */
    public static volatile int readyGeneration = 0;

    /** Service & activity lifecycle state for smart WakeLock and idle shutdown. */
    public static volatile boolean serviceRunning = false;
    public static volatile boolean intentionalStop = false;
    public static volatile boolean uiInForeground = false;
    public static volatile boolean wakeLockHeld = false;
    public static volatile long lastAgentActivityMs = 0L;

    /** UI mode & Unified Hub state ("legacy" vs "unified"). */
    public static volatile String requestedUiMode = UI_MODE_LEGACY;
    public static volatile String effectiveUiMode = UI_MODE_LEGACY;
    public static volatile int hubPort = 0;
    public static volatile String hubToken = "";

    public static String normalizeUiMode(String mode) {
        if (mode == null) {
            return UI_MODE_LEGACY;
        }
        String trimmed = mode.trim().toLowerCase(Locale.US);
        return UI_MODE_UNIFIED.equals(trimmed) ? UI_MODE_UNIFIED : UI_MODE_LEGACY;
    }

    public static String loadRequestedUiMode(Context context) {
        if (context == null) {
            return requestedUiMode;
        }
        try {
            SharedPreferences prefs = context.getApplicationContext()
                    .getSharedPreferences(UI_MODE_PREFS, Context.MODE_PRIVATE);
            String mode = normalizeUiMode(prefs.getString(KEY_REQUESTED_UI_MODE, UI_MODE_LEGACY));
            requestedUiMode = mode;
            return mode;
        } catch (Throwable ignored) {
            return requestedUiMode;
        }
    }

    public static boolean saveRequestedUiMode(Context context, String mode) {
        String clean = normalizeUiMode(mode);
        requestedUiMode = clean;
        if (context == null) {
            return false;
        }
        try {
            context.getApplicationContext()
                    .getSharedPreferences(UI_MODE_PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_REQUESTED_UI_MODE, clean)
                    .apply();
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }
}
