-- Scenario test for the auction engine. Run against a scratch DB with stubbed auth (see README).
-- Fixed ids: admin 'aaaa…', participants 'p1…'..'p4…'
\set ON_ERROR_STOP on
create temp table ctx(k text primary key, v text);
grant all on ctx to public;

insert into auth.users(id,email,is_anonymous,email_confirmed_at) values
 ('aaaaaaaa-0000-0000-0000-000000000001','admin@x.com',false,now()),
 ('11111111-0000-0000-0000-000000000001',null,true,null),
 ('22222222-0000-0000-0000-000000000002',null,true,null),
 ('33333333-0000-0000-0000-000000000003',null,true,null),
 ('44444444-0000-0000-0000-000000000004',null,true,null),
 ('bbbbbbbb-0000-0000-0000-000000000009','intruder@x.com',false,now());
-- generic NON-real players purely to exercise the engine
insert into players(full_name, role, is_overseas, base_price_lakh) values
 ('Test Indian A','Batter',false,200),('Test Overseas B','Bowler',true,200),
 ('Test Indian C','All-Rounder',false,100),('Test Overseas D','Batter',true,100),('Test Indian E','Bowler',false,50);

create or replace function t_as(u text) returns void language plpgsql as $$
begin perform set_config('request.uid', u, false); end $$;
create or replace function t_expect_fail(label text, q text, pat text default null) returns void language plpgsql as $$
begin
  begin execute q; raise notice 'FAIL (no error): %', label;
  exception when others then
    if pat is not null and sqlerrm not ilike '%'||pat||'%' then
      raise notice 'FAIL (wrong error): % -> %', label, sqlerrm;
    else raise notice 'PASS: % -> %', label, sqlerrm; end if;
  end;
end $$;
create or replace function t_assert(label text, cond boolean) returns void language plpgsql as $$
begin if cond then raise notice 'PASS: %', label; else raise exception 'FAIL: %', label; end if; end $$;

-- 1. owner is assigned explicitly (0008); signing up never grants a role
select t_assert('sign-up alone grants no role', not exists (select 1 from admin_roles));
select assign_platform_owner('admin@x.com');
select t_assert('explicitly assigned user is owner', (select role from admin_roles where user_id='aaaaaaaa-0000-0000-0000-000000000001')='owner');
select t_assert('second real user is NOT admin', not exists(select 1 from admin_roles where user_id='bbbbbbbb-0000-0000-0000-000000000009'));
select t_assert('anonymous users get no profile/admin', not exists(select 1 from profiles where id='11111111-0000-0000-0000-000000000001'));

set role authenticated;
select t_as('bbbbbbbb-0000-0000-0000-000000000009');
select t_expect_fail('non-admin cannot create auction', $q$select create_auction('x','',  '{}', array(select id from teams limit 4), array(select id from players))$q$);

select t_as('aaaaaaaa-0000-0000-0000-000000000001');
insert into ctx select 'a', create_auction('Test','', '{"min_squad":1,"max_squad":3,"max_overseas":1,"max_overseas_xi":1,"max_participants":4,"timer_seconds":30,"timer_reset_seconds":10}',
   array(select id from teams where code in ('SRH','CSK','MI','RCB')), array(select id from players order by full_name))::text;
select t_assert('invite exists', (select count(*) from auction_invitations)=1);
insert into ctx select 'code', code from auction_invitations;

-- 2. participants
select t_as('11111111-0000-0000-0000-000000000001');
select t_expect_fail('invalid invite rejected', $q$select join_auction('NOPE1234','P1')$q$);
select join_auction((select v from ctx where k='code'),'P1');
select join_auction((select v from ctx where k='code'),'P1');   -- rejoin is idempotent
select t_assert('rejoin does not duplicate', (select count(*) from participants)=1);
select claim_team((select v::uuid from ctx where k='a'),(select t.id from auction_teams t join teams x on x.id=t.team_id where x.code='SRH'));
select t_as('22222222-0000-0000-0000-000000000002');
select join_auction((select v from ctx where k='code'),'P2');
select t_expect_fail('same team cannot be claimed twice', format($q$select claim_team(%L,%L)$q$, (select v from ctx where k='a'), (select t.id from auction_teams t join teams x on x.id=t.team_id where x.code='SRH')));
select claim_team((select v::uuid from ctx where k='a'),(select t.id from auction_teams t join teams x on x.id=t.team_id where x.code='CSK'));
select t_as('bbbbbbbb-0000-0000-0000-000000000009');
select t_assert('outsider sees no auction', (select count(*) from auctions)=0);
select t_assert('outsider sees no bids/state', (select count(*) from auction_state)=0);
select t_expect_fail('outsider cannot join_auction a fake code', $q$select join_auction('ZZZZZZZZ','x')$q$);

-- 3. run the auction
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select t_expect_fail('cannot present before start', format($q$select present_player(%L)$q$, (select v from ctx where k='a')));
select start_auction((select v::uuid from ctx where k='a'));
select present_player((select v::uuid from ctx where k='a'));   -- seq 1 = "Test Indian A", base 200
select t_assert('current player live with timer', (select timer_ends_at > now() and current_bid_lakh is null from auction_state));

select t_as('11111111-0000-0000-0000-000000000001');
insert into ctx select 'srh', t.id::text from auction_teams t join teams x on x.id=t.team_id where x.code='SRH';
insert into ctx select 'csk', t.id::text from auction_teams t join teams x on x.id=t.team_id where x.code='CSK';
select t_expect_fail('bid below base rejected', format($q$select place_bid(%L,%L,150,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='srh')));
select t_expect_fail('cannot bid for another participant''s team', format($q$select place_bid(%L,%L,200,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')));
insert into ctx values ('bid1', gen_random_uuid()::text);
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='srh'),200,(select v::uuid from ctx where k='bid1'));
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='srh'),200,(select v::uuid from ctx where k='bid1'));  -- retry
select t_assert('retried bid is idempotent', (select count(*) from bids)=1);
select t_expect_fail('cannot outbid yourself', format($q$select place_bid(%L,%L,225,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='srh')));
select t_as('22222222-0000-0000-0000-000000000002');
select t_expect_fail('increment enforced (200->needs 225)', format($q$select place_bid(%L,%L,210,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')));
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),225,gen_random_uuid());
select t_as('11111111-0000-0000-0000-000000000001');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='srh'),250,gen_random_uuid());
select t_as('22222222-0000-0000-0000-000000000002');
select t_expect_fail('purse cap enforced', format($q$select place_bid(%L,%L,99999,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')), 'insufficient purse');

-- 4. pause / resume
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select pause_auction((select v::uuid from ctx where k='a'));
select t_assert('paused: timer frozen into paused_remaining_ms', (select timer_ends_at is null and paused_remaining_ms between 1 and 30000 and status='paused' from auction_state));
select t_as('22222222-0000-0000-0000-000000000002');
select t_expect_fail('bid while paused rejected', format($q$select place_bid(%L,%L,275,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')));
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select resume_auction((select v::uuid from ctx where k='a'));
select t_assert('resumed: deadline restored', (select timer_ends_at > now() and paused_remaining_ms is null and status='running' from auction_state));

-- 5. expiry -> sold (simulate the deadline passing; clients cannot do this, superuser here)
reset role;
update auction_state set timer_ends_at = now() - interval '1 second';
set role authenticated;
select t_as('22222222-0000-0000-0000-000000000002');
select t_expect_fail('bid after expiry rejected', format($q$select place_bid(%L,%L,275,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')));
select t_as('11111111-0000-0000-0000-000000000001');
select t_assert('settle_if_expired sells', settle_if_expired((select v::uuid from ctx where k='a'))='sold');
select t_assert('second settle is a no-op', settle_if_expired((select v::uuid from ctx where k='a'))='noop');
select t_assert('SRH purse deducted 250', (select spent_lakh from auction_teams where id=(select v::uuid from ctx where k='srh'))=250);
select t_assert('SRH squad has 1', (select count(*) from team_squads where auction_team_id=(select v::uuid from ctx where k='srh'))=1);

-- 6. undo / redo of the sale
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select t_assert('undo returns sale', undo_action((select v::uuid from ctx where k='a'))='sale');
select t_assert('purse restored', (select spent_lakh from auction_teams where id=(select v::uuid from ctx where k='srh'))=0);
select t_assert('squad cleared', (select count(*) from team_squads)=0);
select t_assert('player live again w/ bid 250 and fresh timer', (select current_bid_lakh=250 and timer_ends_at>now() from auction_state));
select t_assert('redo returns sale', redo_action((select v::uuid from ctx where k='a'))='sale');
select t_assert('purse re-deducted', (select spent_lakh from auction_teams where id=(select v::uuid from ctx where k='srh'))=250);
select t_assert('undo x2 (sale, bid 250)', undo_action((select v::uuid from ctx where k='a'))='sale' and undo_action((select v::uuid from ctx where k='a'))='bid');
select t_assert('bid 250 voided; current bid back to 225', (select current_bid_lakh from auction_state)=225 and (select is_void from bids where amount_lakh=250));
select t_assert('new action clears redo stack', (select admin_unsold((select v::uuid from ctx where k='a')))='unsold');
select t_expect_fail('redo after new action blocked', format($q$select redo_action(%L)$q$, (select v from ctx where k='a')));
select t_assert('audit rows kept (superseded not deleted)', (select count(*) from auction_action_history where status='superseded')>=1);

-- 7. squad / overseas rules (max_overseas=1, max_squad=3)
reset role;
create or replace function t_ap(a uuid, n text) returns uuid language sql as $$
  select ap.id from auction_players ap join players p on p.id=ap.player_id where ap.auction_id=a and p.full_name=n $$;
set role authenticated;
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select present_player((select v::uuid from ctx where k='a'), t_ap((select v::uuid from ctx where k='a'),'Test Overseas B'));
select t_as('22222222-0000-0000-0000-000000000002');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),200,gen_random_uuid());
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select admin_sell((select v::uuid from ctx where k='a'));
select present_player((select v::uuid from ctx where k='a'), t_ap((select v::uuid from ctx where k='a'),'Test Overseas D'));
select t_as('22222222-0000-0000-0000-000000000002');
select t_expect_fail('overseas limit enforced', format($q$select place_bid(%L,%L,100,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')), 'overseas limit');
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select admin_unsold((select v::uuid from ctx where k='a'));
select present_player((select v::uuid from ctx where k='a'), t_ap((select v::uuid from ctx where k='a'),'Test Indian C'));
select t_as('22222222-0000-0000-0000-000000000002');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),100,gen_random_uuid());
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select admin_sell((select v::uuid from ctx where k='a'));
select present_player((select v::uuid from ctx where k='a'), t_ap((select v::uuid from ctx where k='a'),'Test Indian E'));
select t_as('22222222-0000-0000-0000-000000000002');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='csk'),50,gen_random_uuid());
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select admin_sell((select v::uuid from ctx where k='a'));
select t_assert('CSK squad now 3', (select count(*) from team_squads where auction_team_id=(select v::uuid from ctx where k='csk'))=3);
-- reopen the unsold overseas player; CSK is at max squad
select present_player((select v::uuid from ctx where k='a'), t_ap((select v::uuid from ctx where k='a'),'Test Overseas D'));
select t_as('22222222-0000-0000-0000-000000000002');
select t_expect_fail('squad limit enforced', format($q$select place_bid(%L,%L,100,gen_random_uuid())$q$, (select v from ctx where k='a'),(select v from ctx where k='csk')), 'squad is full');
select t_as('11111111-0000-0000-0000-000000000001');
select place_bid((select v::uuid from ctx where k='a'),(select v::uuid from ctx where k='srh'),100,gen_random_uuid());  -- SRH (0 overseas) may buy it
select t_assert('other team unaffected by CSK limits', (select current_bidder_team_id from auction_state)=(select v::uuid from ctx where k='srh'));

-- 8. direct-write attacks
select t_as('11111111-0000-0000-0000-000000000001');
select t_expect_fail('participant cannot UPDATE purse', $q$update auction_teams set spent_lakh = 0$q$);
select t_expect_fail('participant cannot INSERT bid', $q$insert into bids(auction_id,auction_player_id,auction_team_id,amount_lakh,client_bid_id) select auction_id,id,id,1,gen_random_uuid() from auction_players limit 1$q$);
select t_expect_fail('participant cannot UPDATE auction_state', $q$update auction_state set status='ended'$q$);
select t_expect_fail('participant cannot read undo history', $q$select 1/(select count(*)::int from auction_action_history)$q$);
select t_expect_fail('participant cannot call undo', format($q$select undo_action(%L)$q$, (select v from ctx where k='a')));
select t_expect_fail('participant cannot grant themselves admin', $q$insert into admin_roles(user_id) values ('11111111-0000-0000-0000-000000000001')$q$);
select t_expect_fail('participant cannot call internal helper', $q$select _finalize(gen_random_uuid(),'sold','x')$q$);

-- 9. end
select t_as('aaaaaaaa-0000-0000-0000-000000000001');
select t_expect_fail('cannot end with live player', format($q$select end_auction(%L)$q$, (select v from ctx where k='a')));
select admin_unsold((select v::uuid from ctx where k='a'));
select end_auction((select v::uuid from ctx where k='a'));
select t_assert('ended + invite disabled', (select status from auction_state)='ended' and not (select enabled from auction_invitations));
reset role;
select t_assert('invariant: no negative purses / no double-owned players',
  not exists(select 1 from auction_teams where spent_lakh<0 or spent_lakh>budget_lakh)
  and not exists(select 1 from team_squads group by auction_player_id having count(*)>1)
  and (select sum(spent_lakh) from auction_teams) = coalesce((select sum(price_lakh) from team_squads),0));
