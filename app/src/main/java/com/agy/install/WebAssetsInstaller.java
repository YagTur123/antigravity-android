package com.agy.install;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;
import android.util.Log;

import com.agy.util.AssetUnpacker;
import com.agy.util.AtomicFileWriter;
import com.agy.util.IoUtil;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;

/**
 * Extracts {@code assets/web/unified-server/} and {@code assets/web/unified-ui/}
 * into {@code filesDir/web/} stamped by APK {@code versionCode:lastUpdateTime}
 * so {@code node $HOME/web/unified-server/server.mjs} can execute on device.
 */
public final class WebAssetsInstaller {

    private static final String TAG = "WebAssetsInstaller";
    public static final String ASSET_UNIFIED_SERVER = "web/unified-server";
    public static final String ASSET_UNIFIED_UI = "web/unified-ui";
    private static final String STAMP_FILE = ".unified_web_stamp";

    private WebAssetsInstaller() {
    }

    public static File webDir(Context context) {
        return new File(context.getApplicationContext().getFilesDir(), "web");
    }

    public static File serverEntry(Context context) {
        return new File(webDir(context), "unified-server/server.mjs");
    }

    public static File uiIndex(Context context) {
        return new File(webDir(context), "unified-ui/index.html");
    }

    /**
     * Ensures unified-server and unified-ui assets are extracted and up to date
     * for the current APK install stamp. Returns false if the assets are absent
     * from the APK or extraction fails.
     */
    public static synchronized boolean ensureInstalled(Context context) {
        if (context == null) {
            return false;
        }
        Context appCtx = context.getApplicationContext();
        File webDir = webDir(appCtx);
        File serverDir = new File(webDir, "unified-server");
        File uiDir = new File(webDir, "unified-ui");
        File serverMjs = new File(serverDir, "server.mjs");
        File indexHtml = new File(uiDir, "index.html");
        File stampFile = new File(webDir, STAMP_FILE);

        String expectedStamp = computeStamp(appCtx);
        if (!expectedStamp.isEmpty()
                && serverMjs.isFile()
                && indexHtml.isFile()
                && expectedStamp.equals(readStamp(stampFile))) {
            return true;
        }

        AssetManager assets = appCtx.getAssets();
        try {
            if (!hasAssets(assets, ASSET_UNIFIED_SERVER) || !hasAssets(assets, ASSET_UNIFIED_UI)) {
                Log.w(TAG, "unified web assets absent in APK; skipping extract");
                return serverMjs.isFile() && indexHtml.isFile();
            }
            if (!webDir.exists() && !webDir.mkdirs() && !webDir.isDirectory()) {
                throw new IOException("cannot create " + webDir);
            }
            wipeDirWithin(webDir, serverDir);
            wipeDirWithin(webDir, uiDir);

            AssetUnpacker.unpackTree(assets, ASSET_UNIFIED_SERVER, serverDir);
            AssetUnpacker.unpackTree(assets, ASSET_UNIFIED_UI, uiDir);

            if (!serverMjs.isFile() || !indexHtml.isFile()) {
                Log.w(TAG, "unified web assets incomplete after unpack");
                return false;
            }
            if (!expectedStamp.isEmpty()) {
                AtomicFileWriter.writeText(stampFile, expectedStamp + "\n");
            }
            Log.i(TAG, "extracted unified web assets (stamp=" + expectedStamp + ")");
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "failed to install unified web assets: " + t.getMessage());
            return false;
        }
    }

    private static boolean hasAssets(AssetManager assets, String assetDir) {
        try {
            String[] children = assets.list(assetDir);
            return children != null && children.length > 0;
        } catch (IOException e) {
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    private static String computeStamp(Context context) {
        try {
            PackageInfo pi = context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0);
            return pi.versionCode + ":" + pi.lastUpdateTime;
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static String readStamp(File stampFile) {
        if (!stampFile.isFile()) {
            return "";
        }
        try (FileInputStream in = new FileInputStream(stampFile)) {
            return IoUtil.readAll(in, "UTF-8").trim();
        } catch (Exception ignored) {
            return "";
        }
    }

    private static void wipeDirWithin(File root, File target) throws IOException {
        if (!target.exists()) {
            return;
        }
        String canonicalRoot = root.getCanonicalPath();
        String canonicalTarget = target.getCanonicalPath();
        if (!canonicalTarget.startsWith(canonicalRoot + File.separator)) {
            throw new IOException("refusing to wipe outside webDir: " + target);
        }
        deleteRecursive(target);
    }

    private static void deleteRecursive(File f) {
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        f.delete();
    }
}
