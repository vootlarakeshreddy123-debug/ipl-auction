-- 0009_instant_bidding.sql   (corrective + performance; 0001-0008 are left untouched)
--
-- Root causes fixed here
--  1. place_bid set   timer_ends_at = greatest(timer_ends_at, now() + reset)
--     so a bid made with more than `reset` seconds left did NOT restart the clock.
--     Now every accepted bid sets the deadline to (acceptance time + timer_reset_seconds).
--  2. place_bid updated auction_state and then _bump() updated it AGAIN: two row versions and two
--     realtime events per bid. Now ONE UPDATE sets bid, bidder, deadline and version together.
--  3. place_bid returned only {ok, amount_lakh}, so every browser had to wait for realtime plus
--     several refetches. It now returns the authoritative state row, the accepted bid row and the
--     server clock in the same response.
--  4. A rejected bid that lost a race ("below minimum", "already highest", "expired") carries the
--     current authoritative state in the error DETAIL, so the loser's screen corrects itself
--     without any extra round trip. Error MESSAGES are unchanged (existing tests/UI still match).
--  5. The deadline and the expiry test use clock_timestamp() taken AFTER the row lock is held.
--     now() is the transaction START time, which is earlier than the moment a queued bid is
--     actually accepted, and gave later bids in a burst a shorter effective window.
--  6. Undo/redo snapshots for a plain bid contained four aggregate queries, taken twice per bid,
--     although a bid only changes auction_state. The snapshot now holds exactly what a bid changes
--     (same JSON shape, so _restore / undo / redo behave identically).
--  7. Index support for the per-bid "supersede undone history" statement.

-- ---------------------------------------------------------------- history indexes
create index if not exists action_history_undone_idx
  on public.auction_action_history (auction_id) where status = 'undone';
create index if not exists action_history_applied_idx
  on public.auction_action_history (auction_id, id desc) where status = 'applied';

-- ---------------------------------------------------------------- place_bid
create or replace function public.place_bid(p_auction uuid, p_auction_team uuid, p_amount_lakh bigint, p_client_bid_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st auction_state; st0 auction_state; ap auction_players; cfg auction_settings; b bids;
  v_min bigint; v_now timestamptz; v_acc timestamptz; prev jsonb; nw jsonb;
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '42501'; end if;

  -- 1. serialise every mutation of this auction. Queued bids wait here, in arrival order of the lock.
  st := public._lock_state(p_auction);
  v_now := clock_timestamp();

  -- 2. idempotent retry (same user, same client_bid_id): return what was already accepted
  select * into b from bids
   where auction_id = p_auction and client_bid_id = p_client_bid_id and placed_by = auth.uid();
  if found then
    return jsonb_build_object('ok', true, 'duplicate', true, 'amount_lakh', b.amount_lakh,
                              'bid', to_jsonb(b), 'state', to_jsonb(st), 'server_now', v_now);
  end if;

  -- 3. permissions and run state
  if not exists (select 1 from team_controllers tc join participants p on p.id = tc.participant_id
                 where tc.auction_team_id = p_auction_team and p.auction_id = p_auction
                   and p.user_id = auth.uid() and p.status = 'approved') then
    raise exception 'you do not control this team' using errcode = '42501';
  end if;
  if st.status = 'ended' then raise exception 'the auction has ended'; end if;
  if st.status = 'paused' then raise exception 'auction is paused'; end if;
  if st.status <> 'running' then raise exception 'auction is not running'; end if;
  if st.timer_ends_at is null or st.timer_ends_at <= v_now then
    raise exception 'bidding timer has expired'
      using detail = jsonb_build_object('state', to_jsonb(st), 'server_now', v_now)::text;
  end if;

  select * into ap from auction_players where id = st.current_auction_player_id for update;
  if not found or ap.status <> 'live' then
    raise exception 'player is not open for bidding'
      using detail = jsonb_build_object('state', to_jsonb(st), 'server_now', v_now)::text;
  end if;
  if st.current_bidder_team_id = p_auction_team then
    raise exception 'you already hold the highest bid'
      using detail = jsonb_build_object('state', to_jsonb(st), 'server_now', v_now)::text;
  end if;

  -- 4. the SERVER decides the minimum; the client amount is only the bid the person saw
  v_min := public._min_next_bid(p_auction, ap.base_price_lakh, st.current_bid_lakh);
  if p_amount_lakh < v_min then
    raise exception 'bid below minimum valid bid'
      using detail = jsonb_build_object('state', to_jsonb(st), 'min_next_lakh', v_min, 'server_now', v_now)::text;
  end if;

  -- purse, squad size, overseas and role limits (unchanged shared validation)
  perform public._check_team_can_take(p_auction, p_auction_team, ap.id, p_amount_lakh);
  select * into cfg from auction_settings where auction_id = p_auction;

  -- 5. accept: one bid row + ONE state update (bid, bidder, FULL timer reset, version)
  st0 := st;
  v_acc := clock_timestamp();
  insert into bids(auction_id, auction_player_id, auction_team_id, amount_lakh, placed_by, client_bid_id)
  values (p_auction, ap.id, p_auction_team, p_amount_lakh, auth.uid(), p_client_bid_id)
  returning * into b;

  update auction_state set
    current_bid_lakh       = p_amount_lakh,
    current_bidder_team_id = p_auction_team,
    timer_ends_at          = v_acc + make_interval(secs => cfg.timer_reset_seconds),
    version                = version + 1,
    updated_at             = v_acc
  where auction_id = p_auction
  returning * into st;

  -- 6. undo/redo log. A bid only changes auction_state, so the snapshot holds exactly that
  --    (same shape as _snap(), which _restore() consumes; empty aps/squads/teams restore nothing).
  prev := jsonb_build_object('state', to_jsonb(st0), 'aps', '[]'::jsonb, 'squads', '[]'::jsonb, 'teams', '[]'::jsonb);
  nw   := jsonb_build_object('state', to_jsonb(st),  'aps', '[]'::jsonb, 'squads', '[]'::jsonb, 'teams', '[]'::jsonb,
                             'bid_id', b.id);
  perform public._log(p_auction, 'bid', prev, nw, null);
  perform public._emit(p_auction, 'bid_placed',
                       jsonb_build_object('team', p_auction_team, 'amount', p_amount_lakh, 'bid_id', b.id));

  return jsonb_build_object('ok', true, 'duplicate', false, 'amount_lakh', p_amount_lakh,
                            'bid', to_jsonb(b), 'state', to_jsonb(st), 'server_now', clock_timestamp());
end $$;

-- ---------------------------------------------------------------- settle_if_expired
-- Same contract as before ('noop' | 'sold' | 'unsold'). The comparison now uses the real clock AFTER the
-- lock is held: a bid that committed while this call was queued has already moved the deadline, so a
-- stale browser timer can never close an auction that has a newer accepted bid.
create or replace function public.settle_if_expired(p_auction uuid) returns text
language plpgsql security definer set search_path = public as $$
declare st auction_state;
begin
  if not public._is_member(p_auction) then raise exception 'not authorized' using errcode = '42501'; end if;
  st := public._lock_state(p_auction);
  if st.status = 'running' and st.timer_ends_at is not null and st.timer_ends_at <= clock_timestamp()
     and exists (select 1 from auction_players where id = st.current_auction_player_id and status = 'live') then
    return public._finalize(p_auction, 'auto', 'timer expired');
  end if;
  return 'noop';
end $$;

-- privileges: CREATE OR REPLACE keeps the grants from 0002; restated so this file is self-contained
revoke all on function public.place_bid(uuid, uuid, bigint, uuid), public.settle_if_expired(uuid) from public, anon;
grant execute on function public.place_bid(uuid, uuid, bigint, uuid), public.settle_if_expired(uuid) to authenticated;
