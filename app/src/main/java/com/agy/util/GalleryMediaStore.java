package com.agy.util;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bounded, keyset-paginated MediaStore repository for the in-app Gallery Picker.
 * Compiles cleanly against Android API 28 (targetSdk=28) while remaining compatible
 * with Android 13-15 devices (Galaxy S25, Tab S9 FE).
 */
public final class GalleryMediaStore {

    private static final String TAG = "GalleryMediaStore";
    public static final String ALL_ALBUM_KEY = "__all__";
    public static final int DEFAULT_PAGE_LIMIT = 90;
    public static final int MAX_PAGE_LIMIT = 120;
    public static final int MAX_SELECTION_COUNT = 24;
    private static final int MAX_SELECTION_JSON_BYTES = 64 * 1024;

    // API 29+/30+ MediaStore column names as string constants for API 28 javac compatibility
    private static final String COL_VOLUME_NAME = "volume_name";
    private static final String COL_IS_PENDING = "is_pending";
    private static final String COL_IS_TRASHED = "is_trashed";
    private static final String COL_BUCKET_ID = MediaStore.Images.ImageColumns.BUCKET_ID;
    private static final String COL_BUCKET_NAME = MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME;
    private static final String COL_DURATION = MediaStore.Video.VideoColumns.DURATION;

    private static volatile Method isExternalStorageManagerMethod;
    private static volatile boolean externalManagerChecked = false;

    private GalleryMediaStore() {
    }

    public static final class MediaRef {
        public final String key;
        public final String volume;
        public final String type;
        public final long id;
        public final long dateModified;
        public final long size;

        public MediaRef(String key, String volume, String type, long id, long dateModified, long size) {
            this.key = key;
            this.volume = volume;
            this.type = type;
            this.id = id;
            this.dateModified = dateModified;
            this.size = size;
        }
    }

    public static boolean hasReadPermission(Context ctx) {
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        if (ctx.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= 30 && isExternalStorageManagerCompat()) {
            return true;
        }
        return false;
    }

    private static boolean isExternalStorageManagerCompat() {
        if (!externalManagerChecked) {
            try {
                isExternalStorageManagerMethod = Environment.class.getMethod("isExternalStorageManager");
            } catch (Throwable ignored) {
                isExternalStorageManagerMethod = null;
            }
            externalManagerChecked = true;
        }
        if (isExternalStorageManagerMethod != null) {
            try {
                Object res = isExternalStorageManagerMethod.invoke(null);
                return Boolean.TRUE.equals(res);
            } catch (Throwable ignored) {
            }
        }
        return false;
    }

    public static Uri mediaCollectionUri(String volume, boolean isVideo) {
        String vol = (volume == null || volume.trim().isEmpty()) ? "external" : volume.trim();
        try {
            return isVideo
                    ? MediaStore.Video.Media.getContentUri(vol)
                    : MediaStore.Images.Media.getContentUri(vol);
        } catch (Throwable ignored) {
            return isVideo
                    ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                    : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        }
    }

    public static String makeItemKey(String volume, String type, long id) {
        String v = (volume == null || volume.isEmpty()) ? "external" : volume;
        String t = "video".equalsIgnoreCase(type) ? "video" : "image";
        return v + ":" + t + ":" + id;
    }

    private static String buildBaseSelection(boolean includeVideo, boolean hasVolumeCol,
                                             String albumKey, List<String> args) {
        StringBuilder sb = new StringBuilder();
        if (includeVideo) {
            sb.append("(")
                    .append(MediaStore.Files.FileColumns.MEDIA_TYPE).append("=").append(MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE)
                    .append(" OR ")
                    .append(MediaStore.Files.FileColumns.MEDIA_TYPE).append("=").append(MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO)
                    .append(")");
        } else {
            sb.append(MediaStore.Files.FileColumns.MEDIA_TYPE).append("=").append(MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE);
        }

        if (Build.VERSION.SDK_INT >= 29) {
            sb.append(" AND ").append(COL_IS_PENDING).append("=0");
        }
        if (Build.VERSION.SDK_INT >= 30) {
            sb.append(" AND ").append(COL_IS_TRASHED).append("=0");
        }

        if (albumKey != null && !albumKey.isEmpty() && !ALL_ALBUM_KEY.equals(albumKey)) {
            int sep = albumKey.indexOf(':');
            if (sep > 0 && sep < albumKey.length() - 1) {
                String vol = albumKey.substring(0, sep);
                String bid = albumKey.substring(sep + 1);
                sb.append(" AND ").append(COL_BUCKET_ID).append("=?");
                args.add(bid);
                if (hasVolumeCol && !"external".equals(vol)) {
                    sb.append(" AND ").append(COL_VOLUME_NAME).append("=?");
                    args.add(vol);
                }
            } else {
                sb.append(" AND ").append(COL_BUCKET_ID).append("=?");
                args.add(albumKey);
            }
        }
        return sb.toString();
    }

    /**
     * Queries a single bounded page of media using SQL keyset pagination.
     * Registers returned items into {@code sessionAuthorized} so thumbnail and
     * selection endpoints can verify membership.
     */
    public static String listPageJson(Context ctx, String albumKey, String cursorToken,
                                      int limit, boolean includeVideo,
                                      Map<String, MediaRef> sessionAuthorized,
                                      CancellationSignal signal) {
        JSONObject root = new JSONObject();
        try {
            if (!hasReadPermission(ctx)) {
                root.put("ok", false);
                root.put("permission", false);
                root.put("error", "permission_denied");
                root.put("hasMore", false);
                root.put("nextCursor", JSONObject.NULL);
                root.put("items", new JSONArray());
                return root.toString();
            }

            int safeLimit = Math.max(1, Math.min(MAX_PAGE_LIMIT, limit > 0 ? limit : DEFAULT_PAGE_LIMIT));
            boolean hasVolumeCol = Build.VERSION.SDK_INT >= 29;

            List<String> cols = new ArrayList<>();
            cols.add(MediaStore.Files.FileColumns._ID);
            cols.add(MediaStore.Files.FileColumns.MEDIA_TYPE);
            cols.add(MediaStore.MediaColumns.DATE_MODIFIED);
            cols.add(MediaStore.MediaColumns.SIZE);
            cols.add(COL_DURATION);
            if (hasVolumeCol) {
                cols.add(COL_VOLUME_NAME);
            }

            List<String> args = new ArrayList<>();
            StringBuilder sel = new StringBuilder(buildBaseSelection(includeVideo, hasVolumeCol, albumKey, args));

            if (cursorToken != null && !cursorToken.trim().isEmpty()) {
                String[] parts = cursorToken.trim().split(":");
                if (parts.length == 2) {
                    try {
                        long cDate = Long.parseLong(parts[0]);
                        long cId = Long.parseLong(parts[1]);
                        sel.append(" AND (")
                                .append(MediaStore.MediaColumns.DATE_MODIFIED).append(" < ? OR (")
                                .append(MediaStore.MediaColumns.DATE_MODIFIED).append(" = ? AND ")
                                .append(MediaStore.Files.FileColumns._ID).append(" < ?))");
                        args.add(String.valueOf(cDate));
                        args.add(String.valueOf(cDate));
                        args.add(String.valueOf(cId));
                    } catch (NumberFormatException ignored) {
                    }
                }
            }

            String sortOrder = MediaStore.MediaColumns.DATE_MODIFIED + " DESC, "
                    + MediaStore.Files.FileColumns._ID + " DESC";
            Uri filesUri = MediaStore.Files.getContentUri("external");
            ContentResolver cr = ctx.getContentResolver();

            Cursor c = null;
            JSONArray itemsArr = new JSONArray();
            boolean hasMore = false;
            String nextCursor = null;

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Bundle queryArgs = new Bundle();
                    queryArgs.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, sel.toString());
                    if (!args.isEmpty()) {
                        queryArgs.putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS,
                                args.toArray(new String[0]));
                    }
                    queryArgs.putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, sortOrder);
                    queryArgs.putInt(ContentResolver.QUERY_ARG_LIMIT, safeLimit + 1);
                    c = cr.query(filesUri, cols.toArray(new String[0]), queryArgs, signal);
                } else {
                    c = cr.query(filesUri, cols.toArray(new String[0]), sel.toString(),
                            args.isEmpty() ? null : args.toArray(new String[0]), sortOrder, signal);
                }

                if (c != null) {
                    int idxId = c.getColumnIndex(MediaStore.Files.FileColumns._ID);
                    int idxType = c.getColumnIndex(MediaStore.Files.FileColumns.MEDIA_TYPE);
                    int idxDate = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
                    int idxSize = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
                    int idxDur = c.getColumnIndex(COL_DURATION);
                    int idxVol = hasVolumeCol ? c.getColumnIndex(COL_VOLUME_NAME) : -1;

                    int count = 0;
                    long lastDate = 0L;
                    long lastId = 0L;

                    while (c.moveToNext()) {
                        if (signal != null && signal.isCanceled()) {
                            break;
                        }
                        if (count >= safeLimit) {
                            hasMore = true;
                            break;
                        }
                        long id = idxId >= 0 ? c.getLong(idxId) : 0L;
                        if (id <= 0L) continue;
                        int mType = idxType >= 0 ? c.getInt(idxType) : MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE;
                        String type = (mType == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO) ? "video" : "image";
                        long date = idxDate >= 0 ? c.getLong(idxDate) : 0L;
                        long size = idxSize >= 0 ? c.getLong(idxSize) : 0L;
                        long dur = ("video".equals(type) && idxDur >= 0) ? c.getLong(idxDur) : 0L;
                        String vol = (idxVol >= 0 && c.getString(idxVol) != null && !c.getString(idxVol).isEmpty())
                                ? c.getString(idxVol) : "external";

                        String key = makeItemKey(vol, type, id);
                        if (sessionAuthorized != null) {
                            sessionAuthorized.put(key, new MediaRef(key, vol, type, id, date, size));
                        }

                        JSONObject obj = new JSONObject();
                        obj.put("key", key);
                        obj.put("id", String.valueOf(id));
                        obj.put("type", type);
                        obj.put("vol", vol);
                        obj.put("dm", date);
                        obj.put("sz", size);
                        if (dur > 0L) {
                            obj.put("dur", dur);
                        }
                        itemsArr.put(obj);

                        lastDate = date;
                        lastId = id;
                        count++;
                    }
                    if (hasMore && lastId > 0L) {
                        nextCursor = lastDate + ":" + lastId;
                    }
                }
            } finally {
                if (c != null) {
                    try { c.close(); } catch (Throwable ignored) {}
                }
            }

            root.put("ok", true);
            root.put("permission", true);
            root.put("hasMore", hasMore);
            root.put("nextCursor", nextCursor != null ? nextCursor : JSONObject.NULL);
            root.put("items", itemsArr);
        } catch (SecurityException se) {
            Log.w(TAG, "listPageJson security error: " + se.getMessage());
            putError(root, false, "permission_denied");
        } catch (Throwable t) {
            Log.w(TAG, "listPageJson failed: " + t.getClass().getSimpleName());
            putError(root, hasReadPermission(ctx), "query_failed");
        }
        return root.toString();
    }

    private static final class AlbumAcc {
        final String key;
        final String name;
        int count;

        AlbumAcc(String key, String name) {
            this.key = key;
            this.name = name;
        }
    }

    /**
     * Lightweight album listing projecting only bucket_id, bucket_display_name,
     * and (on API 29+) volume_name. Keyed by (volume:bucketId) with a synthetic
     * {@link #ALL_ALBUM_KEY} aggregate entry.
     */
    public static String listAlbumsJson(Context ctx, boolean includeVideo, CancellationSignal signal) {
        JSONObject root = new JSONObject();
        try {
            if (!hasReadPermission(ctx)) {
                root.put("ok", false);
                root.put("permission", false);
                root.put("error", "permission_denied");
                root.put("total", 0);
                root.put("albums", new JSONArray());
                return root.toString();
            }

            boolean hasVolumeCol = Build.VERSION.SDK_INT >= 29;
            List<String> cols = new ArrayList<>();
            cols.add(COL_BUCKET_ID);
            cols.add(COL_BUCKET_NAME);
            if (hasVolumeCol) {
                cols.add(COL_VOLUME_NAME);
            }

            List<String> args = new ArrayList<>();
            String sel = buildBaseSelection(includeVideo, hasVolumeCol, null, args);
            Uri filesUri = MediaStore.Files.getContentUri("external");
            ContentResolver cr = ctx.getContentResolver();

            Map<String, AlbumAcc> map = new LinkedHashMap<>();
            int total = 0;

            Cursor c = null;
            try {
                c = cr.query(filesUri, cols.toArray(new String[0]), sel,
                        args.isEmpty() ? null : args.toArray(new String[0]), null, signal);
                if (c != null) {
                    int idxBid = c.getColumnIndex(COL_BUCKET_ID);
                    int idxName = c.getColumnIndex(COL_BUCKET_NAME);
                    int idxVol = hasVolumeCol ? c.getColumnIndex(COL_VOLUME_NAME) : -1;
                    while (c.moveToNext()) {
                        if (signal != null && signal.isCanceled()) {
                            break;
                        }
                        total++;
                        String bid = idxBid >= 0 ? c.getString(idxBid) : null;
                        if (bid == null || bid.isEmpty()) {
                            bid = "0";
                        }
                        String vol = (idxVol >= 0 && c.getString(idxVol) != null && !c.getString(idxVol).isEmpty())
                                ? c.getString(idxVol) : "external";
                        String name = idxName >= 0 ? c.getString(idxName) : null;
                        String safeName = (name != null && !name.trim().isEmpty()) ? name.trim() : "";
                        String aKey = vol + ":" + bid;
                        AlbumAcc acc = map.get(aKey);
                        if (acc == null) {
                            acc = new AlbumAcc(aKey, safeName);
                            map.put(aKey, acc);
                        }
                        acc.count++;
                    }
                }
            } finally {
                if (c != null) {
                    try { c.close(); } catch (Throwable ignored) {}
                }
            }

            List<AlbumAcc> sorted = new ArrayList<>(map.values());
            Collections.sort(sorted, new Comparator<AlbumAcc>() {
                @Override
                public int compare(AlbumAcc a, AlbumAcc b) {
                    int cmp = Integer.compare(b.count, a.count);
                    if (cmp != 0) return cmp;
                    return a.name.compareToIgnoreCase(b.name);
                }
            });

            JSONArray arr = new JSONArray();
            JSONObject allObj = new JSONObject();
            allObj.put("key", ALL_ALBUM_KEY);
            allObj.put("synthetic", "all");
            allObj.put("name", "All");
            allObj.put("count", total);
            arr.put(allObj);

            for (AlbumAcc acc : sorted) {
                JSONObject o = new JSONObject();
                o.put("key", acc.key);
                if (acc.name.isEmpty()) {
                    o.put("synthetic", "other");
                    o.put("name", "Other");
                } else {
                    o.put("name", acc.name);
                }
                o.put("count", acc.count);
                arr.put(o);
            }

            root.put("ok", true);
            root.put("permission", true);
            root.put("total", total);
            root.put("albums", arr);
        } catch (SecurityException se) {
            Log.w(TAG, "listAlbumsJson security error: " + se.getMessage());
            putAlbumsError(root, false, "permission_denied");
        } catch (Throwable t) {
            Log.w(TAG, "listAlbumsJson failed: " + t.getClass().getSimpleName());
            putAlbumsError(root, hasReadPermission(ctx), "query_failed");
        }
        return root.toString();
    }

    /**
     * Validates a JS selection payload against the active gallery session,
     * enforces MODE_OPEN vs MODE_OPEN_MULTIPLE and allowVideo, deduplicates,
     * and checks content URI readability. Call on a background thread.
     */
    public static Uri[] resolveValidatedUris(Context ctx, String jsonSelection,
                                             Map<String, MediaRef> sessionAuthorized,
                                             boolean allowMultiple, boolean allowVideo) {
        if (ctx == null || jsonSelection == null || jsonSelection.trim().isEmpty()) {
            return new Uri[0];
        }
        if (jsonSelection.length() > MAX_SELECTION_JSON_BYTES) {
            Log.w(TAG, "Rejected oversized selection payload");
            return new Uri[0];
        }
        if (sessionAuthorized == null || sessionAuthorized.isEmpty()) {
            Log.w(TAG, "Rejected selection with no authorized session items");
            return new Uri[0];
        }

        int maxAllowed = allowMultiple ? MAX_SELECTION_COUNT : 1;
        ContentResolver cr = ctx.getContentResolver();
        Set<String> seenKeys = new LinkedHashSet<>();
        List<Uri> out = new ArrayList<>();

        try {
            JSONArray arr = new JSONArray(jsonSelection);
            int limit = Math.min(arr.length(), MAX_SELECTION_COUNT * 2);
            for (int i = 0; i < limit && out.size() < maxAllowed; i++) {
                Object entry = arr.opt(i);
                String key = null;
                if (entry instanceof JSONObject) {
                    key = ((JSONObject) entry).optString("key", "");
                } else if (entry instanceof String) {
                    key = (String) entry;
                }
                if (key == null || key.isEmpty() || seenKeys.contains(key)) {
                    continue;
                }
                MediaRef ref = sessionAuthorized.get(key);
                if (ref == null) {
                    continue;
                }
                boolean isVideo = "video".equalsIgnoreCase(ref.type);
                if (isVideo && !allowVideo) {
                    continue;
                }
                Uri uri = ContentUris.withAppendedId(mediaCollectionUri(ref.volume, isVideo), ref.id);
                if (isReadableContentUri(cr, uri)) {
                    seenKeys.add(key);
                    out.add(uri);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "resolveValidatedUris failed: " + t.getClass().getSimpleName());
            return new Uri[0];
        }
        return out.toArray(new Uri[0]);
    }

    private static boolean isReadableContentUri(ContentResolver cr, Uri uri) {
        AssetFileDescriptor afd = null;
        try {
            afd = cr.openAssetFileDescriptor(uri, "r");
            return afd != null;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (afd != null) {
                try { afd.close(); } catch (Throwable ignored) {}
            }
        }
    }

    private static void putError(JSONObject root, boolean perm, String code) {
        try {
            root.put("ok", false);
            root.put("permission", perm);
            root.put("error", code);
            root.put("hasMore", false);
            root.put("nextCursor", JSONObject.NULL);
            root.put("items", new JSONArray());
        } catch (Throwable ignored) {
        }
    }

    private static void putAlbumsError(JSONObject root, boolean perm, String code) {
        try {
            root.put("ok", false);
            root.put("permission", perm);
            root.put("error", code);
            root.put("total", 0);
            root.put("albums", new JSONArray());
        } catch (Throwable ignored) {
        }
    }
}
