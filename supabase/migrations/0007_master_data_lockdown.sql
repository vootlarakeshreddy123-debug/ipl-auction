-- 0007_master_data_lockdown.sql  (corrective; 0001-0006 are left untouched)
--
-- Audit findings fixed here:
--  1. players_admin_write (0003) let EVERY row in admin_roles insert/update/delete the shared
--     master player table. Every group administrator is in admin_roles, so any group admin could
--     rewrite or delete the master data used by all auctions.
--  2. import_ipl_2025_players() (0006) was SECURITY DEFINER and callable by any admin: the same hole
--     through an RPC (it upserts into players and rewrites ipl_2025_player_roster).
--  3. Storage policy "player photos admin write" (0004) let any admin upload/replace/delete master photos.
--  4. players had no stable external id (IPL2025_001 ...). Photos and the sync script need one.
--  5. team_controllers only enforced "one team per participant / one participant per team" inside
--     claim_team() under a row lock; nothing at table level, and two settings could switch it off.
--  6. join_auction() silently returned the EXISTING participant when the browser already held a
--     session, so a second person on the same browser who typed "Rushi" was shown as "Rakesh".
--     It now reports the stored display name and whether the participant already existed.
--
-- After this migration the master data (players, teams, ipl_2025_player_roster, the player-photos
-- bucket) is writable ONLY by the service_role key, which lives in your local scripts and never in
-- the browser. See scripts/ and MAINTENANCE.md.

-- ============================================================ 1. stable player id
alter table public.players add column if not exists player_code text;
create unique index if not exists players_player_code_unique
  on public.players (player_code) where player_code is not null;

do $$
begin
  if to_regclass('public.ipl_2025_player_roster') is not null then
    -- backfill from the roster written by 0006; never overwrite a code that is already set
    update public.players p
       set player_code = r.player_id
      from (select distinct on (player_uuid) player_uuid, player_id
              from public.ipl_2025_player_roster order by player_uuid, player_id) r
     where r.player_uuid = p.id
       and p.player_code is null
       and not exists (select 1 from public.players q where q.player_code = r.player_id);
  end if;
end $$;

-- ============================================================ 2. master data is read-only to the API
drop policy if exists players_admin_write on public.players;
drop policy if exists players_read on public.players;
create policy players_read on public.players for select to authenticated using (true);

revoke insert, update, delete, truncate, references, trigger on public.players from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.teams   from anon, authenticated;
do $$
begin
  if to_regclass('public.ipl_2025_player_roster') is not null then
    revoke insert, update, delete, truncate, references, trigger on public.ipl_2025_player_roster from anon, authenticated;
  end if;
end $$;

-- the import RPC from 0006 is the same hole through a function; the local script replaces it
drop function if exists public.import_ipl_2025_players(jsonb);

-- ============================================================ 3. storage: public read, service-role-only write
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('player-photos', 'player-photos', true)
    on conflict (id) do nothing;
    -- hard limits enforced by Storage itself, whoever uploads
    update storage.buckets
       set file_size_limit = 5242880,
           allowed_mime_types = array['image/jpeg','image/png','image/webp']
     where id = 'player-photos';
    execute 'drop policy if exists "player photos admin write" on storage.objects';
    execute 'drop policy if exists "player photos public read" on storage.objects';
    execute $p$create policy "player photos public read" on storage.objects
               for select using (bucket_id = 'player-photos')$p$;
    -- deliberately NO insert/update/delete policy: with RLS on, authenticated and anon cannot write.
    -- The service_role key bypasses RLS, which is what scripts/upload-player-photos.ts uses.
  end if;
end $$;

-- ============================================================ 4. team ownership enforced by the table itself
do $$
begin
  if exists (select 1 from public.team_controllers group by participant_id having count(*) > 1) then
    raise exception 'cannot enforce one-team-per-participant: some participants already hold several teams. Release the extras (delete from team_controllers ...) and re-run this migration.';
  end if;
  if exists (select 1 from public.team_controllers group by auction_team_id having count(*) > 1) then
    raise exception 'cannot enforce one-participant-per-team: some teams are already shared. Release the extras and re-run this migration.';
  end if;
end $$;

create unique index if not exists team_controllers_one_team_per_participant
  on public.team_controllers (participant_id);
create unique index if not exists team_controllers_one_owner_per_team
  on public.team_controllers (auction_team_id);

update public.auction_settings set allow_multi_team = false, allow_shared_team = false
 where allow_multi_team or allow_shared_team;
alter table public.auction_settings drop constraint if exists one_team_one_owner;
alter table public.auction_settings
  add constraint one_team_one_owner check (not allow_multi_team and not allow_shared_team);

create or replace function public.claim_team(p_auction uuid, p_auction_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pt participants; st auction_state; v_con text;
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '42501'; end if;
  st := public._lock_state(p_auction);              -- serialises every claim/release in this auction
  select * into pt from participants
   where auction_id = p_auction and user_id = auth.uid() and status = 'approved';
  if not found then raise exception 'not a participant' using errcode = '42501'; end if;
  if st.status <> 'lobby' then raise exception 'teams are locked once the auction starts'; end if;
  if not exists (select 1 from auction_teams where id = p_auction_team and auction_id = p_auction) then
    raise exception 'team not in this auction';
  end if;
  if exists (select 1 from team_controllers where auction_team_id = p_auction_team) then
    raise exception 'team already taken';
  end if;
  if exists (select 1 from team_controllers where participant_id = pt.id) then
    raise exception 'you already control a team';
  end if;
  begin
    insert into team_controllers(auction_team_id, participant_id) values (p_auction_team, pt.id);
  exception when unique_violation then          -- belt and braces: the indexes are the final arbiter
    get stacked diagnostics v_con = constraint_name;
    if v_con = 'team_controllers_one_team_per_participant' then raise exception 'you already control a team'; end if;
    raise exception 'team already taken';
  end;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'team_claimed', jsonb_build_object('auction_team_id', p_auction_team, 'participant_id', pt.id));
end $$;

-- ============================================================ 6. participant identity: report who the caller really is
create or replace function public.join_auction(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv auction_invitations; a auctions; cfg auction_settings; pt participants; n int; v_exists boolean;
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '42501'; end if;
  p_name := trim(coalesce(p_name, ''));
  if p_name = '' or length(p_name) > 40 then raise exception 'invalid display name'; end if;

  select * into inv from auction_invitations where code = upper(trim(coalesce(p_code, '')));
  if not found then raise exception 'invalid invite code'; end if;
  select * into a from auctions where id = inv.auction_id;
  perform public._lock_state(a.id);            -- serialises joins against the participant limit
  select * into inv from auction_invitations where id = inv.id;
  select * into pt from participants where auction_id = a.id and user_id = auth.uid();
  v_exists := found;   -- FOUND is clobbered by later SELECTs

  if v_exists and pt.status = 'approved' and a.status <> 'ended' then   -- returning participants may always get back in
    update participants set last_seen_at = now() where id = pt.id returning * into pt;
    return jsonb_build_object('auction_id', a.id, 'auction_name', a.name, 'participant_id', pt.id,
                              'status', pt.status, 'display_name', pt.display_name, 'returning', true);
  end if;
  if v_exists and pt.status in ('removed','rejected') then raise exception 'access revoked'; end if;

  if not inv.enabled then raise exception 'invitation disabled'; end if;
  if inv.expires_at is not null and inv.expires_at < now() then raise exception 'invitation expired'; end if;
  if a.status = 'ended' then raise exception 'auction has ended'; end if;
  select * into cfg from auction_settings where auction_id = a.id;

  if v_exists then
    update participants set last_seen_at = now() where id = pt.id returning * into pt;   -- pending: just report status
  else
    select count(*) into n from participants where auction_id = a.id and status in ('approved','pending');
    if n >= cfg.max_participants then raise exception 'auction is full'; end if;
    if exists (select 1 from participants where auction_id = a.id and status in ('approved','pending') and lower(display_name) = lower(p_name)) then
      raise exception 'that display name is already taken in this auction'; end if;
    insert into participants(auction_id, user_id, display_name, status)
    values (a.id, auth.uid(), p_name, case when cfg.require_approval then 'pending' else 'approved' end) returning * into pt;
    perform public._bump(a.id);
    perform public._emit(a.id, 'participant_joined', jsonb_build_object('participant_id', pt.id, 'status', pt.status));
  end if;
  return jsonb_build_object('auction_id', a.id, 'auction_name', a.name, 'participant_id', pt.id,
                            'status', pt.status, 'display_name', pt.display_name, 'returning', v_exists);
end $$;

-- ============================================================ privileges
revoke all on function public.claim_team(uuid, uuid), public.join_auction(text, text) from public, anon;
grant execute on function public.claim_team(uuid, uuid), public.join_auction(text, text) to authenticated;
