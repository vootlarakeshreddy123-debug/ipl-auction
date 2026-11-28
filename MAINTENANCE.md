# Platform owner guide: deployment, owner account, master player data

Everything here is done by **you**, the trusted platform owner, from VS Code. The website has no player import,
player management or photo upload screen, and the database refuses those writes from every browser session.

---------------------------------------------------------------------------------------------------------

## 1. Who can do what (enforced in Supabase, not in the UI)

| Who | How they are identified | Can | Cannot |
|---|---|---|---|
| **Platform owner** (you) | one row `admin_roles.role='owner'`, created only by `owner:set` / SQL editor | grant/revoke group administrators; operate any auction (support oversight); run the sync scripts with the service-role key | – |
| **Group administrator** | row in `admin_roles` created by the owner (`grant_admin`) | create and run auctions **they created** (`auctions.created_by = their user id`); read all master players | write `players`/`teams`/roster, write or delete photos, see or touch another admin's auction, grant roles, become owner |
| **Participant** | anonymous Supabase session + own `participants` row | join with an invite code, pick one team, bid in their own auction | admin RPCs, other auctions, other participants' private data |
| **Anyone signed in** | – | read players (needed by the auction) | any write to master data |

* Master data (`players`, `teams`, `ipl_2025_player_roster`, bucket `player-photos`) has **no insert/update/delete grant or policy for any API role**. Only the service-role key bypasses RLS, and it exists only on your machine.
* Auction data (settings, invite codes, participants, teams, pool, bids, purses, squads, timer, history, undo/redo, results) lives in per-auction tables keyed by `auction_id`. Sold price / winner / bid state are never stored on `players`, so the same player can be sold in group A and unsold in group B.
* A group administrator is limited to their own auctions by `_is_auction_admin(auction)` = *has an admin role* **and** (*is the owner* **or** *created this auction*). Every admin RPC calls it, and RLS on all auction tables uses it, so direct REST calls are checked the same way.
* The owner can operate every auction. That is deliberate (support), but it means you should **not** use your owner account to run your own friends' auction if you want strict separation: sign up a second account, have the owner grant it administrator, and use that.

## 2. How the owner account is established (0008)

Before 0008 the first confirmed sign-up became owner automatically: on a public sign-up form anyone could win that race on a fresh project. Now **signing up never grants any role**. The owner is created only by an explicit act that needs the service-role key (or the SQL editor, which runs as the database owner):

1. Sign up on the site with your own e-mail and click the confirmation link.
2. From VS Code: `npm run owner:set -- you@example.com`
   (or, in the Supabase SQL editor: `select public.assign_platform_owner('you@example.com');`)
3. Reload the site: the Administrators page appears. There you grant administrator access to each group's admin (they sign up and confirm their e-mail first).

`assign_platform_owner` refuses unknown/unconfirmed e-mails and refuses to replace an existing owner unless you pass `--replace` (SQL: second argument `true`); a replaced owner stays an ordinary administrator. The function is revoked from `public, anon, authenticated`, so no signed-in user (including administrators) can call it through the API, and tests prove an ordinary user and a group admin cannot insert into `admin_roles`, call `grant_admin`, or promote themselves.

**Your existing project:** if 0004 was already applied, whoever signed up first is already owner and stays owner. Check, and fix if it is the wrong person:
```sql
select u.email, r.role from admin_roles r join auth.users u on u.id = r.user_id order by r.role;
```
```
npm run owner:set -- correct.person@example.com --replace
```

## 3. Applying the migrations to your EXISTING Supabase project

First see what is already applied (SQL editor):
```sql
select to_regclass('public.admin_roles') as m0001_0003,
       to_regproc('public.grant_admin') as m0004,
       to_regproc('public.server_now') as m0005,
       to_regclass('public.ipl_2025_player_roster') as m0006;
```
Then run, **in this order, each file once**, in the SQL editor (paste the file, Run). Skip files that are already applied:

| Order | File | What it does |
|---|---|---|
| 1–6 | `0001_schema.sql` … `0006_ipl_2025_roster_import.sql` | existing project, unchanged |
| 7 | `0007_master_data_lockdown.sql` | removes admin write on players/photos, drops the import RPC, adds `players.player_code`, one-team/one-owner constraints, join identity fix |
| 8 | `0008_explicit_owner.sql` | removes auto-owner, adds `assign_platform_owner` |

0007 stops with a clear message if a participant already holds two teams or a team is shared; release the extra rows and run it again (it is safe to re-run). Do **not** edit or re-run 0001–0006 on a live project.

## 4. One-time local setup
```
npm install
copy .env.maintenance.example .env.maintenance      (Windows)    |    cp .env.maintenance.example .env.maintenance
```
Edit `.env.maintenance`: `SUPABASE_URL` (https://<ref>.supabase.co) and `SUPABASE_SERVICE_ROLE_KEY` (Dashboard → Project Settings → API → service_role / secret). The file is gitignored, has no `VITE_` prefix so Vite never bundles it, and the scripts print only the last 4 characters of the key. The website's own `.env.local` keeps only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

## 5. Upload the 225 players, safely
```
npm run players:sync                  # DRY RUN: validates the JSON, prints inserts/updates/conflicts, writes nothing
npm run players:sync -- --apply       # performs exactly that plan
```
* File: `ipl-2025-players-verified.json` (or pass another path). Validation: required fields, role set, boolean `is_overseas`, positive integer `base_price_lakh`, unique `playerId`, unique names.
* Matching: `player_code` (= JSON `playerId`) → the 0006 roster table → name. Your existing player UUIDs, auction history and image paths are kept; the first run just stamps `player_code` on existing rows.
* Never deletes, never blanks a stored value, re-keys nothing, reports conflicts instead of guessing, safe to re-run. Rows in the database that are not in the file (for example the 182-player seed) are left alone and counted.
* Expected on your project: `insert 0 · update ≈225 (player_code) · conflicts 0` the first time, `unchanged 225` afterwards.

## 6. Upload the photographs, safely
Name each file exactly after its player id: `IPL2025_001.jpg`, `IPL2025_002.png` … (jpg, jpeg, png, webp; ≤ 5 MB). Put them in a folder (e.g. `player-photos/`) or a `.zip`.
```
npm run players:photos -- ./player-photos            # DRY RUN: matches and validates, uploads nothing
npm run players:photos -- ./player-photos --apply
npm run players:photos -- ./player-photos.zip --apply     # needs "tar" or "unzip" on your machine
```
Run `players:sync --apply` first. Order and counts are never used to match. Skipped and listed in the report: unknown ids, unsupported types, empty/corrupt files, extension that does not match the content, two files for one player, identical content under two players. `image_path` is written only after that file uploaded. The summary prints: total records, files found, matched, uploaded, failed, skipped, players without a photo; a JSON report goes to `scripts/reports/`. Nothing claims 225 photos unless 225 were uploaded. Re-running overwrites the same path; a photo whose extension changed leaves the old object in the bucket (delete it in the dashboard if you care).

## 7. Storage configuration (set by 0007)
Bucket `player-photos`: **public read** (photos are not private data; URLs are used directly by `PlayerPhoto`), 5 MB limit, jpeg/png/webp only, and **no insert/update/delete policy**, so only the service-role key can write. If you would rather have a private bucket, set it private in the dashboard and change `photoUrl()` in `src/components/PlayerPhoto.tsx` to create signed URLs.

## 8. Before you go live
```
npm run typecheck && npm test && npm run build && npm run verify:architecture
```
then the manual checks in `TEST-RESULTS.md` (three browsers join one auction, two people claim one team, group admin A vs B, direct REST write attempt).
