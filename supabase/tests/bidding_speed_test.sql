-- Tests for 0009_fast_bidding.sql. Scratch DB with stubbed auth. Run on a fresh database after all migrations.
\set ON_ERROR_STOP on
create temp table ctx(k text primary key, v text); grant all on ctx to public;
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values
 ('aaaaaaaa-0000-0000-0000-0000000000b1','admin@x.com',false,now()),
 ('11111111-0000-0000-0000-0000000000b1',null,true,null),('22222222-0000-0000-0000-0000000000b2',null,true,null),('33333333-0000-0000-0000-0000000000b3',null,true,null);
insert into players(full_name, role, is_overseas, base_price_lakh) values ('Bid Test A','Batter',false,200),('Bid Test B','Bowler',false,100);
create or replace function t_as(u text) returns void language plpgsql as $$ begin perform set_config('request.uid', u, false); end $$;
create or replace function t_assert(label text, cond boolean) returns void language plpgsql as $$ begin if cond then raise notice 'PASS: %', label; else raise exception 'FAIL: %', label; end if; end $$;
create or replace function t_expect_fail(label text, q text, pat text) returns void language plpgsql as $$
begin
  begin execute q; raise exception 'FAIL (no error): %', label;
  exception when others then
    if sqlerrm like 'FAIL (no error)%' then raise; end if;
    if sqlerrm ilike '%'||pat||'%' then raise notice 'PASS: % -> %', label, sqlerrm; else raise exception 'FAIL (wrong error): % -> %', label, sqlerrm; end if;
  end;
end $$;
create or replace function t_secs_left(a uuid) returns numeric language sql as $$ select extract(epoch from (timer_ends_at - clock_timestamp())) from auction_state where auction_id = a $$;

select assign_platform_owner('admin@x.com');
set role authenticated;
select t_as('aaaaaaaa-0000-0000-0000-0000000000b1');
-- timer_seconds 30, timer_reset_seconds 10 on purpose: the bid must restore the FULL 30, not 10 and not "keep the larger"
insert into ctx select 'a', create_auction('Bid speed','','{"min_squad":1,"max_squad":5,"max_overseas":2,"max_overseas_xi":2,"max_participants":4,"timer_seconds":30,"timer_reset_seconds":10}',
  array(select id from teams where code in ('CSK','DC','MI')), array(select id from players where full_name like 'Bid Test%' order by full_name))::text;
insert into ctx select 'code', code from auction_invitations;
insert into ctx select 'csk', t.id::text from auction_teams t join teams x on x.id=t.team_id where x.code='CSK';
insert into ctx select 'dc',  t.id::text from auction_teams t join teams x on x.id=t.team_id where x.code='DC';
insert into ctx select 'mi',  t.id::text from auction_teams t join teams x on x.id=t.team_id where x.code='MI';
select t_as('11111111-0000-0000-0000-0000000000b1'); select join_auction((select v from ctx where k='code'),'Rakesh'); select claim_team((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'));
select t_as('22222222-0000-0000-0000-0000000000b2'); select join_auction((select v from ctx where k='code'),'Rushi');  select claim_team((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='dc'));
select t_as('33333333-0000-0000-0000-0000000000b3'); select join_auction((select v from ctx where k='code'),'Asha');   select claim_team((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='mi'));
select t_as('aaaaaaaa-0000-0000-0000-0000000000b1'); select start_auction((select v::uuid from ctx where k='a')); select present_player((select v::uuid from ctx where k='a'));

-- 1. first bid: state comes back in the response, version moves by exactly one, clock is the full 30 s
select t_as('11111111-0000-0000-0000-0000000000b1');
insert into ctx select 'v0', version::text from auction_state;
insert into ctx select 'r1', place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),200,gen_random_uuid())::text;
select t_assert('response carries ok + new state', (select (v::jsonb->>'ok')::boolean and (v::jsonb->'state'->>'current_bid_lakh')::bigint = 200 and (v::jsonb->'state'->>'current_bidder_team_id') = (select v from ctx where k='csk') from ctx where k='r1'));
select t_assert('exactly one version bump per bid (one state write)', (select version::text from auction_state) = (select ((v::bigint)+1)::text from ctx where k='v0'));
select t_assert('response state version equals stored version', (select (r.v::jsonb->'state'->>'version')::bigint = s.version from ctx r, auction_state s where r.k='r1'));
select t_assert('deadline is about the full 30 s', (select t_secs_left((select v::uuid from ctx where k='a')) between 28.5 and 30.2));

-- 2. clock restores to the FULL length even when little time is left (this is what greatest() prevented the other way round)
reset role; update auction_state set timer_ends_at = clock_timestamp() + interval '2 seconds'; set role authenticated;
select t_as('22222222-0000-0000-0000-0000000000b2');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='dc'),225,gen_random_uuid());
select t_assert('bid at 2 s left restores the full 30 s', (select t_secs_left((select v::uuid from ctx where k='a')) between 28.5 and 30.2));
select t_assert('leader is DC at 225', (select current_bidder_team_id::text = (select v from ctx where k='dc') and current_bid_lakh = 225 from auction_state));

-- 3. increments follow the configured slab (100-199 -> 20? 200-499 -> 25 in the default table)
select t_as('11111111-0000-0000-0000-0000000000b1');
select t_expect_fail('below minimum increment rejected', format($q$select place_bid(%L,%L,226,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')), 'below minimum');
select t_expect_fail('cannot bid on a team you do not control', format($q$select place_bid(%L,%L,300,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='mi')), 'do not control');
select t_as('22222222-0000-0000-0000-0000000000b2');
select t_expect_fail('cannot outbid yourself', format($q$select place_bid(%L,%L,300,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='dc')), 'already hold');

-- 4. idempotent retry: same client id returns the state and stores nothing new
select t_as('11111111-0000-0000-0000-0000000000b1');
insert into ctx values ('cid', gen_random_uuid()::text);
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),250,(select v::uuid from ctx where k='cid'));
insert into ctx select 'n1', count(*)::text from bids;
insert into ctx select 'dup', place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),250,(select v::uuid from ctx where k='cid'))::text;
select t_assert('retry is flagged duplicate and returns state', (select (v::jsonb->>'duplicate')::boolean and (v::jsonb->'state'->>'current_bid_lakh')::bigint=250 from ctx where k='dup'));
select t_assert('retry stores no second bid', (select count(*)::text from bids) = (select v from ctx where k='n1'));

-- 5. pause / resume, expiry
reset role; set role authenticated; select t_as('aaaaaaaa-0000-0000-0000-0000000000b1'); select pause_auction((select v::uuid from ctx where k='a'));
select t_as('22222222-0000-0000-0000-0000000000b2');
select t_expect_fail('bid while paused rejected', format($q$select place_bid(%L,%L,275,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='dc')), 'paused');
select t_as('aaaaaaaa-0000-0000-0000-0000000000b1'); select resume_auction((select v::uuid from ctx where k='a'));
select t_as('22222222-0000-0000-0000-0000000000b2');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='dc'),275,gen_random_uuid());
select t_assert('bid after resume works and clock is full again', (select t_secs_left((select v::uuid from ctx where k='a')) between 28.5 and 30.2));

-- 6. a newer bid beats a stale settle attempt; settle only acts once the stored deadline has passed
reset role; update auction_state set timer_ends_at = clock_timestamp() + interval '1 second'; set role authenticated;
select t_as('33333333-0000-0000-0000-0000000000b3');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='mi'),300,gen_random_uuid());
select t_as('11111111-0000-0000-0000-0000000000b1');
select t_assert('settle is a no-op while a newer bid holds the clock', settle_if_expired((select v::uuid from ctx where k='a')) = 'noop');
select t_assert('player still live after the stale settle attempt', (select status from auction_players where status in ('live','sold','unsold') order by seq limit 1) = 'live');
reset role; update auction_state set timer_ends_at = clock_timestamp() - interval '1 second'; set role authenticated;
select t_expect_fail('bid after the deadline is rejected', format($q$select place_bid(%L,%L,325,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')), 'expired');
insert into ctx select 'settled', settle_if_expired((select v::uuid from ctx where k='a'));
select t_assert('settle after the real deadline acts', (select v <> 'noop' from ctx where k='settled'));
select t_assert('and sells to the leader (MI at 300)', (select sold_price_lakh = 300 and sold_to::text = (select v from ctx where k='mi') from auction_players where status='sold'));

-- 7. undo / redo still work on a bid
select t_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select present_player((select v::uuid from ctx where k='a'));
select t_as('11111111-0000-0000-0000-0000000000b1');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),100,gen_random_uuid());
select t_as('aaaaaaaa-0000-0000-0000-0000000000b1');
select undo_action((select v::uuid from ctx where k='a'));
select t_assert('undo removes the bid', (select current_bid_lakh is null and current_bidder_team_id is null from auction_state));
select redo_action((select v::uuid from ctx where k='a'));
select t_assert('redo restores the bid', (select current_bid_lakh = 100 from auction_state));