package com.agy.util;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.OpenableColumns;
import android.util.Log;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Imports and exports Antigravity chat history (conversations/, brain/,
 * annotations/, or standalone .zip/.db/.pb files) to/from the core's
 * standalone data directory.
 */
public final class ChatTransferManager {

    private static final String TAG = "ChatTransferManager";
    private static final String[] CHAT_SUBDIRS = {"conversations", "brain", "annotations"};

    private ChatTransferManager() {
    }

    public static File getChatRoot(Context context) {
        return new File(context.getFilesDir(), ".gemini/antigravity-app-standalone");
    }

    public static String importFromFolder(Context context, File srcDir) {
        JSONObject res = new JSONObject();
        try {
            if (srcDir == null || !srcDir.isDirectory()) {
                res.put("ok", false);
                res.put("error", "Seçilen klasör okunamadı.");
                return res.toString();
            }
            File targetRoot = getChatRoot(context);
            if (!targetRoot.exists()) {
                targetRoot.mkdirs();
            }
            int[] counts = new int[]{0, 0}; // [imported, skipped]

            for (String sub : CHAT_SUBDIRS) {
                File subSrc = new File(srcDir, sub);
                if (subSrc.isDirectory()) {
                    copyDirMerge(subSrc, new File(targetRoot, sub), counts);
                }
            }

            // Also support picking a conversations/ folder directly containing .db / .pb files.
            File[] directFiles = srcDir.listFiles();
            if (directFiles != null) {
                File convDest = new File(targetRoot, "conversations");
                for (File f : directFiles) {
                    if (f.isFile() && isChatFile(f.getName())) {
                        if (!convDest.exists()) {
                            convDest.mkdirs();
                        }
                        copyFileSkipExisting(f, new File(convDest, f.getName()), counts);
                    }
                }
            }

            res.put("ok", true);
            res.put("imported", counts[0]);
            res.put("skipped", counts[1]);
            res.put("mode", "folder");
            return res.toString();
        } catch (Throwable t) {
            Log.e(TAG, "importFromFolder failed", t);
            return errorJson(t.getMessage());
        }
    }

    public static String importFromUri(Context context, Uri uri) {
        JSONObject res = new JSONObject();
        try {
            if (uri == null) {
                return errorJson("Dosya seçilmedi.");
            }
            String name = resolveDisplayName(context.getContentResolver(), uri);
            if (name == null || name.trim().isEmpty()) {
                name = "imported_chat.db";
            }
            String lower = name.toLowerCase(Locale.US);
            File targetRoot = getChatRoot(context);
            if (!targetRoot.exists()) {
                targetRoot.mkdirs();
            }
            int[] counts = new int[]{0, 0};

            if (lower.endsWith(".zip")) {
                String canonicalRoot = targetRoot.getCanonicalPath() + File.separator;
                try (InputStream raw = context.getContentResolver().openInputStream(uri);
                     ZipInputStream zis = new ZipInputStream(new BufferedInputStream(raw))) {
                    ZipEntry entry;
                    byte[] buf = new byte[16384];
                    while ((entry = zis.getNextEntry()) != null) {
                        if (entry.isDirectory()) {
                            continue;
                        }
                        String rel = entry.getName().replace('\\', '/');
                        while (rel.startsWith("/")) {
                            rel = rel.substring(1);
                        }
                        if (rel.isEmpty()) {
                            continue;
                        }
                        File dest;
                        if (startsWithChatSubdir(rel)) {
                            dest = new File(targetRoot, rel);
                        } else if (!rel.contains("/") && isChatFile(rel)) {
                            dest = new File(new File(targetRoot, "conversations"), rel);
                        } else {
                            continue;
                        }
                        String canonicalDest = dest.getCanonicalPath();
                        if (!canonicalDest.startsWith(canonicalRoot)) {
                            Log.w(TAG, "Blocked zip-slip entry: " + rel);
                            continue;
                        }
                        if (dest.exists() && dest.length() > 0) {
                            counts[1]++;
                            continue;
                        }
                        File parent = dest.getParentFile();
                        if (parent != null && !parent.exists()) {
                            parent.mkdirs();
                        }
                        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(dest))) {
                            int len;
                            while ((len = zis.read(buf)) > 0) {
                                out.write(buf, 0, len);
                            }
                        }
                        counts[0]++;
                    }
                }
            } else if (isChatFile(lower)) {
                String safeName = new File(name).getName();
                File convDest = new File(targetRoot, "conversations");
                if (!convDest.exists()) {
                    convDest.mkdirs();
                }
                File dest = new File(convDest, safeName);
                if (dest.exists() && dest.length() > 0) {
                    counts[1]++;
                } else {
                    try (InputStream in = context.getContentResolver().openInputStream(uri);
                         OutputStream out = new BufferedOutputStream(new FileOutputStream(dest))) {
                        byte[] buf = new byte[16384];
                        int len;
                        while ((len = in.read(buf)) > 0) {
                            out.write(buf, 0, len);
                        }
                    }
                    counts[0]++;
                }
            } else {
                return errorJson("Desteklenmeyen dosya türü (.zip, .db, .pb seçin).");
            }

            res.put("ok", true);
            res.put("imported", counts[0]);
            res.put("skipped", counts[1]);
            res.put("mode", "file");
            return res.toString();
        } catch (Throwable t) {
            Log.e(TAG, "importFromUri failed", t);
            return errorJson(t.getMessage());
        }
    }

    public static String exportToZip(Context context) {
        JSONObject res = new JSONObject();
        try {
            File targetRoot = getChatRoot(context);
            File dlDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            if (dlDir == null || (!dlDir.exists() && !dlDir.mkdirs())) {
                dlDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            }
            if (dlDir == null) {
                return errorJson("İndirilenler klasörüne erişilemedi.");
            }
            if (!dlDir.exists()) {
                dlDir.mkdirs();
            }
            String stamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
            File outZip = new File(dlDir, "antigravity-chats-" + stamp + ".zip");
            int[] fileCount = new int[]{0};

            try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(outZip)))) {
                for (String sub : CHAT_SUBDIRS) {
                    File subDir = new File(targetRoot, sub);
                    if (subDir.isDirectory()) {
                        zipDir(subDir, sub, zos, fileCount);
                    }
                }
            }

            res.put("ok", true);
            res.put("path", outZip.getAbsolutePath());
            res.put("files", fileCount[0]);
            res.put("mode", "export");
            return res.toString();
        } catch (Throwable t) {
            Log.e(TAG, "exportToZip failed", t);
            return errorJson(t.getMessage());
        }
    }

    private static boolean startsWithChatSubdir(String rel) {
        for (String sub : CHAT_SUBDIRS) {
            if (rel.startsWith(sub + "/")) {
                return true;
            }
        }
        return false;
    }

    private static boolean isChatFile(String name) {
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".db") || lower.endsWith(".pb");
    }

    private static void copyDirMerge(File src, File dst, int[] counts) throws Exception {
        if (!dst.exists()) {
            dst.mkdirs();
        }
        File[] children = src.listFiles();
        if (children == null) {
            return;
        }
        for (File child : children) {
            File target = new File(dst, child.getName());
            if (child.isDirectory()) {
                copyDirMerge(child, target, counts);
            } else if (child.isFile()) {
                copyFileSkipExisting(child, target, counts);
            }
        }
    }

    private static void copyFileSkipExisting(File src, File dst, int[] counts) throws Exception {
        if (dst.exists() && dst.length() > 0) {
            counts[1]++;
            return;
        }
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        try (InputStream in = new BufferedInputStream(new FileInputStream(src));
             OutputStream out = new BufferedOutputStream(new FileOutputStream(dst))) {
            byte[] buf = new byte[16384];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
        }
        counts[0]++;
    }

    private static void zipDir(File dir, String base, ZipOutputStream zos, int[] count) throws Exception {
        File[] files = dir.listFiles();
        if (files == null) {
            return;
        }
        byte[] buf = new byte[16384];
        for (File f : files) {
            String entryName = base + "/" + f.getName();
            if (f.isDirectory()) {
                zipDir(f, entryName, zos, count);
            } else if (f.isFile()) {
                zos.putNextEntry(new ZipEntry(entryName));
                try (InputStream in = new BufferedInputStream(new FileInputStream(f))) {
                    int len;
                    while ((len = in.read(buf)) > 0) {
                        zos.write(buf, 0, len);
                    }
                }
                zos.closeEntry();
                count[0]++;
            }
        }
    }

    private static String resolveDisplayName(ContentResolver cr, Uri uri) {
        try (Cursor c = cr.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    return c.getString(idx);
                }
            }
        } catch (Throwable ignored) {
        }
        return uri.getLastPathSegment();
    }

    private static String errorJson(String msg) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("ok", false);
            obj.put("error", msg == null ? "Bilinmeyen hata" : msg);
            return obj.toString();
        } catch (Throwable ignored) {
            return "{\"ok\":false,\"error\":\"error\"}";
        }
    }
}
