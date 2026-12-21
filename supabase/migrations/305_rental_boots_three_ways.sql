-- Boots are three answers, not two: renting from the shop, buying from the
-- shop (fitted on pickup day, so the shop needs to know who to book a fitting
-- for), or bringing a pair you already own.
--
-- rents_boots shipped in 304 and was replaced before any code read or wrote
-- it, so the table is empty and the swap is a straight one.

alter table public.enrollment_rental_sizes
  add column if not exists boots text not null check (boots in ('rent', 'buy', 'own'));

alter table public.enrollment_rental_sizes
  drop column if exists rents_boots;

comment on column public.enrollment_rental_sizes.boots is
  'rent = rental boots from the shop; buy = buying boots at the shop (needs a fitting); own = bringing their own.';
