package com.agy.ui;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.FrameLayout;

import java.util.ArrayList;
import java.util.List;

import com.agy.bridge.AndroidBridge;
import com.agy.core.CoreRuntimeState;
import com.agy.core.CoreServiceLauncher;
import com.agy.oauth.OAuthManager;
import com.agy.oauth.OAuthTokenStore;
import com.agy.runtime.RuntimeManager;
import com.agy.shell.ShizukuBridge;
import com.agy.theme.ThemeManager;
import com.agy.ui.lifecycle.AppLifecycle;
import com.agy.ui.lifecycle.BackNavigator;
import com.agy.ui.lifecycle.ThemeRefresher;
import com.agy.ui.splash.SplashController;
import com.agy.ui.webview.AgyWebChromeClient;
import com.agy.ui.webview.DesktopModePrefs;
import com.agy.ui.webview.WebViewHost;
import com.agy.util.ViewParams;

/**
 * Activity host: builds the WebView, starts CoreServerService, shows the
 * three-dot splash until the core UI has rendered, and wires theming/OAuth.
 * All logic lives in the helper classes; this only wires them and polls.
 */
public class MainActivity extends Activity
        implements WebViewHost.Listener, AgyWebChromeClient.FileChooserCallback {

    private static final String TAG = "MainActivity";
    public static final String EXTRA_APPLY_OTA_UPDATE = "com.agy.extra.APPLY_OTA_UPDATE";
    private static final int REQUEST_STORAGE = 100;
    private static final int REQUEST_FILE_CHOOSER = 1002;
    private static final int REQUEST_AUDIO_PERMISSION = 1003;
    private static final int REQUEST_BACKUP_EXPORT = 1004;
    private static final int REQUEST_BACKUP_RESTORE = 1005;
    public static final int REQUEST_DIR_CHOOSER = 2002;
    public static final int REQUEST_CHAT_IMPORT_DIR = 2003;
    public static final int REQUEST_CHAT_IMPORT_FILE = 2004;
    private static final long SPLASH_TIMEOUT_MS = 45000;
    private static final long POLL_INTERVAL_MS = 50;
    private static final long BACK_EXIT_WINDOW_MS = 2000L;

    public static volatile MainActivity activeActivity;

    private ValueCallback<Uri[]> filePathCallback;
    private android.webkit.PermissionRequest pendingWebPermissionRequest;
    private String pendingMicJsCallbackId;
    private boolean startupAudioPermissionRequested = false;
    private boolean notificationPermissionSynced = false;

    private ThemeManager themeManager;
    private OAuthManager oauthManager;
    private RuntimeManager runtimeManager;
    private ShizukuBridge shizukuBridge;
    private AndroidBridge androidBridge;
    private WebViewHost webViewHost;
    private SplashController splash;
    private FrameLayout rootLayout;

    private boolean appLoaded = false;
    private int loadedGeneration = -1;
    private long splashDeadline;
    private boolean fullscreenMode = false;
    private volatile boolean startupSyncInFlight = false;
    private int lastImeBottomInset = -1;
    private long lastBackPressMs = 0L;
    private android.view.ViewTreeObserver.OnGlobalLayoutListener imeLayoutListener;

    private final Handler handler = new Handler(Looper.getMainLooper());

    /**
     * Runs for the whole activity life: it drives the splash, loads the app on
     * ready, and keeps watching for a post-ready core death.
     */
    private final Runnable pollServer = new Runnable() {
        @Override
        public void run() {
            watchCore();
            long delay = (appLoaded && CoreRuntimeState.lastError == null) ? 1000L : POLL_INTERVAL_MS;
            handler.postDelayed(this, delay);
        }
    };

    private void watchCore() {
        String error = CoreRuntimeState.lastError;
        if (error != null) {
            if (CoreRuntimeState.restarting) {
                splash.showTransient(error);
            } else {
                splash.showFatalError(error);
            }
            return;
        }
        if (CoreRuntimeState.serverUrl != null && webViewHost != null) {
            int generation = CoreRuntimeState.readyGeneration;
            if (!appLoaded || (loadedGeneration > 0 && generation != loadedGeneration)) {
                appLoaded = true;
                loadedGeneration = generation;
                splash.clearFatal();
                if (generation > 1) {
                    splash.showLoading();
                }
                webViewHost.loadApp();
                handler.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        if (appLoaded && !splash.isFatalShown()) {
                            Log.w(TAG, "watchdog: auto-dismissing splash after timeout");
                            dismissSplash();
                        }
                    }
                }, 10000);
            }
            return;
        }
        if (CoreRuntimeState.serverUrl == null && !splash.isFatalShown()
                && System.currentTimeMillis() > splashDeadline) {
            splash.showFatalError("core did not start within " + (SPLASH_TIMEOUT_MS / 1000) + "s");
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeActivity = this;
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

        themeManager = new ThemeManager(this);
        themeManager.applyToActivity(this);


        oauthManager = new OAuthManager();
        runtimeManager = new RuntimeManager(this);
        shizukuBridge = new ShizukuBridge(this);
        androidBridge = new AndroidBridge(this, runtimeManager, shizukuBridge, oauthManager, themeManager);
        androidBridge.setActivity(this);
        webViewHost = new WebViewHost(this, themeManager, oauthManager, androidBridge, this);
        webViewHost.setListener(this);
        com.agy.ui.webview.WebViewLifecycle.resumeTimers(webViewHost.getWebView());
        com.agy.update.AppUpdateManager.getInstance(this).attachWebView(webViewHost.getWebView());
        com.agy.backup.BackupManager.getInstance(this).attachWebView(webViewHost.getWebView());

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(themeManager.getBackgroundColor());
        setContentView(rootLayout);

        rootLayout.addView(webViewHost.getWebView(), ViewParams.full());

        splash = new SplashController(this, themeManager, rootLayout);
        splash.setRetryListener(this::retryCore);
        rootLayout.addView(splash.view(), ViewParams.full());
        splash.loadInitial();

        splash.installExitAnimation(this);

        fullscreenMode = DesktopModePrefs.isTablet(this);
        if (fullscreenMode) {
            setFullscreen(true);
        }
        installImeResizeWorkaround();

        splashDeadline = System.currentTimeMillis() + SPLASH_TIMEOUT_MS;
        CoreRuntimeState.uiInForeground = true;
        notificationPermissionSynced = Build.VERSION.SDK_INT < 33
                || checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                == PackageManager.PERMISSION_GRANTED;
        requestStoragePermissions();
        runStartupTermuxAutoSyncAndStartCore();

        handler.postDelayed(pollServer, 30);
        handleUpdateNotificationIntent(getIntent());
    }

    private void startCoreService() {
        try {
            CoreServiceLauncher.start(this);
        } catch (Exception e) {
            showFatalError("cannot start core service: "
                    + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()));
        }
    }

    /** Keep the splash visible and replace it with a readable failure message. */
    public void showFatalError(String message) {
        splash.showFatalError(message);
    }

    /** Retry re-runs install + start: stop the service, then start it again. */
    private void retryCore() {
        splash.clearFatal();
        appLoaded = false;
        loadedGeneration = -1;
        splashDeadline = System.currentTimeMillis() + SPLASH_TIMEOUT_MS;
        splash.showLoading();
        CoreServiceLauncher.stop(this);
        try {
            java.io.File marker = new java.io.File(runtimeManager.getRuntimeDir(), com.agy.runtime.RuntimePaths.RUNTIME_MARKER);
            if (marker.exists()) {
                marker.delete();
            }
        } catch (Exception ignored) {
        }
        handler.postDelayed(this::startCoreService, 400);
    }

    /**
     * Page load finished, but the Web UI has NOT necessarily painted yet (the
     * app bundle is large), so the splash is NOT dismissed here. Dismissal is
     * driven by web/patches/startup_ready.js -> AndroidBridge.onUiReady().
     */
    @Override
    public void onPageFinished(String url) {
        String safeUrl = url;
        if (safeUrl != null) {
            int q = safeUrl.indexOf('?');
            int h = safeUrl.indexOf('#');
            int cut = (q >= 0 && h >= 0) ? Math.min(q, h) : (q >= 0 ? q : h);
            if (cut >= 0) {
                safeUrl = safeUrl.substring(0, cut);
            }
        }
        Log.i(TAG, "onPageFinished " + safeUrl);
        com.agy.update.AppUpdateManager.getInstance(this).onWebViewPageFinished(getWebView());
    }

    public WebView getWebView() {
        return webViewHost != null ? webViewHost.getWebView() : null;
    }

    private void handleUpdateNotificationIntent(Intent intent) {
        if (intent != null && intent.getBooleanExtra(EXTRA_APPLY_OTA_UPDATE, false)) {
            String nonce = intent.getStringExtra(com.agy.update.AppUpdateManager.EXTRA_OTA_NONCE);
            intent.removeExtra(EXTRA_APPLY_OTA_UPDATE);
            intent.removeExtra(com.agy.update.AppUpdateManager.EXTRA_OTA_NONCE);
            if (com.agy.update.AppUpdateManager.OTA_INTENT_NONCE.equals(nonce)) {
                handler.postDelayed(() -> com.agy.update.AppUpdateManager.getInstance(this).applyUpdate(), 250);
            }
        }
    }

    /** Idempotent; called by AndroidBridge.onUiReady() on the main thread. */
    public void dismissSplash() {
        Log.i(TAG, "dismissSplash: fading out splashView (280ms)");
        splash.dismiss();
    }

    public boolean isDesktopMode() {
        return webViewHost != null ? webViewHost.isDesktopMode() : DesktopModePrefs.isDesktopMode(this);
    }

    public void setDesktopMode(boolean enabled) {
        if (webViewHost != null) {
            webViewHost.setDesktopMode(enabled);
        } else {
            DesktopModePrefs.setDesktopMode(this, enabled);
        }
    }

    public boolean isFullscreen() {
        return fullscreenMode;
    }

    public void setFullscreen(boolean enabled) {
        fullscreenMode = enabled;
        View decor = getWindow().getDecorView();
        if (enabled) {
            decor.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        } else {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    public void toggleFullscreen() {
        setFullscreen(!fullscreenMode);
    }

    private void installImeResizeWorkaround() {
        if (rootLayout == null) {
            return;
        }
        if (imeLayoutListener != null) {
            try {
                android.view.ViewTreeObserver vto = rootLayout.getViewTreeObserver();
                if (vto.isAlive()) {
                    vto.removeOnGlobalLayoutListener(imeLayoutListener);
                }
            } catch (Throwable ignored) {
            }
        }
        imeLayoutListener = new android.view.ViewTreeObserver.OnGlobalLayoutListener() {
            @Override
            public void onGlobalLayout() {
                if (rootLayout == null) {
                    return;
                }
                if (!fullscreenMode) {
                    if (lastImeBottomInset != 0) {
                        lastImeBottomInset = 0;
                        rootLayout.setPadding(0, 0, 0, 0);
                        rootLayout.requestLayout();
                    }
                    return;
                }
                android.graphics.Rect r = new android.graphics.Rect();
                rootLayout.getWindowVisibleDisplayFrame(r);
                int screenHeight = getWindow().getDecorView().getHeight();
                if (screenHeight <= 0) {
                    return;
                }
                int keypadHeight = screenHeight - r.bottom;
                int bottomPad = (keypadHeight > screenHeight * 0.15) ? Math.max(0, keypadHeight) : 0;
                if (bottomPad != lastImeBottomInset) {
                    lastImeBottomInset = bottomPad;
                    rootLayout.setPadding(0, 0, 0, bottomPad);
                    rootLayout.requestLayout();
                }
            }
        };
        rootLayout.getViewTreeObserver().addOnGlobalLayoutListener(imeLayoutListener);
    }

    public String getInputEnvironmentJson() {
        Configuration config = getResources().getConfiguration();
        boolean dex = (config.uiMode & Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_DESK;
        if (!dex) {
            try {
                java.lang.reflect.Field f = Configuration.class.getField("semDesktopModeEnabled");
                if (f.getInt(config) == 1) {
                    dex = true;
                }
            } catch (Throwable ignored) {
            }
        }
        boolean hardKeyboard = config.keyboard != Configuration.KEYBOARD_NOKEYS
                && config.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO;
        boolean multiWindow = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInMultiWindowMode();
        int swDp = config.smallestScreenWidthDp;
        boolean phone = !DesktopModePrefs.isTablet(this);
        return "{\"dex\":" + dex
                + ",\"hardKeyboard\":" + hardKeyboard
                + ",\"multiWindow\":" + multiWindow
                + ",\"phone\":" + phone
                + ",\"swDp\":" + swDp + "}";
    }

    /** Prepares the splash and deadline before BackupManager stops and restarts CoreServerService. */
    public void prepareForCoreRestart() {
        splash.clearFatal();
        splash.showLoading();
        splashDeadline = System.currentTimeMillis() + 120_000L;
        handler.removeCallbacks(pollServer);
        handler.post(pollServer);
    }

    public boolean launchBackupExportPicker(String suggestedFilename) {
        try {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/zip");
            intent.putExtra(Intent.EXTRA_TITLE, suggestedFilename);
            startActivityForResult(intent, REQUEST_BACKUP_EXPORT);
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "ACTION_CREATE_DOCUMENT unavailable: " + t.getMessage());
            return false;
        }
    }

    public void launchBackupRestorePicker() {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "application/zip",
                    "application/x-zip-compressed",
                    "application/octet-stream"
            });
            startActivityForResult(intent, REQUEST_BACKUP_RESTORE);
        } catch (Throwable t) {
            Log.w(TAG, "ACTION_OPEN_DOCUMENT failed, falling back to GET_CONTENT: " + t.getMessage());
            try {
                Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                fallback.addCategory(Intent.CATEGORY_OPENABLE);
                fallback.setType("*/*");
                startActivityForResult(Intent.createChooser(fallback, "Select Backup Archive (.zip)"), REQUEST_BACKUP_RESTORE);
            } catch (Throwable ex) {
                Log.e(TAG, "Cannot open backup restore picker: " + ex.getMessage());
            }
        }
    }

    /**
     * Called when CoreServerService stops cleanly while the activity remains
     * alive in the background (e.g. idle auto-stop). Parks the WebView on
     * about:blank so main.js stops WebSocket reconnect polling until resumed.
     */
    public void onCoreStoppedCleanly() {
        handler.post(() -> {
            if (isFinishing() || isDestroyed()) {
                return;
            }
            appLoaded = false;
            loadedGeneration = -1;
            WebView wv = getWebView();
            if (wv != null) {
                try {
                    wv.stopLoading();
                    wv.loadUrl("about:blank");
                    wv.onPause();
                    wv.pauseTimers();
                } catch (Throwable ignored) {
                }
            }
        });
    }

    @Override
    protected void onDestroy() {
        if (activeActivity == this) {
            activeActivity = null;
            CoreRuntimeState.uiInForeground = false;
            com.agy.core.CoreServerService.notifyPowerStateChanged();
        }
        if (filePathCallback != null) {
            try {
                filePathCallback.onReceiveValue(null);
            } catch (Throwable ignored) {
            }
            filePathCallback = null;
        }
        if (pendingWebPermissionRequest != null) {
            try {
                pendingWebPermissionRequest.deny();
            } catch (Throwable ignored) {
            }
            pendingWebPermissionRequest = null;
        }
        pendingMicJsCallbackId = null;
        if (rootLayout != null && imeLayoutListener != null) {
            try {
                android.view.ViewTreeObserver vto = rootLayout.getViewTreeObserver();
                if (vto.isAlive()) {
                    vto.removeOnGlobalLayoutListener(imeLayoutListener);
                }
            } catch (Throwable ignored) {
            }
            imeLayoutListener = null;
        }
        if (androidBridge != null) {
            androidBridge.setActivity(null);
        }
        WebView wv = getWebView();
        com.agy.update.AppUpdateManager.getInstance(this).detachWebView(wv);
        com.agy.backup.BackupManager.getInstance(this).detachWebView(wv);
        handler.removeCallbacksAndMessages(null);
        AppLifecycle.destroy(handler);
        destroyWebViewQuietly(wv);
        if (splash != null) {
            destroyWebViewQuietly(splash.view());
        }
        super.onDestroy();
    }

    private void destroyWebViewQuietly(WebView wv) {
        if (wv == null) {
            return;
        }
        try {
            wv.stopLoading();
            wv.setWebChromeClient(null);
            wv.setWebViewClient(new android.webkit.WebViewClient());
            wv.setDownloadListener(null);
            if (androidBridge != null && wv == getWebView()) {
                try {
                    wv.removeJavascriptInterface(androidBridge.getNativeBindingName());
                } catch (Throwable ignored) {
                }
            }
            wv.loadUrl("about:blank");
            wv.onPause();
            if (rootLayout != null) {
                rootLayout.removeView(wv);
            }
            wv.removeAllViews();
            wv.destroy();
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        AppLifecycle.trimMemory(level, handler, webViewHost);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleUpdateNotificationIntent(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        refreshTheme();
        if (webViewHost != null && webViewHost.getWebView() != null) {
            webViewHost.getWebView().evaluateJavascript(
                    "window.__agOnInputEnvChanged && window.__agOnInputEnvChanged();", null);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webViewHost != null) {
            AppLifecycle.pauseTimers(webViewHost.getWebView());
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (activeActivity == this) {
            CoreRuntimeState.uiInForeground = false;
            com.agy.core.CoreServerService.notifyPowerStateChanged();
        }
        handler.removeCallbacks(pollServer);
        com.agy.theme.LauncherIconSwitcher.onAppBackgrounded(this);
        if (webViewHost != null) {
            AppLifecycle.pauseTimers(webViewHost.getWebView());
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        activeActivity = this;
        CoreRuntimeState.uiInForeground = true;
        if (!CoreRuntimeState.serviceRunning && !startupSyncInFlight) {
            Log.i(TAG, "onResume: CoreServerService is stopped; restarting core cleanly");
            appLoaded = false;
            loadedGeneration = -1;
            splash.clearFatal();
            splash.showLoading();
            splashDeadline = System.currentTimeMillis() + SPLASH_TIMEOUT_MS;
            startCoreService();
        } else {
            com.agy.core.CoreServerService.notifyPowerStateChanged();
        }
        handler.removeCallbacks(pollServer);
        handler.post(pollServer);
        if (webViewHost != null) {
            AppLifecycle.resume(webViewHost.getWebView());
            com.agy.update.AppUpdateManager.getInstance(this)
                    .onActivityResumed(this, webViewHost.getWebView());
        }
        refreshTheme();
        if (fullscreenMode) {
            setFullscreen(true);
        }
        syncForegroundNotificationIfPermitted();
        handler.postDelayed(this::requestStartupRuntimePermissionsIfNeeded, 700);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && fullscreenMode) {
            setFullscreen(true);
        }
        if (hasFocus && !startupAudioPermissionRequested) {
            handler.postDelayed(this::requestStartupRuntimePermissionsIfNeeded, 350);
        }
    }

    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        if (event.getAction() == android.view.KeyEvent.ACTION_DOWN
                && event.getKeyCode() == android.view.KeyEvent.KEYCODE_F11
                && event.getRepeatCount() == 0) {
            toggleFullscreen();
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private void syncForegroundNotificationIfPermitted() {
        if (notificationPermissionSynced || Build.VERSION.SDK_INT < 33) {
            return;
        }
        if (checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                == PackageManager.PERMISSION_GRANTED) {
            notificationPermissionSynced = true;
            startCoreService();
        }
    }

    private void requestStartupRuntimePermissionsIfNeeded() {
        if (startupAudioPermissionRequested || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return;
        }
        if (!hasWindowFocus()) {
            return;
        }
        List<String> needed = new ArrayList<>();
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(android.Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add("android.permission.POST_NOTIFICATIONS");
            }
        }
        if (!needed.isEmpty()) {
            startupAudioPermissionRequested = true;
            try {
                requestPermissions(needed.toArray(new String[0]), REQUEST_AUDIO_PERMISSION);
            } catch (Throwable ignored) {
            }
        }
    }

    private void refreshTheme() {
        ThemeRefresher.refresh(this, themeManager, rootLayout, splash, webViewHost);
        if (webViewHost != null && webViewHost.getWebView() != null) {
            String resolved = themeManager != null ? themeManager.getTheme() : "light";
            webViewHost.getWebView().evaluateJavascript(
                    "window.__AG_RESOLVED_THEME__='" + resolved + "'; window.__agOnSystemThemeChanged && window.__agOnSystemThemeChanged();", null);
        }
    }

    @Override
    public void onBackPressed() {
        final WebView wv = webViewHost != null ? webViewHost.getWebView() : null;
        if (wv != null) {
            wv.evaluateJavascript(
                    "(function(){try{return !!(window.__agHandleBack&&window.__agHandleBack());}catch(e){return false;}})()",
                    new ValueCallback<String>() {
                        @Override
                        public void onReceiveValue(String value) {
                            if ("true".equals(value)) {
                                return;
                            }
                            if (BackNavigator.handle(wv)) {
                                return;
                            }
                            handleDoubleBackExit(false);
                        }
                    });
            return;
        }
        handleDoubleBackExit(true);
    }

    private void handleDoubleBackExit(boolean useSuper) {
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < BACK_EXIT_WINDOW_MS) {
            if (useSuper) {
                super.onBackPressed();
            } else {
                finish();
            }
        } else {
            lastBackPressMs = now;
            String msg = com.agy.i18n.AppLanguageManager.tr(
                    this,
                    "Press back again to exit",
                    "Pulsa atrás de nuevo para salir",
                    "اضغط رجوع مرة أخرى للخروج",
                    "再按一次返回退出",
                    "再按一次返回離開",
                    "Нажмите назад ещё раз для выхода");
            android.widget.Toast.makeText(
                    this,
                    msg,
                    android.widget.Toast.LENGTH_SHORT
            ).show();
        }
    }

    private void requestStoragePermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                if (!android.os.Environment.isExternalStorageManager()) {
                    Intent intent = new Intent(
                            android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                }
            } catch (Exception e) {
                try {
                    startActivity(new Intent(
                            android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                } catch (Exception ignored) {
                }
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            if (checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                    != PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{
                        android.Manifest.permission.READ_EXTERNAL_STORAGE,
                        android.Manifest.permission.WRITE_EXTERNAL_STORAGE
                }, REQUEST_STORAGE);
            }
        }
        requestBatteryOptimizationExemption();
    }

    private void requestBatteryOptimizationExemption() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                android.os.PowerManager pm =
                        (android.os.PowerManager) getSystemService(POWER_SERVICE);
                String pkg = getPackageName();
                if (pm != null && !pm.isIgnoringBatteryOptimizations(pkg)) {
                    Intent intent = new Intent(
                            android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + pkg));
                    startActivity(intent);
                }
            } catch (Exception e) {
                Log.w(TAG, "cannot request battery optimization exemption: " + e.getMessage());
            }
        }
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback,
                                      WebChromeClient.FileChooserParams fileChooserParams) {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        this.filePathCallback = callback;

        boolean allowMultiple = fileChooserParams != null
                && fileChooserParams.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;

        // Detect media-only accept types (e.g. "image/*,video/*" from the + -> Gallery item)
        List<String> validMimes = new ArrayList<>();
        boolean hasMediaType = false;
        boolean hasNonMediaType = false;
        if (fileChooserParams != null) {
            String[] acceptTypes = fileChooserParams.getAcceptTypes();
            if (acceptTypes != null) {
                for (String raw : acceptTypes) {
                    if (raw == null) continue;
                    for (String part : raw.split(",")) {
                        String t = part.trim().toLowerCase(java.util.Locale.ROOT);
                        if (t.isEmpty()) continue;
                        if (t.contains("/")) {
                            validMimes.add(t);
                            if (t.startsWith("image/") || t.startsWith("video/")) {
                                hasMediaType = true;
                            } else {
                                hasNonMediaType = true;
                            }
                        }
                    }
                }
            }
        }
        boolean mediaOnly = hasMediaType && !hasNonMediaType;

        Intent galleryIntent = new Intent(
                Intent.ACTION_PICK,
                android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
        galleryIntent.setType("image/*");
        galleryIntent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
        if (allowMultiple) {
            galleryIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }

        // 1. Direct Gallery launch when user tapped + -> Gallery (media-only accept)
        if (mediaOnly) {
            try {
                if (galleryIntent.resolveActivity(getPackageManager()) != null) {
                    startActivityForResult(galleryIntent, REQUEST_FILE_CHOOSER);
                    return true;
                }
            } catch (Throwable t) {
                Log.w(TAG, "Direct gallery ACTION_PICK failed: " + t.getMessage());
            }
            try {
                Intent mediaGet = new Intent(Intent.ACTION_GET_CONTENT);
                mediaGet.addCategory(Intent.CATEGORY_OPENABLE);
                mediaGet.setType("image/*");
                mediaGet.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"});
                if (allowMultiple) {
                    mediaGet.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                startActivityForResult(
                        Intent.createChooser(mediaGet, "Select Media"), REQUEST_FILE_CHOOSER);
                return true;
            } catch (Throwable t) {
                Log.w(TAG, "Media GET_CONTENT failed: " + t.getMessage());
            }
        }

        Intent chooserIntent = null;

        // 2. Standard intent built by Chromium WebChromeClient + Gallery as initial chooser option
        if (fileChooserParams != null) {
            try {
                Intent defaultIntent = fileChooserParams.createIntent();
                if (defaultIntent != null) {
                    chooserIntent = Intent.createChooser(defaultIntent, "Select Media / Files");
                    if (galleryIntent.resolveActivity(getPackageManager()) != null) {
                        chooserIntent.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{galleryIntent});
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "fileChooserParams.createIntent failed: " + t.getMessage());
            }
        }

        // 3. Fallback to universal ACTION_GET_CONTENT chooser (supports Gallery, Photos, Files)
        if (chooserIntent == null) {
            Intent contentIntent = new Intent(Intent.ACTION_GET_CONTENT);
            contentIntent.addCategory(Intent.CATEGORY_OPENABLE);
            contentIntent.setType("*/*");
            if (!validMimes.isEmpty()) {
                contentIntent.putExtra(Intent.EXTRA_MIME_TYPES, validMimes.toArray(new String[0]));
            }
            if (allowMultiple) {
                contentIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            chooserIntent = Intent.createChooser(contentIntent, "Select Media / Files");
            if (galleryIntent.resolveActivity(getPackageManager()) != null) {
                chooserIntent.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{galleryIntent});
            }
        }

        try {
            startActivityForResult(chooserIntent, REQUEST_FILE_CHOOSER);
            return true;
        } catch (Throwable e) {
            Log.w(TAG, "Chooser failed, fallback to plain GET_CONTENT: " + e.getMessage());
            try {
                Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                fallback.addCategory(Intent.CATEGORY_OPENABLE);
                fallback.setType("*/*");
                if (allowMultiple) {
                    fallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                startActivityForResult(fallback, REQUEST_FILE_CHOOSER);
                return true;
            } catch (Throwable ex) {
                Log.e(TAG, "Cannot launch file chooser: " + ex.getMessage());
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                return false;
            }
        }
    }

    public void launchDirectoryPicker() {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(intent, REQUEST_DIR_CHOOSER);
        } catch (Throwable t) {
            Log.w(TAG, "Cannot launch directory picker: " + t.getMessage());
            if (webViewHost != null && webViewHost.getWebView() != null) {
                webViewHost.getWebView().evaluateJavascript(
                        "window.__onDirectoryPicked && window.__onDirectoryPicked(null);", null);
            }
        }
    }

    public void launchChatImportFolderPicker() {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(intent, REQUEST_CHAT_IMPORT_DIR);
        } catch (Throwable t) {
            deliverChatTransferResult("{\"ok\":false,\"error\":\"Klasör seçici açılamadı.\"}");
        }
    }

    public void launchChatImportFilePicker() {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            startActivityForResult(intent, REQUEST_CHAT_IMPORT_FILE);
        } catch (Throwable t) {
            deliverChatTransferResult("{\"ok\":false,\"error\":\"Dosya seçici açılamadı.\"}");
        }
    }

    public void exportChatsBackup() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String json = com.agy.util.ChatTransferManager.exportToZip(MainActivity.this);
                deliverChatTransferResult(json);
            }
        }).start();
    }

    private void deliverChatTransferResult(final String json) {
        String normalized;
        try {
            normalized = (json != null && !json.trim().isEmpty())
                    ? new org.json.JSONObject(json).toString()
                    : "{\"ok\":false,\"error\":\"Invalid response\"}";
        } catch (Throwable t) {
            org.json.JSONObject err = new org.json.JSONObject();
            try {
                err.put("ok", false);
                err.put("error", json != null ? json : "Unknown error");
            } catch (Throwable ignored) {
            }
            normalized = err.toString();
        }
        final String quotedPayload = org.json.JSONObject.quote(normalized);
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                WebView wv = getWebView();
                if (wv == null) {
                    return;
                }
                wv.evaluateJavascript(
                        "window.__onChatTransferDone && window.__onChatTransferDone(JSON.parse("
                                + quotedPayload + "));", null);
            }
        });
    }

    public void switchUiMode(String mode) {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        String cleanMode = CoreRuntimeState.normalizeUiMode(mode);
        CoreRuntimeState.saveRequestedUiMode(this, cleanMode);
        appLoaded = false;
        loadedGeneration = -1;
        splash.clearFatal();
        splash.showLoading();
        splashDeadline = System.currentTimeMillis() + SPLASH_TIMEOUT_MS;
        handler.removeCallbacks(pollServer);
        handler.post(pollServer);
        com.agy.core.CoreServerService.requestRelaunch(this);
    }

    public void restartCoreSoft() {
        splash.clearFatal();
        appLoaded = false;
        loadedGeneration = -1;
        splashDeadline = System.currentTimeMillis() + SPLASH_TIMEOUT_MS;
        splash.showLoading();
        CoreServiceLauncher.stop(this);
        handler.removeCallbacks(pollServer);
        handler.post(pollServer);
        handler.postDelayed(this::startCoreService, 500);
    }

    public void requestIgnoreBatteryOptimizations() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return;
        }
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && pm.isIgnoringBatteryOptimizations(getPackageName())) {
                String msg = com.agy.i18n.AppLanguageManager.tr(
                        this,
                        "Battery optimization is already disabled",
                        "La optimización de batería ya está desactivada",
                        "تحسين البطارية معطل بالفعل",
                        "电池优化已关闭",
                        "電池最佳化已關閉",
                        "Оптимизация батареи уже отключена");
                android.widget.Toast.makeText(this, msg, android.widget.Toast.LENGTH_SHORT).show();
                return;
            }
            Intent intent = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Throwable t) {
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Throwable ignored) {
            }
        }
    }

    private void runStartupTermuxAutoSyncAndStartCore() {
        startupSyncInFlight = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    String json = com.agy.util.ChatTransferManager.autoSyncFromTermuxBridge(MainActivity.this);
                    Log.i(TAG, "startup termux auto-sync: " + json);
                } finally {
                    handler.post(() -> {
                        startupSyncInFlight = false;
                        if (!isFinishing() && !isDestroyed() && !CoreRuntimeState.serviceRunning) {
                            startCoreService();
                        }
                    });
                }
            }
        }).start();
    }

    public void syncFromTermuxShared() {
        CoreServiceLauncher.stop(this);
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    try {
                        Thread.sleep(400);
                    } catch (InterruptedException ignored) {
                    }
                    String json = com.agy.util.ChatTransferManager.autoSyncFromTermuxBridge(MainActivity.this);
                    deliverChatTransferResult(json);
                } catch (Throwable t) {
                    Log.w(TAG, "syncFromTermuxShared failed", t);
                    deliverChatTransferResult("{\"ok\":false,\"error\":\"Sync failed\"}");
                } finally {
                    handler.postDelayed(MainActivity.this::restartCoreSoft, 300);
                }
            }
        }).start();
    }

    private static boolean isContentUri(Uri uri) {
        return uri != null && "content".equalsIgnoreCase(uri.getScheme());
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_CHAT_IMPORT_DIR) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                final Uri treeUri = data.getData();
                if (!isContentUri(treeUri)) {
                    Log.w(TAG, "Rejected non-content URI for REQUEST_CHAT_IMPORT_DIR");
                    deliverChatTransferResult("{\"ok\":false,\"error\":\"Unsupported URI scheme.\"}");
                    return;
                }
                final String resolved = com.agy.util.DocumentsContractHelper.resolveTreeUriToPath(this, treeUri);
                CoreServiceLauncher.stop(this);
                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            try {
                                Thread.sleep(400);
                            } catch (InterruptedException ignored) {
                            }
                            String json = com.agy.util.ChatTransferManager.importFromFolder(
                                    MainActivity.this, resolved != null ? new java.io.File(resolved) : null);
                            deliverChatTransferResult(json);
                        } catch (Throwable t) {
                            Log.w(TAG, "importFromFolder failed", t);
                            deliverChatTransferResult("{\"ok\":false,\"error\":\"Import failed.\"}");
                        } finally {
                            handler.postDelayed(MainActivity.this::restartCoreSoft, 500);
                        }
                    }
                }).start();
            }
            return;
        }
        if (requestCode == REQUEST_CHAT_IMPORT_FILE) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                final Uri fileUri = data.getData();
                if (!isContentUri(fileUri)) {
                    Log.w(TAG, "Rejected non-content URI for REQUEST_CHAT_IMPORT_FILE");
                    deliverChatTransferResult("{\"ok\":false,\"error\":\"Unsupported URI scheme.\"}");
                    return;
                }
                CoreServiceLauncher.stop(this);
                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            try {
                                Thread.sleep(400);
                            } catch (InterruptedException ignored) {
                            }
                            String json = com.agy.util.ChatTransferManager.importFromUri(MainActivity.this, fileUri);
                            deliverChatTransferResult(json);
                        } catch (Throwable t) {
                            Log.w(TAG, "importFromUri failed", t);
                            deliverChatTransferResult("{\"ok\":false,\"error\":\"Import failed.\"}");
                        } finally {
                            handler.postDelayed(MainActivity.this::restartCoreSoft, 500);
                        }
                    }
                }).start();
            }
            return;
        }
        if (requestCode == REQUEST_DIR_CHOOSER) {
            String realPath = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri treeUri = data.getData();
                if (isContentUri(treeUri)) {
                    try {
                        grantUriPermission(getPackageName(), treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } catch (Throwable ignored) {}
                    try {
                        getContentResolver().takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } catch (Throwable ignored) {}
                    realPath = com.agy.util.DocumentsContractHelper.resolveTreeUriToPath(this, treeUri);
                } else {
                    Log.w(TAG, "Rejected non-content URI for REQUEST_DIR_CHOOSER");
                }
            }
            if (webViewHost != null && webViewHost.getWebView() != null) {
                final String path = realPath;
                webViewHost.getWebView().post(new Runnable() {
                    @Override
                    public void run() {
                        String jsArg = path != null ? org.json.JSONObject.quote(path) : "null";
                        webViewHost.getWebView().evaluateJavascript(
                                "window.__onDirectoryPicked && window.__onDirectoryPicked(" + jsArg + ");", null);
                    }
                });
            }
            return;
        }
        if (requestCode == REQUEST_FILE_CHOOSER) {
            if (filePathCallback != null) {
                Uri[] results = null;
                try {
                    results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                } catch (Throwable t) {
                    Log.w(TAG, "parseResult error: " + t.getMessage());
                }
                if (results == null && resultCode == RESULT_OK && data != null) {
                    ClipData clipData = data.getClipData();
                    if (clipData != null && clipData.getItemCount() > 0) {
                        results = new Uri[clipData.getItemCount()];
                        for (int i = 0; i < clipData.getItemCount(); i++) {
                            results[i] = clipData.getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{data.getData()};
                    } else if (data.getDataString() != null) {
                        results = new Uri[]{Uri.parse(data.getDataString())};
                    }
                }
                Uri[] filtered = null;
                if (results != null) {
                    List<Uri> validUris = new ArrayList<>();
                    for (Uri uri : results) {
                        if (isContentUri(uri)) {
                            validUris.add(uri);
                            try {
                                grantUriPermission(getPackageName(), uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            } catch (Throwable ignored) {}
                            try {
                                getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            } catch (Throwable ignored) {}
                        }
                    }
                    if (!validUris.isEmpty()) {
                        filtered = validUris.toArray(new Uri[0]);
                    }
                }
                filePathCallback.onReceiveValue(filtered);
                filePathCallback = null;
            }
            return;
        }
        if (requestCode == REQUEST_BACKUP_EXPORT) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri exportUri = data.getData();
                if (isContentUri(exportUri)) {
                    com.agy.backup.BackupManager.getInstance(this).startExportToUri(exportUri);
                } else {
                    Log.w(TAG, "Rejected non-content URI for REQUEST_BACKUP_EXPORT");
                }
            }
            return;
        }
        if (requestCode == REQUEST_BACKUP_RESTORE) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                Uri uri = data.getData();
                if (!isContentUri(uri)) {
                    Log.w(TAG, "Rejected non-content URI for REQUEST_BACKUP_RESTORE");
                    return;
                }
                try {
                    getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Throwable ignored) {
                }
                com.agy.backup.BackupManager.getInstance(this).promptRestoreConfirmation(this, uri);
            }
        }
    }

    public void requestWebViewAudioPermission(android.webkit.PermissionRequest request) {
        if (request == null) {
            return;
        }
        Uri origin = request.getOrigin();
        boolean isUnified = CoreRuntimeState.UI_MODE_UNIFIED.equals(CoreRuntimeState.effectiveUiMode);
        int expectedPort = androidBridge != null
                ? androidBridge.getEnginePort()
                : (isUnified ? CoreRuntimeState.hubPort : CoreRuntimeState.httpsPort);
        String scheme = origin != null ? origin.getScheme() : null;
        boolean validScheme = isUnified
                ? "http".equalsIgnoreCase(scheme)
                : "https".equalsIgnoreCase(scheme);
        boolean trustedOrigin = origin != null
                && validScheme
                && com.agy.util.LoopbackHost.isLoopback(origin.getHost())
                && expectedPort > 0
                && origin.getPort() == expectedPort;
        if (!trustedOrigin) {
            Log.w(TAG, "Denied WebView audio permission from untrusted origin");
            try {
                request.deny();
            } catch (Throwable ignored) {
            }
            return;
        }
        if (this.pendingWebPermissionRequest != null && this.pendingWebPermissionRequest != request) {
            try {
                this.pendingWebPermissionRequest.deny();
            } catch (Throwable ignored) {
            }
        }
        this.pendingWebPermissionRequest = request;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, REQUEST_AUDIO_PERMISSION);
        } else {
            request.grant(request.getResources());
            this.pendingWebPermissionRequest = null;
        }
    }

    public void requestMicAccessFromJs(final String callbackId) {
        handler.post(() -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                this.pendingMicJsCallbackId = callbackId;
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, REQUEST_AUDIO_PERMISSION);
            } else {
                resolveMicJsCallback(callbackId, "granted");
            }
        });
    }

    private void resolveMicJsCallback(final String callbackId, final String status) {
        if (callbackId == null || webViewHost == null || webViewHost.getWebView() == null) {
            return;
        }
        handler.post(() -> {
            try {
                webViewHost.getWebView().evaluateJavascript(
                        "window.__agResolveMicAccess&&window.__agResolveMicAccess("
                                + org.json.JSONObject.quote(callbackId) + ","
                                + org.json.JSONObject.quote(status) + ");",
                        null);
            } catch (Throwable ignored) {
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_AUDIO_PERMISSION) {
            syncForegroundNotificationIfPermitted();
            boolean granted = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                granted = checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED;
            } else if (grantResults != null && grantResults.length > 0) {
                granted = grantResults[0] == PackageManager.PERMISSION_GRANTED;
            }
            android.webkit.PermissionRequest req = this.pendingWebPermissionRequest;
            this.pendingWebPermissionRequest = null;
            if (req != null) {
                try {
                    if (granted) {
                        req.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        req.deny();
                    }
                } catch (Throwable ignored) {
                }
            }
            String cbId = this.pendingMicJsCallbackId;
            this.pendingMicJsCallbackId = null;
            if (cbId != null) {
                resolveMicJsCallback(cbId, granted ? "granted" : "denied");
            }
            return;
        }
        if (requestCode == com.agy.ui.download.FileDownloader.REQUEST_STORAGE_DOWNLOAD) {
            WebView wv = (webViewHost != null) ? webViewHost.getWebView() : null;
            com.agy.ui.download.FileDownloader.onPermissionResult(this, wv, requestCode, grantResults);
        }
    }
}
