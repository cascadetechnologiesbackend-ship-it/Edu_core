-- Migration 0096: Class-Wise & Weekday/Saturday Bell Schedules + Existing School Backfill
BEGIN;

ALTER TABLE public.bell_schedule
  ADD COLUMN IF NOT EXISTS class_id uuid REFERENCES public.classes(id) ON DELETE CASCADE;
--> statement-breakpoint

ALTER TABLE public.bell_schedule
  ADD COLUMN IF NOT EXISTS day_pattern text NOT NULL DEFAULT 'WEEKDAY';
--> statement-breakpoint

ALTER TABLE public.bell_schedule
  DROP CONSTRAINT IF EXISTS bell_schedule_school_period_unique;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS bell_schedule_class_day_idx
  ON public.bell_schedule (school_id, class_id, day_pattern);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS bell_schedule_scope_period_uidx
  ON public.bell_schedule (
    school_id,
    COALESCE(class_id, '00000000-0000-0000-0000-000000000000'::uuid),
    day_pattern,
    period_number
  )
  WHERE is_active = true;
--> statement-breakpoint

-- Backfill standard school-wide WEEKDAY & SATURDAY bell schedules for any active school with 0 rows
INSERT INTO public.bell_schedule (school_id, class_id, day_pattern, period_number, name, start_time, end_time, period_type, is_active)
SELECT s.id, NULL, p.day_pattern, p.period_number, p.name, p.start_time::time, p.end_time::time, p.period_type::public.period_type, true
FROM public.schools s
CROSS JOIN (
  VALUES
    ('WEEKDAY',  1, 'Morning Assembly', '08:00', '08:15', 'ASSEMBLY'),
    ('WEEKDAY',  2, 'Period 1',         '08:15', '08:55', 'REGULAR'),
    ('WEEKDAY',  3, 'Period 2',         '08:55', '09:35', 'REGULAR'),
    ('WEEKDAY',  4, 'Period 3',         '09:35', '10:15', 'REGULAR'),
    ('WEEKDAY',  5, 'Short Break',      '10:15', '10:30', 'BREAK'),
    ('WEEKDAY',  6, 'Period 4',         '10:30', '11:10', 'REGULAR'),
    ('WEEKDAY',  7, 'Period 5',         '11:10', '11:50', 'REGULAR'),
    ('WEEKDAY',  8, 'Lunch Break',      '11:50', '12:20', 'LUNCH'),
    ('WEEKDAY',  9, 'Period 6',         '12:20', '13:00', 'REGULAR'),
    ('WEEKDAY', 10, 'Period 7 (Lab)',   '13:00', '13:35', 'LAB'),
    ('WEEKDAY', 11, 'Period 8 (PT)',    '13:35', '14:10', 'PT'),
    ('SATURDAY', 1, 'Morning Assembly', '08:00', '08:15', 'ASSEMBLY'),
    ('SATURDAY', 2, 'Period 1',         '08:15', '08:50', 'REGULAR'),
    ('SATURDAY', 3, 'Period 2',         '08:50', '09:25', 'REGULAR'),
    ('SATURDAY', 4, 'Period 3',         '09:25', '10:00', 'REGULAR'),
    ('SATURDAY', 5, 'Short Break',      '10:00', '10:20', 'BREAK'),
    ('SATURDAY', 6, 'Period 4',         '10:20', '10:55', 'REGULAR'),
    ('SATURDAY', 7, 'Lab / ATL',        '10:55', '11:35', 'LAB'),
    ('SATURDAY', 8, 'PT / Activity',    '11:35', '12:15', 'PT')
) AS p(day_pattern, period_number, name, start_time, end_time, period_type)
WHERE NOT EXISTS (
  SELECT 1 FROM public.bell_schedule b WHERE b.school_id = s.id
)
ON CONFLICT DO NOTHING;
--> statement-breakpoint

COMMIT;
