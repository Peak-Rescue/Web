-- Home address and kit sizes, on the person.
--
-- We order uniforms, gloves, helmets and harnesses for the crew, and we mail
-- things to them. Until now both lived in the "Employee Information" Google
-- Form responses sheet, which only a few people could open and which nobody
-- could correct — a size typed in 2024 stayed wrong forever. The portal owns
-- the record now; the sheet becomes the source of the first fill and nothing
-- after that.
--
-- Every size is free text on purpose. The answers we already hold include
-- "32-30, medium", "W's 8.5 / M's 7", "44.5-45.5" and "US 13", and a harness
-- is a Petzl 0 or 1 rather than a letter. An enum would have thrown away the
-- half of each answer that tells the person ordering what to actually buy.
-- Same for the address: it arrives as a blob, sometimes multi-line, sometimes
-- a PO box in another country, and parsing it into street/city/state/zip would
-- lose more than it would tidy.
--
-- Additive, and safe ahead of the code.

alter table public.profiles
  add column if not exists home_address  text,
  add column if not exists size_pants    text,
  add column if not exists size_shirt    text,
  add column if not exists size_gloves   text,
  add column if not exists size_hat      text,
  add column if not exists size_shoes    text,
  add column if not exists size_harness  text;

comment on column public.profiles.home_address is
  'Where we mail their gear. Free text, theirs to keep current.';
comment on column public.profiles.size_harness is
  'Petzl numeric sizing (0, 1, 2) for most of our harnesses, not S/M/L.';

-- ─── First fill, from the 19 form responses ────────────────────────────────
--
-- Matched on any address we hold for the person: the one they sign in with,
-- their contact address on the profile, or their instructor record's. The
-- three are different jobs and the form asked for none of them in particular,
-- so all three are tried.
--
-- Only ever fills a column that is still null, so re-running this cannot
-- overwrite an answer somebody has since corrected in the portal.

do $backfill$
declare
  r         record;
  target    uuid;
  filled    int := 0;
  unmatched text[] := '{}';
begin
  for r in
    select * from (values
    (E'eric@peak-rescue.com', E'4620 E 24th St Casper Wy 82609', E'32-30, medium', E'M', E'M', E'M/L', E'9.5', E'0', E'Eric Christensen'),
    (E'toph@peak-rescue.com', E'1583 Kelly Dr\nCasper Wy\n82609', E'34x32', E'L', E'M', E'S/M', E'9.5', E'0', E'Toph Steinhoff'),
    (E'ptd.tanderson@gmail.com', E'103 Summit Woods Drive Morgantown, WV 26508', E'29x32 or 30x32', E'M', E'M', E'M/L', E'44.5', E'0', E'Tyler Anderson'),
    (E'tye@peak-rescue.com', E'6441 Meadow Wind Way, Mills, WY 82604', E'38W 36L', E'XXL', E'XXL', E'M/L', E'US 13', E'1', E'Tye Herron'),
    (E'jake@peak-rescue.com', E'1040 Carriage Ln. Casper, WY 82609', E'L', E'XL', E'L', E'S/M', E'12', E'1', E'Jacob Anderson'),
    (E'mondaynext@gmail.com', E'40469 Thunderbird Ridge\nBox 2996\nGaribaldi Highlands BC\nV0N 1T0\nCanada', E'32', E'L', E'M', E'M/L', E'10.5', E'1', E'D''ARCY MCLEISH'),
    (E'brent@peak-rescue.com', E'3230 Rocky Point Rd NW, Bremerton, WA 98312', E'32 x 30', E'M', E'8', E'S/M', E'9', E'1', E'Brent Roth'),
    (E'nadav@peak-rescue.com', E'614 s 11th ave', E'31x32', E'M', E'M', E'S/M', E'10.5', E'1', E'Nadav Oakes'),
    (E'gray.grandy@gmail.com', E'PO box 111, Markleeville, CA 95120', E'30x30', E'M', E'M', E'M/L', E'9', E'0', E'William Gray Grandy'),
    (E'jennifer@peak-rescue.com', E'4395 Westland Place Casper, Wyoming 82604', E'34x34', E'M', E'M', E'M/L', E'10.5 women 41 euro', E'1', E'Jennifer Lynn Henderson'),
    (E'ericapacal@gmail.com', E'137 W 400 N\nKamas, UT 84036', E'8 / Medium', E'M', E'S', E'S/M', E'W''s 8.5 / M''s 7', E'0', E'Erica Pacal'),
    (E'jesse@cloudsplitterguides.com', E'1347 E Kensington Ave, SLC, UT 84105', E'34 waist, 30 inseam', E'L', E'L', E'M/L', E'M 9.5', E'1', E'Jesse Frank Williams IV'),
    (E'dmdebruin@gmail.com', E'3839 Orchard Avenue Ogden, UT 84403', E'33-34 waist, 34 inseam', E'L', E'L', E'M/L', E'44.5-45.5', E'1', E'Derek DeBruin'),
    (E'michaelabbey8654@gmail.com', E'1270 Cleveland Ave, Apt 320 San Diego CA 92103', E'Medium/long or Large', E'L', E'XL', E'M/L', E'11.5', E'1', E'Michael Abbey'),
    (E'greene0230@gmail.com', E'PO BOX 721\nSilverthorne, CO 80497', E'33x32', E'L', E'M', E'M/L', E'11', E'1', E'Connor Greene'),
    (E'lindsay.fixmer@gmail.com', E'363 Ramshorn Peak Lane, Bozeman, MT 59718', E'Women''s Small', E'S', E'S', E'S/M', E'8.5 men or 9.5 women or 41 / 41.5 Euro', E'1', E'Lindsay Fixmer'),
    (E'gregory.cartier@gmail.com', E'4310 Twenty Mile Stream Road\nProctorsville, VT\n05153', E'36x32', E'XL', E'L', E'S/M', E'10.5', E'1', E'Greg Cartier'),
    (E'mark@peak-rescue.com', E'2136 Green Terrace Dr Billings, MT 59102', E'34W 32L', E'L', E'XL', E'S/M', E'12', E'1', E'Mark Rickbeil'),
    (E'mclegler2@gmail.com', E'323 S Bozeman Ave Bozeman Mt 59718', E'30x32', E'M', E'M', E'S/M', E'9.0  42-41.5 EU', E'0', E'Matthew Legler')
    ) as t(email, home_address, size_pants, size_shirt, size_gloves,
           size_hat, size_shoes, size_harness, full_name)
  loop
    select p.id into target
    from public.profiles p
    left join auth.users u on u.id = p.id
    left join public.instructors i on i.profile_id = p.id
    where lower(trim(u.email)) = r.email
       or lower(trim(p.email)) = r.email
       or lower(trim(i.email)) = r.email
    limit 1;

    if target is null then
      unmatched := unmatched || (r.full_name || ' <' || r.email || '>');
      continue;
    end if;

    update public.profiles p
    set home_address = coalesce(p.home_address, r.home_address),
        size_pants   = coalesce(p.size_pants,   r.size_pants),
        size_shirt   = coalesce(p.size_shirt,   r.size_shirt),
        size_gloves  = coalesce(p.size_gloves,  r.size_gloves),
        size_hat     = coalesce(p.size_hat,     r.size_hat),
        size_shoes   = coalesce(p.size_shoes,   r.size_shoes),
        size_harness = coalesce(p.size_harness, r.size_harness)
    where p.id = target;

    filled := filled + 1;
  end loop;

  raise notice 'sizes backfill: % of 19 form responses matched a profile', filled;
  if array_length(unmatched, 1) is not null then
    raise notice 'sizes backfill: no profile for %', array_to_string(unmatched, ', ');
  end if;
end
$backfill$;
