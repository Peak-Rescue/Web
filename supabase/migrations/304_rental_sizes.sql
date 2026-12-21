-- Ski rental sizes, asked of the people on a course.
--
-- A rental shop books a package per skier and will not take one without a
-- height, a weight, a date of birth, a shoe size and how hard they ski — the
-- last of which sets the binding release. Until now that meant a spreadsheet
-- passed round the group. The portal already knows who is on the course and
-- can let each of them sign in and say it themselves.
--
-- Per enrollment, not per person: whether you rent boots is a fact about this
-- trip (half the January group are buying their own), and a weight is only
-- worth what it was the month you went.
--
-- Off by default. Most courses never go near a rental counter; the switch is
-- on the course, so the card shows up only where it is wanted.
--
-- RLS on, no policies: every read and write goes through server code that
-- checks the enrollment or the staff assignment first, same as waivers.
-- Additive and safe ahead of the code.

alter table public.course_instances
  add column if not exists asks_rental_sizes boolean not null default false;

comment on column public.course_instances.asks_rental_sizes is
  'Students on this course are asked for ski rental sizes on their course page.';

create table if not exists public.enrollment_rental_sizes (
  enrollment_id uuid primary key references public.enrollments(id) on delete cascade,
  date_of_birth date not null,
  height_in     int  not null check (height_in between 36 and 96),
  weight_lb     int  not null check (weight_lb between 50 and 450),
  -- Free text like the profile's own: "US 10.5", "44" and "W 9 / M 7.5" are
  -- all answers a fitter can work with.
  shoe_size     text not null check (length(trim(shoe_size)) > 0),
  -- The shop's three skier types, which is what sets the binding release.
  ski_ability   text not null check (ski_ability in ('cautious', 'moderate', 'aggressive')),
  rents_boots   boolean not null,
  note          text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

drop trigger if exists enrollment_rental_sizes_updated_at on public.enrollment_rental_sizes;
create trigger enrollment_rental_sizes_updated_at
  before update on public.enrollment_rental_sizes
  for each row execute function public.set_updated_at();

alter table public.enrollment_rental_sizes enable row level security;
