package com.agy.util;

import android.content.ComponentCallbacks2;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.CancellationSignal;
import android.provider.MediaStore;
import android.util.Log;
import android.util.LruCache;
import android.util.Size;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.reflect.Method;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;

/**
 * Bounded 12 MiB LruCache + concurrency-limited (max 2) thumbnail decoder for
 * the in-app Gallery Picker. Supports API 29+ {@code ContentResolver.loadThumbnail}
 * via reflection (compiling cleanly against API 28), panorama/200MP-safe sampling,
 * EXIF orientation correction, cancellation on session close, and memory trimming.
 */
public final class GalleryThumbnailCache {

    private static final String TAG = "GalleryThumbCache";
    private static final int CACHE_MAX_BYTES = 12 * 1024 * 1024; // 12 MiB
    private static final int MAX_CONCURRENT_DECODES = 2;
    private static final int MAX_DECODE_PIXELS = 1_500_000;
    private static final int JPEG_QUALITY = 80;

    private static final LruCache<String, byte[]> CACHE =
            new LruCache<String, byte[]>(CACHE_MAX_BYTES) {
                @Override
                protected int sizeOf(String key, byte[] value) {
                    return value != null ? value.length : 0;
                }
            };

    private static final Semaphore DECODE_PERMITS = new Semaphore(MAX_CONCURRENT_DECODES, true);
    private static final Set<CancellationSignal> ACTIVE_SIGNALS =
            Collections.newSetFromMap(new ConcurrentHashMap<CancellationSignal, Boolean>());

    private static volatile Method loadThumbnailMethod;
    private static volatile boolean loadThumbnailChecked = false;

    private GalleryThumbnailCache() {
    }

    public static String buildCacheKey(String volume, String type, long id,
                                       long dateModified, long size, int width) {
        String v = (volume == null || volume.isEmpty()) ? "external" : volume;
        String t = "video".equalsIgnoreCase(type) ? "v" : "i";
        return v + ":" + t + ":" + id + ":" + dateModified + ":" + size + ":" + width;
    }

    public static byte[] getOrLoad(Context ctx, String volume, long id, String type,
                                   long dateModified, long size, int requestedWidth) {
        if (ctx == null || id <= 0L || !GalleryMediaStore.hasReadPermission(ctx)) {
            return null;
        }
        int targetW = Math.max(128, Math.min(512, requestedWidth > 0 ? requestedWidth : 320));
        String key = buildCacheKey(volume, type, id, dateModified, size, targetW);
        byte[] cached = CACHE.get(key);
        if (cached != null) {
            return cached;
        }

        CancellationSignal signal = new CancellationSignal();
        ACTIVE_SIGNALS.add(signal);
        boolean acquired = false;
        try {
            DECODE_PERMITS.acquire();
            acquired = true;
            if (signal.isCanceled()) {
                return null;
            }
            // Re-check cache after waiting for permit
            cached = CACHE.get(key);
            if (cached != null) {
                return cached;
            }

            byte[] encoded = decodeAndEncodeJpeg(ctx, volume, id, type, targetW, signal);
            if (encoded != null && encoded.length > 0 && !signal.isCanceled()) {
                CACHE.put(key, encoded);
            }
            return encoded;
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Throwable t) {
            Log.w(TAG, "Thumbnail load failed: " + t.getClass().getSimpleName());
            return null;
        } finally {
            ACTIVE_SIGNALS.remove(signal);
            if (acquired) {
                DECODE_PERMITS.release();
            }
        }
    }

    public static void cancelInFlight() {
        for (CancellationSignal sig : ACTIVE_SIGNALS) {
            try {
                sig.cancel();
            } catch (Throwable ignored) {
            }
        }
    }

    public static void clear() {
        cancelInFlight();
        CACHE.evictAll();
    }

    public static void onTrimMemory(int level) {
        if (level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE
                || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL) {
            CACHE.evictAll();
        } else if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND
                || level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            CACHE.trimToSize(CACHE_MAX_BYTES / 3);
        }
    }

    private static Method getLoadThumbnailMethod() {
        if (!loadThumbnailChecked) {
            if (Build.VERSION.SDK_INT >= 29) {
                try {
                    loadThumbnailMethod = ContentResolver.class.getMethod(
                            "loadThumbnail", Uri.class, Size.class, CancellationSignal.class);
                } catch (Throwable ignored) {
                    loadThumbnailMethod = null;
                }
            }
            loadThumbnailChecked = true;
        }
        return loadThumbnailMethod;
    }

    @SuppressWarnings("deprecation")
    private static byte[] decodeAndEncodeJpeg(Context ctx, String volume, long id,
                                              String type, int targetW,
                                              CancellationSignal signal) {
        boolean isVideo = "video".equalsIgnoreCase(type);
        Uri baseUri = GalleryMediaStore.mediaCollectionUri(volume, isVideo);
        Uri contentUri = ContentUris.withAppendedId(baseUri, id);
        ContentResolver cr = ctx.getContentResolver();
        Bitmap bmp = null;

        // 1. Primary API 29+ ContentResolver.loadThumbnail (EXIF + HEIC + video-frame aware)
        Method m = getLoadThumbnailMethod();
        if (m != null && !signal.isCanceled()) {
            try {
                Object res = m.invoke(cr, contentUri, new Size(targetW, targetW), signal);
                if (res instanceof Bitmap) {
                    bmp = (Bitmap) res;
                }
            } catch (Throwable ignored) {
            }
        }

        // 2. Fallback: legacy MediaStore.Thumbnails (API 24-28 or provider fallback)
        if (bmp == null && !signal.isCanceled()) {
            try {
                if (isVideo) {
                    bmp = MediaStore.Video.Thumbnails.getThumbnail(
                            cr, id, MediaStore.Video.Thumbnails.MINI_KIND, null);
                } else {
                    bmp = MediaStore.Images.Thumbnails.getThumbnail(
                            cr, id, MediaStore.Images.Thumbnails.MINI_KIND, null);
                }
            } catch (Throwable ignored) {
            }
        }

        // 3. Safe sampled decode + EXIF rotation for images (panorama / 200MP safe)
        if (bmp == null && !isVideo && !signal.isCanceled()) {
            bmp = decodeSampledBitmapWithExif(cr, contentUri, targetW);
        }

        if (bmp == null) {
            return null;
        }

        Bitmap scaled = bmp;
        try {
            int maxDim = Math.max(bmp.getWidth(), bmp.getHeight());
            int capDim = Math.max(targetW * 2, 512);
            if (maxDim > capDim && maxDim > 0) {
                float ratio = (float) capDim / (float) maxDim;
                int nw = Math.max(1, Math.round(bmp.getWidth() * ratio));
                int nh = Math.max(1, Math.round(bmp.getHeight() * ratio));
                Bitmap next = Bitmap.createScaledBitmap(bmp, nw, nh, true);
                if (next != bmp) {
                    bmp.recycle();
                    scaled = next;
                }
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream(16 * 1024);
            boolean ok = scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, baos);
            if (!ok || baos.size() <= 0) {
                return null;
            }
            return baos.toByteArray();
        } catch (Throwable t) {
            return null;
        } finally {
            try {
                if (scaled != null && !scaled.isRecycled()) {
                    scaled.recycle();
                }
            } catch (Throwable ignored) {
            }
        }
    }

    private static Bitmap decodeSampledBitmapWithExif(ContentResolver cr, Uri uri, int reqSize) {
        InputStream isBounds = null;
        InputStream isDecode = null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            isBounds = cr.openInputStream(uri);
            if (isBounds == null) return null;
            BitmapFactory.decodeStream(isBounds, null, bounds);
            isBounds.close();
            isBounds = null;

            int w = bounds.outWidth;
            int h = bounds.outHeight;
            if (w <= 0 || h <= 0) {
                return null;
            }

            int inSampleSize = 1;
            int maxSide = Math.max(w, h);
            long pixels = (long) w * (long) h;
            while ((maxSide / (inSampleSize * 2)) >= reqSize
                    || (pixels / ((long) inSampleSize * (long) inSampleSize)) > MAX_DECODE_PIXELS) {
                inSampleSize *= 2;
                if (inSampleSize >= 64) break;
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = Math.max(1, inSampleSize);
            opts.inPreferredConfig = Bitmap.Config.RGB_565;

            isDecode = cr.openInputStream(uri);
            if (isDecode == null) return null;
            Bitmap decoded = BitmapFactory.decodeStream(isDecode, null, opts);
            isDecode.close();
            isDecode = null;
            if (decoded == null) return null;

            return applyExifOrientation(cr, uri, decoded);
        } catch (Throwable t) {
            return null;
        } finally {
            if (isBounds != null) {
                try { isBounds.close(); } catch (Throwable ignored) {}
            }
            if (isDecode != null) {
                try { isDecode.close(); } catch (Throwable ignored) {}
            }
        }
    }

    private static Bitmap applyExifOrientation(ContentResolver cr, Uri uri, Bitmap src) {
        InputStream exifIn = null;
        try {
            exifIn = cr.openInputStream(uri);
            if (exifIn == null) return src;
            ExifInterface exif = new ExifInterface(exifIn);
            int orientation = exif.getAttributeInt(
                    ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            Matrix matrix = new Matrix();
            switch (orientation) {
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                    matrix.setScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_180:
                    matrix.setRotate(180f);
                    break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                    matrix.setRotate(180f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_TRANSPOSE:
                    matrix.setRotate(90f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_90:
                    matrix.setRotate(90f);
                    break;
                case ExifInterface.ORIENTATION_TRANSVERSE:
                    matrix.setRotate(-90f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_270:
                    matrix.setRotate(-90f);
                    break;
                default:
                    return src;
            }
            Bitmap transformed = Bitmap.createBitmap(
                    src, 0, 0, src.getWidth(), src.getHeight(), matrix, true);
            if (transformed != src) {
                src.recycle();
            }
            return transformed;
        } catch (Throwable ignored) {
            return src;
        } finally {
            if (exifIn != null) {
                try { exifIn.close(); } catch (Throwable ignored) {}
            }
        }
    }
}
