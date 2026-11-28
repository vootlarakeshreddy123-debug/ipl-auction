-- Scenario test for 0009_instant_bidding.sql. Same harness as engine_test.sql (scratch DB, stubbed auth, 0001-0009 applied).
-- Covers: full timer reset on EVERY accepted bid, immediate counter-bids, single state write per bid,
-- authoritative state returned by place_bid, state attached to lost races, idempotent retry,
-- stale-timer safety, undo/redo of a bid, finalisation only after the real deadline.
\set ON_ERROR_STOP on
create temp table ctx(k text primary key, v text);
grant all on ctx to public;

insert into auth.users(id,email,is_anonymous,email_confirmed_at) values
 ('aaaaaaaa-0000-0000-0000-000000000001','admin@x.com',false,now()),
 ('11111111-0000-0000-0000-000000000001',null,true,null),
 ('22222222-0000-0000-0000-000000000002',null,true,null);
insert into players(full_name, role, is_overseas, base_price_lakh) values
 ('Speed Player A','Batter',false,200),('Speed Player B','Bowler',false,100);

create or replace function t_as(u text) returns void language plpgsql as $$
begin perform set_config('request.uid', u, false); end $$;
create or replace function t_assert(label text, cond boolean) returns void language plpgsql as $$
begin if cond then raise notice 'PASS: %', label; else raise exception 'FAIL: %', label; end if; end $$;
create or replace function t_expect_fail(label text, q text, pat text default null) returns void language plpgsql as $$
begin
  begin execute q; raise exception 'FAIL (no error): %', label;
  exception when others then
    if sqlerrm like 'FAIL (no error)%' then raise; end if;
    if pat is not null and sqlerrm not ilike '%'||pat||'%' then raise exception 'FAIL (wrong error): % -> %', label, sqlerrm;
    else raise notice 'PASS: % -> %', label, sqlerrm; end if;
  end;
end $$;
-- returns the JSON the server attached to a rejected bid (pg_exception_detail), or null
create or replace function t_reject_detail(q text) returns jsonb language plpgsql as $$
declare d text;
begin
  begin execute q; return null;
  exception when others then get stacked diagnostics d = pg_exception_detail;
    return case when d is null or d = '' then null else d::jsonb end;
  end;
end $$;

select assign_platform_owner('admin@x.com');
set role authenticated;
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
insert into ctx select 'a', create_auction('Speed','', '{"min_squad":1,"max_squad":5,"max_participants":4,"timer_seconds":30,"timer_reset_seconds":10}',
   array(select id from teams where code in ('SRH','CSK')), array(select id from players where full_name like 'Speed Player%' order by full_name))::text;
insert into ctx select 'code', code from auction_invitations;
select t_as('11111111-0000-0000-0000-000000000001');
select join_auction((select v from ctx where k='code'),'P1');
select claim_team((select v::uuid from ctx where k='a'),(select t.id from auction_teams t join teams x on x.id=t.team_id where x.code='SRH'));
select t_as('22222222-0000-0000-0000-000000000002');
select join_auction((select v from ctx where k='code'),'P2');
select claim_team((select v::uuid from ctx where k='a'),(select t.id from auction_teams t join teams x on x.id=t.team_id where x.code='CSK'));
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select start_auction((select v::uuid from ctx where k='a'));
select present_player((select v::uuid from ctx where k='a'));
insert into ctx select 'srh', t.id::text from auction_teams t join teams x on x.id=t.team_id where x.code='SRH';
insert into ctx select 'csk', t.id::text from auction_teams t join teams x on x.id=t.team_id where x.code='CSK';

-- ---- 1. SRH bids; the returned JSON IS the authoritative state
select t_as('11111111-0000-0000-0000-000000000001');
insert into ctx select 'v0', version::text from auction_state;
insert into ctx select 'r1', place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='srh'),200,gen_random_uuid())::text;
select t_assert('response ok, not duplicate', (select (v::jsonb->>'ok')::boolean and not (v::jsonb->>'duplicate')::boolean from ctx where k='r1'));
select t_assert('response carries new price and leader', (select (v::jsonb->'state'->>'current_bid_lakh')::bigint = 200
   and (v::jsonb->'state'->>'current_bidder_team_id') = (select v from ctx where k='srh') from ctx where k='r1'));
select t_assert('response carries the accepted bid row', (select (v::jsonb->'bid'->>'amount_lakh')::bigint = 200
   and (v::jsonb->'bid'->>'auction_team_id') = (select v from ctx where k='srh') from ctx where k='r1'));
select t_assert('response state equals stored state (version, deadline)', (select (c.v::jsonb->'state'->>'version')::bigint = s.version
   and (c.v::jsonb->'state'->>'timer_ends_at')::timestamptz = s.timer_ends_at from ctx c, auction_state s where c.k='r1'));
select t_assert('ONE state write per bid: version rose by exactly 1', (select s.version = (select v::bigint from ctx where k='v0') + 1 from auction_state s));

-- ---- 2. FULL reset on every accepted bid, even with lots of time left (the old greatest() bug)
reset role; update auction_state set timer_ends_at = clock_timestamp() + interval '25 seconds'; set role authenticated;
select t_as('22222222-0000-0000-0000-000000000002');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),225,gen_random_uuid());   -- CSK answers IMMEDIATELY
select t_assert('CSK bid accepted at once; deadline is now ~10 s (not the 25 s that was left)',
  (select timer_ends_at between clock_timestamp() + interval '8 seconds' and clock_timestamp() + interval '10 seconds' and current_bid_lakh=225 from auction_state));
reset role; update auction_state set timer_ends_at = clock_timestamp() + interval '2 seconds'; set role authenticated;
select t_as('11111111-0000-0000-0000-000000000001');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='srh'),250,gen_random_uuid());   -- SRH answers immediately
select t_assert('a bid with only 2 s left restores the full 10 s',
  (select timer_ends_at > clock_timestamp() + interval '8 seconds' and current_bid_lakh=250 from auction_state));

-- ---- 3. lost race: error text unchanged, authoritative state attached
select t_as('22222222-0000-0000-0000-000000000002');
select t_expect_fail('stale amount rejected with the same message', format($q$select place_bid(%L,%L,225,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')), 'below minimum valid bid');
select t_assert('rejected bid carries current state + the real minimum',
  (select d->'state'->>'current_bid_lakh' = '250' and (d->>'min_next_lakh')::bigint = 275
     from (select t_reject_detail(format($q$select place_bid(%L,%L,225,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk'))) d) x));
select t_as('11111111-0000-0000-0000-000000000001');
select t_assert('leader re-bid rejected with state attached',
  (select d->'state'->>'current_bidder_team_id' = (select v from ctx where k='srh')
     from (select t_reject_detail(format($q$select place_bid(%L,%L,275,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='srh'))) d) x));
select t_assert('rejected bids wrote nothing', (select count(*) from bids)=3);

-- ---- 4. idempotent retry
insert into ctx values ('cid', gen_random_uuid()::text);
select t_as('22222222-0000-0000-0000-000000000002');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),275,(select v::uuid from ctx where k='cid'));
insert into ctx select 'retry', place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),275,(select v::uuid from ctx where k='cid'))::text;
select t_assert('retry returns duplicate=true with the same state', (select (v::jsonb->>'duplicate')::boolean and (v::jsonb->'state'->>'current_bid_lakh')::bigint=275 from ctx where k='retry'));
select t_assert('retry created no second bid', (select count(*) from bids where client_bid_id=(select v::uuid from ctx where k='cid'))=1);
select t_assert('4 accepted bids in total, strictly increasing',
  (select count(*)=4 and bool_and(amount_lakh > coalesce(prev,0)) from (select amount_lakh, lag(amount_lakh) over (order by created_at, amount_lakh) prev from bids) z));

-- ---- 5. stale timer callback cannot close an auction that has a live deadline
select t_as('11111111-0000-0000-0000-000000000001');
select t_assert('settle_if_expired is a no-op while the deadline is in the future', (select settle_if_expired((select v::uuid from ctx where k='a')))='noop');
select t_assert('player still live, not sold', (select status='live' from auction_players where id=(select current_auction_player_id from auction_state)));

-- ---- 6. undo / redo of a bid
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select undo_action((select v::uuid from ctx where k='a'));
select t_assert('undo restores the previous bid (250) and voids the 275 bid', (select current_bid_lakh=250 from auction_state)
   and (select is_void from bids where amount_lakh=275));
select t_assert('after undo the player has a fresh running deadline', (select timer_ends_at > clock_timestamp() + interval '5 seconds' from auction_state));
select redo_action((select v::uuid from ctx where k='a'));
select t_assert('redo restores 275 and un-voids it', (select current_bid_lakh=275 from auction_state) and (select not is_void from bids where amount_lakh=275));
select t_assert('current bidder after redo is CSK', (select current_bidder_team_id::text = (select v from ctx where k='csk') from auction_state));

-- ---- 7. pause freezes, bids rejected; resume restores; finalisation only after the real deadline
select pause_auction((select v::uuid from ctx where k='a'));
select t_as('11111111-0000-0000-0000-000000000001');
select t_expect_fail('bid while paused rejected', format($q$select place_bid(%L,%L,300,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='srh')), 'paused');
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select resume_auction((select v::uuid from ctx where k='a'));
reset role; update auction_state set timer_ends_at = clock_timestamp() - interval '1 second'; set role authenticated;
select t_as('11111111-0000-0000-0000-000000000001');
select t_expect_fail('bid after the real deadline rejected', format($q$select place_bid(%L,%L,300,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='srh')), 'expired');
select t_assert('expired-bid rejection carries state', (select d ? 'state' from (select t_reject_detail(format($q$select place_bid(%L,%L,300,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='srh'))) d) x));
select t_assert('server settles: sold to the last valid bidder at the last valid price', (select settle_if_expired((select v::uuid from ctx where k='a')))='sold');
select t_assert('sold to CSK for 275', (select sold_to::text=(select v from ctx where k='csk') and sold_price_lakh=275 from auction_players where status='sold'));
select t_assert('settling twice is a no-op', (select settle_if_expired((select v::uuid from ctx where k='a')))='noop');
select 'ALL PASSED' as result;
