package com.agy.core;

import android.content.Context;
import android.os.PowerManager;
import android.util.Log;

/**
 * Thread-safe, non-reference-counted PARTIAL_WAKE_LOCK holder with bounded lease
 * duration so the CPU wake lock can never leak indefinitely. Renewed every
 * 30s by CoreServerService's powerTick while foreground/active work continues.
 */
public final class WakeLockHolder {

    private static final String TAG = "WakeLockHolder";
    public static final long MAX_LEASE_MS = 180_000L;

    private PowerManager.WakeLock wakeLock;

    public synchronized void acquire(Context context) {
        acquire(context, MAX_LEASE_MS);
    }

    public synchronized void acquire(Context context, long leaseMs) {
        if (context == null) {
            return;
        }
        long effectiveLease = leaseMs > 0L ? leaseMs : MAX_LEASE_MS;
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
                if (pm == null) {
                    return;
                }
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "agy::core");
                wakeLock.setReferenceCounted(false);
            }
            wakeLock.acquire(effectiveLease);
        } catch (Exception e) {
            Log.w(TAG, "wakelock acquire failed", e);
        }
    }

    public synchronized void acquire(long leaseMs) {
        if (wakeLock == null) {
            return;
        }
        long effectiveLease = leaseMs > 0L ? leaseMs : MAX_LEASE_MS;
        try {
            wakeLock.acquire(effectiveLease);
        } catch (Exception e) {
            Log.w(TAG, "wakelock renew failed", e);
        }
    }

    public synchronized void release() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception e) {
            Log.w(TAG, "wakelock release failed", e);
        }
    }

    public synchronized boolean isHeld() {
        return wakeLock != null && wakeLock.isHeld();
    }
}
