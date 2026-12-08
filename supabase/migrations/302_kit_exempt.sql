-- Somebody we have stopped asking for sizes.
--
-- The ask is meant to retire itself: everyone fills theirs in, the count hits
-- zero and the button leaves the page. Holdouts are what stop that — one
-- person who never answers keeps a button on screen forever, and the honest
-- resolution is usually "then they don't get the swag" rather than a tenth
-- reminder.
--
-- This is that decision, written down. Exempt people drop out of the count,
-- out of the send, and off the list, which lets the button disappear.
--
-- Not the same as having nothing missing: their blanks stay blank, and they
-- can still fill them in on their own profile whenever they like.

alter table public.profiles
  add column if not exists kit_exempt boolean not null default false;

comment on column public.profiles.kit_exempt is
  'We have stopped asking this person for sizes. Keeps them out of the gap count and the reminder.';
