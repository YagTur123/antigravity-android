package com.agy.util;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

import com.agy.core.CoreRuntimeState;
import com.agy.ui.MainActivity;

/**
 * Sends a high-priority local notification when a long-running agent task
 * finishes while the app is in the background.
 */
public final class TaskNotifier {

    private static final String TAG = "TaskNotifier";
    private static final String CHANNEL_ID = "agy_task_done";
    private static final int NOTIFICATION_ID = 4201;
    private static final long DEBOUNCE_MS = 5000L;

    private static long lastNotifyMs = 0L;

    private TaskNotifier() {
    }

    public static void notifyIfBackground(Context context, String title, String body) {
        if (context == null || CoreRuntimeState.uiInForeground) {
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastNotifyMs < DEBOUNCE_MS) {
            return;
        }
        lastNotifyMs = now;
        try {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) {
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        "Antigravity Görev Bildirimleri",
                        NotificationManager.IMPORTANCE_HIGH);
                manager.createNotificationChannel(channel);
            }
            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getActivity(context, 0, launch, flags);

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, CHANNEL_ID)
                    : new Notification.Builder(context);
            builder.setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle(title != null && !title.isEmpty() ? title : "Antigravity Görevi Tamamlandı")
                    .setContentText(body != null && !body.isEmpty() ? body : "Yanıt hazır — görüntülemek için dokunun.")
                    .setContentIntent(pi)
                    .setAutoCancel(true);

            manager.notify(NOTIFICATION_ID, builder.build());
        } catch (SecurityException e) {
            Log.w(TAG, "POST_NOTIFICATIONS denied; skipping task notification", e);
        } catch (Throwable t) {
            Log.w(TAG, "notifyIfBackground failed", t);
        }
    }
}
