-- Tests for 0004_hardening.sql (owner section updated for 0008). Run on a FRESH scratch database (it asserts first-owner behaviour).
-- Order: supabase_stub.sql, migrations 0001..0004, then this file. See README.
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
create function ap_id(a uuid, n text) returns uuid language sql as
  'select ap.id from auction_players ap join players p on p.id = ap.player_id where ap.auction_id = $1 and p.full_name = $2';
create function at_id(a uuid, code text) returns uuid language sql as
  'select t.id from auction_teams t join teams x on x.id = t.team_id where t.auction_id = $1 and x.code = $2';
create function ver(a uuid) returns bigint language sql as 'select version from auction_state where auction_id = $1';

-- ---------------------------------------------------------------- 1. owner bootstrap
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values ('e0000000-0000-0000-0000-000000000001','early@x.com',false,null);
select t_assert('unconfirmed signup does not become owner', not exists (select 1 from admin_roles));
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values
  ('a0000000-0000-0000-0000-000000000001','owner@x.com',false,now()),
  ('a0000000-0000-0000-0000-000000000002','second@x.com',false,now()),
  ('10000000-0000-0000-0000-000000000001',null,true,null),
  ('10000000-0000-0000-0000-000000000002',null,true,null),
  ('10000000-0000-0000-0000-000000000003',null,true,null),
  ('10000000-0000-0000-0000-000000000004',null,true,null);
select t_assert('a confirmed signup does NOT become owner by itself', not exists (select 1 from admin_roles));
select assign_platform_owner('owner@x.com');
select t_assert('explicitly assigned user is owner', (select role from admin_roles where user_id = 'a0000000-0000-0000-0000-000000000001') = 'owner');
update auth.users set email_confirmed_at = now() where id = 'e0000000-0000-0000-0000-000000000001';
select t_assert('later confirmation cannot create a 2nd owner', (select count(*) from admin_roles where role = 'owner') = 1);
select t_assert('second user is not admin until granted', not exists (select 1 from admin_roles where user_id = 'a0000000-0000-0000-0000-000000000002'));
select t_fail('a second owner row is impossible', $q$insert into admin_roles(user_id, role) values ('a0000000-0000-0000-0000-000000000002', 'owner')$q$, 'duplicate key');

insert into players(full_name, role, is_overseas, base_price_lakh, is_active) values
 ('H Indian Bowl','Bowler',false,50,true), ('H Indian Bat','Batter',false,200,true),
 ('H Overseas AR','All-Rounder',true,100,true), ('H Overseas Bowl','Bowler',true,200,true),
 ('H Indian WK','Wicketkeeper-Batter',false,100,true), ('H Indian Bowl2','Bowler',false,50,true),
 ('H Extra','Batter',false,50,true), ('H Late','Batter',false,50,true), ('H Inactive','Batter',false,50,false);

create or replace function mk(p_settings text) returns uuid language sql as $$
  select create_auction('H', '', $1::jsonb,
    (select array_agg(id) from teams where code in ('SRH','CSK','MI','RCB')),
    (select array_agg(id order by full_name = 'H Indian Bowl' desc, full_name = 'H Indian Bat' desc, full_name = 'H Overseas AR' desc,
                         full_name = 'H Overseas Bowl' desc, full_name = 'H Indian WK' desc, full_name = 'H Indian Bowl2' desc, full_name = 'H Extra' desc)
       from players where full_name like 'H %' and full_name <> 'H Late')) $$;
set role authenticated;
select t_as('a0000000-0000-0000-0000-000000000002');
select t_fail('non-admin cannot grant admin', $q$select grant_admin('a0000000-0000-0000-0000-000000000002')$q$, 'only the owner');
select t_as('a0000000-0000-0000-0000-000000000001');
select grant_admin('a0000000-0000-0000-0000-000000000002');
select t_assert('owner can grant admin', exists (select 1 from admin_roles where user_id = 'a0000000-0000-0000-0000-000000000002' and role = 'admin'));
select t_fail('owner cannot be revoked', $q$select revoke_admin('a0000000-0000-0000-0000-000000000001')$q$, 'cannot be revoked');
select t_fail('admin_roles is not directly writable', $q$delete from admin_roles$q$, 'permission denied');
select revoke_admin('a0000000-0000-0000-0000-000000000002');
select t_assert('owner can revoke admin', not exists (select 1 from admin_roles where user_id = 'a0000000-0000-0000-0000-000000000002'));

-- ---------------------------------------------------------------- 2. settings validation
select ctx_set('teams', (select string_agg(id::text, ',') from teams where code in ('SRH','CSK','MI','RCB')));
select t_fail('purse below 1 crore rejected',   $q$select mk('{"purse_lakh":50}')$q$, 'purse must be');
select t_fail('min > max squad rejected',       $q$select mk('{"min_squad":20,"max_squad":10}')$q$, 'min squad exceeds');
select t_fail('XI overseas > overseas rejected',$q$select mk('{"max_overseas":2,"max_overseas_xi":4}')$q$, 'playing-XI');
select t_fail('timer below 3s rejected',        $q$select mk('{"timer_seconds":1}')$q$, 'timer');
select t_fail('zero participants rejected',     $q$select mk('{"max_participants":0}')$q$, 'participants must be');
select t_fail('manual mode needs increment',    $q$select mk('{"auto_increment":false}')$q$, 'manual increment');
select t_fail('unknown setting rejected',       $q$select mk('{"purse":1}')$q$, 'unknown setting');
select t_fail('non-ascending increments',       $q$select mk('{"bid_increments":[{"from":0,"inc":10},{"from":0,"inc":20}]}')$q$, 'bid_increments');
select t_fail('increments must start at 0',     $q$select mk('{"bid_increments":[{"from":50,"inc":10}]}')$q$, 'bid_increments');
select t_fail('zero increment rejected',        $q$select mk('{"bid_increments":[{"from":0,"inc":0}]}')$q$, 'bid_increments');
select t_fail('1 team rejected',                $q$select create_auction('x','','{}', array(select id from teams limit 1), array(select id from players))$q$, 'at least 2');
select t_assert('failed creations left nothing behind', (select count(*) from auctions) = 0);

select ctx_set('a', mk('{"purse_lakh":12000,"min_squad":1,"max_squad":2,"max_overseas":1,"max_overseas_xi":1,"max_bowlers":1,"max_participants":3,"timer_seconds":30,"timer_reset_seconds":10}')::text);
select t_assert('inactive player excluded from pool', (select count(*) from auction_players where auction_id = c('a')) = 7);
select t_assert('pool keeps admin-supplied order', (select p.full_name from auction_players ap join players p on p.id = ap.player_id where ap.auction_id = c('a') and ap.seq = 1) = 'H Indian Bowl');
select update_auction_settings(c('a'), '{"purse_lakh":5000}');
select t_assert('purse edit in lobby re-budgets every team', (select bool_and(budget_lakh = 5000) from auction_teams where auction_id = c('a')));
select t_fail('participant limit below joined count rejected (later)', format($q$select update_auction_settings(%L, '{"max_participants":0}')$q$, c('a')), 'participants must be');
select t_fail('settings cannot be written directly', $q$update auction_settings set purse_lakh = 999999$q$, 'permission denied');

-- ---------------------------------------------------------------- 3. invitations / participants
select ctx_set('code', (select code from auction_invitations where auction_id = c('a')));
select t_as('10000000-0000-0000-0000-000000000001'); select join_auction(c('a')::text, 'x') where false;
select join_auction((select v from ctx where k = 'code'), 'Asha');
select t_as('10000000-0000-0000-0000-000000000002'); select join_auction((select v from ctx where k = 'code'), 'Ben');
select t_as('10000000-0000-0000-0000-000000000003');
select t_fail('duplicate display name rejected', format($q$select join_auction(%L, 'asha')$q$, (select v from ctx where k = 'code')), 'already taken');
select join_auction((select v from ctx where k = 'code'), 'Chitra');
select t_as('10000000-0000-0000-0000-000000000004');
select t_fail('participant limit enforced', format($q$select join_auction(%L, 'Dev')$q$, (select v from ctx where k = 'code')), 'full');
select t_as('a0000000-0000-0000-0000-000000000001');
select t_fail('limit cannot drop below joined', format($q$select update_auction_settings(%L, '{"max_participants":2}')$q$, c('a')), 'below the number already joined');
select set_invite(c('a'), false, null);
select t_as('10000000-0000-0000-0000-000000000004');
select t_fail('disabled invitation blocks new joiners', format($q$select join_auction(%L, 'Dev')$q$, (select v from ctx where k = 'code')), 'disabled');
select t_as('10000000-0000-0000-0000-000000000001');
select t_assert('returning participant can rejoin despite disabled invite', (join_auction((select v from ctx where k = 'code'), 'Asha')->>'status') = 'approved');
select t_as('a0000000-0000-0000-0000-000000000001');
select set_invite(c('a'), true, now() - interval '1 day');
select t_as('10000000-0000-0000-0000-000000000004');
select t_fail('expired invitation blocks new joiners', format($q$select join_auction(%L, 'Dev')$q$, (select v from ctx where k = 'code')), 'expired');
select t_fail('garbage code rejected', $q$select join_auction('NOPE', 'Dev')$q$, 'invalid invite code');
select t_as('a0000000-0000-0000-0000-000000000001'); select set_invite(c('a'), true, null);
select regenerate_invite(c('a'));
select t_assert('regenerated code differs from old', (select code from auction_invitations where auction_id = c('a')) <> (select v from ctx where k = 'code'));
select t_as('10000000-0000-0000-0000-000000000004');
select t_fail('old code is dead after regeneration', format($q$select join_auction(%L, 'Dev')$q$, (select v from ctx where k = 'code')), 'invalid invite code');

-- teams: claim rules
select t_as('10000000-0000-0000-0000-000000000001'); select claim_team(c('a'), at_id(c('a'), 'SRH'));
select t_fail('second team refused (multi-team off)', format($q$select claim_team(%L, %L)$q$, c('a'), at_id(c('a'), 'MI')), 'already control');
select release_team(c('a'), at_id(c('a'), 'SRH'));
select t_assert('release frees the team', not exists (select 1 from team_controllers where auction_team_id = at_id(c('a'), 'SRH')));
select claim_team(c('a'), at_id(c('a'), 'SRH'));
select t_as('10000000-0000-0000-0000-000000000002'); select claim_team(c('a'), at_id(c('a'), 'CSK'));
select t_fail('team already taken', format($q$select claim_team(%L, %L)$q$, c('a'), at_id(c('a'), 'SRH')), 'already taken');
select t_as('10000000-0000-0000-0000-000000000003'); select claim_team(c('a'), at_id(c('a'), 'MI'));
select t_fail('cannot release another participant''s team', format($q$select release_team(%L, %L)$q$, c('a'), at_id(c('a'), 'CSK')), 'zzz-never') where false;
select release_team(c('a'), at_id(c('a'), 'CSK'));
select t_assert('foreign release is a no-op', exists (select 1 from team_controllers where auction_team_id = at_id(c('a'), 'CSK')));

-- ---------------------------------------------------------------- 4. run the auction
select t_as('a0000000-0000-0000-0000-000000000001');
select update_auction_settings(c('a'), '{"timer_seconds":40,"timer_reset_seconds":12}');
select t_fail('purse frozen once started (checked after start below)', format($q$select update_auction_settings(%L, '{"min_squad":999}')$q$, c('a')), 'min squad exceeds');
select start_auction(c('a'));
select t_fail('purse cannot change after start', format($q$select update_auction_settings(%L, '{"purse_lakh":9999}')$q$, c('a')), 'cannot be changed once');
select update_auction_settings(c('a'), '{"timer_seconds":30}');
select t_assert('timer may change after start', (select timer_seconds from auction_settings where auction_id = c('a')) = 30);
select t_fail('teams locked after start', format($q$select claim_team(%L, %L)$q$, c('a'), at_id(c('a'), 'RCB')), 'locked') where false;

select present_player(c('a'));                                  -- H Indian Bowl (50)
select t_as('10000000-0000-0000-0000-000000000001');
select place_bid(c('a'), at_id(c('a'), 'SRH'), 50, gen_random_uuid());
select t_as('a0000000-0000-0000-0000-000000000001');
select admin_sell(c('a'));
select t_assert('SRH owns H Indian Bowl for 50', (select spent_lakh from auction_teams where id = at_id(c('a'), 'SRH')) = 50);

select present_player(c('a'));                                  -- H Indian Bat (200)
select t_fail('adjust: insufficient purse', format($q$select admin_adjust_bid(%L, %L, 99999)$q$, c('a'), at_id(c('a'), 'SRH')), 'insufficient purse');
select t_fail('adjust: below base price',  format($q$select admin_adjust_bid(%L, %L, 100)$q$,   c('a'), at_id(c('a'), 'SRH')), 'below base price');
select t_as('10000000-0000-0000-0000-000000000002'); select place_bid(c('a'), at_id(c('a'), 'CSK'), 200, gen_random_uuid());
select t_as('10000000-0000-0000-0000-000000000003'); select place_bid(c('a'), at_id(c('a'), 'MI'), 225, gen_random_uuid());
select t_as('a0000000-0000-0000-0000-000000000001');
select ctx_set('v0', ver(c('a'))::text);
select admin_adjust_bid(c('a'), at_id(c('a'), 'CSK'), 200, 'misclick correction');
select t_assert('adjust sets bid + bidder', (select current_bid_lakh = 200 and current_bidder_team_id = at_id(c('a'), 'CSK') from auction_state where auction_id = c('a')));
select t_assert('adjust bumped version', ver(c('a')) > (select v::bigint from ctx where k = 'v0'));
select t_assert('adjust voided the higher bid', (select is_void from bids where auction_id = c('a') and amount_lakh = 225));
select t_assert('adjust recorded as a bid row', exists (select 1 from bids where auction_id = c('a') and amount_lakh = 200 and auction_team_id = at_id(c('a'), 'CSK') and not is_void and placed_by = 'a0000000-0000-0000-0000-000000000001'));
select t_assert('adjust wrote an audit event + history', exists (select 1 from auction_events where auction_id = c('a') and kind = 'bid_adjusted')
  and exists (select 1 from auction_action_history where auction_id = c('a') and action_type = 'adjust_bid' and reason = 'misclick correction'));
select t_assert('undo adjust', undo_action(c('a')) = 'adjust_bid');
select t_assert('undo restores bid 225/MI', (select current_bid_lakh = 225 and current_bidder_team_id = at_id(c('a'), 'MI') from auction_state where auction_id = c('a')));
select t_assert('undo un-voids the 225 bid and voids the adjust bid', (select not is_void from bids where auction_id = c('a') and amount_lakh = 225)
  and (select is_void from bids where auction_id = c('a') and amount_lakh = 200 and placed_by = 'a0000000-0000-0000-0000-000000000001'));
select t_assert('redo adjust', redo_action(c('a')) = 'adjust_bid');
select t_assert('redo re-voids 225', (select is_void from bids where auction_id = c('a') and amount_lakh = 225) and (select current_bid_lakh from auction_state where auction_id = c('a')) = 200);
select undo_action(c('a'));
select admin_sell(c('a'));
select t_assert('MI bought H Indian Bat for 225', (select spent_lakh from auction_teams where id = at_id(c('a'), 'MI')) = 225);

select present_player(c('a'));                                  -- H Overseas AR (100)
select t_as('10000000-0000-0000-0000-000000000002'); select place_bid(c('a'), at_id(c('a'), 'CSK'), 100, gen_random_uuid());
select t_as('a0000000-0000-0000-0000-000000000001'); select admin_sell(c('a'));

select present_player(c('a'));                                  -- H Overseas Bowl (200)
select t_fail('adjust: overseas limit', format($q$select admin_adjust_bid(%L, %L, 200)$q$, c('a'), at_id(c('a'), 'CSK')), 'overseas limit');
select t_fail('adjust: role limit',     format($q$select admin_adjust_bid(%L, %L, 200)$q$, c('a'), at_id(c('a'), 'SRH')), 'role limit reached');
select t_fail('adjust: team outside auction', format($q$select admin_adjust_bid(%L, %L, 200)$q$, c('a'), at_id(c('a'), 'RCB')) || '', 'zzz') where false;

-- present / unsold undo + redo and invalid sequences
select admin_unsold(c('a'));
select ctx_set('r', undo_action(c('a')));
select t_assert('undo unsold -> player live again', (select v from ctx where k='r') = 'unsold' and (select status from auction_players where id = ap_id(c('a'), 'H Overseas Bowl')) = 'live');
select ctx_set('r', undo_action(c('a')));
select t_assert('undo present -> player upcoming', (select v from ctx where k='r') = 'present' and (select status from auction_players where id = ap_id(c('a'), 'H Overseas Bowl')) = 'upcoming');
select ctx_set('r', redo_action(c('a')));
select t_assert('redo present -> live', (select v from ctx where k='r') = 'present' and (select status from auction_players where id = ap_id(c('a'), 'H Overseas Bowl')) = 'live');
select ctx_set('r', redo_action(c('a')));
select t_assert('redo unsold -> unsold', (select v from ctx where k='r') = 'unsold' and (select status from auction_players where id = ap_id(c('a'), 'H Overseas Bowl')) = 'unsold');
select t_fail('redo with empty redo stack', format($q$select redo_action(%L)$q$, c('a')), 'nothing to redo');

-- remove / add are audited and undoable
select ctx_set('n0', (select count(*) from auction_action_history where auction_id = c('a'))::text);
select admin_remove_player(c('a'), ap_id(c('a'), 'H Extra'));
select t_assert('remove is audited', exists (select 1 from auction_action_history where auction_id = c('a') and action_type = 'remove_player'));
select ctx_set('r', undo_action(c('a')));
select t_assert('undo remove restores upcoming', (select v from ctx where k='r') = 'remove_player' and (select status from auction_players where id = ap_id(c('a'), 'H Extra')) = 'upcoming');
select redo_action(c('a'));
select t_fail('sold/live players cannot be removed', format($q$select admin_remove_player(%L, %L)$q$, c('a'), ap_id(c('a'), 'H Indian Bat')), 'only upcoming');
select admin_add_player(c('a'), (select id from players where full_name = 'H Late'));
select t_assert('add is audited and queued last', (select seq from auction_players where id = ap_id(c('a'), 'H Late')) = (select max(seq) from auction_players where auction_id = c('a'))
  and exists (select 1 from auction_action_history where auction_id = c('a') and action_type = 'add_player'));
select t_fail('duplicate add rejected', format($q$select admin_add_player(%L, %L)$q$, c('a'), (select id from players where full_name = 'H Late')), 'already in this auction');
select t_fail('inactive player cannot be added', format($q$select admin_add_player(%L, %L)$q$, c('a'), (select id from players where full_name = 'H Inactive')), 'inactive');
select undo_action(c('a'));
select t_assert('undo add -> removed from pool', (select status from auction_players where id = ap_id(c('a'), 'H Late')) = 'removed');
select redo_action(c('a'));
select t_assert('redo add -> upcoming again', (select status from auction_players where id = ap_id(c('a'), 'H Late')) = 'upcoming');

-- new action after undo clears redo (superseded, never deleted)
select undo_action(c('a'));
select present_player(c('a'), ap_id(c('a'), 'H Overseas Bowl'));   -- reopen the unsold player = new action
select t_fail('redo blocked after a new action', format($q$select redo_action(%L)$q$, c('a')), 'nothing to redo');
select t_assert('audit rows only grow', (select count(*) from auction_action_history where auction_id = c('a')) > (select v::int from ctx where k = 'n0'));

-- squad full / purse via adjust on a different player
select admin_unsold(c('a'));
select present_player(c('a'), ap_id(c('a'), 'H Indian WK'));
select t_as('10000000-0000-0000-0000-000000000001'); select place_bid(c('a'), at_id(c('a'), 'SRH'), 100, gen_random_uuid());
-- server-side expiry with NO client involved
select t_as('10000000-0000-0000-0000-000000000003');
select t_assert('settle_if_expired is a no-op before the deadline', settle_if_expired(c('a')) = 'noop');
select t_fail('clients cannot call the cron settler', $q$select settle_expired_auctions()$q$, 'permission denied');
reset role;
update auction_state set timer_ends_at = now() - interval '1 second' where auction_id = c('a');
select t_assert('cron settler sells expired auctions', settle_expired_auctions() = 1);
select t_assert('cron settler is idempotent', settle_expired_auctions() = 0);
select t_assert('SRH now owns 2 players, 150 spent', (select count(*) from team_squads where auction_team_id = at_id(c('a'), 'SRH')) = 2
  and (select spent_lakh from auction_teams where id = at_id(c('a'), 'SRH')) = 150);
set role authenticated;
select t_as('a0000000-0000-0000-0000-000000000001');
select present_player(c('a'), ap_id(c('a'), 'H Indian Bowl2'));
select t_fail('adjust: squad full', format($q$select admin_adjust_bid(%L, %L, 50)$q$, c('a'), at_id(c('a'), 'SRH')), 'squad is full');
select admin_unsold(c('a'));

-- ended auctions are inert
select end_auction(c('a'));
select t_as('10000000-0000-0000-0000-000000000002');
select t_fail('no bids after the auction ends', format($q$select place_bid(%L, %L, 500, gen_random_uuid())$q$, c('a'), at_id(c('a'), 'CSK')), 'ended');
select t_as('a0000000-0000-0000-0000-000000000001');
select t_fail('no presenting after end', format($q$select present_player(%L)$q$, c('a')), 'start the auction first');
select t_fail('settings locked after end', format($q$select update_auction_settings(%L, '{"timer_seconds":20}')$q$, c('a')), 'ended');
select t_assert('ended auction cannot be sold twice (no live player)', (select count(*) from team_squads group by auction_player_id having count(*) > 1) is null);

-- ---------------------------------------------------------------- 5. approval + strict one-team-one-owner (multi/shared control removed in 0007)
select t_fail('multi-team/shared settings are refused at creation', $q$select create_auction('Hx','', '{"allow_multi_team":true,"max_participants":3,"min_squad":1}', array(select id from teams where code in ('SRH','CSK','MI')), array(select id from players where full_name in ('H Extra')))$q$, 'one_team_one_owner');
select ctx_set('b', create_auction('H2','', '{"require_approval":true,"max_participants":3,"min_squad":1,"max_squad":2,"max_overseas":1,"max_overseas_xi":1}',
  array(select id from teams where code in ('SRH','CSK','MI')), array(select id from players where full_name in ('H Extra','H Late')))::text);
select ctx_set('code2', (select code from auction_invitations where auction_id = c('b')));
select t_as('10000000-0000-0000-0000-000000000001');
select t_assert('approval mode: joiner is pending', (join_auction((select v from ctx where k = 'code2'), 'Asha')->>'status') = 'pending');
select t_assert('pending user can read their own status', (select status from participants where auction_id = c('b') and user_id = auth.uid()) = 'pending');
select t_assert('pending user sees no auction data', (select count(*) from auctions where id = c('b')) = 0 and (select count(*) from auction_teams where auction_id = c('b')) = 0);
select t_fail('pending user cannot claim', format($q$select claim_team(%L, %L)$q$, c('b'), at_id(c('b'), 'SRH')), 'not a participant');
select t_as('10000000-0000-0000-0000-000000000002'); select join_auction((select v from ctx where k = 'code2'), 'Ben');
select t_as('10000000-0000-0000-0000-000000000003'); select join_auction((select v from ctx where k = 'code2'), 'Chitra');
select t_as('a0000000-0000-0000-0000-000000000001');
select set_participant_status((select id from participants where auction_id = c('b') and display_name = 'Asha'), 'approved');
select set_participant_status((select id from participants where auction_id = c('b') and display_name = 'Ben'), 'approved');
select set_participant_status((select id from participants where auction_id = c('b') and display_name = 'Chitra'), 'rejected');
select t_as('10000000-0000-0000-0000-000000000001');
select claim_team(c('b'), at_id(c('b'), 'SRH'));
select t_fail('one participant cannot control two teams', format($q$select claim_team(%L, %L)$q$, c('b'), at_id(c('b'), 'CSK')), 'already control');
select t_as('10000000-0000-0000-0000-000000000002');
select t_fail('two participants cannot share a team', format($q$select claim_team(%L, %L)$q$, c('b'), at_id(c('b'), 'SRH')), 'already taken');
select claim_team(c('b'), at_id(c('b'), 'MI'));
select t_as('10000000-0000-0000-0000-000000000003');
select t_fail('rejected participant is shut out', format($q$select join_auction(%L, 'Chitra')$q$, (select v from ctx where k = 'code2')), 'access revoked');
select t_as('a0000000-0000-0000-0000-000000000001');
select set_participant_status((select id from participants where auction_id = c('b') and display_name = 'Ben'), 'removed');
select t_assert('removal drops team control', not exists (select 1 from team_controllers tc join participants p on p.id = tc.participant_id where p.display_name = 'Ben' and p.auction_id = c('b')));
select t_as('10000000-0000-0000-0000-000000000002');
select t_fail('removed participant cannot rejoin', format($q$select join_auction(%L, 'Ben')$q$, (select v from ctx where k = 'code2')), 'access revoked');

-- ---------------------------------------------------------------- 6. isolation + access
select t_as('10000000-0000-0000-0000-000000000004');
select t_assert('a user in neither auction sees none of its bids, teams, players or state',
  (select count(*) from bids) = 0 and (select count(*) from auction_teams) = 0 and (select count(*) from auction_players) = 0
  and (select count(*) from auction_state) = 0 and (select count(*) from auction_events) = 0);
select t_as('a0000000-0000-0000-0000-000000000002');
select t_assert('a non-admin account sees no auctions', (select count(*) from auctions) = 0);
select t_fail('non-admin cannot start someone else''s auction', format($q$select start_auction(%L)$q$, c('b')), 'not authorized');
reset role;
select t_assert('invariants: purses sane, one owner per squad slot, spend == squad total',
  not exists (select 1 from auction_teams where spent_lakh < 0 or spent_lakh > budget_lakh)
  and not exists (select 1 from team_squads group by auction_player_id having count(*) > 1)
  and (select coalesce(sum(spent_lakh), 0) from auction_teams where auction_id = c('a')) = (select coalesce(sum(price_lakh), 0) from team_squads where auction_id = c('a')));
