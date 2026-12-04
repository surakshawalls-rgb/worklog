package com.surakshagroup.worklogattendance;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

public class AttendanceReminderMessagingService extends MessagingService {
    private static final String CHANNEL_ID = "attendance_reminders";

    @Override
    public void onMessageReceived(RemoteMessage message) {
        super.onMessageReceived(message);

        Map<String, String> data = message.getData();
        if (!"attendance_reminder".equals(data.get("kind"))) {
            return;
        }

        showReminder(data);
    }

    private void showReminder(Map<String, String> data) {
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
            return;
        }

        String title = data.getOrDefault("title", "Attendance not marked");
        String body = data.getOrDefault("body", "An employee has not submitted attendance.");
        String employeeName = data.getOrDefault("employee_name", "Employee");
        String date = data.getOrDefault("attendance_date", "");
        String token = data.getOrDefault("full_day_token", "");
        String anonKey = data.getOrDefault("supabase_anon_key", "");
        String slot = data.getOrDefault("reminder_slot", "18");
        String employeeId = data.getOrDefault("employee_id", "0");

        if (token.isEmpty() || anonKey.isEmpty()) {
            return;
        }

        createChannel();

        int notificationId = (employeeId + ":" + slot).hashCode() & 0x7fffffff;
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            notificationId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_attendance)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(contentIntent)
            .addAction(
                0,
                "Full Day",
                actionIntent(notificationId, token, anonKey, "full_day", employeeName, date)
            )
            .addAction(
                0,
                "Half Day",
                actionIntent(notificationId, token, anonKey, "half_day", employeeName, date)
            );

        NotificationManagerCompat.from(this).notify(notificationId, notification.build());
    }

    private PendingIntent actionIntent(
        int notificationId,
        String token,
        String anonKey,
        String attendanceType,
        String employeeName,
        String date
    ) {
        Intent intent = new Intent(this, AttendanceReminderActionReceiver.class);
        intent.putExtra("notification_id", notificationId);
        intent.putExtra("action_token", token);
        intent.putExtra("supabase_anon_key", anonKey);
        intent.putExtra("attendance_type", attendanceType);
        intent.putExtra("employee_name", employeeName);
        intent.putExtra("attendance_date", date);

        int requestCode = (token + attendanceType).hashCode();
        return PendingIntent.getBroadcast(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Missed attendance",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Reminders for active employees with missing attendance.");
            manager.createNotificationChannel(channel);
        }
    }
}
