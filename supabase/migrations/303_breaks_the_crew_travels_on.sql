-- A break the crew travels on.
--
-- 160 put "are instructors paid for this break" on each break and 162 took it
-- off again, because that question only ever got one answer per course: the
-- crew stays over the weekend on the clock, or they go home and are off it.
-- This is not that question coming back. `breaks_paid` still answers it, once,
-- for the course.
--
-- What this answers is where the travel days are, and that genuinely differs
-- break by break. A seven-week course at SOMWTC runs Monday to Friday with
-- every weekend off; the instructor drives or flies on some of those weekends
-- and sits still on others, and each of those weekends is a different number
-- of paid travel days in a different week of the calendar.
--
-- Which week is the whole point. Overtime is hours past forty in a Sunday-to-
-- Saturday week, so a travel day's date is what decides whether its ten hours
-- are straight or premium. lib/pay.ts could only ever place travel at the two
-- ends of somebody's window, from a count — `PayTerms.travelDays` — which on a
-- long course stacks every travel day into the first and last weeks, where
-- there is room under the forty. On this course that under-counted the
-- overtime by eighty hours and the pay by $1,700.
--
-- A count cannot say this and a date can, and the course already holds the
-- dates: they are its breaks. This is the one fact about each of them that was
-- missing.
--
-- Expand only. False is what every existing row already says — a break nobody
-- travels on — so this is safe ahead of the build that reads it.

alter table public.instance_off_days
  add column if not exists travel boolean not null default false;

comment on column public.instance_off_days.travel is
  'The crew travels on this break: its days are paid travel days, in the week they actually fall in, rather than days off. Independent of course_instances.breaks_paid, which says whether a break the crew sits through is paid at all.';
