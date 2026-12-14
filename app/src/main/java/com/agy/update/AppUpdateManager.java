package com.agy.update;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.webkit.WebView;
import android.widget.Toast;

import com.agy.shell.RishLocator;
import com.agy.shell.ShizukuBinderClient;
import com.agy.shell.ShizukuBridge;
import com.agy.ui.MainActivity;
import com.agy.util.Sha256;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Native in-app auto-updater backing window.electronUpdater on Android.
 * Checks GitHub Releases (YagTur123/antigravity-android), downloads newer APKs
 * in the background, verifies SHA-256 integrity, exposes "Restart to Update",
 * and installs silently via Shizuku (pm install -r) or Android's PackageInstaller.
 */
public final class AppUpdateManager {

    private static final String TAG = "AppUpdateManager";

    public static final String STATE_IDLE = "idle";
    public static final String STATE_CHECKING = "checking for updates";
    public static final String STATE_AVAILABLE = "available for download";
    public static final String STATE_DOWNLOADING = "downloading";
    public static final String STATE_READY = "ready";

    private static final String RELEASES_LATEST_URL =
            "https://api.github.com/repos/YagTur123/antigravity-android/releases/latest";
    private static final String FALLBACK_VERSION = "2.40.2";
    private static final long MIN_AUTO_CHECK_GAP_MS = 45_000L;
    private static final Pattern SHA256_HEX_PATTERN = Pattern.compile("^[0-9a-f]{64}$");
    private static final Pattern SHA256_SUM_LINE_PATTERN =
            Pattern.compile("^([0-9a-fA-F]{64})\\s+\\*?(.+)$");
    private static final Pattern SHA256_BSD_LINE_PATTERN =
            Pattern.compile("^SHA256\\s*\\((.+?)\\)\\s*=\\s*([0-9a-fA-F]{64})$", Pattern.CASE_INSENSITIVE);
    private static final String UPDATES_CHANNEL_ID = "agy_updates_channel";
    private static final String UPDATE_NOTIFICATION_TAG = "agy_ota_ready";
    private static final int UPDATE_NOTIFICATION_ID = 2003;
    public static final String EXTRA_OTA_NONCE = "com.agy.extra.OTA_NONCE";
    public static final String OTA_INTENT_NONCE = java.util.UUID.randomUUID().toString();

    private static volatile AppUpdateManager instance;

    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object updateLock = new Object();

    private volatile String stateType = STATE_IDLE;
    private volatile String targetVersion = null;
    private volatile String lastNotifiedVersion = null;
    private volatile boolean checkInFlight = false;
    private volatile boolean installInFlight = false;
    private volatile long lastCheckStartedMs = 0L;
    private volatile boolean initialAutoCheckScheduled = false;
    private volatile boolean pendingInstallAfterPermission = false;
    private volatile java.lang.ref.WeakReference<WebView> activeWebViewRef =
            new java.lang.ref.WeakReference<>(null);

    private AppUpdateManager(Context context) {
        this.appContext = context.getApplicationContext();
        cleanupStaleStagedApk();
    }

    public static AppUpdateManager getInstance(Context context) {
        if (instance == null) {
            synchronized (AppUpdateManager.class) {
                if (instance == null) {
                    instance = new AppUpdateManager(context);
                }
            }
        }
        return instance;
    }

    public static File getOtaDir(Context context) {
        File dir = new File(context.getCacheDir(), "ota_updates");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    public static File getStagedApkFile(Context context) {
        return new File(getOtaDir(context), "update.apk");
    }

    private static File getStagedMetaFile(Context context) {
        return new File(getOtaDir(context), "update.json");
    }

    public void attachWebView(WebView webView) {
        this.activeWebViewRef = new java.lang.ref.WeakReference<>(webView);
        if (!initialAutoCheckScheduled) {
            initialAutoCheckScheduled = true;
            mainHandler.postDelayed(() -> checkForUpdates(false), 10_000L);
        }
    }

    public void detachWebView(WebView webView) {
        WebView cur = this.activeWebViewRef != null ? this.activeWebViewRef.get() : null;
        if (webView == null || cur == webView) {
            this.activeWebViewRef = new java.lang.ref.WeakReference<>(null);
        }
    }

    public void onWebViewPageFinished(WebView webView) {
        if (webView != null) {
            attachWebView(webView);
        }
        if (!STATE_IDLE.equals(stateType)) {
            updateState(stateType, targetVersion);
        }
    }

    public void onActivityResumed(Activity activity, WebView webView) {
        if (webView != null) {
            attachWebView(webView);
        }
        if (!STATE_IDLE.equals(stateType)) {
            updateState(stateType, targetVersion);
            mainHandler.postDelayed(() -> {
                if (!STATE_IDLE.equals(stateType)) {
                    updateState(stateType, targetVersion);
                }
            }, 900L);
        }
        if (pendingInstallAfterPermission) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                    || appContext.getPackageManager().canRequestPackageInstalls()) {
                pendingInstallAfterPermission = false;
                mainHandler.postDelayed(() -> launchSystemPackageInstaller(activity), 350L);
            }
        }
    }

    public String getStateJson() {
        try {
            JSONObject obj = new JSONObject();
            String st = this.stateType;
            String ver = this.targetVersion;
            obj.put("type", st);
            if (ver != null && !ver.isEmpty()
                    && (STATE_AVAILABLE.equals(st) || STATE_DOWNLOADING.equals(st) || STATE_READY.equals(st))) {
                JSONObject upd = new JSONObject();
                upd.put("version", ver);
                obj.put("update", upd);
            }
            return obj.toString();
        } catch (Throwable t) {
            return "{\"type\":\"idle\"}";
        }
    }

    private void updateState(String newType, String version) {
        this.stateType = newType;
        this.targetVersion = version;
        final String json = getStateJson();
        mainHandler.post(() -> {
            WebView wv = activeWebViewRef != null ? activeWebViewRef.get() : null;
            if (wv == null && MainActivity.activeActivity != null) {
                wv = MainActivity.activeActivity.getWebView();
                if (wv != null) {
                    activeWebViewRef = new java.lang.ref.WeakReference<>(wv);
                }
            }
            if (wv != null) {
                try {
                    wv.evaluateJavascript(
                            "window.__agOnUpdaterStateChanged&&window.__agOnUpdaterStateChanged("
                                    + json + ");",
                            null);
                } catch (Throwable ignored) {
                }
            }
        });
        if (STATE_READY.equals(newType) && version != null && !version.isEmpty()) {
            postUpdateReadyNotification(version);
        }
    }

    private void showToast(final String message) {
        if (message == null || message.isEmpty()) {
            return;
        }
        mainHandler.post(() -> {
            try {
                Context ctx = MainActivity.activeActivity != null ? MainActivity.activeActivity : appContext;
                Toast.makeText(ctx, message, Toast.LENGTH_SHORT).show();
            } catch (Throwable ignored) {
            }
        });
    }

    public String getInstalledVersion() {
        try {
            PackageInfo pi = appContext.getPackageManager().getPackageInfo(appContext.getPackageName(), 0);
            if (pi != null && pi.versionName != null && !pi.versionName.trim().isEmpty()) {
                return normalizeVersion(pi.versionName);
            }
        } catch (Throwable ignored) {
        }
        return FALLBACK_VERSION;
    }

    private String getUserAgent() {
        return "Antigravity-Android-Updater/" + getInstalledVersion();
    }

    public static String normalizeVersion(String raw) {
        if (raw == null) {
            return "0.0.0";
        }
        String s = raw.trim();
        while (s.startsWith("v") || s.startsWith("V")) {
            s = s.substring(1).trim();
        }
        return s.isEmpty() ? "0.0.0" : s;
    }

    private static final class ParsedVersion {
        final int[] core;
        final String preRelease;

        ParsedVersion(int[] core, String preRelease) {
            this.core = core;
            this.preRelease = preRelease;
        }
    }

    private static ParsedVersion parseVersion(String raw) {
        String v = normalizeVersion(raw);
        int plusIdx = v.indexOf('+');
        if (plusIdx >= 0) {
            v = v.substring(0, plusIdx);
        }
        String preRelease = "";
        int dashIdx = v.indexOf('-');
        if (dashIdx >= 0) {
            preRelease = v.substring(dashIdx + 1).trim().toLowerCase(Locale.ROOT);
            v = v.substring(0, dashIdx);
        }
        String[] segs = v.split("\\.");
        int[] core = new int[4];
        for (int i = 0; i < Math.min(segs.length, 4); i++) {
            try {
                core[i] = Integer.parseInt(segs[i].replaceAll("[^0-9]", ""));
            } catch (NumberFormatException ignored) {
                core[i] = 0;
            }
        }
        return new ParsedVersion(core, preRelease);
    }

    private static List<String> tokenizePreRelease(String pre) {
        List<String> tokens = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        int prevType = 0; // 1 = digit, 2 = alpha
        for (int i = 0; i < pre.length(); i++) {
            char c = pre.charAt(i);
            if (c == '.' || c == '-' || c == '_') {
                if (cur.length() > 0) {
                    tokens.add(cur.toString());
                    cur.setLength(0);
                }
                prevType = 0;
                continue;
            }
            int type = (c >= '0' && c <= '9') ? 1 : 2;
            if (prevType != 0 && prevType != type && cur.length() > 0) {
                tokens.add(cur.toString());
                cur.setLength(0);
            }
            cur.append(c);
            prevType = type;
        }
        if (cur.length() > 0) {
            tokens.add(cur.toString());
        }
        return tokens;
    }

    private static int preTagRank(String token) {
        if ("alpha".equals(token) || "a".equals(token)) return 1;
        if ("beta".equals(token) || "b".equals(token)) return 2;
        if ("pre".equals(token) || "preview".equals(token)) return 3;
        if ("rc".equals(token)) return 4;
        return 0;
    }

    private static boolean isAllDigits(String s) {
        if (s == null || s.isEmpty()) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    private static int comparePreRelease(String preA, String preB) {
        boolean emptyA = preA == null || preA.isEmpty();
        boolean emptyB = preB == null || preB.isEmpty();
        if (emptyA && emptyB) return 0;
        if (emptyA) return 1;   // stable > prerelease
        if (emptyB) return -1;  // prerelease < stable

        List<String> ta = tokenizePreRelease(preA);
        List<String> tb = tokenizePreRelease(preB);
        int len = Math.min(ta.size(), tb.size());
        for (int i = 0; i < len; i++) {
            String sa = ta.get(i);
            String sb = tb.get(i);
            if (sa.equals(sb)) continue;
            boolean numA = isAllDigits(sa);
            boolean numB = isAllDigits(sb);
            if (numA && numB) {
                try {
                    long la = Long.parseLong(sa);
                    long lb = Long.parseLong(sb);
                    if (la != lb) return la < lb ? -1 : 1;
                    continue;
                } catch (NumberFormatException ignored) {
                }
            }
            if (numA != numB) {
                return numA ? -1 : 1;
            }
            int ra = preTagRank(sa);
            int rb = preTagRank(sb);
            if (ra > 0 && rb > 0 && ra != rb) {
                return ra < rb ? -1 : 1;
            }
            int cmp = sa.compareTo(sb);
            if (cmp != 0) return cmp < 0 ? -1 : 1;
        }
        return Integer.compare(ta.size(), tb.size());
    }

    public static boolean isRemoteNewer(String installed, String remote) {
        ParsedVersion a = parseVersion(installed);
        ParsedVersion b = parseVersion(remote);
        for (int i = 0; i < a.core.length; i++) {
            if (b.core[i] != a.core[i]) {
                return b.core[i] > a.core[i];
            }
        }
        return comparePreRelease(a.preRelease, b.preRelease) < 0;
    }

    private void cleanupStaleStagedApk() {
        try {
            File apk = getStagedApkFile(appContext);
            File meta = getStagedMetaFile(appContext);
            if (!apk.exists() && !meta.exists()) {
                return;
            }
            String installed = getInstalledVersion();
            if (meta.isFile()) {
                String raw = readSmallFile(meta);
                JSONObject obj = new JSONObject(raw);
                String stagedVer = obj.optString("version", "");
                long expectedSize = obj.optLong("size", -1L);
                String expectedSha256 = obj.optString("sha256", "").trim().toLowerCase(Locale.ROOT);
                boolean shaOk = expectedSha256.isEmpty() || verifySha256(apk, expectedSha256);
                if (!stagedVer.isEmpty() && isRemoteNewer(installed, stagedVer)
                        && apk.isFile() && (expectedSize <= 0L || apk.length() == expectedSize)
                        && shaOk
                        && isValidApkArchive(apk)) {
                    this.stateType = STATE_READY;
                    this.targetVersion = stagedVer;
                    Log.i(TAG, "Restored verified staged update v" + stagedVer);
                    return;
                }
            }
            if (apk.exists()) apk.delete();
            if (meta.exists()) meta.delete();
            cancelUpdateReadyNotification();
        } catch (Throwable t) {
            Log.w(TAG, "cleanupStaleStagedApk: " + t.getMessage());
        }
    }

    public void checkForUpdates(final boolean manual) {
        synchronized (updateLock) {
            long now = System.currentTimeMillis();
            if (checkInFlight) {
                if (manual) {
                    showToast("Checking for updates…");
                }
                return;
            }
            if (STATE_READY.equals(stateType) && targetVersion != null && getStagedApkFile(appContext).isFile()) {
                if (manual) {
                    showToast("Update v" + targetVersion + " is ready — tap Restart to Update");
                }
                updateState(STATE_READY, targetVersion);
                return;
            }
            if (!manual && (now - lastCheckStartedMs) < MIN_AUTO_CHECK_GAP_MS) {
                return;
            }
            checkInFlight = true;
            lastCheckStartedMs = now;
        }

        Thread worker = new Thread(() -> {
            try {
                runUpdateCheck(manual);
            } finally {
                synchronized (updateLock) {
                    checkInFlight = false;
                }
            }
        }, "AgyAppUpdater");
        worker.setDaemon(true);
        worker.start();
    }

    private void runUpdateCheck(boolean manual) {
        updateState(STATE_CHECKING, null);
        final String userAgent = getUserAgent();
        try {
            JSONObject release = fetchJsonFollowRedirects(RELEASES_LATEST_URL, userAgent);
            if (release.optBoolean("draft", false) || release.optBoolean("prerelease", false)) {
                updateState(STATE_IDLE, null);
                if (manual) {
                    showToast("No stable release available yet");
                }
                return;
            }
            String tagName = release.optString("tag_name", "").trim();
            if (tagName.isEmpty()) {
                updateState(STATE_IDLE, null);
                if (manual) {
                    showToast("Could not read release version");
                }
                return;
            }
            String remoteVer = normalizeVersion(tagName);
            String installedVer = getInstalledVersion();
            if (!isRemoteNewer(installedVer, remoteVer)) {
                updateState(STATE_IDLE, null);
                if (manual) {
                    showToast("Antigravity is up to date (v" + installedVer + ")");
                }
                return;
            }

            JSONArray assets = release.optJSONArray("assets");
            JSONObject chosenAsset = selectApkAsset(assets);
            if (chosenAsset == null) {
                updateState(STATE_IDLE, null);
                if (manual) {
                    showToast("Release v" + remoteVer + " has no compatible APK asset yet");
                }
                return;
            }

            String assetName = chosenAsset.optString("name", "");
            String downloadUrl = chosenAsset.optString("browser_download_url", "");
            long expectedSize = chosenAsset.optLong("size", -1L);
            if (downloadUrl.isEmpty()) {
                updateState(STATE_IDLE, null);
                return;
            }

            String expectedSha256 = resolveExpectedSha256(chosenAsset, assets, assetName, userAgent);

            File stagedApk = getStagedApkFile(appContext);
            File stagedMeta = getStagedMetaFile(appContext);
            if (stagedApk.isFile() && (expectedSize <= 0L || stagedApk.length() == expectedSize)
                    && (expectedSha256 == null || verifySha256(stagedApk, expectedSha256))
                    && isValidApkArchive(stagedApk)) {
                PackageInfo archiveInfo = appContext.getPackageManager()
                        .getPackageArchiveInfo(stagedApk.getAbsolutePath(), 0);
                if (archiveInfo != null && remoteVer.equals(normalizeVersion(archiveInfo.versionName))) {
                    writeStagedMeta(stagedMeta, remoteVer, stagedApk.length(), expectedSha256);
                    updateState(STATE_READY, remoteVer);
                    if (manual) {
                        showToast("Update v" + remoteVer + " ready to install");
                    }
                    return;
                }
            }

            updateState(STATE_AVAILABLE, remoteVer);
            updateState(STATE_DOWNLOADING, remoteVer);

            File partFile = new File(getOtaDir(appContext), "update.apk.part");
            if (partFile.exists()) {
                partFile.delete();
            }

            downloadBinaryFollowRedirects(downloadUrl, partFile, expectedSize, userAgent);

            if (expectedSha256 != null && !verifySha256(partFile, expectedSha256)) {
                partFile.delete();
                throw new IllegalStateException("Downloaded APK failed SHA-256 verification");
            }

            if (!isValidApkArchive(partFile)) {
                partFile.delete();
                throw new IllegalStateException("Downloaded APK failed archive verification");
            }

            if (stagedApk.exists() && !stagedApk.delete()) {
                throw new IllegalStateException("Cannot replace previous staged APK");
            }
            if (!partFile.renameTo(stagedApk)) {
                copyFile(partFile, stagedApk);
                partFile.delete();
            }

            writeStagedMeta(stagedMeta, remoteVer, stagedApk.length(), expectedSha256);
            Log.i(TAG, "Update v" + remoteVer + " downloaded (" + stagedApk.length() + " bytes)");
            updateState(STATE_READY, remoteVer);
            if (manual) {
                showToast("Update v" + remoteVer + " downloaded — tap Restart to Update");
            }
        } catch (Throwable t) {
            Log.w(TAG, "Update check failed: " + t.getMessage());
            updateState(STATE_IDLE, null);
            if (manual) {
                showToast("Update check failed: " + t.getMessage());
            }
        }
    }

    private static int getAbiPriority(String lowerName) {
        String[] supported = Build.SUPPORTED_ABIS;
        if (supported != null) {
            for (int i = 0; i < supported.length; i++) {
                String abi = supported[i].toLowerCase(Locale.ROOT);
                if (lowerName.contains(abi)) {
                    return i;
                }
            }
        }
        return -1;
    }

    private static boolean hasForeignAbiTag(String lowerName) {
        String[] knownAbis = {"arm64-v8a", "armeabi-v7a", "x86_64", "x86"};
        boolean mentionsAbi = false;
        for (String abi : knownAbis) {
            if (lowerName.contains(abi)) {
                mentionsAbi = true;
                break;
            }
        }
        if (!mentionsAbi) {
            return false;
        }
        return getAbiPriority(lowerName) < 0;
    }

    private static JSONObject selectApkAsset(JSONArray assets) {
        if (assets == null || assets.length() == 0) {
            return null;
        }
        JSONObject bestAsset = null;
        int bestScore = -1;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a == null) continue;
            String name = a.optString("name", "");
            String lower = name.toLowerCase(Locale.ROOT);
            if (!lower.endsWith(".apk")) continue;
            if (hasForeignAbiTag(lower)) continue;

            int abiIdx = getAbiPriority(lower);
            int score;
            if ("antigravity.apk".equals(lower)) {
                score = 100;
            } else if (lower.startsWith("antigravity") && abiIdx >= 0) {
                score = 110 - abiIdx;
            } else if (lower.startsWith("antigravity")) {
                score = 80;
            } else if (abiIdx >= 0) {
                score = 60 - abiIdx;
            } else {
                score = 40;
            }
            if (score > bestScore) {
                bestScore = score;
                bestAsset = a;
            }
        }
        return bestAsset;
    }

    private static String extractDigestSha256(JSONObject asset) {
        if (asset == null) return null;
        String digest = asset.optString("digest", "").trim().toLowerCase(Locale.ROOT);
        if (digest.startsWith("sha256:")) {
            String hex = digest.substring("sha256:".length()).trim();
            if (SHA256_HEX_PATTERN.matcher(hex).matches()) {
                return hex;
            }
        }
        return null;
    }

    private static String resolveExpectedSha256(
            JSONObject chosenAsset, JSONArray assets, String assetName, String userAgent) throws Exception {
        String digestHash = extractDigestSha256(chosenAsset);
        if (digestHash != null) {
            return digestHash;
        }
        if (assets == null || assetName == null || assetName.isEmpty()) {
            return null;
        }
        String sumsUrl = null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a == null) continue;
            String n = a.optString("name", "").trim().toLowerCase(Locale.ROOT);
            if ("sha256sums.txt".equals(n) || "sha256sums".equals(n)) {
                sumsUrl = a.optString("browser_download_url", "");
                break;
            }
        }
        if (sumsUrl == null || sumsUrl.isEmpty()) {
            return null;
        }
        String sumsBody = fetchTextFollowRedirects(sumsUrl, userAgent, 262_144);
        String parsed = parseSha256ForFile(sumsBody, assetName);
        if (parsed == null) {
            throw new IllegalStateException("SHA256SUMS.txt does not list checksum for " + assetName);
        }
        return parsed;
    }

    private static String parseSha256ForFile(String sumsText, String targetFileName) {
        if (sumsText == null || targetFileName == null || targetFileName.isEmpty()) {
            return null;
        }
        String targetLower = targetFileName.trim().toLowerCase(Locale.ROOT);
        String[] lines = sumsText.split("\\r?\\n");
        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (line.isEmpty() || line.startsWith("#")) continue;
            Matcher m = SHA256_SUM_LINE_PATTERN.matcher(line);
            if (m.matches()) {
                String hash = m.group(1).toLowerCase(Locale.ROOT);
                String file = m.group(2).trim();
                int slash = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
                String base = slash >= 0 ? file.substring(slash + 1) : file;
                if (base.toLowerCase(Locale.ROOT).equals(targetLower)) {
                    return hash;
                }
                continue;
            }
            Matcher bsd = SHA256_BSD_LINE_PATTERN.matcher(line);
            if (bsd.matches()) {
                String file = bsd.group(1).trim();
                String hash = bsd.group(2).toLowerCase(Locale.ROOT);
                int slash = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
                String base = slash >= 0 ? file.substring(slash + 1) : file;
                if (base.toLowerCase(Locale.ROOT).equals(targetLower)) {
                    return hash;
                }
            }
        }
        return null;
    }

    private static boolean verifySha256(File file, String expectedHex) {
        if (file == null || !file.isFile() || expectedHex == null || expectedHex.isEmpty()) {
            return false;
        }
        try {
            String actual = Sha256.of(file);
            return actual != null && actual.equalsIgnoreCase(expectedHex.trim());
        } catch (Throwable t) {
            Log.w(TAG, "SHA-256 verification error: " + t.getMessage());
            return false;
        }
    }

    private static JSONObject fetchJsonFollowRedirects(String urlStr, String userAgent) throws Exception {
        String body = fetchTextFollowRedirects(urlStr, userAgent, 2 * 1024 * 1024);
        return new JSONObject(body);
    }

    private static String fetchTextFollowRedirects(String urlStr, String userAgent, int maxBytes) throws Exception {
        String currentUrl = urlStr;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(20_000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", userAgent);
            conn.setRequestProperty("Accept", "application/vnd.github+json, text/plain, */*");
            try {
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) {
                        throw new IllegalStateException("Redirect missing Location");
                    }
                    currentUrl = new URL(new URL(currentUrl), loc).toString();
                    continue;
                }
                if (code != 200) {
                    throw new IllegalStateException("GitHub HTTP " + code);
                }
                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[8192];
                    int total = 0;
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > maxBytes) {
                            throw new IllegalStateException("Response exceeds max size (" + maxBytes + " bytes)");
                        }
                        bos.write(buf, 0, n);
                    }
                    return new String(bos.toByteArray(), StandardCharsets.UTF_8);
                }
            } finally {
                conn.disconnect();
            }
        }
        throw new IllegalStateException("Too many redirects");
    }

    private static void downloadBinaryFollowRedirects(
            String urlStr, File destFile, long expectedSize, String userAgent) throws Exception {
        String currentUrl = urlStr;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20_000);
            conn.setReadTimeout(60_000);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", userAgent);
            conn.setRequestProperty("Accept", "application/octet-stream, */*");
            try {
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) {
                        throw new IllegalStateException("Asset redirect missing Location");
                    }
                    currentUrl = new URL(new URL(currentUrl), loc).toString();
                    continue;
                }
                if (code != 200) {
                    throw new IllegalStateException("Download HTTP " + code);
                }
                long total = 0L;
                try (InputStream in = new BufferedInputStream(conn.getInputStream(), 65536);
                     OutputStream out = new BufferedOutputStream(new FileOutputStream(destFile), 65536)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        total += n;
                    }
                    out.flush();
                }
                if (expectedSize > 0L && total != expectedSize) {
                    destFile.delete();
                    throw new IllegalStateException("Incomplete APK download (" + total + "/" + expectedSize + " bytes)");
                }
                return;
            } finally {
                conn.disconnect();
            }
        }
        throw new IllegalStateException("Too many download redirects");
    }

    private boolean isValidApkArchive(File apkFile) {
        if (apkFile == null || !apkFile.isFile() || apkFile.length() < 1024L) {
            return false;
        }
        try (FileInputStream fis = new FileInputStream(apkFile)) {
            byte[] magic = new byte[4];
            if (fis.read(magic) != 4
                    || magic[0] != 0x50 || magic[1] != 0x4B || magic[2] != 0x03 || magic[3] != 0x04) {
                return false;
            }
        } catch (Throwable t) {
            return false;
        }
        try {
            PackageInfo pi = appContext.getPackageManager()
                    .getPackageArchiveInfo(apkFile.getAbsolutePath(), 0);
            return pi != null && appContext.getPackageName().equals(pi.packageName);
        } catch (Throwable t) {
            return false;
        }
    }

    public void applyUpdate() {
        final File apk;
        synchronized (updateLock) {
            if (installInFlight) {
                return;
            }
            apk = getStagedApkFile(appContext);
            if (!apk.isFile() || !isValidApkArchive(apk)) {
                checkForUpdates(true);
                return;
            }
            installInFlight = true;
        }
        Thread installerThread = new Thread(() -> {
            try {
                if (trySilentInstallViaShizuku(apk)) {
                    return;
                }
                mainHandler.post(() -> launchSystemPackageInstaller(MainActivity.activeActivity));
            } finally {
                synchronized (updateLock) {
                    installInFlight = false;
                }
            }
        }, "AgyApkInstaller");
        installerThread.setDaemon(true);
        installerThread.start();
    }

    private boolean trySilentInstallViaShizuku(File apkFile) {
        try {
            ShizukuBridge shizuku = new ShizukuBridge(appContext);
            if (!shizuku.isAvailable()) {
                return false;
            }
            String idCheck = shizuku.exec("id");
            if (idCheck == null || (!idCheck.contains("uid=2000") && !idCheck.contains("uid=0"))) {
                return false;
            }

            String pkg = appContext.getPackageName();
            String remoteTmp = "/data/local/tmp/agy_ota_" + pkg.replace('.', '_') + ".apk";
            String streamCmd = "rm -f " + remoteTmp
                    + " && cat > " + remoteTmp
                    + " && chmod 644 " + remoteTmp
                    + " && wc -c < " + remoteTmp;

            showToast("Installing update via Shizuku…");

            StringBuilder out = new StringBuilder();
            int code = -1;

            android.os.IBinder directBinder = ShizukuBinderClient.acquireBinder(appContext, pkg, 1200L);
            if (directBinder != null && directBinder.pingBinder()
                    && ShizukuBinderClient.ensurePermission(directBinder, pkg, 8000L)) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                try (InputStream fis = new BufferedInputStream(new FileInputStream(apkFile), 65536)) {
                    code = ShizukuBinderClient.runRemoteProcess(
                            directBinder,
                            new String[]{"/system/bin/sh", "-c", streamCmd},
                            ShizukuBinderClient.buildCleanRemoteEnv(),
                            null, fis, bos, bos);
                }
                out.append(new String(bos.toByteArray(), StandardCharsets.UTF_8).trim());
            } else {
                File rish = new RishLocator(appContext).rishBinary();
                if (!rish.isFile() || !rish.canExecute()) {
                    return false;
                }
                ProcessBuilder pb = new ProcessBuilder(
                        rish.getAbsolutePath(),
                        "-c",
                        "env -u LD_LIBRARY_PATH sh -c '" + streamCmd + "'");
                pb.redirectErrorStream(true);
                Map<String, String> env = pb.environment();
                env.remove("LD_LIBRARY_PATH");
                env.put("RISH_APPLICATION_ID", pkg);
                pb.directory(appContext.getFilesDir());

                Process p = pb.start();
                try (InputStream fis = new BufferedInputStream(new FileInputStream(apkFile), 65536);
                     OutputStream pos = new BufferedOutputStream(p.getOutputStream(), 65536)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = fis.read(buf)) != -1) {
                        pos.write(buf, 0, n);
                    }
                    pos.flush();
                }
                try (BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        out.append(line.trim());
                    }
                }
                code = p.waitFor();
            }
            if (code != 0) {
                Log.w(TAG, "Shizuku stream APK exited " + code + ": " + out);
                return false;
            }

            long remoteBytes = -1L;
            try {
                remoteBytes = Long.parseLong(out.toString().replaceAll("[^0-9]", ""));
            } catch (NumberFormatException ignored) {
            }
            if (remoteBytes != apkFile.length()) {
                shizuku.exec("rm -f " + remoteTmp);
                Log.w(TAG, "Shizuku size mismatch: " + remoteBytes + " != " + apkFile.length());
                return false;
            }

            String remoteLog = "/data/local/tmp/agy_ota_" + pkg.replace('.', '_') + ".log";
            String installCmd = "nohup sh -c 'sleep 0.6; pm install -r " + remoteTmp
                    + " >" + remoteLog + " 2>&1; rc=$?; rm -f " + remoteTmp
                    + "; if [ $rc -eq 0 ]; then monkey -p " + pkg
                    + " -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; fi'"
                    + " </dev/null >/dev/null 2>&1 &";
            String res = shizuku.exec(installCmd);
            if (res != null && res.startsWith("error:")) {
                shizuku.exec("rm -f " + remoteTmp);
                return false;
            }
            Log.i(TAG, "Detached Shizuku pm install scheduled for " + remoteTmp);
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "Shizuku install fallback: " + t.getMessage());
            return false;
        }
    }

    private void launchSystemPackageInstaller(Activity activity) {
        try {
            Context host = activity != null ? activity : appContext;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !appContext.getPackageManager().canRequestPackageInstalls()) {
                pendingInstallAfterPermission = true;
                showToast("Allow 'Install unknown apps' to apply update");
                Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + appContext.getPackageName()));
                if (!(host instanceof Activity)) {
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                }
                host.startActivity(permIntent);
                return;
            }

            pendingInstallAfterPermission = false;
            Uri apkUri = UpdateApkProvider.buildUpdateUri(appContext);
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            installIntent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
            host.startActivity(installIntent);
        } catch (Throwable t) {
            Log.e(TAG, "Failed to launch system package installer: " + t.getMessage());
            showToast("Cannot launch installer: " + t.getMessage());
        }
    }

    private static void writeStagedMeta(File metaFile, String version, long size, String sha256) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("version", version);
            obj.put("size", size);
            if (sha256 != null && !sha256.isEmpty()) {
                obj.put("sha256", sha256);
            }
            obj.put("savedAt", System.currentTimeMillis());
            try (FileOutputStream fos = new FileOutputStream(metaFile)) {
                fos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Throwable ignored) {
        }
    }

    private static String readSmallFile(File f) throws Exception {
        try (FileInputStream fis = new FileInputStream(f);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private void postUpdateReadyNotification(String version) {
        if (version == null || version.isEmpty() || version.equals(lastNotifiedVersion)) {
            return;
        }
        lastNotifiedVersion = version;
        try {
            NotificationManager nm = (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                        UPDATES_CHANNEL_ID,
                        com.agy.i18n.AppLanguageManager.tr(
                                appContext,
                                "App Updates",
                                "Actualizaciones de la aplicación",
                                "تحديثات التطبيق",
                                "应用更新",
                                "應用程式更新",
                                "Обновления приложения",
                                "Uygulama Güncellemeleri"),
                        NotificationManager.IMPORTANCE_DEFAULT);
                nm.createNotificationChannel(ch);
            }
            int iconId = appContext.getResources().getIdentifier(
                    "ic_notification", "drawable", appContext.getPackageName());
            if (iconId == 0) {
                iconId = android.R.drawable.stat_sys_download_done;
            }
            Intent tapIntent = appContext.getPackageManager().getLaunchIntentForPackage(appContext.getPackageName());
            if (tapIntent == null) {
                tapIntent = new Intent(appContext, MainActivity.class);
            }
            tapIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            tapIntent.putExtra(MainActivity.EXTRA_APPLY_OTA_UPDATE, true);
            tapIntent.putExtra(EXTRA_OTA_NONCE, OTA_INTENT_NONCE);
            int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                    : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getActivity(appContext, UPDATE_NOTIFICATION_ID, tapIntent, piFlags);

            String title = com.agy.i18n.AppLanguageManager.tr(
                    appContext,
                    "Antigravity v" + version + " ready to install",
                    "Antigravity v" + version + " lista para instalar",
                    "تحديث Antigravity v" + version + " جاهز للتثبيت",
                    "Antigravity v" + version + " 已就绪，可安装",
                    "Antigravity v" + version + " 已就緒，可安裝",
                    "Antigravity v" + version + " готова к установке",
                    "Antigravity v" + version + " yüklemeye hazır");
            String body = com.agy.i18n.AppLanguageManager.tr(
                    appContext,
                    "Update downloaded and verified. Tap to install without losing data.",
                    "Actualización descargada y verificada. Toca para instalar sin perder datos.",
                    "تم تنزيل التحديث والتحقق منه. اضغط للتثبيت دون فقدان البيانات.",
                    "更新已下载并验证，点击即可无损安装。",
                    "更新已下載並驗證，點擊即可無損安裝。",
                    "Обновление загружено и проверено. Нажмите для установки без потери данных.",
                    "Güncelleme indirildi ve doğrulandı. Verilerinizi kaybetmeden yüklemek için dokunun.");
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(appContext, UPDATES_CHANNEL_ID)
                    : new Notification.Builder(appContext);
            builder.setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setSmallIcon(iconId)
                    .setContentIntent(pi)
                    .setOnlyAlertOnce(true)
                    .setAutoCancel(true);
            nm.notify(UPDATE_NOTIFICATION_TAG, UPDATE_NOTIFICATION_ID, builder.build());
        } catch (Throwable ignored) {
        }
    }

    private void cancelUpdateReadyNotification() {
        try {
            NotificationManager nm = (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(UPDATE_NOTIFICATION_TAG, UPDATE_NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {
        }
    }

    private static void copyFile(File src, File dst) throws Exception {
        try (InputStream in = new BufferedInputStream(new FileInputStream(src), 65536);
             OutputStream out = new BufferedOutputStream(new FileOutputStream(dst), 65536)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
        }
    }
}
