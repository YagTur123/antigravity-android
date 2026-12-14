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
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Imports and exports Antigravity chats (conversations/, brain/, annotations/),
 * skills, plugins, MCP configs, rules, GEMINI.md, MEMORY.md, and settings.json.
 */
public final class ChatTransferManager {

    private static final String TAG = "ChatTransferManager";
    public static final String SHARED_SYNC_DIR = "/storage/emulated/0/AntigravitySync";
    private static final int MAX_ZIP_ENTRIES = 5000;
    private static final long MAX_ZIP_BYTES = 512L * 1024 * 1024;
    private static final AtomicBoolean busy = new AtomicBoolean(false);
    private static final String[] CORE_SUBDIRS = {
            "conversations", "brain", "annotations", "mcp", "skills", "rules", "knowledge", "workflows", "plugins"
    };
    private static final String[] AGENT_MIRROR_SUBDIRS = {"skills", "rules"};
    private static final String[] CORE_FILES = {
            "settings.json", "mcp_config.json", "conversation_summaries.db",
            "agyhub_summaries_proto.pb", "jetbox_summaries_proto.pb"
    };
    private static final String[] GEMINI_ROOT_FILES = {"GEMINI.md", "MEMORY.md"};

    private ChatTransferManager() {
    }

    public static File getChatRoot(Context context) {
        return new File(context.getFilesDir(), ".gemini/antigravity-app");
    }

    public static String autoSyncFromTermuxBridge(Context context) {
        File syncDir = new File(SHARED_SYNC_DIR);
        if (!syncDir.isDirectory()) {
            try {
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("imported", 0);
                res.put("skipped", 0);
                res.put("mode", "termux-sync");
                res.put("missing", true);
                return res.toString();
            } catch (Throwable t) {
                return "{\"ok\":true,\"imported\":0,\"mode\":\"termux-sync\",\"missing\":true}";
            }
        }
        String raw = importFromFolder(context, syncDir);
        try {
            JSONObject obj = new JSONObject(raw);
            obj.put("mode", "termux-sync");
            return obj.toString();
        } catch (Throwable t) {
            return raw;
        }
    }

    public static String importFromFolder(Context context, File srcDir) {
        if (!busy.compareAndSet(false, true)) {
            return errorJson("Başka bir sohbet aktarımı devam ediyor.");
        }
        try {
            JSONObject res = new JSONObject();
            if (srcDir == null || !srcDir.isDirectory()) {
                res.put("ok", false);
                res.put("error", "Seçilen klasör okunamadı.");
                return res.toString();
            }
            File targetRoot = getChatRoot(context);
            if (!targetRoot.exists()) {
                targetRoot.mkdirs();
            }
            File geminiRoot = new File(context.getFilesDir(), ".gemini");
            File agentsRoot = new File(context.getFilesDir(), ".agents");
            int[] counts = new int[]{0, 0}; // [imported, skipped]

            for (String sub : CORE_SUBDIRS) {
                File subSrc = new File(srcDir, sub);
                if (subSrc.isDirectory()) {
                    copyDirMerge(subSrc, new File(targetRoot, sub), sub, counts);
                }
            }

            // Mirror skills/ and rules/ into .agents/ as well for global discovery.
            for (String sub : AGENT_MIRROR_SUBDIRS) {
                File subSrc = new File(srcDir, sub);
                if (subSrc.isDirectory()) {
                    copyDirMerge(subSrc, new File(agentsRoot, sub), sub, new int[]{0, 0});
                }
            }

            for (String fname : CORE_FILES) {
                File f = new File(srcDir, fname);
                if (f.isFile() && !isSecurityBlockedRelPath(fname)) {
                    File dest = new File(targetRoot, fname);
                    if ("conversation_summaries.db".equals(fname)) {
                        copyDbIfNewerAtomic(f, dest, targetRoot, counts);
                    } else {
                        copyFileIfNewer(f, dest, counts);
                    }
                }
            }

            for (String fname : GEMINI_ROOT_FILES) {
                File f = new File(srcDir, fname);
                if (f.isFile() && !isSecurityBlockedRelPath(fname)) {
                    copyFileIfNewer(f, new File(geminiRoot, fname), counts);
                }
            }

            // Support picking a conversations/ folder directly containing .db / .pb files.
            File[] directFiles = srcDir.listFiles();
            if (directFiles != null) {
                File convDest = new File(targetRoot, "conversations");
                for (File f : directFiles) {
                    if (f.isFile() && isChatFile(f.getName()) && !isSecurityBlockedRelPath(f.getName())) {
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
        } finally {
            busy.set(false);
        }
    }

    public static String importFromUri(Context context, Uri uri) {
        if (!busy.compareAndSet(false, true)) {
            return errorJson("Başka bir sohbet aktarımı devam ediyor.");
        }
        try {
            JSONObject res = new JSONObject();
            if (uri == null) {
                return errorJson("Dosya seçilmedi.");
            }
            String name = resolveDisplayName(context.getContentResolver(), uri);
            if (name == null || name.trim().isEmpty()) {
                name = "imported_chat.db";
            }
            String lower = name.toLowerCase(Locale.US);
            File targetRoot = getChatRoot(context);
            File geminiRoot = new File(context.getFilesDir(), ".gemini");
            if (!targetRoot.exists()) {
                targetRoot.mkdirs();
            }
            if (!geminiRoot.exists()) {
                geminiRoot.mkdirs();
            }
            int[] counts = new int[]{0, 0};

            if (lower.endsWith(".zip")) {
                try (InputStream raw = context.getContentResolver().openInputStream(uri);
                     ZipInputStream zis = new ZipInputStream(new BufferedInputStream(raw))) {
                    ZipEntry entry;
                    byte[] buf = new byte[16384];
                    int entryCount = 0;
                    long totalBytes = 0L;
                    while ((entry = zis.getNextEntry()) != null) {
                        if (++entryCount > MAX_ZIP_ENTRIES) {
                            return errorJson("Zip arşivi çok fazla dosya içeriyor (limit: " + MAX_ZIP_ENTRIES + ").");
                        }
                        if (entry.isDirectory()) {
                            continue;
                        }
                        long declaredSize = entry.getSize();
                        if (declaredSize > MAX_ZIP_BYTES
                                || (declaredSize > 0 && totalBytes > MAX_ZIP_BYTES - declaredSize)) {
                            return errorJson("Zip arşivi maksimum boyut sınırını (512 MB) aşıyor.");
                        }
                        String rel = entry.getName().replace('\\', '/');
                        while (rel.startsWith("/")) {
                            rel = rel.substring(1);
                        }
                        if (rel.isEmpty() || rel.contains("\0") || isSecurityBlockedRelPath(rel)) {
                            continue;
                        }
                        File dest;
                        File expectedRoot = targetRoot;
                        if (startsWithCoreSubdir(rel) || isCoreRootFile(rel)) {
                            dest = new File(targetRoot, rel);
                        } else if (isGeminiRootFile(rel)) {
                            dest = new File(geminiRoot, rel);
                            expectedRoot = geminiRoot;
                        } else if (!rel.contains("/") && isChatFile(rel)) {
                            dest = new File(new File(targetRoot, "conversations"), rel);
                        } else {
                            continue;
                        }
                        if (!PathSafety.isInside(expectedRoot, dest)) {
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
                        File tmpDest = new File(parent, dest.getName() + ".tmp");
                        boolean moved = false;
                        try {
                            try (OutputStream out = new BufferedOutputStream(new FileOutputStream(tmpDest))) {
                                int len;
                                while ((len = zis.read(buf)) > 0) {
                                    totalBytes += len;
                                    if (totalBytes > MAX_ZIP_BYTES) {
                                        return errorJson("Zip arşivi maksimum boyut sınırını (512 MB) aşıyor.");
                                    }
                                    out.write(buf, 0, len);
                                }
                            }
                            if ("conversation_summaries.db".equals(rel)) {
                                new File(targetRoot, "conversation_summaries.db-wal").delete();
                                new File(targetRoot, "conversation_summaries.db-shm").delete();
                            }
                            renameAtomic(tmpDest, dest);
                            moved = true;
                        } finally {
                            if (!moved && tmpDest.exists()) {
                                tmpDest.delete();
                            }
                        }
                        counts[0]++;
                    }
                }
            } else if (isChatFile(lower)) {
                String safeName = new File(name).getName();
                if (isSecurityBlockedRelPath(safeName)) {
                    return errorJson("Bu dosya güvenlik nedeniyle engellendi.");
                }
                File convDest = new File(targetRoot, "conversations");
                if (!convDest.exists()) {
                    convDest.mkdirs();
                }
                File dest = new File(convDest, safeName);
                if (!PathSafety.isInside(convDest, dest)) {
                    return errorJson("Geçersiz dosya yolu.");
                }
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
        } finally {
            busy.set(false);
        }
    }

    public static String exportToZip(Context context) {
        if (!busy.compareAndSet(false, true)) {
            return errorJson("Başka bir sohbet aktarımı devam ediyor.");
        }
        File outZip = null;
        try {
            JSONObject res = new JSONObject();
            File targetRoot = getChatRoot(context);
            File geminiRoot = new File(context.getFilesDir(), ".gemini");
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
            outZip = new File(dlDir, "antigravity-chats-" + stamp + ".zip");
            int[] fileCount = new int[]{0};

            try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(outZip)))) {
                for (String sub : CORE_SUBDIRS) {
                    File subDir = new File(targetRoot, sub);
                    if (subDir.isDirectory()) {
                        zipDir(subDir, sub, zos, fileCount);
                    }
                }
                for (String fname : CORE_FILES) {
                    File f = new File(targetRoot, fname);
                    if (f.isFile() && !isSecurityBlockedRelPath(fname)) {
                        zipSingleFile(f, fname, zos, fileCount);
                    }
                }
                for (String fname : GEMINI_ROOT_FILES) {
                    File f = new File(geminiRoot, fname);
                    if (f.isFile() && !isSecurityBlockedRelPath(fname)) {
                        zipSingleFile(f, fname, zos, fileCount);
                    }
                }
            }

            res.put("ok", true);
            res.put("path", outZip.getAbsolutePath());
            res.put("files", fileCount[0]);
            res.put("mode", "export");
            return res.toString();
        } catch (Throwable t) {
            if (outZip != null && outZip.exists()) {
                outZip.delete();
            }
            Log.e(TAG, "exportToZip failed", t);
            return errorJson(t.getMessage());
        } finally {
            busy.set(false);
        }
    }

    private static boolean isSecurityBlockedRelPath(String relPath) {
        if (relPath == null || relPath.isEmpty()) {
            return true;
        }
        String lower = relPath.toLowerCase(Locale.US).replace('\\', '/');
        if (lower.equals(".gemini/jetski-standalone-oauth-token")
                || lower.startsWith(".gemini/antigravity/plugin_data")
                || lower.startsWith(".gemini/antigravity-app/plugin_data")) {
            return true;
        }
        String[] segments = lower.split("/");
        for (String seg : segments) {
            if (seg.equals(".keys")
                    || seg.equals(".ssh")
                    || seg.equals(".android")
                    || seg.equals("plugin_data")
                    || seg.equals("..")
                    || seg.equals(".")) {
                return true;
            }
        }
        int slash = lower.lastIndexOf('/');
        String base = slash >= 0 ? lower.substring(slash + 1) : lower;
        return base.equals("token.json")
                || base.equals("tokens.json")
                || base.equals("credentials.json")
                || base.equals("signing.env")
                || base.equals(".netrc")
                || base.equals("adbkey")
                || base.equals("adbkey.pub")
                || base.equals("id_rsa")
                || base.equals("id_ed25519")
                || base.endsWith(".jks")
                || base.endsWith(".keystore")
                || base.endsWith(".p12")
                || base.endsWith(".pfx")
                || base.endsWith(".agy_restore_tmp");
    }

    private static boolean startsWithCoreSubdir(String rel) {
        for (String sub : CORE_SUBDIRS) {
            if (rel.startsWith(sub + "/")) {
                return true;
            }
        }
        return false;
    }

    private static boolean isCoreRootFile(String rel) {
        for (String f : CORE_FILES) {
            if (f.equals(rel)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isGeminiRootFile(String rel) {
        for (String f : GEMINI_ROOT_FILES) {
            if (f.equals(rel)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isChatFile(String name) {
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".db") || lower.endsWith(".pb");
    }

    private static void copyDirMerge(File src, File dst, String relPrefix, int[] counts) throws Exception {
        if (!dst.exists()) {
            dst.mkdirs();
        }
        File[] children = src.listFiles();
        if (children == null) {
            return;
        }
        for (File child : children) {
            String childRel = relPrefix + "/" + child.getName();
            if (isSecurityBlockedRelPath(childRel)) {
                continue;
            }
            File target = new File(dst, child.getName());
            if (!PathSafety.isInside(dst, target)) {
                continue;
            }
            if (child.isDirectory()) {
                copyDirMerge(child, target, childRel, counts);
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
        copyRaw(src, dst);
        counts[0]++;
    }

    private static void copyFileIfNewer(File src, File dst, int[] counts) throws Exception {
        if (dst.exists() && dst.length() == src.length() && dst.lastModified() >= src.lastModified()) {
            counts[1]++;
            return;
        }
        copyRaw(src, dst);
        counts[0]++;
    }

    private static void copyDbIfNewerAtomic(File src, File dst, File targetRoot, int[] counts) throws Exception {
        if (dst.exists() && dst.length() == src.length() && dst.lastModified() >= src.lastModified()) {
            counts[1]++;
            return;
        }
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        File tmp = new File(parent, dst.getName() + ".tmp");
        boolean moved = false;
        try {
            copyRawToFile(src, tmp);
            new File(targetRoot, "conversation_summaries.db-wal").delete();
            new File(targetRoot, "conversation_summaries.db-shm").delete();
            renameAtomic(tmp, dst);
            moved = true;
            counts[0]++;
        } finally {
            if (!moved && tmp.exists()) {
                tmp.delete();
            }
        }
    }

    private static void copyRaw(File src, File dst) throws Exception {
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists()) {
            parent.mkdirs();
        }
        File tmp = new File(parent, dst.getName() + ".tmp");
        boolean moved = false;
        try {
            copyRawToFile(src, tmp);
            renameAtomic(tmp, dst);
            moved = true;
        } finally {
            if (!moved && tmp.exists()) {
                tmp.delete();
            }
        }
    }

    private static void copyRawToFile(File src, File dst) throws Exception {
        try (InputStream in = new BufferedInputStream(new FileInputStream(src));
             FileOutputStream fos = new FileOutputStream(dst);
             OutputStream out = new BufferedOutputStream(fos)) {
            byte[] buf = new byte[16384];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
            out.flush();
            fos.getFD().sync();
        }
    }

    private static void renameAtomic(File tmp, File dst) throws IOException {
        if (tmp.renameTo(dst)) {
            return;
        }
        if ((!dst.exists() || dst.delete()) && tmp.renameTo(dst)) {
            return;
        }
        throw new IOException("Atomic rename failed: " + dst.getName());
    }

    private static void zipDir(File dir, String base, ZipOutputStream zos, int[] count) throws Exception {
        File[] files = dir.listFiles();
        if (files == null) {
            return;
        }
        for (File f : files) {
            String entryName = base + "/" + f.getName();
            if (isSecurityBlockedRelPath(entryName)) {
                continue;
            }
            if (f.isDirectory()) {
                zipDir(f, entryName, zos, count);
            } else if (f.isFile()) {
                zipSingleFile(f, entryName, zos, count);
            }
        }
    }

    private static void zipSingleFile(File f, String entryName, ZipOutputStream zos, int[] count) throws Exception {
        byte[] buf = new byte[16384];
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
