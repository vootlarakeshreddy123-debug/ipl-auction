-- 0005_client_support.sql
-- server_now(): lets browsers measure their clock skew so countdowns match the server deadline.
-- (Display only. The database alone decides whether a timer has expired.)
create or replace function public.server_now() returns timestamptz
language sql stable as $$ select clock_timestamp() $$;
grant execute on function public.server_now() to anon, authenticated;

-- One row per player name: makes seeding and CSV/JSON import idempotent and gives the UI a hard duplicate guard.
create unique index if not exists players_name_unique on public.players (lower(full_name));
