package com.agy.provider;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import com.agy.util.MimeTypes;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.regex.Pattern;

/**
 * Minimal ContentProvider exposing app-private temporary attachment files
 * (camera captures and clipboard images) under {@code cacheDir/attachments/}
 * via {@code content://<package>.attachments/<filename>} without AndroidX.
 */
public final class AttachmentFileProvider extends ContentProvider {

    private static final String SUBDIR = "attachments";
    private static final long STALE_TTL_MS = 24L * 60L * 60L * 1000L;
    private static final Pattern SAFE_NAME = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$");

    public static String getAuthority(Context context) {
        return context.getPackageName() + ".attachments";
    }

    public static File getAttachmentsDir(Context context) {
        File dir = new File(context.getCacheDir(), SUBDIR);
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    public static Uri buildUri(Context context, File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(getAuthority(context))
                .appendPath(file.getName())
                .build();
    }

    public static void pruneStaleFiles(Context context) {
        if (context == null) return;
        try {
            File dir = new File(context.getCacheDir(), SUBDIR);
            File[] files = dir.listFiles();
            if (files == null) return;
            long cutoff = System.currentTimeMillis() - STALE_TTL_MS;
            for (File f : files) {
                if (f.isFile() && f.lastModified() < cutoff) {
                    f.delete();
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private File resolveSafeFile(Uri uri) throws FileNotFoundException {
        Context ctx = getContext();
        if (ctx == null || uri == null) {
            throw new FileNotFoundException("Missing context or URI");
        }
        String name = uri.getLastPathSegment();
        if (name == null || !SAFE_NAME.matcher(name).matches()) {
            throw new FileNotFoundException("Invalid attachment name");
        }
        File dir = getAttachmentsDir(ctx);
        File target = new File(dir, name);
        try {
            String canonDir = dir.getCanonicalPath();
            String canonTarget = target.getCanonicalPath();
            if (!canonTarget.startsWith(canonDir + File.separator)) {
                throw new FileNotFoundException("Path traversal rejected");
            }
        } catch (IOException e) {
            throw new FileNotFoundException("Cannot canonicalize path");
        }
        return target;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        if (uri == null || uri.getLastPathSegment() == null) {
            return "application/octet-stream";
        }
        return MimeTypes.getMimeType(uri.getLastPathSegment());
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection,
                        String[] selectionArgs, String sortOrder) {
        File target;
        try {
            target = resolveSafeFile(uri);
        } catch (FileNotFoundException e) {
            return null;
        }
        String[] cols = (projection != null && projection.length > 0)
                ? projection
                : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor cursor = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            String col = cols[i];
            if (OpenableColumns.DISPLAY_NAME.equals(col)) {
                row[i] = target.getName();
            } else if (OpenableColumns.SIZE.equals(col)) {
                row[i] = target.isFile() ? target.length() : 0L;
            } else {
                row[i] = null;
            }
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File target = resolveSafeFile(uri);
        String safeMode = (mode == null || mode.isEmpty()) ? "r" : mode;
        int pfdMode = ParcelFileDescriptor.parseMode(safeMode);
        boolean wantsWrite = (pfdMode & (ParcelFileDescriptor.MODE_WRITE_ONLY
                | ParcelFileDescriptor.MODE_READ_WRITE
                | ParcelFileDescriptor.MODE_CREATE
                | ParcelFileDescriptor.MODE_TRUNCATE)) != 0;
        if (wantsWrite) {
            File parent = target.getParentFile();
            if (parent != null && !parent.exists()) {
                parent.mkdirs();
            }
            if (!target.exists()) {
                try {
                    target.createNewFile();
                } catch (IOException e) {
                    throw new FileNotFoundException("Cannot create target file");
                }
            }
        } else if (!target.isFile()) {
            throw new FileNotFoundException("Attachment not found");
        }
        return ParcelFileDescriptor.open(target, pfdMode);
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Insert not supported");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        try {
            File target = resolveSafeFile(uri);
            return target.isFile() && target.delete() ? 1 : 0;
        } catch (FileNotFoundException e) {
            return 0;
        }
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Update not supported");
    }
}
