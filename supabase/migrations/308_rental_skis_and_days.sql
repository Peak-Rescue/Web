-- What to book per person, beyond their sizes: whether they need skis at all,
-- and for how many days. Both lived in notes and email, so the table the
-- booking is copied from could not be checked against either.
--
-- Staff set these; a student re-saving their sizes leaves them alone.

alter table public.enrollment_rental_sizes
  add column if not exists skis text not null default 'rent' check (skis in ('rent', 'own')),
  add column if not exists rental_days int check (rental_days between 1 and 60);

comment on column public.enrollment_rental_sizes.skis is
  'rent = rental skis from the shop; own = bringing their own.';
comment on column public.enrollment_rental_sizes.rental_days is
  'How many course days they rent for, counted from the first. Null = the whole course. A count rather than a date so it follows the course if it moves.';
