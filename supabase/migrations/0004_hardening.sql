-- 0004_hardening.sql  (corrective; 0001-0003 are left untouched)
--
-- Fixes found while auditing 0001-0003:
--  1. Owner bootstrap raced (two simultaneous signups could both become owner) and fired on an
--     UNCONFIRMED signup. Now: advisory lock + unique owner index + only after email confirmation.
--  2. admin_adjust_bid skipped purse/squad/overseas/role checks and left no bid/audit record.
--  3. auction_settings could be UPDATEd directly by an admin, bypassing every validation.
--  4. Settings were not validated at all.
--  5. add/remove player and timer changes were not audited and did not bump the state version.
--  6. Expiry depended on a browser being open. Added settle_expired_auctions() + pg_cron.
--  7. admin_roles was directly writable by the owner (could mint a second owner); now RPC-only.
--  8. Replay of someone else's client_bid_id returned success; duplicates are now scoped to the bidder.
--  9. Pending participants had no way to read their own status.
-- 10. Storage bucket for player photos (admin write, public read).

-- ============================================================ 1. owner bootstrap
create unique index if not exists one_owner on public.admin_roles ((true)) where role = 'owner';

create or replace function public._maybe_make_owner(p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('ipl_owner_bootstrap'));
  if not exists (select 1 from admin_roles where role = 'owner') then
    insert into admin_roles(user_id, role) values (p_uid, 'owner')
    on conflict (user_id) do update set role = 'owner';
  end if;
end $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_anonymous, false) then return new; end if;
  insert into public.profiles(id, full_name, email)
  values (new.id, new.raw_user_meta_data->>'full_name', new.email)
  on conflict (id) do nothing;
  -- ownership is only ever granted to a CONFIRMED address
  if new.email_confirmed_at is not null then perform public._maybe_make_owner(new.id); end if;
  return new;
end $$;

create or replace function public.handle_user_confirmed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_anonymous, false) then return new; end if;
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    insert into public.profiles(id, full_name, email)
    values (new.id, new.raw_user_meta_data->>'full_name', new.email)
    on conflict (id) do nothing;
    perform public._maybe_make_owner(new.id);
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed after update of email_confirmed_at on auth.users
for each row execute function public.handle_user_confirmed();

revoke all on function public._maybe_make_owner(uuid), public.handle_new_user(), public.handle_user_confirmed()
  from public, anon, authenticated;

-- ============================================================ 7. admin management (RPC only)
drop policy if exists admin_roles_owner_write on public.admin_roles;
revoke insert, update, delete, truncate on public.admin_roles from anon, authenticated;
create policy profiles_owner_read on public.profiles for select to authenticated using (public._is_owner());

create or replace function public.grant_admin(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._is_owner() then raise exception 'only the owner can grant admin access' using errcode = '42501'; end if;
  if not exists (select 1 from profiles where id = p_user) then raise exception 'unknown user'; end if;
  insert into admin_roles(user_id, role, granted_by) values (p_user, 'admin', auth.uid()) on conflict (user_id) do nothing;
end $$;

create or replace function public.revoke_admin(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._is_owner() then raise exception 'only the owner can revoke admin access' using errcode = '42501'; end if;
  if exists (select 1 from admin_roles where user_id = p_user and role = 'owner') then
    raise exception 'the owner cannot be revoked';
  end if;
  delete from admin_roles where user_id = p_user;
end $$;

-- ============================================================ 3/4. settings: validation, RPC-only writes
drop policy if exists settings_admin_update on public.auction_settings;
revoke insert, update, delete, truncate on public.auction_settings from anon, authenticated;

create or replace function public._validate_settings(p_auction uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s auction_settings; prev_from bigint := -1; r record; f bigint; i bigint; n int := 0;
begin
  select * into s from auction_settings where auction_id = p_auction;
  if s.purse_lakh < 100 or s.purse_lakh > 1000000 then raise exception 'purse must be between 1 and 10000 crore'; end if;
  if s.min_squad < 1 then raise exception 'minimum squad must be at least 1'; end if;
  if s.max_squad < s.min_squad then raise exception 'min squad exceeds max squad'; end if;
  if s.max_squad > 100 then raise exception 'maximum squad cannot exceed 100'; end if;
  if s.max_overseas < 0 or s.max_overseas > s.max_squad then raise exception 'overseas limit must be between 0 and max squad'; end if;
  if s.max_overseas_xi < 0 or s.max_overseas_xi > 11 or s.max_overseas_xi > s.max_overseas then
    raise exception 'playing-XI overseas limit must be between 0 and min(11, overseas limit)'; end if;
  if s.max_wicketkeepers is not null and (s.max_wicketkeepers < 1 or s.max_wicketkeepers > s.max_squad) then raise exception 'invalid wicketkeeper limit'; end if;
  if s.max_batters       is not null and (s.max_batters       < 1 or s.max_batters       > s.max_squad) then raise exception 'invalid batter limit'; end if;
  if s.max_bowlers       is not null and (s.max_bowlers       < 1 or s.max_bowlers       > s.max_squad) then raise exception 'invalid bowler limit'; end if;
  if s.max_all_rounders  is not null and (s.max_all_rounders  < 1 or s.max_all_rounders  > s.max_squad) then raise exception 'invalid all-rounder limit'; end if;
  if s.max_participants < 1 or s.max_participants > 50 then raise exception 'participants must be between 1 and 50'; end if;
  if s.max_participants < (select count(*) from participants where auction_id = p_auction and status in ('approved','pending')) then
    raise exception 'participant limit is below the number already joined'; end if;
  if s.timer_seconds not between 3 and 600 or s.timer_reset_seconds not between 3 and 600 then raise exception 'timers must be 3-600 seconds'; end if;
  if not s.auto_increment and (s.manual_increment_lakh is null or s.manual_increment_lakh <= 0) then
    raise exception 'manual increment mode needs a positive increment'; end if;
  if s.manual_increment_lakh is not null and s.manual_increment_lakh <= 0 then raise exception 'increment must be positive'; end if;

  if jsonb_typeof(s.bid_increments) <> 'array' or jsonb_array_length(s.bid_increments) = 0 then
    raise exception 'bid_increments must be a non-empty array'; end if;
  begin
    for r in select value from jsonb_array_elements(s.bid_increments) loop
      f := (r.value->>'from')::bigint; i := (r.value->>'inc')::bigint; n := n + 1;
      if f is null or i is null or i <= 0 or f < 0 then raise exception 'x'; end if;
      if n = 1 and f <> 0 then raise exception 'x'; end if;
      if f <= prev_from then raise exception 'x'; end if;
      prev_from := f;
    end loop;
  exception when others then
    raise exception 'bid_increments must start at 0, be strictly ascending, and every increment must be positive';
  end;
end $$;

create or replace function public._apply_settings(p_auction uuid, p_s jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare bad text;
begin
  select string_agg(k, ', ') into bad from jsonb_object_keys(p_s) k
   where k <> all (array['purse_lakh','min_squad','max_squad','max_overseas','max_overseas_xi','max_wicketkeepers',
     'max_batters','max_bowlers','max_all_rounders','max_participants','allow_multi_team','allow_shared_team',
     'require_approval','timer_seconds','timer_reset_seconds','auto_increment','manual_increment_lakh','bid_increments']);
  if bad is not null then raise exception 'unknown setting(s): %', bad; end if;

  update auction_settings s set
    purse_lakh        = case when p_s ? 'purse_lakh'        then (p_s->>'purse_lakh')::bigint        else s.purse_lakh end,
    min_squad         = case when p_s ? 'min_squad'         then (p_s->>'min_squad')::int            else s.min_squad end,
    max_squad         = case when p_s ? 'max_squad'         then (p_s->>'max_squad')::int            else s.max_squad end,
    max_overseas      = case when p_s ? 'max_overseas'      then (p_s->>'max_overseas')::int         else s.max_overseas end,
    max_overseas_xi   = case when p_s ? 'max_overseas_xi'   then (p_s->>'max_overseas_xi')::int      else s.max_overseas_xi end,
    max_wicketkeepers = case when p_s ? 'max_wicketkeepers' then (p_s->>'max_wicketkeepers')::int    else s.max_wicketkeepers end,
    max_batters       = case when p_s ? 'max_batters'       then (p_s->>'max_batters')::int          else s.max_batters end,
    max_bowlers       = case when p_s ? 'max_bowlers'       then (p_s->>'max_bowlers')::int          else s.max_bowlers end,
    max_all_rounders  = case when p_s ? 'max_all_rounders'  then (p_s->>'max_all_rounders')::int     else s.max_all_rounders end,
    max_participants  = case when p_s ? 'max_participants'  then (p_s->>'max_participants')::int     else s.max_participants end,
    allow_multi_team  = case when p_s ? 'allow_multi_team'  then (p_s->>'allow_multi_team')::boolean else s.allow_multi_team end,
    allow_shared_team = case when p_s ? 'allow_shared_team' then (p_s->>'allow_shared_team')::boolean else s.allow_shared_team end,
    require_approval  = case when p_s ? 'require_approval'  then (p_s->>'require_approval')::boolean else s.require_approval end,
    timer_seconds     = case when p_s ? 'timer_seconds'     then (p_s->>'timer_seconds')::int        else s.timer_seconds end,
    timer_reset_seconds = case when p_s ? 'timer_reset_seconds' then (p_s->>'timer_reset_seconds')::int else s.timer_reset_seconds end,
    auto_increment    = case when p_s ? 'auto_increment'    then (p_s->>'auto_increment')::boolean   else s.auto_increment end,
    manual_increment_lakh = case when p_s ? 'manual_increment_lakh' then (p_s->>'manual_increment_lakh')::bigint else s.manual_increment_lakh end,
    bid_increments    = case when p_s ? 'bid_increments'    then p_s->'bid_increments'               else s.bid_increments end
  where s.auction_id = p_auction;
  perform public._validate_settings(p_auction);
end $$;

-- create_auction: same signature as 0002, now validated, active players only, teams must exist
create or replace function public.create_auction(
  p_name text, p_description text, p_settings jsonb, p_team_ids uuid[], p_player_ids uuid[]
) returns uuid
language plpgsql security definer set search_path = public as $$
declare a_id uuid; cfg auction_settings; n_teams int; n_players int;
begin
  if auth.uid() is null or not exists (select 1 from admin_roles where user_id = auth.uid()) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' or length(p_name) > 120 then raise exception 'auction name is required (max 120 characters)'; end if;
  select count(*) into n_teams from teams where id = any(p_team_ids);
  if n_teams < 2 or n_teams <> (select count(distinct t) from unnest(p_team_ids) t) then
    raise exception 'select at least 2 distinct, valid teams'; end if;
  select count(*) into n_players from players where id = any(p_player_ids) and is_active;
  if n_players < 1 then raise exception 'select at least 1 active player'; end if;

  insert into auctions(name, description, created_by) values (trim(p_name), p_description, auth.uid()) returning id into a_id;
  insert into auction_settings(auction_id) values (a_id);
  perform public._apply_settings(a_id, coalesce(p_settings, '{}'::jsonb));
  select * into cfg from auction_settings where auction_id = a_id;

  insert into auction_teams(auction_id, team_id, budget_lakh) select a_id, t, cfg.purse_lakh from unnest(p_team_ids) t;
  insert into auction_players(auction_id, player_id, seq, base_price_lakh)
  select a_id, p.id, row_number() over (order by o.ord), p.base_price_lakh
  from unnest(p_player_ids) with ordinality as o(pid, ord)
  join players p on p.id = o.pid and p.is_active;

  insert into auction_state(auction_id) values (a_id);
  insert into auction_invitations(auction_id, code) values (a_id, public._gen_code());
  perform public._emit(a_id, 'auction_created', jsonb_build_object('teams', n_teams, 'players', n_players));
  return a_id;
end $$;

create or replace function public.update_auction_settings(p_auction uuid, p_settings jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state; before jsonb; after jsonb; k text; live_ok text[] :=
  array['timer_seconds','timer_reset_seconds','auto_increment','manual_increment_lakh','bid_increments','require_approval'];
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status = 'ended' then raise exception 'settings are locked: the auction has ended'; end if;
  if st.status <> 'lobby' then
    for k in select jsonb_object_keys(p_settings) loop
      if k <> all (live_ok) then raise exception 'setting "%" cannot be changed once the auction has started', k; end if;
    end loop;
  end if;
  select to_jsonb(s) into before from auction_settings s where auction_id = p_auction;
  perform public._apply_settings(p_auction, p_settings);
  if p_settings ? 'purse_lakh' then   -- lobby only (enforced above): nothing has been spent yet
    update auction_teams set budget_lakh = (select purse_lakh from auction_settings where auction_id = p_auction)
     where auction_id = p_auction;
  end if;
  select to_jsonb(s) into after from auction_settings s where auction_id = p_auction;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'settings_updated', jsonb_build_object('before', before, 'after', after));
end $$;

-- ============================================================ shared eligibility rules (bid + admin adjust)
create or replace function public._check_team_can_take(p_auction uuid, p_team uuid, p_ap uuid, p_amount bigint) returns void
language plpgsql security definer set search_path = public as $$
declare cfg auction_settings; t auction_teams; pl players; v_cnt int; v_cap int;
begin
  select * into t from auction_teams where id = p_team and auction_id = p_auction for update;
  if not found then raise exception 'team not in this auction'; end if;
  if p_amount > t.budget_lakh - t.spent_lakh then raise exception 'insufficient purse'; end if;
  select * into cfg from auction_settings where auction_id = p_auction;
  select p.* into pl from auction_players a join players p on p.id = a.player_id where a.id = p_ap and a.auction_id = p_auction;

  select count(*) into v_cnt from team_squads where auction_team_id = p_team;
  if v_cnt >= cfg.max_squad then raise exception 'squad is full'; end if;

  if pl.is_overseas then
    select count(*) into v_cnt from team_squads q
      join auction_players a on a.id = q.auction_player_id join players p on p.id = a.player_id
     where q.auction_team_id = p_team and p.is_overseas;
    if v_cnt >= cfg.max_overseas then raise exception 'overseas limit reached'; end if;
  end if;

  v_cap := case pl.role when 'Wicketkeeper-Batter' then cfg.max_wicketkeepers when 'Batter' then cfg.max_batters
                        when 'Bowler' then cfg.max_bowlers when 'All-Rounder' then cfg.max_all_rounders end;
  if v_cap is not null then
    select count(*) into v_cnt from team_squads q
      join auction_players a on a.id = q.auction_player_id join players p on p.id = a.player_id
     where q.auction_team_id = p_team and p.role = pl.role;
    if v_cnt >= v_cap then raise exception 'role limit reached for %', pl.role; end if;
  end if;
end $$;

create or replace function public.place_bid(p_auction uuid, p_auction_team uuid, p_amount_lakh bigint, p_client_bid_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare st auction_state; ap auction_players; v_min bigint; cfg auction_settings; prev jsonb; nw jsonb; b_id uuid;
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '42501'; end if;
  st := public._lock_state(p_auction);

  -- idempotent retry, scoped to the same user so a client_bid_id cannot be probed across users
  if exists (select 1 from bids where auction_id = p_auction and client_bid_id = p_client_bid_id and placed_by = auth.uid()) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  if not exists (select 1 from team_controllers tc join participants p on p.id = tc.participant_id
                 where tc.auction_team_id = p_auction_team and p.auction_id = p_auction
                   and p.user_id = auth.uid() and p.status = 'approved') then
    raise exception 'you do not control this team' using errcode = '42501';
  end if;
  if st.status = 'ended' then raise exception 'the auction has ended'; end if;
  if st.status = 'paused' then raise exception 'auction is paused'; end if;
  if st.status <> 'running' then raise exception 'auction is not running'; end if;
  if st.timer_ends_at is null or st.timer_ends_at <= now() then raise exception 'bidding timer has expired'; end if;

  select * into ap from auction_players where id = st.current_auction_player_id for update;
  if not found or ap.status <> 'live' then raise exception 'player is not open for bidding'; end if;
  if st.current_bidder_team_id = p_auction_team then raise exception 'you already hold the highest bid'; end if;

  v_min := public._min_next_bid(p_auction, ap.base_price_lakh, st.current_bid_lakh);
  if p_amount_lakh < v_min then raise exception 'bid below minimum valid bid'; end if;

  perform public._check_team_can_take(p_auction, p_auction_team, ap.id, p_amount_lakh);
  select * into cfg from auction_settings where auction_id = p_auction;

  prev := public._snap(p_auction, array[ap.id]);
  insert into bids(auction_id, auction_player_id, auction_team_id, amount_lakh, placed_by, client_bid_id)
  values (p_auction, ap.id, p_auction_team, p_amount_lakh, auth.uid(), p_client_bid_id) returning id into b_id;
  update auction_state set current_bid_lakh = p_amount_lakh, current_bidder_team_id = p_auction_team,
         timer_ends_at = greatest(timer_ends_at, now() + make_interval(secs => cfg.timer_reset_seconds))
   where auction_id = p_auction;
  perform public._bump(p_auction);
  nw := public._snap(p_auction, array[ap.id]) || jsonb_build_object('bid_id', b_id);
  perform public._log(p_auction, 'bid', prev, nw, null);
  perform public._emit(p_auction, 'bid_placed', jsonb_build_object('team', p_auction_team, 'amount', p_amount_lakh));
  return jsonb_build_object('ok', true, 'amount_lakh', p_amount_lakh);
end $$;

create or replace function public.admin_adjust_bid(p_auction uuid, p_team uuid, p_amount bigint, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state; ap auction_players; prev jsonb; nw jsonb; b_id uuid; voided uuid[];
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status not in ('running','paused') then raise exception 'auction is not active'; end if;
  select * into ap from auction_players where id = st.current_auction_player_id and status = 'live' for update;
  if not found then raise exception 'no live player'; end if;
  if p_amount < ap.base_price_lakh then raise exception 'bid below base price'; end if;
  perform public._check_team_can_take(p_auction, p_team, ap.id, p_amount);

  prev := public._snap(p_auction, array[ap.id]);
  select coalesce(array_agg(id), '{}'::uuid[]) into voided from bids
   where auction_player_id = ap.id and not is_void and amount_lakh > p_amount;
  update bids set is_void = true where id = any(voided);
  insert into bids(auction_id, auction_player_id, auction_team_id, amount_lakh, placed_by, client_bid_id)
  values (p_auction, ap.id, p_team, p_amount, auth.uid(), gen_random_uuid()) returning id into b_id;
  update auction_state set current_bid_lakh = p_amount, current_bidder_team_id = p_team where auction_id = p_auction;
  perform public._bump(p_auction);
  nw := public._snap(p_auction, array[ap.id]) || jsonb_build_object('bid_id', b_id, 'voided_bids', to_jsonb(voided));
  perform public._log(p_auction, 'adjust_bid', prev, nw, p_reason);
  perform public._emit(p_auction, 'bid_adjusted', jsonb_build_object('team', p_team, 'amount', p_amount, 'reason', p_reason));
end $$;

-- ============================================================ 5. audited player add/remove, timer
create or replace function public.admin_remove_player(p_auction uuid, p_auction_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare prev jsonb; nw jsonb;
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  if not exists (select 1 from auction_players where id = p_auction_player and auction_id = p_auction and status in ('upcoming','unsold')) then
    raise exception 'only upcoming/unsold players can be removed';
  end if;
  prev := public._snap(p_auction, array[p_auction_player]);
  update auction_players set status = 'removed' where id = p_auction_player;
  perform public._bump(p_auction);
  nw := public._snap(p_auction, array[p_auction_player]);
  perform public._log(p_auction, 'remove_player', prev, nw, null);
  perform public._emit(p_auction, 'player_removed', jsonb_build_object('auction_player_id', p_auction_player));
end $$;

create or replace function public.admin_add_player(p_auction uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
declare existing auction_players; v_id uuid; prev jsonb; nw jsonb; st auction_state;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status = 'ended' then raise exception 'the auction has ended'; end if;
  if not exists (select 1 from players where id = p_player and is_active) then raise exception 'player not found or inactive'; end if;
  select * into existing from auction_players where auction_id = p_auction and player_id = p_player;
  if found then
    if existing.status <> 'removed' then raise exception 'player is already in this auction'; end if;
    v_id := existing.id;
    prev := public._snap(p_auction, array[v_id]);
    update auction_players set status = 'upcoming', seq = (select max(seq) + 1 from auction_players where auction_id = p_auction) where id = v_id;
  else
    v_id := gen_random_uuid();
    prev := public._snap(p_auction, array[v_id]);   -- row does not exist yet: empty 'aps'
    insert into auction_players(id, auction_id, player_id, seq, base_price_lakh)
    select v_id, p_auction, p.id, coalesce((select max(seq) from auction_players where auction_id = p_auction), 0) + 1, p.base_price_lakh
    from players p where p.id = p_player;
  end if;
  perform public._bump(p_auction);
  nw := public._snap(p_auction, array[v_id]) || jsonb_build_object('added_ap', v_id);
  perform public._log(p_auction, 'add_player', prev, nw, null);
  perform public._emit(p_auction, 'player_added', jsonb_build_object('player_id', p_player));
end $$;

create or replace function public.admin_set_timer(p_auction uuid, p_seconds int, p_reset_seconds int default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  perform public.update_auction_settings(p_auction,
    case when p_reset_seconds is null then jsonb_build_object('timer_seconds', p_seconds)
         else jsonb_build_object('timer_seconds', p_seconds, 'timer_reset_seconds', p_reset_seconds) end);
end $$;

-- release_team now emits an event so lobbies refresh (DELETE events carry no auction id)
create or replace function public.release_team(p_auction uuid, p_auction_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state;
begin
  st := public._lock_state(p_auction);
  if st.status <> 'lobby' and not public._is_auction_admin(p_auction) then
    raise exception 'teams are locked once the auction starts';
  end if;
  delete from team_controllers tc using participants p
   where tc.auction_team_id = p_auction_team and tc.participant_id = p.id and p.auction_id = p_auction
     and (p.user_id = auth.uid() or public._is_auction_admin(p_auction));
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'team_released', jsonb_build_object('auction_team_id', p_auction_team));
end $$;

-- ============================================================ undo / redo (generalised bid voiding, add_player)
create or replace function public.undo_action(p_auction uuid) returns text
language plpgsql security definer set search_path = public as $$
declare h auction_action_history;
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  select * into h from auction_action_history where auction_id = p_auction and status = 'applied' order by id desc limit 1 for update;
  if not found then raise exception 'nothing to undo'; end if;
  perform public._restore(p_auction, h.previous_state);
  if h.action_type = 'add_player' and jsonb_array_length(h.previous_state->'aps') = 0 then
    update auction_players set status = 'removed' where id = (h.new_state->>'added_ap')::uuid and status = 'upcoming';
  end if;
  if h.new_state ? 'bid_id' then update bids set is_void = true where id = (h.new_state->>'bid_id')::uuid; end if;
  if h.new_state ? 'voided_bids' then
    update bids set is_void = false where id in (select (jsonb_array_elements_text(h.new_state->'voided_bids'))::uuid);
  end if;
  update auction_action_history set status = 'undone' where id = h.id;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'undo', jsonb_build_object('action_id', h.id, 'type', h.action_type));
  return h.action_type;
end $$;

create or replace function public.redo_action(p_auction uuid) returns text
language plpgsql security definer set search_path = public as $$
declare h auction_action_history;
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  select * into h from auction_action_history where auction_id = p_auction and status = 'undone' order by id asc limit 1 for update;
  if not found then raise exception 'nothing to redo'; end if;
  perform public._restore(p_auction, h.new_state);
  if h.new_state ? 'bid_id' then update bids set is_void = false where id = (h.new_state->>'bid_id')::uuid; end if;
  if h.new_state ? 'voided_bids' then
    update bids set is_void = true where id in (select (jsonb_array_elements_text(h.new_state->'voided_bids'))::uuid);
  end if;
  update auction_action_history set status = 'applied' where id = h.id;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'redo', jsonb_build_object('action_id', h.id, 'type', h.action_type));
  return h.action_type;
end $$;

-- ============================================================ 8/9. join + own participant row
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
    return jsonb_build_object('auction_id', a.id, 'auction_name', a.name, 'participant_id', pt.id, 'status', pt.status);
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
  return jsonb_build_object('auction_id', a.id, 'auction_name', a.name, 'participant_id', pt.id, 'status', pt.status);
end $$;

create or replace function public.set_participant_status(p_participant uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  select auction_id into a from participants where id = p_participant;
  if a is null then raise exception 'participant not found'; end if;
  perform public._require_admin(a);
  perform public._lock_state(a);
  if p_status not in ('approved','rejected','removed') then raise exception 'invalid status'; end if;
  update participants set status = p_status where id = p_participant;
  if p_status <> 'approved' then delete from team_controllers where participant_id = p_participant; end if;
  perform public._bump(a);
  perform public._emit(a, 'participant_status', jsonb_build_object('participant_id', p_participant, 'status', p_status));
end $$;

create policy participants_self_read on public.participants for select to authenticated using (user_id = auth.uid());

-- ============================================================ 6. server-side expiry (works with zero browsers open)
create or replace function public.settle_expired_auctions() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select s.auction_id from auction_state s
            where s.status = 'running' and s.timer_ends_at is not null and s.timer_ends_at <= now()
              for update skip locked loop
    if exists (select 1 from auction_players ap join auction_state s on s.current_auction_player_id = ap.id
               where s.auction_id = r.auction_id and ap.status = 'live') then
      perform public._finalize(r.auction_id, 'auto', 'timer expired (server)');
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.settle_expired_auctions() from public, anon, authenticated;

do $$
begin
  begin
    create extension if not exists pg_cron;
    perform cron.schedule('settle-expired-auctions', '10 seconds', 'select public.settle_expired_auctions()');
  exception when others then
    raise notice 'pg_cron not scheduled (%). Enable the pg_cron extension in Supabase and run: select cron.schedule(''settle-expired-auctions'',''10 seconds'',''select public.settle_expired_auctions()'');', sqlerrm;
  end;
end $$;

-- ============================================================ privileges for new/redefined RPCs
revoke all on function
  public.grant_admin(uuid), public.revoke_admin(uuid), public.update_auction_settings(uuid,jsonb),
  public._validate_settings(uuid), public._apply_settings(uuid,jsonb), public._check_team_can_take(uuid,uuid,uuid,bigint)
from public, anon;
grant execute on function public.grant_admin(uuid), public.revoke_admin(uuid), public.update_auction_settings(uuid,jsonb) to authenticated;
revoke all on function public._validate_settings(uuid), public._apply_settings(uuid,jsonb), public._check_team_can_take(uuid,uuid,uuid,bigint) from authenticated;

-- ============================================================ 10. storage bucket for player photos
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('player-photos', 'player-photos', true) on conflict (id) do nothing;
    execute 'drop policy if exists "player photos public read" on storage.objects';
    execute 'drop policy if exists "player photos admin write" on storage.objects';
    execute $p$create policy "player photos public read" on storage.objects for select using (bucket_id = 'player-photos')$p$;
    execute $p$create policy "player photos admin write" on storage.objects for all to authenticated
      using (bucket_id = 'player-photos' and exists (select 1 from public.admin_roles r where r.user_id = auth.uid()))
      with check (bucket_id = 'player-photos' and exists (select 1 from public.admin_roles r where r.user_id = auth.uid()))$p$;
  end if;
end $$;
