-- A link that says who has sent their rental sizes in, and nothing else.
--
-- The person chasing a group is often the client's own organizer, who is not
-- staff and must not see anybody's weight or date of birth. The course's
-- view-only links show the students' page and may be with several people, so
-- the names do not belong there either.
--
-- One per course, no history: null means there is no link, and clearing it is
-- how the old one is revoked.

alter table public.course_instances
  add column if not exists rental_status_token uuid;

create unique index if not exists course_instances_rental_status_token_idx
  on public.course_instances (rental_status_token)
  where rental_status_token is not null;

comment on column public.course_instances.rental_status_token is
  'Secret for the names-only rental sizes status page (/rental-status/<token>). Null = no link. Clearing it revokes every copy.';
