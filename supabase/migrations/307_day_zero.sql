-- A day before the course starts: people arrive, collect rentals, get fitted.
--
-- A schedule day has no date; it is the Nth date the course runs. So an
-- arrival day had nowhere to go: put first, it took the course's first date
-- and pushed every other day one along. Moving the course's start instead
-- changes what the crew are paid, what the client is quoted and the calendar.
--
-- One flag on the schedule rather than a date on the day, so it copies into
-- templates and follows the course when its dates move.

alter table public.course_schedules
  add column if not exists day_zero boolean not null default false;

comment on column public.course_schedules.day_zero is
  'The first day in the running order is Day 0, the day before the course starts. Numbering and dates for the rest start from the second day.';
