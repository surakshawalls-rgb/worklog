-- Permit the 10 PM IST reminder action slot.
ALTER TABLE public.attendance_reminder_actions
  DROP CONSTRAINT IF EXISTS attendance_reminder_actions_reminder_slot_check;

ALTER TABLE public.attendance_reminder_actions
  ADD CONSTRAINT attendance_reminder_actions_reminder_slot_check
  CHECK (reminder_slot BETWEEN 18 AND 22);
