package com.surakshagroup.worklogattendance;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class AttendanceReminderActionReceiver extends BroadcastReceiver {
    private static final String CHANNEL_ID = "attendance_reminders";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        String actionToken = intent.getStringExtra("action_token");
        String anonKey = intent.getStringExtra("supabase_anon_key");
        String attendanceType = intent.getStringExtra("attendance_type");
        String employeeName = intent.getStringExtra("employee_name");
        String date = intent.getStringExtra("attendance_date");
        int notificationId = intent.getIntExtra("notification_id", 0);

        if (actionToken == null || anonKey == null || attendanceType == null) {
            showResult(context, notificationId, "Attendance not submitted", "The reminder action is invalid.");
            return;
        }

        KeyguardManager keyguard =
            (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        if (keyguard != null && keyguard.isDeviceLocked()) {
            showResult(
                context,
                notificationId,
                "Unlock to submit",
                "Unlock this device and open the app to mark attendance."
            );
            return;
        }

        PendingResult pendingResult = goAsync();
        EXECUTOR.execute(() -> {
            try {
                submitAttendance(actionToken, anonKey, attendanceType);
                String typeLabel = "half_day".equals(attendanceType) ? "Half Day" : "Full Day";
                showResult(
                    context,
                    notificationId,
                    "Attendance submitted",
                    typeLabel + " recorded for " + employeeName + " (" + date + ")."
                );
            } catch (Exception error) {
                showResult(
                    context,
                    notificationId,
                    "Attendance not submitted",
                    error.getMessage() == null
                        ? "Could not submit attendance. Open the app and try again."
                        : error.getMessage()
                );
            } finally {
                pendingResult.finish();
            }
        });
    }

    private void submitAttendance(String actionToken, String anonKey, String attendanceType) throws Exception {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(BuildConfig.ATTENDANCE_REMINDER_FUNCTION_URL);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("apikey", anonKey);
            connection.setRequestProperty("Authorization", "Bearer " + anonKey);

            JSONObject body = new JSONObject();
            body.put("action", "submit-action");
            body.put("action_token", actionToken);
            body.put("attendance_type", attendanceType);

            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(payload);
            }

            int status = connection.getResponseCode();
            InputStream responseStream = status >= 200 && status < 300
                ? connection.getInputStream()
                : connection.getErrorStream();
            String responseText = readResponse(responseStream);
            JSONObject response = new JSONObject(responseText);

            if (status < 200 || status >= 300 || !response.optBoolean("submitted", false)) {
                throw new Exception(response.optString(
                    "error",
                    "Could not submit attendance. Open the app and try again."
                ));
            }
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private String readResponse(InputStream stream) throws Exception {
        if (stream == null) {
            return "{}";
        }

        StringBuilder text = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(stream, StandardCharsets.UTF_8)
        )) {
            String line;
            while ((line = reader.readLine()) != null) {
                text.append(line);
            }
        }
        return text.toString();
    }

    private void showResult(Context context, int notificationId, String title, String message) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager.getNotificationChannel(CHANNEL_ID) == null) {
                manager.createNotificationChannel(new android.app.NotificationChannel(
                    CHANNEL_ID,
                    "Missed attendance",
                    NotificationManager.IMPORTANCE_HIGH
                ));
            }
        }

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            notificationId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_attendance)
            .setContentTitle(title)
            .setContentText(message)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        NotificationManagerCompat.from(context).notify(notificationId, notification.build());
    }
}
