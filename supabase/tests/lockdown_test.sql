-- Tests for 0007_master_data_lockdown.sql and 0008_explicit_owner.sql. Run on a FRESH scratch database:
--   supabase_stub.sql, migrations 0001..0007, then this file (see README).
-- Simulates what the Supabase REST API does: SET ROLE authenticated + request.uid.
\set ON_ERROR_STOP on
create temp table ctx(k text primary key, v text);
grant all on ctx to public;
create function c(k text) returns uuid language sql as 'select v::uuid from ctx where k = $1';
create function ctx_set(k text, v text) returns void language sql as 'insert into ctx values ($1,$2) on conflict (k) do update set v = excluded.v';
create function t_as(u text) returns void language plpgsql as $$ begin perform set_config('request.uid', u, false); end $$;
create function t_assert(label text, cond boolean) returns void language plpgsql as $$
begin if cond is true then raise notice 'PASS: %', label; else raise exception 'FAIL: %', label; end if; end $$;
create function t_fail(label text, q text, pat text) returns void language plpgsql as $$
begin
  begin execute q; raise exception 'FAIL (no error): %', label;
  exception when others then
    if sqlerrm like 'FAIL (no error)%' then raise; end if;
    if sqlerrm ilike '%' || pat || '%' then raise notice 'PASS: % -> %', label, sqlerrm;
    else raise exception 'FAIL (wrong error): % -> % (wanted %)', label, sqlerrm, pat; end if;
  end;
end $$;
grant execute on function c(text), ctx_set(text,text), t_as(text), t_assert(text,boolean), t_fail(text,text,text) to public;   -- helpers only: never re-grant the app's functions

-- fixtures (as superuser): owner, two group admins, 4 anonymous participants
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values
  ('a0000000-0000-0000-0000-000000000001','owner@x.com',false,now()),
  ('a0000000-0000-0000-0000-00000000000a','adminA@x.com',false,now()),
  ('a0000000-0000-0000-0000-00000000000b','adminB@x.com',false,now()),
  ('10000000-0000-0000-0000-000000000001',null,true,null),
  ('10000000-0000-0000-0000-000000000002',null,true,null),
  ('10000000-0000-0000-0000-000000000003',null,true,null),
  ('10000000-0000-0000-0000-000000000004',null,true,null);
select assign_platform_owner('owner@x.com');   -- 0008: the owner is established explicitly, never by sign-up
insert into admin_roles(user_id, role, granted_by) values
  ('a0000000-0000-0000-0000-00000000000a','admin','a0000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-00000000000b','admin','a0000000-0000-0000-0000-000000000001');
insert into players(full_name, role, is_overseas, base_price_lakh, player_code) values
  ('Test Alpha','Batter',false,50,'IPL2025_T01'), ('Test Beta','Bowler',true,100,'IPL2025_T02');
select ctx_set('p1', (select id::text from players where player_code='IPL2025_T01'));

-- ================================================================ master player data is read-only
set role authenticated;
select t_as('a0000000-0000-0000-0000-00000000000a');
select t_assert('group admin CAN read players', (select count(*) from players) >= 2);
select t_fail('group admin cannot INSERT a player', $q$insert into players(full_name, role, is_overseas, base_price_lakh) values ('Hacker','Batter',false,10)$q$, 'permission denied');
select t_fail('group admin cannot UPDATE a player', $q$update players set base_price_lakh = 1 where player_code='IPL2025_T01'$q$, 'permission denied');
select t_fail('group admin cannot DELETE a player', $q$delete from players where player_code='IPL2025_T01'$q$, 'permission denied');
select t_fail('group admin cannot change image_path', $q$update players set image_path = 'evil.jpg'$q$, 'permission denied');
select t_fail('group admin cannot INSERT a team', $q$insert into teams(code,name,primary_color) values ('ZZZ','Fake','#000')$q$, 'permission denied');
select t_fail('group admin cannot UPDATE a team', $q$update teams set name = 'x'$q$, 'permission denied');
select t_fail('group admin cannot TRUNCATE players', $q$truncate players$q$, 'permission denied');
select t_fail('import RPC no longer exists', $q$select import_ipl_2025_players('[]'::jsonb)$q$, 'does not exist');

select t_as('a0000000-0000-0000-0000-000000000001');   -- even the owner has no API write path
select t_fail('owner cannot UPDATE players through the API either', $q$update players set base_price_lakh = 1$q$, 'permission denied');

select t_as('10000000-0000-0000-0000-000000000001');   -- anonymous participant
select t_assert('participant CAN read players', (select count(*) from players) >= 2);
select t_fail('participant cannot UPDATE players', $q$update players set base_price_lakh = 1$q$, 'permission denied');
select t_fail('participant cannot DELETE players', $q$delete from players$q$, 'permission denied');
reset role;

-- ================================================================ independent auctions
set role authenticated;
select t_as('a0000000-0000-0000-0000-00000000000a');
select ctx_set('A', create_auction('Group A','', '{"min_squad":1,"max_participants":10}', array(select id from teams order by code limit 10), array(select id from players where player_code in ('IPL2025_T01','IPL2025_T02')))::text);
select t_as('a0000000-0000-0000-0000-00000000000b');
select ctx_set('B', create_auction('Group B','', '{"min_squad":1,"max_participants":10}', array(select id from teams order by code limit 10), array(select id from players where player_code in ('IPL2025_T01','IPL2025_T02')))::text);
reset role;
select ctx_set('codeA', (select code from auction_invitations where auction_id = c('A')));
select ctx_set('codeB', (select code from auction_invitations where auction_id = c('B')));

set role authenticated;
select t_as('a0000000-0000-0000-0000-00000000000b');
select t_assert('admin B cannot see auction A', (select count(*) from auctions where id = c('A')) = 0);
select t_assert('admin B cannot see A invitations', (select count(*) from auction_invitations where auction_id = c('A')) = 0);
select t_fail('admin B cannot start A', format($q$select start_auction(%L)$q$, c('A')), 'not authorized');
select t_fail('admin B cannot change A settings', format($q$select update_auction_settings(%L, '{"timer_seconds":10}')$q$, c('A')), 'not authorized');
select t_fail('admin B cannot add players to A', format($q$select admin_add_player(%L, %L)$q$, c('A'), c('p1')), 'not authorized');
reset role;

-- ================================================================ participant identity
set role authenticated;
select t_as('10000000-0000-0000-0000-000000000001'); select ctx_set('j1', join_auction((select v from ctx where k='codeA'), 'Rakesh')::text);
select t_as('10000000-0000-0000-0000-000000000002'); select ctx_set('j2', join_auction((select v from ctx where k='codeA'), 'Rushi')::text);
select t_as('10000000-0000-0000-0000-000000000003'); select ctx_set('j3', join_auction((select v from ctx where k='codeA'), 'Asha')::text);
reset role;
select t_assert('three joins create three participant rows', (select count(*) from participants where auction_id = c('A')) = 3);
select t_assert('each participant keeps their own name',
  (select string_agg(display_name, ',' order by display_name) from participants where auction_id = c('A')) = 'Asha,Rakesh,Rushi');
select t_assert('each participant has a distinct user_id', (select count(distinct user_id) from participants where auction_id = c('A')) = 3);
select t_assert('first join reports returning=false', (select v::jsonb->>'returning' from ctx where k='j2') = 'false');
set role authenticated;
select t_as('10000000-0000-0000-0000-000000000001');
-- same browser/session tries to join again as "Rushi": the stored identity wins and is REPORTED
select t_assert('rejoin reports the stored name and returning=true',
  (select join_auction((select v from ctx where k='codeA'), 'Rushi')->>'display_name') = 'Rakesh'
  and (select join_auction((select v from ctx where k='codeA'), 'Rushi')->>'returning') = 'true');
select t_assert('participant sees every name in own auction', (select count(*) from participants where auction_id = c('A')) = 3);
select t_assert('participant cannot see another auction', (select count(*) from participants where auction_id = c('B')) = 0);
reset role;
set role authenticated;
select t_as('10000000-0000-0000-0000-000000000004');
select t_fail('display name already used is refused', format($q$select join_auction(%L, 'RUSHI')$q$, (select v from ctx where k='codeA')), 'already taken');
reset role;

-- ================================================================ team ownership
set role authenticated;
select t_as('10000000-0000-0000-0000-000000000001');
select claim_team(c('A'), (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='CSK'));
select t_fail('same participant cannot claim a second team',
  format($q$select claim_team(%L, %L)$q$, c('A'), (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='MI')), 'already control a team');
select t_as('10000000-0000-0000-0000-000000000002');
select t_fail('second participant cannot take an occupied team',
  format($q$select claim_team(%L, %L)$q$, c('A'), (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='CSK')), 'already taken');
select t_fail('direct INSERT into team_controllers is denied',
  format($q$insert into team_controllers(auction_team_id, participant_id) values (%L, %L)$q$,
    (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='MI'), (select id from participants where auction_id=c('A') and display_name='Rushi')), 'permission denied');
reset role;

-- table-level backstop: even a role that bypasses claim_team cannot double-assign
select t_fail('unique index blocks two owners for one team',
  format($q$insert into team_controllers(auction_team_id, participant_id) values (%L, %L)$q$,
    (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='CSK'), (select id from participants where auction_id=c('A') and display_name='Rushi')), 'duplicate key');
select t_fail('unique index blocks two teams for one participant',
  format($q$insert into team_controllers(auction_team_id, participant_id) values (%L, %L)$q$,
    (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='MI'), (select id from participants where auction_id=c('A') and display_name='Rakesh')), 'duplicate key');
select t_fail('multi/shared team settings cannot be switched on', $q$update auction_settings set allow_multi_team = true$q$, 'one_team_one_owner');

-- release + re-claim by someone else, and a participant cannot release another's team
set role authenticated;
select t_as('10000000-0000-0000-0000-000000000002');
select release_team(c('A'), (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='CSK'));
reset role;
select t_assert('another participant cannot release your team', (select count(*) from team_controllers) = 1);
set role authenticated;
select t_as('10000000-0000-0000-0000-000000000001');
select release_team(c('A'), (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='CSK'));
select t_as('10000000-0000-0000-0000-000000000002');
select claim_team(c('A'), (select t.id from auction_teams t join teams x on x.id=t.team_id where t.auction_id=c('A') and x.code='CSK'));
reset role;
select t_assert('released team is claimable by someone else',
  (select p.display_name from team_controllers tc join participants p on p.id=tc.participant_id) = 'Rushi');

-- ================================================================ same player, two auctions
select t_assert('same master player is in both auctions', (select count(*) from auction_players where player_id = c('p1')) = 2);
update auction_players set status = 'removed' where auction_id = c('A') and player_id = c('p1');
select t_assert('removing in auction A leaves auction B untouched',
  (select status from auction_players where auction_id = c('B') and player_id = c('p1')) = 'upcoming');
select t_assert('master player row carries no auction state',
  not exists (select 1 from information_schema.columns where table_name='players' and column_name in ('status','sold_to','sold_price_lakh','sold_price')));

-- ================================================================ explicit owner assignment (0008)
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values
  ('c0000000-0000-0000-0000-000000000001','rando@x.com',false,now()),
  ('c0000000-0000-0000-0000-000000000002','unconfirmed@x.com',false,null);
select t_assert('a confirmed sign-up gets a profile but NO role',
  exists (select 1 from profiles where id='c0000000-0000-0000-0000-000000000001')
  and not exists (select 1 from admin_roles where user_id='c0000000-0000-0000-0000-000000000001'));
select t_assert('exactly one owner exists', (select count(*) from admin_roles where role='owner') = 1);
set role authenticated;
select t_as('c0000000-0000-0000-0000-000000000001');
select t_fail('ordinary user cannot insert an admin role', $q$insert into admin_roles(user_id, role) values ('c0000000-0000-0000-0000-000000000001','owner')$q$, 'permission denied');
select t_fail('ordinary user cannot promote themselves via update', $q$update admin_roles set role='owner'$q$, 'permission denied');
select t_fail('ordinary user cannot call assign_platform_owner', $q$select assign_platform_owner('rando@x.com', true)$q$, 'permission denied');
select t_fail('ordinary user cannot call grant_admin', $q$select grant_admin('c0000000-0000-0000-0000-000000000001')$q$, 'only the owner');
select t_fail('ordinary user cannot create an auction (RPC)', $q$select create_auction('X','', '{}', array[]::uuid[], array[]::uuid[])$q$, 'not authorized');
select t_as('a0000000-0000-0000-0000-00000000000a');   -- a group administrator
select t_fail('group admin cannot call assign_platform_owner', $q$select assign_platform_owner('adminA@x.com', true)$q$, 'permission denied');
select t_fail('group admin cannot grant admin to others', $q$select grant_admin('c0000000-0000-0000-0000-000000000001')$q$, 'only the owner');
select t_fail('group admin cannot write admin_roles', $q$update admin_roles set role='owner' where user_id = auth.uid()$q$, 'permission denied');
reset role;

select t_fail('assign refuses while another owner exists', $q$select assign_platform_owner('adminA@x.com')$q$, 'owner already exists');
select t_fail('assign refuses an unconfirmed e-mail', $q$select assign_platform_owner('unconfirmed@x.com', true)$q$, 'not been confirmed');
select t_fail('assign refuses an unknown e-mail', $q$select assign_platform_owner('nobody@x.com', true)$q$, 'no account');
select t_fail('assign refuses an anonymous user (no e-mail)', $q$select assign_platform_owner('', true)$q$, 'no account');

-- only service_role may run it; an explicit transfer demotes the old owner and keeps exactly one owner
set role service_role;
select assign_platform_owner('adminA@x.com', true);
reset role;
select t_assert('transfer made adminA the single owner',
  (select count(*) from admin_roles where role='owner') = 1
  and (select role from admin_roles where user_id='a0000000-0000-0000-0000-00000000000a') = 'owner');
select t_assert('previous owner stays an ordinary administrator', (select role from admin_roles where user_id='a0000000-0000-0000-0000-000000000001') = 'admin');
set role authenticated;
select t_as('a0000000-0000-0000-0000-000000000001');   -- ex-owner is now just a group admin: no longer sees other groups
select t_assert('demoted owner can no longer see auction B', (select count(*) from auctions where id = c('B')) = 0);
reset role;

select 'ALL 0007 + 0008 TESTS PASSED' as result;
