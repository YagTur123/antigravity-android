package com.agy.ui;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Log;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.Toast;

import com.agy.i18n.AppLanguageManager;
import com.agy.provider.AttachmentFileProvider;
import com.agy.util.GalleryMediaStore;
import com.agy.util.GalleryThumbnailCache;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Request-scoped coordinator owning the WebView {@code ValueCallback<Uri[]>}
 * lifecycle across all 4 composer attachment routes: In-App Gallery, Camera
 * Capture, Files/Documents (SAF), and Clipboard Image Paste.
 */
public final class FileChooserCoordinator {

    private static final String TAG = "FileChooserCoord";

    public static final int REQUEST_FILE_CHOOSER = 1002;
    public static final int REQUEST_CAMERA_CAPTURE = 1006;
    public static final int REQUEST_PHOTO_PICKER = 1007;
    public static final int REQUEST_GALLERY_PERMISSION = 1008;
    public static final int REQUEST_CAMERA_PERMISSION = 1009;

    // API 33+ Photo Picker constants as string literals for API 28 javac compatibility
    private static final String ACTION_PICK_IMAGES = "android.provider.action.PICK_IMAGES";
    private static final String EXTRA_PICK_IMAGES_MAX = "android.provider.extra.PICK_IMAGES_MAX";

    private static final String PREFS_NAME = "agy_gallery_prefs";
    private static final String KEY_PERM_REQUESTED = "gallery_perm_requested";
    private static final long MODE_TTL_MS = 4000L;
    private static final long MAX_CLIPBOARD_BYTES = 25L * 1024L * 1024L;

    private static final SecureRandom RNG = new SecureRandom();
    private static final AtomicLong NEXT_REQUEST_ID = new AtomicLong(1L);
    private static final ExecutorService IO_EXECUTOR = Executors.newFixedThreadPool(2);

    private static volatile GallerySession activeGallerySession;

    public static final class GallerySession {
        public final String token;
        private final byte[] tokenBytes;
        public final long requestId;
        public final boolean allowMultiple;
        public final boolean allowVideo;
        public final ConcurrentHashMap<String, GalleryMediaStore.MediaRef> authorizedItems =
                new ConcurrentHashMap<>();
        public volatile boolean active = true;

        GallerySession(String token, long requestId, boolean allowMultiple, boolean allowVideo) {
            this.token = token;
            this.tokenBytes = token.getBytes(StandardCharsets.UTF_8);
            this.requestId = requestId;
            this.allowMultiple = allowMultiple;
            this.allowVideo = allowVideo;
        }

        boolean matchesToken(String candidate) {
            if (!active || candidate == null || candidate.isEmpty()) {
                return false;
            }
            return MessageDigest.isEqual(tokenBytes, candidate.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static final class PendingChooser {
        final long requestId;
        final ValueCallback<Uri[]> callback;
        final WebChromeClient.FileChooserParams params;
        final boolean allowMultiple;
        final boolean allowVideo;
        final List<String> validMimes;
        final WebView webView;
        File pendingCameraFile;
        Uri pendingCameraUri;

        PendingChooser(long requestId, ValueCallback<Uri[]> callback,
                       WebChromeClient.FileChooserParams params,
                       boolean allowMultiple, boolean allowVideo,
                       List<String> validMimes, WebView webView) {
            this.requestId = requestId;
            this.callback = callback;
            this.params = params;
            this.allowMultiple = allowMultiple;
            this.allowVideo = allowVideo;
            this.validMimes = validMimes;
            this.webView = webView;
        }
    }

    private final Activity activity;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private PendingChooser activeChooser;
    private volatile String nextMode;
    private volatile long nextModeAtMs;
    private boolean lastResumeHadGalleryPerm;

    public FileChooserCoordinator(Activity activity) {
        this.activity = activity;
        this.lastResumeHadGalleryPerm = GalleryMediaStore.hasReadPermission(activity);
    }

    public static GallerySession validateGallerySession(String token) {
        GallerySession s = activeGallerySession;
        if (s != null && s.matchesToken(token)) {
            return s;
        }
        return null;
    }

    private static void invalidateGallerySession() {
        GallerySession s = activeGallerySession;
        activeGallerySession = null;
        if (s != null) {
            s.active = false;
            s.authorizedItems.clear();
        }
        GalleryThumbnailCache.cancelInFlight();
    }

    private static String randomHex(int numBytes) {
        byte[] b = new byte[numBytes];
        RNG.nextBytes(b);
        char[] hex = "0123456789abcdef".toCharArray();
        char[] out = new char[b.length * 2];
        for (int i = 0; i < b.length; i++) {
            int v = b[i] & 0xFF;
            out[i * 2] = hex[v >>> 4];
            out[i * 2 + 1] = hex[v & 0x0F];
        }
        return new String(out);
    }

    public void setNextFileChooserMode(String mode) {
        if (mode == null || mode.trim().isEmpty()) {
            this.nextMode = null;
            this.nextModeAtMs = 0L;
            return;
        }
        String clean = mode.trim().toLowerCase(Locale.US);
        if ("gallery".equals(clean) || "camera".equals(clean)
                || "files".equals(clean) || "clipboard".equals(clean)) {
            this.nextMode = clean;
            this.nextModeAtMs = System.currentTimeMillis();
        }
    }

    private String consumeNextMode() {
        String mode = this.nextMode;
        long at = this.nextModeAtMs;
        this.nextMode = null;
        this.nextModeAtMs = 0L;
        if (mode == null || (System.currentTimeMillis() - at) > MODE_TTL_MS) {
            return null;
        }
        return mode;
    }

    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback,
                                     WebChromeClient.FileChooserParams params) {
        if (callback == null) {
            return false;
        }
        // Cancel any previous pending chooser cleanly before starting a new one
        if (activeChooser != null) {
            finishChooser(activeChooser.requestId, null);
        }

        final String requestedMode = consumeNextMode();
        final boolean allowMultiple = params != null
                && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        final boolean captureEnabled = params != null && params.isCaptureEnabled();

        List<String> validMimes = new ArrayList<>();
        boolean hasImage = false;
        boolean hasVideo = false;
        boolean hasNonMedia = false;
        if (params != null && params.getAcceptTypes() != null) {
            for (String raw : params.getAcceptTypes()) {
                if (raw == null) continue;
                for (String part : raw.split(",")) {
                    String t = part.trim().toLowerCase(Locale.ROOT);
                    if (t.isEmpty()) continue;
                    if (t.contains("/")) {
                        validMimes.add(t);
                        if (t.startsWith("image/")) {
                            hasImage = true;
                        } else if (t.startsWith("video/")) {
                            hasVideo = true;
                        } else if ("*/*".equals(t)) {
                            hasNonMedia = true;
                        } else {
                            hasNonMedia = true;
                        }
                    }
                }
            }
        }

        boolean mediaOnly = (hasImage || hasVideo) && !hasNonMedia;
        boolean allowVideo = hasVideo || "gallery".equals(requestedMode) && (validMimes.isEmpty() || validMimes.contains("*/*"));

        long reqId = NEXT_REQUEST_ID.getAndIncrement();
        PendingChooser chooser = new PendingChooser(
                reqId, callback, params, allowMultiple, allowVideo, validMimes, webView);
        this.activeChooser = chooser;

        // Route 1: Clipboard image paste
        if ("clipboard".equals(requestedMode)) {
            handleClipboardImage(reqId);
            return true;
        }

        // Route 2: Camera photo capture
        if ("camera".equals(requestedMode) || (requestedMode == null && captureEnabled)) {
            launchCameraCapture(reqId);
            return true;
        }

        // Route 3: Explicit Files / Documents (SAF)
        if ("files".equals(requestedMode)) {
            launchSystemFileChooser(reqId);
            return true;
        }

        // Route 4: In-app Gallery Picker
        boolean shouldUseGallery = "gallery".equals(requestedMode)
                || (requestedMode == null && mediaOnly && !captureEnabled);
        if (shouldUseGallery && webView != null) {
            openInAppGallery(chooser);
            return true;
        }

        // Default: System file chooser
        launchSystemFileChooser(reqId);
        return true;
    }

    private void openInAppGallery(final PendingChooser chooser) {
        invalidateGallerySession();
        String token = randomHex(16);
        GallerySession session = new GallerySession(
                token, chooser.requestId, chooser.allowMultiple, chooser.allowVideo);
        activeGallerySession = session;

        String permState = getGalleryPermissionState();
        String js = "(function(){try{return !!(window.__agGalleryPicker&&window.__agGalleryPicker.open("
                + chooser.requestId + ","
                + JSONObject.quote(token) + ","
                + chooser.allowMultiple + ","
                + chooser.allowVideo + ","
                + JSONObject.quote(permState)
                + "));}catch(e){return false;}})()";

        chooser.webView.evaluateJavascript(js, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (activeChooser == null || activeChooser.requestId != chooser.requestId) {
                    return;
                }
                if (!"true".equals(value)) {
                    invalidateGallerySession();
                    launchSystemPhotoPickerOrFiles(chooser.requestId);
                }
            }
        });
    }

    public void confirmGallerySelection(final long requestId, final String jsonSelection) {
        final PendingChooser chooser = this.activeChooser;
        if (chooser == null) return;
        final long effectiveId = (requestId > 0L) ? requestId : chooser.requestId;
        if (chooser.requestId != effectiveId) {
            Log.w(TAG, "Ignored stale confirmGallerySelection for requestId=" + requestId);
            return;
        }
        final GallerySession session = activeGallerySession;
        if (session == null || !session.active || session.requestId != effectiveId) {
            finishChooser(effectiveId, null);
            return;
        }

        final Context appCtx = activity.getApplicationContext();
        final boolean allowMultiple = chooser.allowMultiple;
        final boolean allowVideo = chooser.allowVideo;
        final ConcurrentHashMap<String, GalleryMediaStore.MediaRef> authorizedSnapshot =
                new ConcurrentHashMap<>(session.authorizedItems);

        IO_EXECUTOR.execute(new Runnable() {
            @Override
            public void run() {
                final Uri[] uris = GalleryMediaStore.resolveValidatedUris(
                        appCtx, jsonSelection, authorizedSnapshot, allowMultiple, allowVideo);
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        if (uris != null && uris.length > 0) {
                            finishChooser(effectiveId, uris);
                        } else {
                            showLocalizedToast(
                                    "Selected file is unavailable",
                                    "Se\u00e7ilen dosyaya eri\u015filemiyor");
                            finishChooser(effectiveId, null);
                        }
                    }
                });
            }
        });
    }

    public void cancelGallerySelection(long requestId) {
        PendingChooser chooser = this.activeChooser;
        if (chooser == null) return;
        long effectiveId = (requestId > 0L) ? requestId : chooser.requestId;
        finishChooser(effectiveId, null);
    }

    public void openSystemFileChooser(long requestId) {
        PendingChooser chooser = this.activeChooser;
        if (chooser == null) return;
        long effectiveId = (requestId > 0L) ? requestId : chooser.requestId;
        if (chooser.requestId != effectiveId) return;
        invalidateGallerySession();
        launchSystemFileChooser(effectiveId);
    }

    public void openSystemPhotoPicker(long requestId) {
        PendingChooser chooser = this.activeChooser;
        if (chooser == null) return;
        long effectiveId = (requestId > 0L) ? requestId : chooser.requestId;
        if (chooser.requestId != effectiveId) return;
        invalidateGallerySession();
        launchSystemPhotoPickerOrFiles(effectiveId);
    }

    public String getGalleryPermissionState() {
        if (GalleryMediaStore.hasReadPermission(activity)) {
            return "granted";
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return "granted";
        }
        SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean askedBefore = prefs.getBoolean(KEY_PERM_REQUESTED, false);
        boolean showRationale = activity.shouldShowRequestPermissionRationale(
                Manifest.permission.READ_EXTERNAL_STORAGE);
        if (showRationale) {
            return "rationale";
        }
        return askedBefore ? "settings" : "ask";
    }

    public void requestGalleryPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            notifyGalleryPermissionState();
            return;
        }
        if (GalleryMediaStore.hasReadPermission(activity)) {
            notifyGalleryPermissionState();
            return;
        }
        SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean askedBefore = prefs.getBoolean(KEY_PERM_REQUESTED, false);
        boolean showRationale = activity.shouldShowRequestPermissionRationale(
                Manifest.permission.READ_EXTERNAL_STORAGE);
        if (askedBefore && !showRationale) {
            openAppSettings();
            return;
        }
        prefs.edit().putBoolean(KEY_PERM_REQUESTED, true).apply();
        activity.requestPermissions(
                new String[]{Manifest.permission.READ_EXTERNAL_STORAGE},
                REQUEST_GALLERY_PERMISSION);
    }

    public void openAppSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + activity.getPackageName()));
            activity.startActivity(intent);
        } catch (Throwable t) {
            Log.w(TAG, "Cannot open app settings: " + t.getMessage());
        }
    }

    private void notifyGalleryPermissionState() {
        final PendingChooser chooser = this.activeChooser;
        final GallerySession session = activeGallerySession;
        if (chooser == null || session == null || !session.active || chooser.webView == null) {
            return;
        }
        final String state = getGalleryPermissionState();
        final long reqId = chooser.requestId;
        chooser.webView.post(new Runnable() {
            @Override
            public void run() {
                chooser.webView.evaluateJavascript(
                        "window.__agGalleryPicker && window.__agGalleryPicker.onPermissionState("
                                + reqId + "," + JSONObject.quote(state) + ");",
                        null);
            }
        });
    }

    private void launchCameraCapture(long requestId) {
        PendingChooser chooser = this.activeChooser;
        if (chooser == null || chooser.requestId != requestId) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                && activity.checkSelfPermission(Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(
                    new String[]{Manifest.permission.CAMERA},
                    REQUEST_CAMERA_PERMISSION);
            return;
        }

        try {
            AttachmentFileProvider.pruneStaleFiles(activity);
            File dir = AttachmentFileProvider.getAttachmentsDir(activity);
            File photoFile = new File(dir, "cam_" + System.currentTimeMillis() + "_" + randomHex(4) + ".jpg");
            Uri photoUri = AttachmentFileProvider.buildUri(activity, photoFile);

            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
            intent.setClipData(ClipData.newRawUri("camera_output", photoUri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);

            chooser.pendingCameraFile = photoFile;
            chooser.pendingCameraUri = photoUri;
            activity.startActivityForResult(intent, REQUEST_CAMERA_CAPTURE);
        } catch (Throwable t) {
            Log.w(TAG, "Camera capture launch failed: " + t.getMessage());
            cleanupPendingCamera(chooser);
            showLocalizedToast("Camera unavailable", "Kamera kullan\u0131lam\u0131yor");
            finishChooser(requestId, null);
        }
    }

    private void handleClipboardImage(final long requestId) {
        final PendingChooser chooser = this.activeChooser;
        if (chooser == null || chooser.requestId != requestId) return;

        Uri clipUri = null;
        String clipMime = null;
        try {
            ClipboardManager cm = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip()) {
                ClipData clip = cm.getPrimaryClip();
                if (clip != null && clip.getItemCount() > 0) {
                    ClipDescription desc = clip.getDescription();
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null && "content".equalsIgnoreCase(u.getScheme())) {
                            String m = activity.getContentResolver().getType(u);
                            if (m == null && desc != null && desc.getMimeTypeCount() > 0) {
                                m = desc.getMimeType(0);
                            }
                            if (m != null && m.toLowerCase(Locale.ROOT).startsWith("image/")) {
                                clipUri = u;
                                clipMime = m.toLowerCase(Locale.ROOT);
                                break;
                            }
                        }
                    }
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "Clipboard read failed: " + t.getMessage());
        }

        if (clipUri == null) {
            showLocalizedToast("No image on clipboard", "Panoda g\u00f6rsel yok");
            finishChooser(requestId, null);
            return;
        }

        final Uri srcUri = clipUri;
        final String mime = clipMime;
        final Context appCtx = activity.getApplicationContext();

        IO_EXECUTOR.execute(new Runnable() {
            @Override
            public void run() {
                Uri outUri = copyClipboardImageToCache(appCtx, srcUri, mime);
                final Uri[] result = (outUri != null) ? new Uri[]{outUri} : null;
                mainHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        if (result == null) {
                            showLocalizedToast("No image on clipboard", "Panoda g\u00f6rsel yok");
                        }
                        finishChooser(requestId, result);
                    }
                });
            }
        });
    }

    private static Uri copyClipboardImageToCache(Context ctx, Uri srcUri, String mime) {
        InputStream in = null;
        FileOutputStream out = null;
        File dst = null;
        try {
            AttachmentFileProvider.pruneStaleFiles(ctx);
            String ext = ".png";
            if (mime != null) {
                if (mime.contains("jpeg") || mime.contains("jpg")) ext = ".jpg";
                else if (mime.contains("webp")) ext = ".webp";
                else if (mime.contains("gif")) ext = ".gif";
                else if (mime.contains("heic") || mime.contains("heif")) ext = ".heic";
            }
            File dir = AttachmentFileProvider.getAttachmentsDir(ctx);
            dst = new File(dir, "clip_" + System.currentTimeMillis() + "_" + randomHex(4) + ext);

            in = ctx.getContentResolver().openInputStream(srcUri);
            if (in == null) return null;
            out = new FileOutputStream(dst);
            byte[] buf = new byte[16 * 1024];
            long total = 0L;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_CLIPBOARD_BYTES) {
                    throw new IllegalStateException("Clipboard image exceeds 25 MiB limit");
                }
                out.write(buf, 0, n);
            }
            out.flush();
            if (total <= 0L) {
                dst.delete();
                return null;
            }
            return AttachmentFileProvider.buildUri(ctx, dst);
        } catch (Throwable t) {
            Log.w(TAG, "Clipboard copy failed: " + t.getMessage());
            if (dst != null && dst.exists()) {
                dst.delete();
            }
            return null;
        } finally {
            if (in != null) try { in.close(); } catch (Throwable ignored) {}
            if (out != null) try { out.close(); } catch (Throwable ignored) {}
        }
    }

    private void launchSystemPhotoPickerOrFiles(long requestId) {
        PendingChooser chooser = this.activeChooser;
        if (chooser == null || chooser.requestId != requestId) return;

        if (Build.VERSION.SDK_INT >= 33) {
            try {
                Intent pick = new Intent(ACTION_PICK_IMAGES);
                if (!chooser.allowVideo) {
                    pick.setType("image/*");
                }
                if (chooser.allowMultiple) {
                    pick.putExtra(EXTRA_PICK_IMAGES_MAX, GalleryMediaStore.MAX_SELECTION_COUNT);
                }
                if (pick.resolveActivity(activity.getPackageManager()) != null) {
                    activity.startActivityForResult(pick, REQUEST_PHOTO_PICKER);
                    return;
                }
            } catch (Throwable t) {
                Log.w(TAG, "System Photo Picker unavailable: " + t.getMessage());
            }
        }
        launchSystemFileChooser(requestId);
    }

    private void launchSystemFileChooser(long requestId) {
        PendingChooser chooser = this.activeChooser;
        if (chooser == null || chooser.requestId != requestId) return;

        Intent launch = null;
        if (chooser.params != null) {
            try {
                Intent def = chooser.params.createIntent();
                if (def != null) {
                    if (chooser.allowMultiple) {
                        def.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    launch = Intent.createChooser(def, "Select Files");
                }
            } catch (Throwable t) {
                Log.w(TAG, "createIntent failed: " + t.getMessage());
            }
        }

        if (launch == null) {
            Intent doc = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            doc.addCategory(Intent.CATEGORY_OPENABLE);
            doc.setType("*/*");
            if (!chooser.validMimes.isEmpty() && !chooser.validMimes.contains("*/*")) {
                doc.putExtra(Intent.EXTRA_MIME_TYPES, chooser.validMimes.toArray(new String[0]));
            }
            if (chooser.allowMultiple) {
                doc.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            launch = Intent.createChooser(doc, "Select Files");
        }

        try {
            activity.startActivityForResult(launch, REQUEST_FILE_CHOOSER);
        } catch (Throwable t) {
            Log.w(TAG, "Primary chooser failed, trying GET_CONTENT: " + t.getMessage());
            try {
                Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                fallback.addCategory(Intent.CATEGORY_OPENABLE);
                fallback.setType("*/*");
                if (chooser.allowMultiple) {
                    fallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                activity.startActivityForResult(fallback, REQUEST_FILE_CHOOSER);
            } catch (Throwable ex) {
                Log.e(TAG, "Cannot launch system file chooser: " + ex.getMessage());
                finishChooser(requestId, null);
            }
        }
    }

    public boolean handleActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_CAMERA_CAPTURE) {
            PendingChooser chooser = this.activeChooser;
            if (chooser == null) return true;
            long reqId = chooser.requestId;
            File f = chooser.pendingCameraFile;
            Uri u = chooser.pendingCameraUri;
            chooser.pendingCameraFile = null;
            chooser.pendingCameraUri = null;

            // Samsung Camera commonly returns RESULT_OK with data == null when EXTRA_OUTPUT is set
            if (resultCode == Activity.RESULT_OK && f != null && f.isFile() && f.length() > 0L && u != null) {
                finishChooser(reqId, new Uri[]{u});
            } else {
                if (f != null && f.exists()) {
                    f.delete();
                }
                finishChooser(reqId, null);
            }
            return true;
        }

        if (requestCode == REQUEST_FILE_CHOOSER || requestCode == REQUEST_PHOTO_PICKER) {
            PendingChooser chooser = this.activeChooser;
            if (chooser == null) return true;
            long reqId = chooser.requestId;
            Uri[] parsed = extractContentUris(resultCode, data, chooser.allowMultiple);
            finishChooser(reqId, parsed);
            return true;
        }

        return false;
    }

    private Uri[] extractContentUris(int resultCode, Intent data, boolean allowMultiple) {
        if (resultCode != Activity.RESULT_OK || data == null) {
            return null;
        }
        Set<Uri> collected = new LinkedHashSet<>();
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            int max = allowMultiple ? Math.min(clip.getItemCount(), GalleryMediaStore.MAX_SELECTION_COUNT) : 1;
            for (int i = 0; i < clip.getItemCount() && collected.size() < max; i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (isContentUri(u)) {
                    collected.add(u);
                }
            }
        }
        if (collected.isEmpty()) {
            Uri[] fallback = null;
            try {
                fallback = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            } catch (Throwable ignored) {
            }
            if (fallback != null) {
                int max = allowMultiple ? GalleryMediaStore.MAX_SELECTION_COUNT : 1;
                for (Uri u : fallback) {
                    if (isContentUri(u) && collected.size() < max) {
                        collected.add(u);
                    }
                }
            }
        }
        if (collected.isEmpty() && isContentUri(data.getData())) {
            collected.add(data.getData());
        }
        if (collected.isEmpty()) {
            return null;
        }
        return collected.toArray(new Uri[0]);
    }

    private static boolean isContentUri(Uri uri) {
        return uri != null && "content".equalsIgnoreCase(uri.getScheme());
    }

    public boolean handlePermissionResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQUEST_GALLERY_PERMISSION) {
            if (!GalleryMediaStore.hasReadPermission(activity)) {
                GalleryThumbnailCache.clear();
            }
            notifyGalleryPermissionState();
            return true;
        }
        if (requestCode == REQUEST_CAMERA_PERMISSION) {
            PendingChooser chooser = this.activeChooser;
            if (chooser == null) return true;
            boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                    || activity.checkSelfPermission(Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                launchCameraCapture(chooser.requestId);
            } else {
                showLocalizedToast("Camera permission denied", "Kamera izni reddedildi");
                finishChooser(chooser.requestId, null);
            }
            return true;
        }
        return false;
    }

    /**
     * Called from MainActivity.onResume() to detect permission changes made in
     * Android Settings (both grants and background revocations).
     */
    public void onActivityResume() {
        boolean hasPerm = GalleryMediaStore.hasReadPermission(activity);
        if (lastResumeHadGalleryPerm && !hasPerm) {
            GalleryThumbnailCache.clear();
        }
        lastResumeHadGalleryPerm = hasPerm;
        if (activeGallerySession != null && activeGallerySession.active) {
            notifyGalleryPermissionState();
        }
    }

    /** Cancels any pending chooser on main-frame reload or activity destroy. */
    public void cancelActiveChooser() {
        PendingChooser chooser = this.activeChooser;
        if (chooser != null) {
            finishChooser(chooser.requestId, null);
        } else {
            invalidateGallerySession();
        }
    }

    private void finishChooser(long expectedRequestId, Uri[] urisOrNull) {
        PendingChooser chooser = this.activeChooser;
        if (chooser == null || chooser.requestId != expectedRequestId) {
            return;
        }
        // Detach state BEFORE invoking callback to prevent reentrant completion
        this.activeChooser = null;
        invalidateGallerySession();
        cleanupPendingCamera(chooser);
        try {
            chooser.callback.onReceiveValue(urisOrNull);
        } catch (Throwable t) {
            Log.w(TAG, "filePathCallback.onReceiveValue failed: " + t.getMessage());
        }
    }

    private static void cleanupPendingCamera(PendingChooser chooser) {
        if (chooser.pendingCameraFile != null && chooser.pendingCameraFile.exists()) {
            chooser.pendingCameraFile.delete();
        }
        chooser.pendingCameraFile = null;
        chooser.pendingCameraUri = null;
    }

    private void showLocalizedToast(final String en, final String tr) {
        final String msg = "tr".equalsIgnoreCase(AppLanguageManager.resolveLanguage(activity)) ? tr : en;
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                try {
                    Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show();
                } catch (Throwable ignored) {
                }
            }
        });
    }
}
