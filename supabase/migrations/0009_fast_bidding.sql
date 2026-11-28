-- 0009_fast_bidding.sql  (corrective; 0001-0008 are left untouched)
--
-- Problems found in place_bid() (0004):
--  1. The new deadline was  greatest(timer_ends_at, now() + timer_reset_seconds).  greatest() means a bid could
--     never SHORTEN the clock and, with the default 30 s / 15 s settings, a bid at 25 s left did not reset anything.
--     The timer did not return to its configured length after every bid.
--  2. now() is the transaction START time, so any wait for the row lock was subtracted from the new deadline.
--  3. The state row was UPDATEd twice per bid (the bid itself, then _bump() for the version), which Realtime
--     publishes as two events to every connected browser, each of which re-evaluates row level security.
--  4. The RPC returned only {ok:true}. Browsers therefore had to wait for Realtime plus several follow-up SELECTs
--     before the new price, leader and deadline could be shown.
--
-- What this migration changes: place_bid() only. Every rule (controller check, running/paused/expired, outbid-self,
-- minimum increment, purse, squad, overseas, role caps, idempotent retries, audit log, undo/redo snapshots) is the same.
--  * one state UPDATE per bid, version bumped in that same statement
--  * deadline = clock_timestamp() + timer_seconds  (the full configured length, from the moment the lock is held)
--  * returns the new auction_state row and the server time, so the caller can render the result immediately
--  * duplicate retries return the current state too

create or replace function public.place_bid(p_auction uuid, p_auction_team uuid, p_amount_lakh bigint, p_client_bid_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare st auction_state; ap auction_players; v_min bigint; cfg auction_settings; prev jsonb; nw jsonb; b_id uuid; v_new auction_state;
begin
  if auth.uid() is null then raise exception 'sign-in required' using errcode = '42501'; end if;
  st := public._lock_state(p_auction);            -- serialises every bid of this auction

  -- idempotent retry, scoped to the same user so a client_bid_id cannot be probed across users
  if exists (select 1 from bids where auction_id = p_auction and client_bid_id = p_client_bid_id and placed_by = auth.uid()) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'state', to_jsonb(st), 'server_now', clock_timestamp());
  end if;

  if not exists (select 1 from team_controllers tc join participants p on p.id = tc.participant_id
                 where tc.auction_team_id = p_auction_team and p.auction_id = p_auction
                   and p.user_id = auth.uid() and p.status = 'approved') then
    raise exception 'you do not control this team' using errcode = '42501';
  end if;
  if st.status = 'ended' then raise exception 'the auction has ended'; end if;
  if st.status = 'paused' then raise exception 'auction is paused'; end if;
  if st.status <> 'running' then raise exception 'auction is not running'; end if;
  if st.timer_ends_at is null or st.timer_ends_at <= clock_timestamp() then raise exception 'bidding timer has expired'; end if;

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

  update auction_state
     set current_bid_lakh = p_amount_lakh,
         current_bidder_team_id = p_auction_team,
         timer_ends_at = clock_timestamp() + make_interval(secs => cfg.timer_seconds),   -- full configured length, every accepted bid
         paused_remaining_ms = null,
         version = version + 1,
         updated_at = now()
   where auction_id = p_auction
   returning * into v_new;

  nw := public._snap(p_auction, array[ap.id]) || jsonb_build_object('bid_id', b_id);
  perform public._log(p_auction, 'bid', prev, nw, null);
  perform public._emit(p_auction, 'bid_placed', jsonb_build_object('team', p_auction_team, 'amount', p_amount_lakh, 'bid_id', b_id));
  return jsonb_build_object('ok', true, 'amount_lakh', p_amount_lakh, 'bid_id', b_id, 'state', to_jsonb(v_new), 'server_now', clock_timestamp());
end $$;

revoke all on function public.place_bid(uuid, uuid, bigint, uuid) from public, anon;
grant execute on function public.place_bid(uuid, uuid, bigint, uuid) to authenticated;