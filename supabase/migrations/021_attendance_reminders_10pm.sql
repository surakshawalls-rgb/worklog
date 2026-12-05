DO $$
DECLARE
  v_job RECORD;
BEGIN
  FOR v_job IN
    SELECT jobid
    FROM cron.job
    WHERE jobname LIKE 'attendance-reminders-%'
  LOOP
    PERFORM cron.unschedule(v_job.jobid);
  END LOOP;

  PERFORM cron.schedule(
    'attendance-reminders-18-ist',
    '30 12 * * *',
    'SELECT public.invoke_attendance_missed_reminder_job();'
  );
  PERFORM cron.schedule(
    'attendance-reminders-19-ist',
    '30 13 * * *',
    'SELECT public.invoke_attendance_missed_reminder_job();'
  );
  PERFORM cron.schedule(
    'attendance-reminders-20-ist',
    '30 14 * * *',
    'SELECT public.invoke_attendance_missed_reminder_job();'
  );
  PERFORM cron.schedule(
    'attendance-reminders-21-ist',
    '30 15 * * *',
    'SELECT public.invoke_attendance_missed_reminder_job();'
  );
  PERFORM cron.schedule(
    'attendance-reminders-22-ist',
    '30 16 * * *',
    'SELECT public.invoke_attendance_missed_reminder_job();'
  );
END;
$$;
