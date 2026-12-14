package com.agy.ui.webview;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.util.Log;
import android.webkit.WebView;

import com.agy.bridge.AndroidBridge;
import com.agy.core.CoreRuntimeState;
import com.agy.install.WebAssetsInstaller;
import com.agy.theme.ThemeManager;
import com.agy.util.AssetReader;
import com.agy.util.IoUtil;

import java.io.File;
import java.io.FileInputStream;

/**
 * Loads our asset UI (assets/web/index.html or unified-ui/index.html) with the
 * app config and capability-wrapped {@code window.Android} injected ahead of
 * every app script, origin-locked to the active loopback server.
 */
public final class AppLoader {

    private static final String TAG = "WebViewHost";
    private static final String APP_ASSET = "web/index.html";
    private static final String UNIFIED_ASSET = "web/unified-ui/index.html";
    private static final String CACHE_PREFS = "agy_webview_cache";
    private static final String KEY_LAST_CLEAR_STAMP = "last_clear_stamp";

    private AppLoader() {
    }

    public static void load(Context context, WebView webView, ThemeManager theme,
                            AndroidBridge bridge) {
        if (theme != null) {
            theme.applyToWebView(webView);
        }
        String hostTheme = resolveHostTheme(theme);

        if (CoreRuntimeState.UI_MODE_UNIFIED.equals(CoreRuntimeState.effectiveUiMode)
                && CoreRuntimeState.hubPort > 0) {
            String unifiedHtml = readUnifiedIndexHtml(context);
            if (unifiedHtml != null) {
                int hubPort = CoreRuntimeState.hubPort;
                String hubToken = CoreRuntimeState.hubToken != null ? CoreRuntimeState.hubToken : "";
                String origin = "http://127.0.0.1:" + hubPort + "/";
                String historyUrl = origin + "?hostTheme=" + hostTheme;
                clearCacheOncePerInstall(context, webView);
                webView.loadDataWithBaseURL(origin,
                        AppHtmlInjector.injectUnified(unifiedHtml, bridge, theme, hubToken),
                        "text/html", "UTF-8", historyUrl);
                return;
            }
            Log.w(TAG, "unified-ui/index.html unreadable; falling back to legacy UI");
        }

        String html = AssetReader.readString(context, APP_ASSET);
        if (html == null) {
            Log.e(TAG, "cannot read " + APP_ASSET + "; UI not loaded");
            return;
        }
        int port = bridge.getEnginePort();
        String origin = "https://127.0.0.1:" + port + "/";
        String historyUrl = origin + "?hostTheme=" + hostTheme + "&wsTransport=3";
        clearCacheOncePerInstall(context, webView);
        webView.loadDataWithBaseURL(origin, AppHtmlInjector.inject(html, bridge, theme),
                "text/html", "UTF-8", historyUrl);
    }

    private static String readUnifiedIndexHtml(Context context) {
        if (context != null) {
            File extracted = WebAssetsInstaller.uiIndex(context);
            if (extracted.isFile() && extracted.canRead()) {
                try (FileInputStream in = new FileInputStream(extracted)) {
                    return IoUtil.readAll(in, "UTF-8");
                } catch (Exception e) {
                    Log.w(TAG, "cannot read extracted unified-ui/index.html: " + e.getMessage());
                }
            }
            return AssetReader.readString(context, UNIFIED_ASSET);
        }
        return null;
    }

    private static String resolveHostTheme(ThemeManager theme) {
        if (theme != null && theme.mode() == com.agy.theme.ThemeColors.MODE_DARK) {
            return "dark";
        }
        if (theme != null && theme.mode() == com.agy.theme.ThemeColors.MODE_LIGHT) {
            return "light";
        }
        return "system";
    }

    /**
     * Clears WebView disk HTTP cache once per APK install/update rather than on
     * every cold start so long-lived remote static assets (Google Fonts, CDN
     * icons) remain cached across launches. Local web/ assets already send
     * Cache-Control: no-cache in LocalAssetServer.
     */
    @SuppressWarnings("deprecation")
    private static void clearCacheOncePerInstall(Context context, WebView webView) {
        try {
            PackageInfo pi = context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0);
            String stamp = pi.versionCode + ":" + pi.lastUpdateTime;
            SharedPreferences prefs = context.getSharedPreferences(
                    CACHE_PREFS, Context.MODE_PRIVATE);
            if (!stamp.equals(prefs.getString(KEY_LAST_CLEAR_STAMP, ""))) {
                webView.clearCache(true);
                prefs.edit().putString(KEY_LAST_CLEAR_STAMP, stamp).apply();
                Log.i(TAG, "cleared WebView disk cache for install stamp " + stamp);
            }
        } catch (Exception e) {
            Log.w(TAG, "could not verify WebView cache stamp; skipping disk clear", e);
        }
    }
}
