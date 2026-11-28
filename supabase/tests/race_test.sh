#!/bin/sh
# Real parallel-session tests. Needs two FRESH scratch databases (names passed in) with migrations applied.
# usage: HOST=/var/tmp/pgt PORT=54329 ./race_test.sh owner_db claim_db
H=${HOST:-localhost}; PT=${PORT:-5432}; OWN=$1; CLM=$2
q() { psql -h "$H" -p "$PT" -U postgres -q -X -t -A "$@"; }

echo "== owner assignment race: two simultaneous assign_platform_owner calls for different people"
q -d $OWN <<'SQL' >/dev/null
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values ('a0000000-0000-0000-0000-0000000000a1','a@x.com',false,now()),('a0000000-0000-0000-0000-0000000000b2','b@x.com',false,now());
SQL
echo "owners before any assignment: $(q -d $OWN -c "select count(*) from admin_roles where role='owner'") (expect 0)"
( q -d $OWN -c "select assign_platform_owner('a@x.com')" 2>&1 | head -1 ) &
( q -d $OWN -c "select assign_platform_owner('b@x.com')" 2>&1 | head -1 ) &
wait
echo "owners after: $(q -d $OWN -c "select count(*) from admin_roles where role='owner'") (expect 1)"

echo "== simultaneous team claims + simultaneous settlement"
D="-d $CLM"
q $D <<'SQL' >/dev/null
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values ('a0000000-0000-0000-0000-0000000000c1','c@x.com',false,now());
select assign_platform_owner('c@x.com');
insert into players(full_name,role,is_overseas,base_price_lakh) values ('Race Player','Batter',false,200);
SQL
for i in 1 2 3 4 5 6; do q $D -c "insert into auth.users(id,is_anonymous) values ('b0000000-0000-0000-0000-00000000000$i',true)"; done >/dev/null
A=$(q $D -c "set role authenticated; select set_config('request.uid','a0000000-0000-0000-0000-0000000000c1',false); select create_auction('Race','','{\"min_squad\":1,\"max_participants\":6,\"max_overseas_xi\":4}', array(select id from teams limit 4), array(select id from players where full_name='Race Player'));" | tail -1)
CODE=$(q $D -c "select code from auction_invitations where auction_id='$A'")
for i in 1 2 3 4 5 6; do q $D -c "set role authenticated; select set_config('request.uid','b0000000-0000-0000-0000-00000000000$i',false); select join_auction('$CODE','P$i');" >/dev/null; done
T=$(q $D -c "select id from auction_teams where auction_id='$A' order by id limit 1")
GO=$(( $(date +%s) + 2 )); rm -f /tmp/claim_out
for i in 1 2 3 4 5 6; do
  ( while [ $(date +%s) -lt $GO ]; do :; done
    q $D -c "set role authenticated; select set_config('request.uid','b0000000-0000-0000-0000-00000000000$i',false); select claim_team('$A','$T');" >/dev/null 2>>/tmp/claim_out ) &
done; wait
echo "controllers of the contested team: $(q $D -c "select count(*) from team_controllers where auction_team_id='$T'") (expect 1)   rejected: $(grep -c 'already taken' /tmp/claim_out) (expect 5)"

# settlement race
q $D -c "set role authenticated; select set_config('request.uid','a0000000-0000-0000-0000-0000000000c1',false); select start_auction('$A'); select present_player('$A');" >/dev/null
q $D -c "set role authenticated; select set_config('request.uid','$(q $D -c "select p.user_id from team_controllers tc join participants p on p.id=tc.participant_id where tc.auction_team_id='$T'")',false); select place_bid('$A','$T',200,gen_random_uuid());" >/dev/null
q $D -c "update auction_state set timer_ends_at = now() - interval '1 second' where auction_id='$A'" >/dev/null
GO=$(( $(date +%s) + 2 )); rm -f /tmp/settle_out
for i in 1 2 3 4 5 6; do
  ( while [ $(date +%s) -lt $GO ]; do :; done
    q $D -c "set role authenticated; select set_config('request.uid','b0000000-0000-0000-0000-00000000000$i',false); select settle_if_expired('$A');" >>/tmp/settle_out 2>&1 ) &
done
( while [ $(date +%s) -lt $GO ]; do :; done; q $D -c "select 'cron:'||settle_expired_auctions()" >>/tmp/settle_out 2>&1 ) &
wait
echo "sold results: $(grep -c '^sold$' /tmp/settle_out) (expect <=1)   cron settled: $(grep -c 'cron:1' /tmp/settle_out)   total settlements (expect exactly 1): $(( $(grep -c '^sold$' /tmp/settle_out) + $(grep -c 'cron:1' /tmp/settle_out) ))"
echo "squad rows: $(q $D -c "select count(*) from team_squads where auction_id='$A'") (expect 1)  spent: $(q $D -c "select spent_lakh from auction_teams where id='$T'") (expect 200)  sale history rows: $(q $D -c "select count(*) from auction_action_history where auction_id='$A' and action_type='sale'") (expect 1)"
rm -f /tmp/claim_out /tmp/settle_out
