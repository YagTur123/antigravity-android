package com.agy.ui.webview;

import android.content.Context;
import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceResponse;

import com.agy.ui.FileChooserCoordinator;
import com.agy.util.GalleryMediaStore;
import com.agy.util.GalleryThumbnailCache;
import com.agy.util.MimeTypes;
import com.agy.util.PathSafety;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves our extracted web assets from filesDir/web for loopback requests,
 * bypassing the core for static files. RPC/streaming endpoints are left alone.
 */
public final class LocalAssetServer {

    private static final String TAG = "WebViewHost";

    public WebResourceResponse intercept(Context context, Uri uri, String method, int enginePort) {
        if (uri == null || !"GET".equalsIgnoreCase(method)) {
            return null;
        }
        String host = uri.getHost();
        if (!com.agy.util.LoopbackHost.isLoopback(host)) {
            return null;
        }
        if (uri.getPort() != enginePort) {
            return null;
        }
        String path = uri.getPath();
        if (path == null || path.isEmpty() || "/".equals(path)) {
            return null;
        }
        // Do not intercept RPC or streaming API endpoints
        if (path.startsWith("/exa.") || path.startsWith("/jetski.") || path.startsWith("/voice/")
                || path.contains("Service") || path.contains("connect-websocket")) {
            return null;
        }
        if ("/__agy_gallery/list".equals(path)) {
            return handleGalleryList(context, uri);
        }
        if ("/__agy_gallery/albums".equals(path)) {
            return handleGalleryAlbums(context, uri);
        }
        if ("/__agy_gallery/thumb".equals(path)) {
            return handleGalleryThumb(context, uri);
        }
        String relPath = path.startsWith("/") ? path.substring(1) : path;
        File webDir = new File(context.getFilesDir(), "web");
        File target = new File(webDir, relPath);
        try {
            String canonicalWeb = webDir.getCanonicalPath();
            String canonicalTarget = target.getCanonicalPath();
            if (!canonicalTarget.startsWith(canonicalWeb + File.separator)
                    && !canonicalTarget.equals(canonicalWeb)) {
                return null;
            }
        } catch (Exception e) {
            return null;
        }
        if (target.isFile() && target.canRead()) {
            try {
                String mime = MimeTypes.getMimeType(target.getName());
                String encoding = MimeTypes.isTextMime(mime) ? "UTF-8" : null;
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "*");
                headers.put("Cache-Control", "no-cache");
                headers.put("Content-Length", String.valueOf(target.length()));
                InputStream bis = new BufferedInputStream(new FileInputStream(target), 64 * 1024);
                return new WebResourceResponse(mime, encoding, 200, "OK", headers, bis);
            } catch (Exception e) {
                Log.w(TAG, "intercept failed for " + path, e);
            }
        }
        return null;
    }

    private static WebResourceResponse galleryError(int code, String reason, String errorCode) {
        String body = "{\"ok\":false,\"error\":\"" + errorCode + "\"}";
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "private, no-store");
        headers.put("Content-Length", String.valueOf(bytes.length));
        return new WebResourceResponse("application/json", "UTF-8", code, reason, headers,
                new ByteArrayInputStream(bytes));
    }

    private WebResourceResponse handleGalleryList(Context context, Uri uri) {
        String token = uri.getQueryParameter("session");
        FileChooserCoordinator.GallerySession session =
                FileChooserCoordinator.validateGallerySession(token);
        if (session == null) {
            return galleryError(403, "Forbidden", "session_expired");
        }
        String albumKey = uri.getQueryParameter("album");
        String cursor = uri.getQueryParameter("cursor");
        int limit = GalleryMediaStore.DEFAULT_PAGE_LIMIT;
        try {
            String limStr = uri.getQueryParameter("limit");
            if (limStr != null) limit = Integer.parseInt(limStr);
        } catch (Throwable ignored) {
        }

        String json = GalleryMediaStore.listPageJson(
                context, albumKey, cursor, limit, session.allowVideo,
                session.authorizedItems, null);
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "private, no-store");
        headers.put("Content-Length", String.valueOf(bytes.length));
        return new WebResourceResponse("application/json", "UTF-8", 200, "OK", headers,
                new ByteArrayInputStream(bytes));
    }

    private WebResourceResponse handleGalleryAlbums(Context context, Uri uri) {
        String token = uri.getQueryParameter("session");
        FileChooserCoordinator.GallerySession session =
                FileChooserCoordinator.validateGallerySession(token);
        if (session == null) {
            return galleryError(403, "Forbidden", "session_expired");
        }
        String json = GalleryMediaStore.listAlbumsJson(context, session.allowVideo, null);
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "private, no-store");
        headers.put("Content-Length", String.valueOf(bytes.length));
        return new WebResourceResponse("application/json", "UTF-8", 200, "OK", headers,
                new ByteArrayInputStream(bytes));
    }

    private WebResourceResponse handleGalleryThumb(Context context, Uri uri) {
        String token = uri.getQueryParameter("session");
        FileChooserCoordinator.GallerySession session =
                FileChooserCoordinator.validateGallerySession(token);
        if (session == null) {
            return galleryError(403, "Forbidden", "session_expired");
        }
        String key = uri.getQueryParameter("key");
        GalleryMediaStore.MediaRef ref = (key != null) ? session.authorizedItems.get(key) : null;
        if (ref == null) {
            return galleryError(403, "Forbidden", "unauthorized_item");
        }
        int width = 320;
        try {
            String wStr = uri.getQueryParameter("w");
            if (wStr != null) width = Integer.parseInt(wStr);
        } catch (Throwable ignored) {
        }

        byte[] bytes = GalleryThumbnailCache.getOrLoad(
                context, ref.volume, ref.id, ref.type, ref.dateModified, ref.size, width);
        if (bytes == null || bytes.length == 0) {
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "private, no-store");
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", headers,
                    new ByteArrayInputStream(new byte[0]));
        }
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "private, no-store");
        headers.put("Content-Length", String.valueOf(bytes.length));
        return new WebResourceResponse("image/jpeg", null, 200, "OK", headers,
                new ByteArrayInputStream(bytes));
    }
}
