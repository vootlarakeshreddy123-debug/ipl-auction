-- Auction engine. Every state change goes through these SECURITY DEFINER functions.
-- Clients never write auction_state, bids, squads, purses or sale records directly.
-- Concurrency model: each mutating function first takes a row lock on auction_state
-- (SELECT ... FOR UPDATE), so all mutations for one auction are serialized.

-- ---------- helpers ----------
create or replace function public._is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admin_roles where user_id = auth.uid() and role = 'owner') $$;

create or replace function public._is_auction_admin(p_auction uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and exists (select 1 from admin_roles where user_id = auth.uid())
     and (public._is_owner()
          or exists (select 1 from auctions a where a.id = p_auction and a.created_by = auth.uid())) $$;

create or replace function public._is_member(p_auction uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public._is_auction_admin(p_auction)
      or exists (select 1 from participants p
                 where p.auction_id = p_auction and p.user_id = auth.uid() and p.status = 'approved') $$;

create or replace function public._require_admin(p_auction uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public._is_auction_admin(p_auction) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end $$;

create or replace function public._lock_state(p_auction uuid) returns auction_state
language plpgsql security definer set search_path = public as $$
declare s auction_state;
begin
  select * into s from auction_state where auction_id = p_auction for update;
  if not found then raise exception 'auction not found'; end if;
  return s;
end $$;

create or replace function public._emit(p_auction uuid, p_kind text, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  insert into auction_events(auction_id, kind, payload, actor) values (p_auction, p_kind, p_payload, auth.uid()) $$;

create or replace function public._bump(p_auction uuid) returns void
language sql security definer set search_path = public as $$
  update auction_state set version = version + 1, updated_at = now() where auction_id = p_auction $$;

create or replace function public._gen_code() returns text
language plpgsql as $$
declare c text;
begin
  loop
    c := upper(substr(regexp_replace(encode(gen_random_bytes(9), 'base64'), '[^A-Za-z0-9]', '', 'g'), 1, 8));
    exit when length(c) = 8 and not exists (select 1 from auction_invitations where code = c);
  end loop;
  return c;
end $$;

-- smallest legal next bid
create or replace function public._min_next_bid(p_auction uuid, p_base bigint, p_current bigint) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare s auction_settings; inc bigint;
begin
  if p_current is null then return p_base; end if;
  select * into s from auction_settings where auction_id = p_auction;
  if not s.auto_increment and s.manual_increment_lakh is not null then
    inc := s.manual_increment_lakh;
  else
    select (e->>'inc')::bigint into inc
    from jsonb_array_elements(s.bid_increments) e
    where (e->>'from')::bigint <= p_current
    order by (e->>'from')::bigint desc limit 1;
  end if;
  return p_current + coalesce(inc, 10);
end $$;

-- ---------- snapshots for undo/redo ----------
create or replace function public._snap(p_auction uuid, p_aps uuid[]) returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'state', (select to_jsonb(s) from auction_state s where s.auction_id = p_auction),
    'aps', coalesce((select jsonb_agg(to_jsonb(a)) from auction_players a
                     where a.auction_id = p_auction and a.id = any(p_aps)), '[]'::jsonb),
    'squads', coalesce((select jsonb_agg(to_jsonb(q)) from team_squads q
                        where q.auction_id = p_auction and q.auction_player_id = any(p_aps)), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'spent_lakh', t.spent_lakh))
                       from auction_teams t where t.auction_id = p_auction), '[]'::jsonb)) $$;

create or replace function public._restore(p_auction uuid, p_snap jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb; st auction_state; cfg auction_settings;
begin
  -- squads of affected players first (drop, then re-add from snapshot)
  delete from team_squads
   where auction_id = p_auction
     and auction_player_id in (select (a->>'id')::uuid from jsonb_array_elements(p_snap->'aps') a);

  for x in select * from jsonb_array_elements(p_snap->'aps') loop
    update auction_players
       set status = x->>'status',
           sold_to = nullif(x->>'sold_to', '')::uuid,
           sold_price_lakh = nullif(x->>'sold_price_lakh', '')::bigint
     where id = (x->>'id')::uuid and auction_id = p_auction;
  end loop;

  for x in select * from jsonb_array_elements(p_snap->'squads') loop
    insert into team_squads(auction_id, auction_team_id, auction_player_id, price_lakh, acquired_at)
    values (p_auction, (x->>'auction_team_id')::uuid, (x->>'auction_player_id')::uuid,
            (x->>'price_lakh')::bigint, (x->>'acquired_at')::timestamptz);
  end loop;

  for x in select * from jsonb_array_elements(p_snap->'teams') loop
    update auction_teams set spent_lakh = (x->>'spent_lakh')::bigint
     where id = (x->>'id')::uuid and auction_id = p_auction;
  end loop;

  -- restore bid/current player but keep the CURRENT run status; give a fresh timer
  select * into st from auction_state where auction_id = p_auction;
  select * into cfg from auction_settings where auction_id = p_auction;
  x := p_snap->'state';
  update auction_state set
    current_auction_player_id = nullif(x->>'current_auction_player_id', '')::uuid,
    current_bid_lakh = nullif(x->>'current_bid_lakh', '')::bigint,
    current_bidder_team_id = nullif(x->>'current_bidder_team_id', '')::uuid,
    timer_ends_at = null, paused_remaining_ms = null
  where auction_id = p_auction;

  -- a live player gets a fresh timer according to the current run status
  if exists (select 1 from auction_players ap
             join auction_state s on s.current_auction_player_id = ap.id
             where s.auction_id = p_auction and ap.status = 'live') then
    if st.status = 'running' then
      update auction_state set timer_ends_at = now() + make_interval(secs => cfg.timer_reset_seconds)
       where auction_id = p_auction;
    elsif st.status = 'paused' then
      update auction_state set paused_remaining_ms = cfg.timer_reset_seconds * 1000
       where auction_id = p_auction;
    end if;
  end if;
end $$;

create or replace function public._log(p_auction uuid, p_type text, p_prev jsonb, p_new jsonb, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare id bigint;
begin
  -- a new action invalidates the redo stack (kept for audit, never deleted)
  update auction_action_history set status = 'superseded'
   where auction_id = p_auction and status = 'undone';
  insert into auction_action_history(auction_id, user_id, action_type, previous_state, new_state, reason)
  values (p_auction, auth.uid(), p_type, p_prev, p_new, p_reason) returning auction_action_history.id into id;
  return id;
end $$;

-- ---------- auction creation & invitations ----------
create or replace function public.create_auction(
  p_name text, p_description text, p_settings jsonb, p_team_ids uuid[], p_player_ids uuid[]
) returns uuid
language plpgsql security definer set search_path = public as $$
declare a_id uuid; cfg auction_settings;
begin
  if auth.uid() is null or not exists (select 1 from admin_roles where user_id = auth.uid()) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'name required'; end if;
  if coalesce(array_length(p_team_ids, 1), 0) < 2 then raise exception 'select at least 2 teams'; end if;
  if coalesce(array_length(p_player_ids, 1), 0) < 1 then raise exception 'select at least 1 player'; end if;

  insert into auctions(name, description, created_by) values (trim(p_name), p_description, auth.uid())
  returning id into a_id;
  insert into auction_settings(auction_id) values (a_id);

  update auction_settings s set
    purse_lakh        = coalesce((p_settings->>'purse_lakh')::bigint, s.purse_lakh),
    min_squad         = coalesce((p_settings->>'min_squad')::int, s.min_squad),
    max_squad         = coalesce((p_settings->>'max_squad')::int, s.max_squad),
    max_overseas      = coalesce((p_settings->>'max_overseas')::int, s.max_overseas),
    max_overseas_xi   = coalesce((p_settings->>'max_overseas_xi')::int, s.max_overseas_xi),
    max_wicketkeepers = coalesce((p_settings->>'max_wicketkeepers')::int, s.max_wicketkeepers),
    max_batters       = coalesce((p_settings->>'max_batters')::int, s.max_batters),
    max_bowlers       = coalesce((p_settings->>'max_bowlers')::int, s.max_bowlers),
    max_all_rounders  = coalesce((p_settings->>'max_all_rounders')::int, s.max_all_rounders),
    max_participants  = coalesce((p_settings->>'max_participants')::int, s.max_participants),
    allow_multi_team  = coalesce((p_settings->>'allow_multi_team')::boolean, s.allow_multi_team),
    allow_shared_team = coalesce((p_settings->>'allow_shared_team')::boolean, s.allow_shared_team),
    require_approval  = coalesce((p_settings->>'require_approval')::boolean, s.require_approval),
    timer_seconds     = coalesce((p_settings->>'timer_seconds')::int, s.timer_seconds),
    timer_reset_seconds = coalesce((p_settings->>'timer_reset_seconds')::int, s.timer_reset_seconds),
    auto_increment    = coalesce((p_settings->>'auto_increment')::boolean, s.auto_increment),
    manual_increment_lakh = coalesce((p_settings->>'manual_increment_lakh')::bigint, s.manual_increment_lakh),
    bid_increments    = coalesce(p_settings->'bid_increments', s.bid_increments)
  where s.auction_id = a_id returning * into cfg;

  if cfg.min_squad > cfg.max_squad then raise exception 'min squad exceeds max squad'; end if;

  insert into auction_teams(auction_id, team_id, budget_lakh)
  select a_id, t, cfg.purse_lakh from unnest(p_team_ids) t;

  insert into auction_players(auction_id, player_id, seq, base_price_lakh)
  select a_id, p.id, o.ord, p.base_price_lakh
  from unnest(p_player_ids) with ordinality as o(pid, ord)
  join players p on p.id = o.pid;

  insert into auction_state(auction_id) values (a_id);
  insert into auction_invitations(auction_id, code) values (a_id, public._gen_code());
  perform public._emit(a_id, 'auction_created', '{}');
  return a_id;
end $$;

create or replace function public.regenerate_invite(p_auction uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c text := public._gen_code();
begin
  perform public._require_admin(p_auction);
  update auction_invitations set code = c, enabled = true where auction_id = p_auction;
  return c;
end $$;

create or replace function public.set_invite(p_auction uuid, p_enabled boolean, p_expires_at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin(p_auction);
  update auction_invitations set enabled = p_enabled, expires_at = p_expires_at where auction_id = p_auction;
end $$;

-- ---------- participants ----------
-- Participants sign in anonymously (supabase.auth.signInAnonymously) so they get a real,
-- persistent auth.uid(); this function is the only way into an auction.
create or replace function public.join_auction(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv auction_invitations; a auctions; cfg auction_settings; pt participants; n int;
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '42501'; end if;
  if coalesce(trim(p_name), '') = '' or length(p_name) > 40 then raise exception 'invalid display name'; end if;

  select * into inv from auction_invitations where code = upper(trim(p_code));
  if not found then raise exception 'invalid invite code'; end if;
  if not inv.enabled then raise exception 'invitation disabled'; end if;
  if inv.expires_at is not null and inv.expires_at < now() then raise exception 'invitation expired'; end if;

  select * into a from auctions where id = inv.auction_id;
  if a.status = 'ended' then raise exception 'auction has ended'; end if;
  select * into cfg from auction_settings where auction_id = a.id;

  select * into pt from participants where auction_id = a.id and user_id = auth.uid();
  if found then
    if pt.status = 'removed' or pt.status = 'rejected' then raise exception 'access revoked'; end if;
    update participants set last_seen_at = now() where id = pt.id returning * into pt;
  else
    select count(*) into n from participants where auction_id = a.id and status in ('approved','pending');
    if n >= cfg.max_participants then raise exception 'auction is full'; end if;
    insert into participants(auction_id, user_id, display_name, status)
    values (a.id, auth.uid(), trim(p_name), case when cfg.require_approval then 'pending' else 'approved' end)
    returning * into pt;
    perform public._emit(a.id, 'participant_joined', jsonb_build_object('participant_id', pt.id));
  end if;
  return jsonb_build_object('auction_id', a.id, 'participant_id', pt.id, 'status', pt.status);
end $$;

create or replace function public.claim_team(p_auction uuid, p_auction_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pt participants; cfg auction_settings; st auction_state;
begin
  st := public._lock_state(p_auction);
  select * into pt from participants
   where auction_id = p_auction and user_id = auth.uid() and status = 'approved';
  if not found then raise exception 'not a participant' using errcode = '42501'; end if;
  if st.status <> 'lobby' then raise exception 'teams are locked once the auction starts'; end if;
  if not exists (select 1 from auction_teams where id = p_auction_team and auction_id = p_auction) then
    raise exception 'team not in this auction';
  end if;
  select * into cfg from auction_settings where auction_id = p_auction;

  if not cfg.allow_shared_team and exists (select 1 from team_controllers where auction_team_id = p_auction_team) then
    raise exception 'team already taken';
  end if;
  if not cfg.allow_multi_team and exists (
       select 1 from team_controllers tc join auction_teams t on t.id = tc.auction_team_id
       where tc.participant_id = pt.id and t.auction_id = p_auction) then
    raise exception 'you already control a team';
  end if;
  insert into team_controllers(auction_team_id, participant_id) values (p_auction_team, pt.id)
  on conflict do nothing;
  perform public._emit(p_auction, 'team_claimed', jsonb_build_object('auction_team_id', p_auction_team));
end $$;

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
end $$;

create or replace function public.set_participant_status(p_participant uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  select auction_id into a from participants where id = p_participant;
  if a is null then raise exception 'participant not found'; end if;
  perform public._require_admin(a);
  if p_status not in ('approved','rejected','removed') then raise exception 'invalid status'; end if;
  update participants set status = p_status where id = p_participant;
  if p_status <> 'approved' then delete from team_controllers where participant_id = p_participant; end if;
  perform public._emit(a, 'participant_status', jsonb_build_object('participant_id', p_participant, 'status', p_status));
end $$;

-- ---------- run control ----------
create or replace function public.start_auction(p_auction uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status <> 'lobby' then raise exception 'auction already started'; end if;
  if not exists (select 1 from team_controllers tc join auction_teams t on t.id = tc.auction_team_id where t.auction_id = p_auction) then
    raise exception 'no team has been claimed yet';
  end if;
  update auction_state set status = 'running' where auction_id = p_auction;
  update auctions set status = 'running' where id = p_auction;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'auction_started', '{}');
end $$;

create or replace function public.pause_auction(p_auction uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status <> 'running' then raise exception 'auction is not running'; end if;
  update auction_state set
    status = 'paused',
    paused_remaining_ms = case when timer_ends_at is null then null
      else greatest(0, (extract(epoch from (timer_ends_at - now())) * 1000)::bigint) end,
    timer_ends_at = null
  where auction_id = p_auction;
  update auctions set status = 'paused' where id = p_auction;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'auction_paused', '{}');
end $$;

create or replace function public.resume_auction(p_auction uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status <> 'paused' then raise exception 'auction is not paused'; end if;
  update auction_state set
    status = 'running',
    timer_ends_at = case when paused_remaining_ms is null then null
      else now() + make_interval(secs => paused_remaining_ms / 1000.0) end,
    paused_remaining_ms = null
  where auction_id = p_auction;
  update auctions set status = 'running' where id = p_auction;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'auction_resumed', '{}');
end $$;

create or replace function public.end_auction(p_auction uuid) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status = 'ended' then return; end if;
  if exists (select 1 from auction_players where id = st.current_auction_player_id and status = 'live') then
    raise exception 'resolve the live player (sold/unsold) before ending';
  end if;
  update auction_state set status = 'ended', timer_ends_at = null, paused_remaining_ms = null where auction_id = p_auction;
  update auctions set status = 'ended' where id = p_auction;
  update auction_invitations set enabled = false where auction_id = p_auction;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'auction_ended', '{}');
end $$;

-- present the next (or a chosen) player; choosing an 'unsold' player reopens it
create or replace function public.present_player(p_auction uuid, p_auction_player uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare st auction_state; cfg auction_settings; target uuid; prev jsonb; nw jsonb;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if st.status not in ('running','paused') then raise exception 'start the auction first'; end if;
  if exists (select 1 from auction_players where id = st.current_auction_player_id and status = 'live') then
    raise exception 'finish the current player first';
  end if;
  select * into cfg from auction_settings where auction_id = p_auction;

  if p_auction_player is not null then
    select id into target from auction_players
     where id = p_auction_player and auction_id = p_auction and status in ('upcoming','unsold') for update;
  else
    select id into target from auction_players
     where auction_id = p_auction and status = 'upcoming' order by seq limit 1 for update;
  end if;
  if target is null then raise exception 'no player available to present'; end if;

  prev := public._snap(p_auction, array_remove(array[st.current_auction_player_id, target], null));
  update auction_players set status = 'live' where id = target;
  update auction_state set
    current_auction_player_id = target, current_bid_lakh = null, current_bidder_team_id = null,
    timer_ends_at = case when status = 'running' then now() + make_interval(secs => cfg.timer_seconds) end,
    paused_remaining_ms = case when status = 'paused' then cfg.timer_seconds * 1000 end
  where auction_id = p_auction;
  perform public._bump(p_auction);
  nw := public._snap(p_auction, array_remove(array[st.current_auction_player_id, target], null));
  perform public._log(p_auction, 'present', prev, nw, null);
  perform public._emit(p_auction, 'player_presented', jsonb_build_object('auction_player_id', target));
  return target;
end $$;

-- ---------- bidding ----------
create or replace function public.place_bid(p_auction uuid, p_auction_team uuid, p_amount_lakh bigint, p_client_bid_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st auction_state; ap auction_players; pl players; cfg auction_settings; t auction_teams;
  v_min bigint; v_cnt int; v_cap int; prev jsonb; nw jsonb; b_id uuid;
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '42501'; end if;
  st := public._lock_state(p_auction);

  -- idempotent retry: same client_bid_id never creates a second bid
  if exists (select 1 from bids where auction_id = p_auction and client_bid_id = p_client_bid_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  if not exists (select 1 from team_controllers tc join participants p on p.id = tc.participant_id
                 where tc.auction_team_id = p_auction_team and p.auction_id = p_auction
                   and p.user_id = auth.uid() and p.status = 'approved') then
    raise exception 'you do not control this team' using errcode = '42501';
  end if;
  if st.status = 'paused' then raise exception 'auction is paused'; end if;
  if st.status <> 'running' then raise exception 'auction is not running'; end if;
  if st.timer_ends_at is null or st.timer_ends_at <= now() then raise exception 'bidding timer has expired'; end if;

  select * into ap from auction_players where id = st.current_auction_player_id for update;
  if not found or ap.status <> 'live' then raise exception 'player is not open for bidding'; end if;
  if st.current_bidder_team_id = p_auction_team then raise exception 'you already hold the highest bid'; end if;

  v_min := public._min_next_bid(p_auction, ap.base_price_lakh, st.current_bid_lakh);
  if p_amount_lakh < v_min then raise exception 'bid below minimum valid bid'; end if;

  select * into t from auction_teams where id = p_auction_team and auction_id = p_auction for update;
  if not found then raise exception 'team not in this auction'; end if;
  if p_amount_lakh > t.budget_lakh - t.spent_lakh then raise exception 'insufficient purse'; end if;

  select * into cfg from auction_settings where auction_id = p_auction;
  select * into pl from players where id = ap.player_id;

  select count(*) into v_cnt from team_squads where auction_team_id = p_auction_team;
  if v_cnt >= cfg.max_squad then raise exception 'squad is full'; end if;

  if pl.is_overseas then
    select count(*) into v_cnt from team_squads q
      join auction_players a on a.id = q.auction_player_id join players p on p.id = a.player_id
     where q.auction_team_id = p_auction_team and p.is_overseas;
    if v_cnt >= cfg.max_overseas then raise exception 'overseas limit reached'; end if;
  end if;

  v_cap := case pl.role when 'Wicketkeeper-Batter' then cfg.max_wicketkeepers
                        when 'Batter' then cfg.max_batters
                        when 'Bowler' then cfg.max_bowlers
                        when 'All-Rounder' then cfg.max_all_rounders end;
  if v_cap is not null then
    select count(*) into v_cnt from team_squads q
      join auction_players a on a.id = q.auction_player_id join players p on p.id = a.player_id
     where q.auction_team_id = p_auction_team and p.role = pl.role;
    if v_cnt >= v_cap then raise exception 'role limit reached for %', pl.role; end if;
  end if;

  prev := public._snap(p_auction, array[ap.id]);
  insert into bids(auction_id, auction_player_id, auction_team_id, amount_lakh, placed_by, client_bid_id)
  values (p_auction, ap.id, p_auction_team, p_amount_lakh, auth.uid(), p_client_bid_id) returning id into b_id;

  update auction_state set
    current_bid_lakh = p_amount_lakh,
    current_bidder_team_id = p_auction_team,
    timer_ends_at = greatest(timer_ends_at, now() + make_interval(secs => cfg.timer_reset_seconds))
  where auction_id = p_auction;
  perform public._bump(p_auction);

  nw := public._snap(p_auction, array[ap.id]) || jsonb_build_object('bid_id', b_id);
  perform public._log(p_auction, 'bid', prev, nw, null);
  return jsonb_build_object('ok', true, 'amount_lakh', p_amount_lakh);
end $$;

-- shared by timer expiry and admin sell/unsold. Caller must already hold the state lock.
create or replace function public._finalize(p_auction uuid, p_mode text, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare st auction_state; ap auction_players; prev jsonb; nw jsonb; sell boolean;
begin
  select * into st from auction_state where auction_id = p_auction;
  select * into ap from auction_players where id = st.current_auction_player_id for update;
  if not found or ap.status <> 'live' then raise exception 'no live player'; end if;

  sell := p_mode = 'sold' or (p_mode = 'auto' and st.current_bidder_team_id is not null);
  if sell and st.current_bidder_team_id is null then raise exception 'cannot sell a player with no bid'; end if;

  prev := public._snap(p_auction, array[ap.id]);
  if sell then
    update auction_players set status = 'sold', sold_to = st.current_bidder_team_id,
           sold_price_lakh = st.current_bid_lakh where id = ap.id;
    insert into team_squads(auction_id, auction_team_id, auction_player_id, price_lakh)
    values (p_auction, st.current_bidder_team_id, ap.id, st.current_bid_lakh);
    update auction_teams set spent_lakh = spent_lakh + st.current_bid_lakh where id = st.current_bidder_team_id;
  else
    update auction_players set status = 'unsold' where id = ap.id;
  end if;
  update auction_state set timer_ends_at = null, paused_remaining_ms = null where auction_id = p_auction;
  perform public._bump(p_auction);

  nw := public._snap(p_auction, array[ap.id]);
  perform public._log(p_auction, case when sell then 'sale' else 'unsold' end, prev, nw, p_reason);
  perform public._emit(p_auction, case when sell then 'player_sold' else 'player_unsold' end,
                       jsonb_build_object('auction_player_id', ap.id, 'team', st.current_bidder_team_id, 'price', st.current_bid_lakh));
  return case when sell then 'sold' else 'unsold' end;
end $$;

-- Called by any connected client when its countdown hits zero. The SERVER decides:
-- nothing happens unless the stored deadline has really passed.
create or replace function public.settle_if_expired(p_auction uuid) returns text
language plpgsql security definer set search_path = public as $$
declare st auction_state;
begin
  if not public._is_member(p_auction) then raise exception 'not authorized' using errcode = '42501'; end if;
  st := public._lock_state(p_auction);
  if st.status = 'running' and st.timer_ends_at is not null and st.timer_ends_at <= now()
     and exists (select 1 from auction_players where id = st.current_auction_player_id and status = 'live') then
    return public._finalize(p_auction, 'auto', 'timer expired');
  end if;
  return 'noop';
end $$;

create or replace function public.admin_sell(p_auction uuid, p_reason text default null) returns text
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  return public._finalize(p_auction, 'sold', p_reason);
end $$;

create or replace function public.admin_unsold(p_auction uuid, p_reason text default null) returns text
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  return public._finalize(p_auction, 'unsold', p_reason);
end $$;

create or replace function public.admin_adjust_bid(p_auction uuid, p_team uuid, p_amount bigint, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare st auction_state; t auction_teams; prev jsonb; nw jsonb;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);
  if not exists (select 1 from auction_players where id = st.current_auction_player_id and status = 'live') then
    raise exception 'no live player';
  end if;
  select * into t from auction_teams where id = p_team and auction_id = p_auction;
  if not found then raise exception 'team not in this auction'; end if;
  if p_amount > t.budget_lakh - t.spent_lakh then raise exception 'insufficient purse'; end if;
  prev := public._snap(p_auction, array[st.current_auction_player_id]);
  update auction_state set current_bid_lakh = p_amount, current_bidder_team_id = p_team where auction_id = p_auction;
  perform public._bump(p_auction);
  nw := public._snap(p_auction, array[st.current_auction_player_id]);
  perform public._log(p_auction, 'adjust_bid', prev, nw, p_reason);
end $$;

create or replace function public.admin_set_timer(p_auction uuid, p_seconds int, p_reset_seconds int default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  update auction_settings set timer_seconds = p_seconds, timer_reset_seconds = coalesce(p_reset_seconds, timer_reset_seconds)
   where auction_id = p_auction;
  perform public._bump(p_auction);
end $$;

create or replace function public.admin_remove_player(p_auction uuid, p_auction_player uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  update auction_players set status = 'removed'
   where id = p_auction_player and auction_id = p_auction and status in ('upcoming','unsold');
  if not found then raise exception 'only upcoming/unsold players can be removed'; end if;
  perform public._emit(p_auction, 'player_removed', jsonb_build_object('auction_player_id', p_auction_player));
end $$;

create or replace function public.admin_add_player(p_auction uuid, p_player uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  insert into auction_players(auction_id, player_id, seq, base_price_lakh)
  select p_auction, p.id, coalesce((select max(seq) from auction_players where auction_id = p_auction), 0) + 1, p.base_price_lakh
  from players p where p.id = p_player;
  perform public._emit(p_auction, 'player_added', jsonb_build_object('player_id', p_player));
end $$;

-- ---------- undo / redo (linear stack, audit rows are never deleted) ----------
create or replace function public.undo_action(p_auction uuid) returns text
language plpgsql security definer set search_path = public as $$
declare h auction_action_history;
begin
  perform public._require_admin(p_auction);
  perform public._lock_state(p_auction);
  select * into h from auction_action_history
   where auction_id = p_auction and status = 'applied' order by id desc limit 1 for update;
  if not found then raise exception 'nothing to undo'; end if;
  perform public._restore(p_auction, h.previous_state);
  if h.action_type = 'bid' then
    update bids set is_void = true where id = (h.new_state->>'bid_id')::uuid;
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
  select * into h from auction_action_history
   where auction_id = p_auction and status = 'undone' order by id asc limit 1 for update;
  if not found then raise exception 'nothing to redo'; end if;
  perform public._restore(p_auction, h.new_state);
  if h.action_type = 'bid' then
    update bids set is_void = false where id = (h.new_state->>'bid_id')::uuid;
  end if;
  update auction_action_history set status = 'applied' where id = h.id;
  perform public._bump(p_auction);
  perform public._emit(p_auction, 'redo', jsonb_build_object('action_id', h.id, 'type', h.action_type));
  return h.action_type;
end $$;

-- ---------- privileges ----------
-- internal helpers (leading underscore) are not callable by API roles
revoke all on function
  public._is_owner(), public._is_auction_admin(uuid), public._is_member(uuid), public._require_admin(uuid),
  public._lock_state(uuid), public._emit(uuid,text,jsonb), public._bump(uuid), public._gen_code(),
  public._min_next_bid(uuid,bigint,bigint), public._snap(uuid,uuid[]), public._restore(uuid,jsonb),
  public._log(uuid,text,jsonb,jsonb,text), public._finalize(uuid,text,text)
from public, anon, authenticated;
-- RLS policies call the three predicate helpers, so authenticated needs those only
grant execute on function public._is_owner(), public._is_auction_admin(uuid), public._is_member(uuid) to authenticated;

revoke all on function
  public.create_auction(text,text,jsonb,uuid[],uuid[]), public.regenerate_invite(uuid),
  public.set_invite(uuid,boolean,timestamptz), public.join_auction(text,text), public.claim_team(uuid,uuid),
  public.release_team(uuid,uuid), public.set_participant_status(uuid,text), public.start_auction(uuid),
  public.pause_auction(uuid), public.resume_auction(uuid), public.end_auction(uuid),
  public.present_player(uuid,uuid), public.place_bid(uuid,uuid,bigint,uuid), public.settle_if_expired(uuid),
  public.admin_sell(uuid,text), public.admin_unsold(uuid,text), public.admin_adjust_bid(uuid,uuid,bigint,text),
  public.admin_set_timer(uuid,int,int), public.admin_remove_player(uuid,uuid), public.admin_add_player(uuid,uuid),
  public.undo_action(uuid), public.redo_action(uuid)
from public, anon;
grant execute on function
  public.create_auction(text,text,jsonb,uuid[],uuid[]), public.regenerate_invite(uuid),
  public.set_invite(uuid,boolean,timestamptz), public.join_auction(text,text), public.claim_team(uuid,uuid),
  public.release_team(uuid,uuid), public.set_participant_status(uuid,text), public.start_auction(uuid),
  public.pause_auction(uuid), public.resume_auction(uuid), public.end_auction(uuid),
  public.present_player(uuid,uuid), public.place_bid(uuid,uuid,bigint,uuid), public.settle_if_expired(uuid),
  public.admin_sell(uuid,text), public.admin_unsold(uuid,text), public.admin_adjust_bid(uuid,uuid,bigint,text),
  public.admin_set_timer(uuid,int,int), public.admin_remove_player(uuid,uuid), public.admin_add_player(uuid,uuid),
  public.undo_action(uuid), public.redo_action(uuid)
to authenticated;
