package com.agy.bridge;

import android.content.Context;
import android.util.Log;
import android.webkit.JavascriptInterface;

import com.agy.oauth.OAuthManager;
import com.agy.runtime.RuntimeManager;
import com.agy.shell.ShizukuBridge;
import com.agy.theme.ThemeManager;
import com.agy.ui.MainActivity;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * Native JS bridge bound under a per-process randomized name and wrapped as
 * {@code window.Android} exclusively inside the top-level host document
 * ({@code https://127.0.0.1:<enginePort>/}). All privileged methods require a
 * constant-time per-boot capability token held inside the top-level JS closure,
 * isolating subframes and untrusted loopback ports from native execution.
 */
public final class AndroidBridge {

    private static final String TAG = "AndroidBridge";

    private final Context appContext;
    private final UiBridge ui = new UiBridge();
    private final ThemeBridge themeBridge;
    private final EngineBridge engine;
    private final EngineConfigJson config;
    private final ExternalUrlBridge external;
    private final ShellBridge shell;
    private final NotificationBridge notification;
    private final String nativeBindingName;
    private final byte[] authTokenBytes;
    private final String authTokenHex;

    public AndroidBridge(Context context, RuntimeManager runtime,
                         ShizukuBridge shizuku, OAuthManager oauth,
                         ThemeManager theme) {
        Context appContext = context.getApplicationContext();
        this.appContext = appContext;
        this.themeBridge = new ThemeBridge(theme);
        this.engine = new EngineBridge(runtime);
        this.config = new EngineConfigJson(appContext, runtime, engine, shizuku, themeBridge);
        this.external = new ExternalUrlBridge(appContext, oauth);
        this.shell = new ShellBridge(shizuku);
        this.notification = new NotificationBridge(appContext, shizuku);

        SecureRandom rng = new SecureRandom();
        byte[] suffix = new byte[8];
        byte[] secret = new byte[24];
        rng.nextBytes(suffix);
        rng.nextBytes(secret);
        this.nativeBindingName = "__agy_nb_" + toHex(suffix);
        this.authTokenHex = toHex(secret);
        this.authTokenBytes = this.authTokenHex.getBytes(StandardCharsets.UTF_8);
    }

    private static String toHex(byte[] bytes) {
        char[] hexChars = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            out[i * 2] = hexChars[v >>> 4];
            out[i * 2 + 1] = hexChars[v & 0x0F];
        }
        return new String(out);
    }

    private boolean isAuthorized(String token) {
        if (token == null || token.isEmpty()) {
            Log.w(TAG, "Blocked unauthorized JS bridge call (missing token)");
            return false;
        }
        boolean ok = MessageDigest.isEqual(
                authTokenBytes, token.getBytes(StandardCharsets.UTF_8));
        if (!ok) {
            Log.w(TAG, "Blocked unauthorized JS bridge call (invalid token)");
        }
        return ok;
    }

    public String getNativeBindingName() {
        return nativeBindingName;
    }

    public String getBridgeAuthToken() {
        return authTokenHex;
    }

    /** Host activity, used to dismiss the native splash once the UI has painted. */
    public void setActivity(MainActivity activity) {
        ui.setActivity(activity);
    }

    /** Java-internal getters for host WebView setup (not exposed unauthenticated to JS). */
    public String getCsrfTokenInternal() {
        return engine.getCsrfToken();
    }

    public String getConfigInternal() {
        return config.get();
    }

    @JavascriptInterface
    public void onUiReady(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.onUiReady();
    }

    @JavascriptInterface
    public void onUiError(String authToken, final String errorMessage) {
        if (!isAuthorized(authToken)) return;
        ui.onUiError(errorMessage);
    }

    @JavascriptInterface
    public boolean setTheme(String authToken, String mode) {
        if (!isAuthorized(authToken)) return false;
        return themeBridge.setTheme(mode);
    }

    @JavascriptInterface
    public boolean setThemeByUser(String authToken, final String mode) {
        if (!isAuthorized(authToken)) return false;
        return themeBridge.setThemeByUser(mode);
    }

    @JavascriptInterface
    public void onVisualThemeChanged(String authToken, String visual) {
        if (!isAuthorized(authToken)) return;
        themeBridge.onVisualThemeChanged(visual);
    }

    @JavascriptInterface
    public String getTheme() {
        return themeBridge.getTheme();
    }

    @JavascriptInterface
    public boolean isDesktopMode() {
        return ui.isDesktopMode();
    }

    @JavascriptInterface
    public void setDesktopMode(String authToken, boolean enabled) {
        if (!isAuthorized(authToken)) return;
        ui.setDesktopMode(enabled);
    }

    @JavascriptInterface
    public boolean isFullscreen() {
        return ui.isFullscreen();
    }

    @JavascriptInterface
    public void setFullscreenAuth(String authToken, boolean enabled) {
        if (!isAuthorized(authToken)) return;
        ui.setFullscreen(enabled);
    }

    @JavascriptInterface
    public void toggleFullscreenAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.toggleFullscreen();
    }

    @JavascriptInterface
    public String getInputEnvironmentAuth(String authToken) {
        if (!isAuthorized(authToken)) return "{}";
        return ui.getInputEnvironment();
    }

    @JavascriptInterface
    public void openDirectoryPickerAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.openDirectoryPicker();
    }

    @JavascriptInterface
    public void importChatsFromFolderAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.importChatsFromFolder();
    }

    @JavascriptInterface
    public void importChatsFromFileAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.importChatsFromFile();
    }

    @JavascriptInterface
    public void exportChatsBackupAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.exportChatsBackup();
    }

    @JavascriptInterface
    public void syncFromTermuxAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.syncFromTermux();
    }

    @JavascriptInterface
    public void notifyTaskCompleteAuth(String authToken, String title, String body) {
        if (!isAuthorized(authToken)) return;
        com.agy.util.TaskNotifier.notifyIfBackground(appContext, title, body);
    }

    @JavascriptInterface
    public void requestIgnoreBatteryOptimizationsAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.requestIgnoreBatteryOptimizations();
    }

    @JavascriptInterface
    public void restartCoreAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.restartCore();
    }

    @JavascriptInterface
    public boolean isEngineReady() {
        return engine.isReady();
    }

    @JavascriptInterface
    public int getEnginePort() {
        if (com.agy.core.CoreRuntimeState.UI_MODE_UNIFIED.equals(com.agy.core.CoreRuntimeState.effectiveUiMode)
                && com.agy.core.CoreRuntimeState.hubPort > 0) {
            return com.agy.core.CoreRuntimeState.hubPort;
        }
        return engine.getPort();
    }

    @JavascriptInterface
    public String getEngineBaseUrl() {
        if (com.agy.core.CoreRuntimeState.UI_MODE_UNIFIED.equals(com.agy.core.CoreRuntimeState.effectiveUiMode)
                && com.agy.core.CoreRuntimeState.hubPort > 0) {
            return "http://127.0.0.1:" + com.agy.core.CoreRuntimeState.hubPort;
        }
        return engine.getBaseUrl();
    }

    @JavascriptInterface
    public String getCsrfTokenAuth(String authToken) {
        if (!isAuthorized(authToken)) return "";
        return engine.getCsrfToken();
    }

    @JavascriptInterface
    public String getConfigAuth(String authToken) {
        if (!isAuthorized(authToken)) return "{}";
        return config.get();
    }

    @JavascriptInterface
    public void openUrlAuth(String authToken, String url) {
        if (!isAuthorized(authToken)) return;
        external.open(url);
    }

    @JavascriptInterface
    public String execAuth(String authToken, String cmd) {
        if (!isAuthorized(authToken)) return "";
        return shell.exec(cmd);
    }

    @JavascriptInterface
    public boolean shizukuAvailableAuth(String authToken) {
        if (!isAuthorized(authToken)) return false;
        return shell.available();
    }

    @JavascriptInterface
    public boolean postNotificationAuth(String authToken, String title, String message, String tag) {
        if (!isAuthorized(authToken)) return false;
        return notification.post(title, message, tag);
    }

    @JavascriptInterface
    public String listNotificationsAuth(String authToken) {
        if (!isAuthorized(authToken)) return "[]";
        return notification.list();
    }

    @JavascriptInterface
    public void saveBlobAuth(String authToken, String base64Data, String filename, String mimeType) {
        if (!isAuthorized(authToken)) return;
        if (MainActivity.activeActivity != null) {
            com.agy.ui.download.FileDownloader.handleBlobData(
                    MainActivity.activeActivity, base64Data, filename, mimeType);
        }
    }

    @JavascriptInterface
    public String installMarketplacePluginAuth(String authToken, String pluginName, String archiveUrl,
                                               String catalogId, String marketplace, String version) {
        if (!isAuthorized(authToken)) {
            return "{\"success\":false,\"message\":\"Unauthorized\"}";
        }
        return engine.installMarketplacePlugin(pluginName, archiveUrl, catalogId, marketplace, version);
    }

    @JavascriptInterface
    public String postProcessInstalledPluginAuth(String authToken, String pluginName) {
        if (!isAuthorized(authToken)) {
            return "{\"success\":false}";
        }
        return engine.postProcessInstalledPlugin(pluginName);
    }

    @JavascriptInterface
    public boolean uninstallMarketplacePluginAuth(String authToken, String pluginName) {
        if (!isAuthorized(authToken)) return false;
        return engine.uninstallMarketplacePlugin(pluginName);
    }

    @JavascriptInterface
    public String getMicAccessStatus() {
        try {
            if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.M) {
                return "granted";
            }
            MainActivity act = MainActivity.activeActivity;
            Context ctx = act != null ? act : appContext;
            if (ctx != null && ctx.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                return "granted";
            }
            return "not-determined";
        } catch (Throwable t) {
            return "granted";
        }
    }

    @JavascriptInterface
    public void requestMicAccessAuth(String authToken, final String callbackId) {
        if (!isAuthorized(authToken)) return;
        MainActivity act = MainActivity.activeActivity;
        if (act != null) {
            act.requestMicAccessFromJs(callbackId);
        }
    }

    @JavascriptInterface
    public void openAppSettingsAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        try {
            MainActivity act = MainActivity.activeActivity;
            Context ctx = act != null ? act : appContext;
            if (ctx != null) {
                android.content.Intent intent = new android.content.Intent(
                        android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(android.net.Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public String getAppVersion() {
        try {
            return com.agy.update.AppUpdateManager.getInstance(appContext).getInstalledVersion();
        } catch (Throwable t) {
            return com.agy.runtime.RuntimeConfig.CORE_VERSION;
        }
    }

    @JavascriptInterface
    public String getUpdateStateJson() {
        try {
            return com.agy.update.AppUpdateManager.getInstance(appContext).getStateJson();
        } catch (Throwable t) {
            return "{\"type\":\"idle\"}";
        }
    }

    @JavascriptInterface
    public void checkForAppUpdatesAuth(String authToken, boolean manual) {
        if (!isAuthorized(authToken)) return;
        try {
            com.agy.update.AppUpdateManager.getInstance(appContext).checkForUpdates(manual);
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public void applyAppUpdateAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        try {
            com.agy.update.AppUpdateManager.getInstance(appContext).applyUpdate();
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public String getBackupStateJson() {
        try {
            return com.agy.backup.BackupManager.getInstance(appContext).getStateJson();
        } catch (Throwable t) {
            return "{\"type\":\"idle\",\"message\":\"\",\"percent\":0,"
                    + "\"conversations\":true,\"skillsPlugins\":true,\"projects\":true}";
        }
    }

    @JavascriptInterface
    public void setBackupOptionsAuth(String authToken,
                                     boolean conversations,
                                     boolean skillsPlugins,
                                     boolean projects) {
        if (!isAuthorized(authToken)) return;
        try {
            com.agy.backup.BackupManager.getInstance(appContext)
                    .setOptions(conversations, skillsPlugins, projects);
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public void exportBackupAuth(String authToken,
                                 boolean conversations,
                                 boolean skillsPlugins,
                                 boolean projects) {
        if (!isAuthorized(authToken)) return;
        try {
            com.agy.backup.BackupManager.getInstance(appContext)
                    .requestExport(MainActivity.activeActivity, conversations, skillsPlugins, projects);
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public void restoreBackupAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        try {
            com.agy.backup.BackupManager.getInstance(appContext)
                    .requestRestore(MainActivity.activeActivity);
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public void refreshBackupStatsAuth(String authToken, boolean force) {
        if (!isAuthorized(authToken)) return;
        try {
            com.agy.backup.BackupManager.getInstance(appContext)
                    .refreshStatsAsync(force);
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public String getAppLanguage() {
        return com.agy.i18n.AppLanguageManager.getMode(appContext);
    }

    @JavascriptInterface
    public String getResolvedAppLanguage() {
        return com.agy.i18n.AppLanguageManager.resolveLanguage(appContext);
    }

    @JavascriptInterface
    public boolean setAppLanguageAuth(String authToken, String mode) {
        if (!isAuthorized(authToken)) return false;
        return com.agy.i18n.AppLanguageManager.setMode(appContext, mode);
    }

    @JavascriptInterface
    public String getPowerSettingsJson() {
        try {
            org.json.JSONObject o = new org.json.JSONObject();
            o.put("keepAwakeAlways", com.agy.core.PowerPrefs.isKeepAwakeAlways(appContext));
            o.put("stopOnSwipe", com.agy.core.PowerPrefs.isStopOnSwipe(appContext));
            o.put("idleTimeoutMinutes", com.agy.core.PowerPrefs.getIdleTimeoutMinutes(appContext));
            o.put("wakeLockHeld", com.agy.core.CoreRuntimeState.wakeLockHeld);
            o.put("serviceRunning", com.agy.core.CoreRuntimeState.serviceRunning);
            return o.toString();
        } catch (Throwable t) {
            return "{\"keepAwakeAlways\":false,\"stopOnSwipe\":false,\"idleTimeoutMinutes\":15}";
        }
    }

    @JavascriptInterface
    public boolean setPowerSettingsAuth(String authToken, boolean keepAwakeAlways,
                                        boolean stopOnSwipe, int idleTimeoutMinutes) {
        if (!isAuthorized(authToken)) return false;
        com.agy.core.PowerPrefs.save(appContext, keepAwakeAlways, stopOnSwipe, idleTimeoutMinutes);
        com.agy.core.CoreServerService.notifyPowerStateChanged();
        return true;
    }

    @JavascriptInterface
    public String getUiMode() {
        return com.agy.core.CoreRuntimeState.loadRequestedUiMode(appContext);
    }

    @JavascriptInterface
    public boolean setUiModeAuth(String authToken, String mode) {
        if (!isAuthorized(authToken)) return false;
        if (mode == null) return false;
        String clean = mode.trim().toLowerCase(java.util.Locale.US);
        if (!com.agy.core.CoreRuntimeState.UI_MODE_UNIFIED.equals(clean)
                && !com.agy.core.CoreRuntimeState.UI_MODE_LEGACY.equals(clean)) {
            return false;
        }
        com.agy.core.CoreRuntimeState.saveRequestedUiMode(appContext, clean);
        if (MainActivity.activeActivity != null) {
            ui.setUiMode(clean);
        } else {
            com.agy.core.CoreServerService.requestRelaunch(appContext);
        }
        return true;
    }

    @JavascriptInterface
    public void stopCoreAndExitAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        com.agy.core.CoreServerService.requestStopAndExit(appContext);
    }

    @JavascriptInterface
    public void relaunchAppAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        com.agy.core.CoreServerService.requestRelaunch(appContext);
    }

    @JavascriptInterface
    public void reportAgentActivityAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        com.agy.core.CoreRuntimeState.lastAgentActivityMs = System.currentTimeMillis();
        if (!com.agy.core.CoreRuntimeState.wakeLockHeld) {
            com.agy.core.CoreServerService.notifyPowerStateChanged();
        }
    }

    @JavascriptInterface
    public void confirmGallerySelectionAuth(String authToken, long requestId, String jsonSelection) {
        if (!isAuthorized(authToken)) return;
        ui.confirmGallerySelection(requestId, jsonSelection);
    }

    @JavascriptInterface
    public void cancelGallerySelectionAuth(String authToken, long requestId) {
        if (!isAuthorized(authToken)) return;
        ui.cancelGallerySelection(requestId);
    }

    @JavascriptInterface
    public void openSystemFileChooserAuth(String authToken, long requestId) {
        if (!isAuthorized(authToken)) return;
        ui.openSystemFileChooser(requestId);
    }

    @JavascriptInterface
    public void openSystemPhotoPickerAuth(String authToken, long requestId) {
        if (!isAuthorized(authToken)) return;
        ui.openSystemPhotoPicker(requestId);
    }

    @JavascriptInterface
    public void requestGalleryPermissionAuth(String authToken) {
        if (!isAuthorized(authToken)) return;
        ui.requestGalleryPermission();
    }

    @JavascriptInterface
    public void setNextFileChooserModeAuth(String authToken, String mode) {
        if (!isAuthorized(authToken)) return;
        ui.setNextFileChooserMode(mode);
    }
}
