# IPL 2025 Mega Auction Platform

🌐https://iplgenz.netlify.app/

React 18 + TypeScript + Vite + Tailwind on the front end; Supabase (Auth, Postgres, Realtime, Storage) as the only backend; Netlify for hosting.
Money is stored as integer **lakh** (1 Cr = 100 L) everywhere.

## Run locally
1. `npm install`
2. Create a Supabase project. In the SQL editor run, in order: `supabase/migrations/0001_schema.sql`, `0002_engine.sql`, `0003_rls.sql`, `0004_hardening.sql`, `0005_client_support.sql`, `0006_ipl_2025_roster_import.sql`, `0007_master_data_lockdown.sql`, `0008_explicit_owner.sql`. Then follow `MAINTENANCE.md` (owner account, players, photos). Test status: `TEST-RESULTS.md`.
3. Optional player data: run `supabase/seed/players.sql` (generated from `players.json` by `node supabase/seed/build-seed-sql.mjs`). 182 verified sold-player records; see `supabase/seed/DATA_NOTES.md`. The master player database is NOT editable from the website: it is maintained by the platform owner with the local scripts described in `MAINTENANCE.md`.
4. Supabase dashboard setup (cannot be done from code):
   - Authentication > Providers: enable Email with **Confirm email ON**, and enable **Anonymous sign-ins** (participants use them).
   - Authentication > URL configuration: Site URL = your deployed URL; add `http://localhost:5173/auth/callback`, `<site>/auth/callback` and `<site>/auth/reset` to Redirect URLs.
   - Database > Extensions: enable `pg_cron`, then run `select cron.schedule('settle-expired-auctions','10 seconds','select public.settle_expired_auctions()');` (server-side expiry with no browser open).
   - Storage: migration 0004 creates the public-read `player-photos` bucket; migration 0007 removes the admin write policies so only the service-role maintenance script can write to it.
   - Realtime: migration 0001 adds the tables to `supabase_realtime`; confirm in Database > Replication.
5. `cp .env.example .env` and fill `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
6. `npm run dev`. The first confirmed admin to register becomes **owner**; further admins are granted from Admin > Administrators.

## Deploy (Netlify)
Build command `npm run build`, publish `dist`. `netlify.toml` and `public/_redirects` provide the SPA fallback. Set the two `VITE_` variables in Netlify.

## Scripts
`npm run typecheck`, `npm test` (frontend logic), `npm run build`.
DB tests (need a scratch Postgres, not real Supabase): `supabase/tests/engine_test.sql`, `hardening_test.sql`, `lockdown_test.sql` (load `supabase_stub.sql` first, one run per fresh database), `concurrency_test.sh`, `race_test.sh`.

## Design notes
- Auction writes happen only through SECURITY DEFINER RPCs that lock the auction row; clients cannot write auction tables directly.
- The timer is server-authoritative (`timer_ends_at`, `paused_remaining_ms`); clients only display it. `settle_if_expired` is a no-op until the stored deadline passes.
- Undo/redo uses before/after snapshots in `auction_action_history`; rows are never deleted.
- Realtime events are gated by the state `version`; the client refetches on reconnect, and polls the version every 12 s as a safety net.
- Official franchise logos are trademarked and not bundled: teams render as a code on the team colour. Player photos are not bundled; the owner uploads them with `npm run players:photos` (initials fallback otherwise).

## Known limits
The Vite production build and everything against a real Supabase project must be verified on your machine (see the final report).
