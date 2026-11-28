# Test report (what was and was NOT executed)

Environment of the author's sandbox: no access to the npm registry (DNS `ENOTFOUND registry.npmjs.org`), so `node_modules` could not be installed.

| Check | Result |
|---|---|
| `npm install` | **NOT completed**, network blocked. Run it on your machine. |
| `npm run typecheck` | **NOT run** (needs installed packages). A best-effort `tsc` over `src` without React/Vite type packages reported only missing-type noise (React `key`/props, `import.meta.env`, `node:test`), none from the edited logic. This is not a pass. |
| `npm test` (`tsx --test src/tests/logic.test.ts`) | **Executed: 4/4 pass** (tsx was globally available; the file has no external imports). |
| `npm run build` | **NOT run** (needs vite, react, tailwind). |
| `npm run verify:architecture` (offline static checks) | **Executed: 18/18 pass.** |
| SQL suites on a scratch PostgreSQL 16 with a stubbed Supabase auth/roles layer, migrations 0001-0008 applied fresh each time: | |
| &nbsp;&nbsp;`engine_test.sql` | **Executed: 53 PASS, 0 errors** |
| &nbsp;&nbsp;`hardening_test.sql` | **Executed: 99 PASS, 0 errors** |
| &nbsp;&nbsp;`lockdown_test.sql` (0007 + 0008) | **Executed: 54 PASS, 0 errors** |
| &nbsp;&nbsp;`concurrency_test.sh` (8 simultaneous bids) | **Executed**: 1 stored, 7 rejected |
| &nbsp;&nbsp;`race_test.sh` (2 simultaneous owner assignments; 6 simultaneous claims of one team; simultaneous settlement) | **Executed**: 1 owner, 1 controller, 1 settlement |
| Sync / photo scripts | **Executed against an in-memory fake of the Supabase client** (not your project): your 225-record JSON validates, re-run is a no-op, corrupt/duplicate/conflicting/unknown files are skipped, a failed upload does not write the DB path, ZIP extraction works. |

## NOT tested: needs your real Supabase project (manual)
* Row Level Security and Storage policies as evaluated by real Supabase (the SQL suites use a stub of `auth.uid()`/roles; the storage policy statements are guarded and are **not** exercised by them).
* Realtime updates, the join flow with three real browsers, the "Continue as X / Join as Y" prompt on a shared browser.
* The service-role scripts against your project (upload of the 225 records and photos).
* Responsive layouts and the new mobile bid bar in real browsers (no browser run was possible without dependencies).
* Password reset / e-mail confirmation e-mails.

## Suggested manual acceptance run (about 20 minutes)
1. Apply 0007 and 0008, run `owner:set`, sign in: Administrators page visible.
2. Create administrators A and B. A creates an auction; as B open that auction's URL: must be refused/empty.
3. As A (browser console) try `supabase.from('players').update({base_price_lakh:1})` and `supabase.storage.from('player-photos').upload('x.jpg', new Blob())`: both must fail.
4. Three devices join A's auction with different names; each keeps their name after refresh. Two claim the same team at once: one wins.
5. Create B's auction with the same player; sell him in A; he stays upcoming in B.
