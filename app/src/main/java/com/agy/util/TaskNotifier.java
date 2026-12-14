package com.agy.util;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;

import com.agy.core.CoreRuntimeState;
import com.agy.i18n.AppLanguageManager;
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

    private static final Object LOCK = new Object();
    private static volatile long lastNotifyMs = 0L;
    private static volatile boolean channelCreated = false;

    private TaskNotifier() {
    }

    public static void notifyIfBackground(Context context, String title, String body) {
        if (context == null || CoreRuntimeState.uiInForeground) {
            return;
        }
        synchronized (LOCK) {
            long now = SystemClock.elapsedRealtime();
            if (lastNotifyMs > 0L && (now - lastNotifyMs) < DEBOUNCE_MS) {
                return;
            }
            try {
                NotificationManager manager =
                        (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager == null) {
                    return;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !channelCreated) {
                    String channelName = resolveText(
                            context,
                            "Antigravity Görev Bildirimleri",
                            "Antigravity Task Notifications",
                            "Notificaciones de tareas de Antigravity",
                            "إشعارات مهام Antigravity");
                    NotificationChannel channel = new NotificationChannel(
                            CHANNEL_ID,
                            channelName,
                            NotificationManager.IMPORTANCE_HIGH);
                    channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
                    manager.createNotificationChannel(channel);
                    channelCreated = true;
                }
                Intent launch = new Intent(context, MainActivity.class);
                launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    flags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent pi = PendingIntent.getActivity(context, 0, launch, flags);

                String resolvedTitle = (title != null && !title.isEmpty())
                        ? title
                        : resolveText(
                                context,
                                "Antigravity Görevi Tamamlandı",
                                "Antigravity Task Complete",
                                "Tarea de Antigravity completada",
                                "اكتملت مهمة Antigravity");
                String resolvedBody = (body != null && !body.isEmpty())
                        ? body
                        : resolveText(
                                context,
                                "Yanıt hazır — görüntülemek için dokunun.",
                                "Response ready — tap to view.",
                                "Respuesta lista — toca para ver.",
                                "الرد جاهز — انقر للعرض.");

                Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(context, CHANNEL_ID)
                        : new Notification.Builder(context);
                builder.setSmallIcon(android.R.drawable.stat_notify_chat)
                        .setContentTitle(resolvedTitle)
                        .setContentText(resolvedBody)
                        .setContentIntent(pi)
                        .setAutoCancel(true);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    builder.setVisibility(Notification.VISIBILITY_PRIVATE);
                }
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    builder.setPriority(Notification.PRIORITY_HIGH);
                }

                manager.notify(NOTIFICATION_ID, builder.build());
                lastNotifyMs = SystemClock.elapsedRealtime();
            } catch (SecurityException e) {
                Log.w(TAG, "POST_NOTIFICATIONS denied; skipping task notification", e);
            } catch (Throwable t) {
                Log.w(TAG, "notifyIfBackground failed", t);
            }
        }
    }

    private static String resolveText(Context context, String tr, String en, String es, String ar) {
        if ("tr".equals(AppLanguageManager.resolveLanguage(context))) {
            return tr;
        }
        return AppLanguageManager.tr(context, en, es, ar);
    }
}
