-- Data repair only, no schema change (plan step 17.11). Safe to run twice: each part checks that the error is still there.

-- Trent gave one free share for every two on 2026-06-04. Yahoo adjusted earlier prices back to 2026-01-01 only, so the
-- 55 older days are stored 1.5 times too high and show a 33% fall that never happened.
update public.prices_daily
   set open = open / 1.5, high = high / 1.5, low = low / 1.5, close = close / 1.5, volume = volume * 1.5
 where ticker = 'TRENT.NS' and d < date '2026-01-01'
   and (select a.close / b.close from public.prices_daily a, public.prices_daily b
         where a.ticker = 'TRENT.NS' and a.d = date '2025-12-31'
           and b.ticker = 'TRENT.NS' and b.d = date '2026-01-01') between 1.4 and 1.6;

-- Rows Yahoo made up by repeating the last price: every NSE symbol on the market holiday of 2026-01-15, and
-- NIFTYBEES on 2025-12-19.
delete from public.prices_daily
 where ticker like '%.NS' and volume = 0 and high = low and d in (date '2025-12-19', date '2026-01-15');
