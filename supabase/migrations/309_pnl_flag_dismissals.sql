-- A flag on the profit and loss page that somebody looked at and said no to.
--
-- The flags are worked out from the actuals each time the page loads, so only
-- the "no" needs keeping. The key names the fact as well as the question
-- ("gear:<order>:44330"), so a dismissal stops counting once the fact changes:
-- agreeing to one figure is not agreeing to the next.
create table if not exists public.pnl_flag_dismissals (
  instance_id  uuid not null references public.course_instances(id) on delete cascade,
  flag_key     text not null check (length(flag_key) between 1 and 300),
  dismissed_by uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (instance_id, flag_key)
);

-- Read and written with the service role behind the page's own two-person
-- gate. No policies: nobody reaches it from a browser.
alter table public.pnl_flag_dismissals enable row level security;
