-- The four the first pass missed because they answered the form from a
-- personal address.
--
-- 299 matched on the three addresses we hold for a person. For these four the
-- form carries a gmail (or their own company's) and the portal carries their
-- peak-rescue.com address, so no address in the answer touches any address on
-- the record. They are matched here by hand, by name, and written as the pairs
-- they are so the join is auditable rather than fuzzy.
--
-- The remaining eight responses — Tyler Anderson, Jacob Anderson, Gray Grandy,
-- Jennifer Henderson, Jesse Williams, Derek DeBruin, Michael Abbey and Lindsay
-- Fixmer — have no profile or instructor record at all, so there is nothing
-- here to fill. Their answers stay in the sheet until somebody creates them.
--
-- Fills nulls only, same as 299: safe to re-run, cannot overwrite a correction.

do $second$
declare
  r      record;
  filled int := 0;
begin
  for r in
    select * from (values
      (E'darcy@peak-rescue.com',  E'40469 Thunderbird Ridge\nBox 2996\nGaribaldi Highlands BC\nV0N 1T0\nCanada', E'32', E'L', E'M', E'M/L', E'10.5', E'1'),
      (E'erica@peak-rescue.com',  E'137 W 400 N\nKamas, UT 84036', E'8 / Medium', E'M', E'S', E'S/M', E'W''s 8.5 / M''s 7', E'0'),
      (E'connor@peak-rescue.com', E'PO BOX 721\nSilverthorne, CO 80497', E'33x32', E'L', E'M', E'M/L', E'11', E'1'),
      (E'greg@peak-rescue.com',   E'4310 Twenty Mile Stream Road\nProctorsville, VT\n05153', E'36x32', E'XL', E'L', E'S/M', E'10.5', E'1')
    ) as t(email, home_address, size_pants, size_shirt, size_gloves,
           size_hat, size_shoes, size_harness)
  loop
    update public.profiles p
    set home_address = coalesce(p.home_address, r.home_address),
        size_pants   = coalesce(p.size_pants,   r.size_pants),
        size_shirt   = coalesce(p.size_shirt,   r.size_shirt),
        size_gloves  = coalesce(p.size_gloves,  r.size_gloves),
        size_hat     = coalesce(p.size_hat,     r.size_hat),
        size_shoes   = coalesce(p.size_shoes,   r.size_shoes),
        size_harness = coalesce(p.size_harness, r.size_harness)
    where lower(trim(p.email)) = r.email;

    if found then filled := filled + 1; end if;
  end loop;

  raise notice 'sizes backfill, second pass: % of 4 filled', filled;
end
$second$;
