package com.agy.bridge;

import android.util.Log;

import java.lang.ref.WeakReference;

import com.agy.ui.MainActivity;
import com.agy.util.SensitiveDataRedactor;

/**
 * Routes UI-ready/error callbacks from JS to the host activity. addJavascriptInterface
 * callbacks land on a WebView thread, so hop to the main thread first.
 */
public final class UiBridge {

    private static final String TAG = "AndroidBridge";

    private volatile WeakReference<MainActivity> activityRef;

    public void setActivity(MainActivity activity) {
        this.activityRef = activity != null ? new WeakReference<MainActivity>(activity) : null;
    }

    public void onUiReady() {
        Log.i(TAG, "onUiReady() received from JavaScript; posting dismissSplash");
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host == null) {
            return;
        }
        host.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                host.dismissSplash();
            }
        });
    }

    public void onUiError(final String errorMessage) {
        final String safeError = SensitiveDataRedactor.redactLine(errorMessage);
        Log.e(TAG, "onUiError() received from JavaScript: " + safeError);
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host == null) {
            return;
        }
        host.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                host.showFatalError(safeError);
            }
        });
    }

    public boolean isDesktopMode() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        return host != null ? host.isDesktopMode() : false;
    }

    public void setDesktopMode(final boolean enabled) {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host == null) {
            return;
        }
        host.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                host.setDesktopMode(enabled);
            }
        });
    }

    public boolean isFullscreen() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        return host != null && host.isFullscreen();
    }

    public void setFullscreen(final boolean enabled) {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host == null) {
            return;
        }
        host.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                host.setFullscreen(enabled);
            }
        });
    }

    public void toggleFullscreen() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host == null) {
            return;
        }
        host.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                host.toggleFullscreen();
            }
        });
    }

    public String getInputEnvironment() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        return host != null ? host.getInputEnvironmentJson() : "{}";
    }

    public void importChatsFromFolder() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host != null) {
            host.runOnUiThread(host::launchChatImportFolderPicker);
        }
    }

    public void importChatsFromFile() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host != null) {
            host.runOnUiThread(host::launchChatImportFilePicker);
        }
    }

    public void exportChatsBackup() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host != null) {
            host.exportChatsBackup();
        }
    }

    public void syncFromTermux() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host != null) {
            host.syncFromTermuxShared();
        }
    }

    public void notifyTaskComplete(String title, String body) {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host != null) {
            com.agy.util.TaskNotifier.notifyIfBackground(host.getApplicationContext(), title, body);
        }
    }

    public void requestIgnoreBatteryOptimizations() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host != null) {
            host.runOnUiThread(host::requestIgnoreBatteryOptimizations);
        }
    }

    public void restartCore() {
        final MainActivity host = this.activityRef != null ? this.activityRef.get() : null;
        if (host != null) {
            host.runOnUiThread(host::restartCoreSoft);
        }
    }
}
