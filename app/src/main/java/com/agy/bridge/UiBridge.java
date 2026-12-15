package com.agy.bridge;

import android.util.Log;

import com.agy.ui.MainActivity;

/**
 * Routes UI-ready/error callbacks from JS to the host activity. addJavascriptInterface
 * callbacks land on a WebView thread, so hop to the main thread first.
 */
public final class UiBridge {

    private static final String TAG = "AndroidBridge";

    private volatile MainActivity activity;

    public void setActivity(MainActivity activity) {
        this.activity = activity;
    }

    public void onUiReady() {
        Log.i(TAG, "onUiReady() received from JavaScript; posting dismissSplash");
        final MainActivity host = this.activity;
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
        Log.e(TAG, "onUiError() received from JavaScript: " + errorMessage);
        final MainActivity host = this.activity;
        if (host == null) {
            return;
        }
        host.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                host.showFatalError(errorMessage);
            }
        });
    }

    public boolean isDesktopMode() {
        final MainActivity host = this.activity;
        return host != null ? host.isDesktopMode() : false;
    }

    public void setDesktopMode(final boolean enabled) {
        final MainActivity host = this.activity;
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
        final MainActivity host = this.activity;
        return host != null && host.isFullscreen();
    }

    public void setFullscreen(final boolean enabled) {
        final MainActivity host = this.activity;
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
        final MainActivity host = this.activity;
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
        final MainActivity host = this.activity;
        return host != null ? host.getInputEnvironmentJson() : "{}";
    }

    public void openDirectoryPicker() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(host::launchDirectoryPicker);
        }
    }

    public void importChatsFromFolder() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(host::launchChatImportFolderPicker);
        }
    }

    public void importChatsFromFile() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(host::launchChatImportFilePicker);
        }
    }

    public void exportChatsBackup() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.exportChatsBackup();
        }
    }

    public void syncFromTermux() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.syncFromTermuxShared();
        }
    }

    public void notifyTaskComplete(String title, String body) {
        final MainActivity host = this.activity;
        if (host != null) {
            com.agy.util.TaskNotifier.notifyIfBackground(host.getApplicationContext(), title, body);
        }
    }

    public void requestIgnoreBatteryOptimizations() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(host::requestIgnoreBatteryOptimizations);
        }
    }

    public void restartCore() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(host::restartCoreSoft);
        }
    }

    public void setUiMode(final String mode) {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(() -> host.switchUiMode(mode));
        }
    }

    public void confirmGallerySelection(final long requestId, final String jsonSelection) {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(() -> host.confirmGallerySelection(requestId, jsonSelection));
        }
    }

    public void cancelGallerySelection(final long requestId) {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(() -> host.cancelGallerySelection(requestId));
        }
    }

    public void openSystemFileChooser(final long requestId) {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(() -> host.openSystemFileChooser(requestId));
        }
    }

    public void openSystemPhotoPicker(final long requestId) {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(() -> host.openSystemPhotoPicker(requestId));
        }
    }

    public void requestGalleryPermission() {
        final MainActivity host = this.activity;
        if (host != null) {
            host.runOnUiThread(host::requestGalleryPermission);
        }
    }

    public void setNextFileChooserMode(final String mode) {
        final MainActivity host = this.activity;
        if (host != null) {
            host.setNextFileChooserMode(mode);
        }
    }
}
