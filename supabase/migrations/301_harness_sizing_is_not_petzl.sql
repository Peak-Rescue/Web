-- We don't buy Petzl harnesses any more, so the column comment that told the
-- next person to read 0/1/2 as Petzl sizing is now a wrong instruction rather
-- than a helpful one.
--
-- The eleven values backfilled from the form are still Petzl numbers, because
-- that is what people were answering about in 2024. They are kept — they are
-- the only sizes we have — but they want re-asking before the next order.

comment on column public.profiles.size_harness is
  'However their harness is labelled: a letter, a number, or a waist measurement. Values backfilled from the 2024 form are Petzl 0/1 and predate the brand change.';
