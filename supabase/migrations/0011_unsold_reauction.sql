-- Re-open a completed auction for a second pass over players marked unsold.
-- Sold players, squads, purse totals and existing player details are untouched.
create or replace function public.start_unsold_round(p_auction uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  st public.auction_state;
  v_unsold_count integer;
begin
  perform public._require_admin(p_auction);
  st := public._lock_state(p_auction);

  if st.status <> 'ended' then
    raise exception 'the first auction round must be ended before re-auction';
  end if;

  if exists (
    select 1
    from public.auction_players
    where auction_id = p_auction and status = 'live'
  ) then
    raise exception 'resolve the live player before starting re-auction';
  end if;

  select count(*) into v_unsold_count
  from public.auction_players
  where auction_id = p_auction and status = 'unsold';

  if v_unsold_count = 0 then
    raise exception 'there are no unsold players to bring back';
  end if;

  -- Re-queue only unsold players. Their original sequence, base price,
  -- player record and photo reference remain unchanged.
  update public.auction_players
  set status = 'upcoming'
  where auction_id = p_auction and status = 'unsold';

  -- Clear the previous round's final player/bid and reopen the live room.
  update public.auction_state
  set status = 'running',
      current_auction_player_id = null,
      current_bid_lakh = null,
      current_bidder_team_id = null,
      timer_ends_at = null,
      paused_remaining_ms = null
  where auction_id = p_auction;

  update public.auctions
  set status = 'running'
  where id = p_auction;

  -- Re-enable the existing invite so approved participants can reconnect.
  update public.auction_invitations
  set enabled = true
  where auction_id = p_auction;

  perform public._bump(p_auction);
  perform public._emit(
    p_auction,
    'unsold_round_started',
    jsonb_build_object('players_requeued', v_unsold_count)
  );

  return v_unsold_count;
end;
$$;

revoke all on function public.start_unsold_round(uuid) from public, anon;
grant execute on function public.start_unsold_round(uuid) to authenticated;
