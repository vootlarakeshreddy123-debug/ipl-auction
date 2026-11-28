#!/bin/sh
# Fires N simultaneous bids (same amount, different teams) and checks exactly one wins.
# usage: PSQL="psql -h HOST -p PORT -U postgres -q -X -d DB" ./concurrency_test.sh
N=${N:-8}
$PSQL <<SQL >/dev/null
insert into auth.users(id,email,is_anonymous,email_confirmed_at) values ('aaaaaaaa-0000-0000-0000-0000000000c1','c@x.com',false,now());
select assign_platform_owner('c@x.com');
insert into players(full_name,role,is_overseas,base_price_lakh) values ('Conc Player','Batter',false,200);
SQL
for i in $(seq 1 $N); do
  $PSQL -c "insert into auth.users(id,is_anonymous) values ('cccccccc-0000-0000-0000-$(printf %012d $i)',true)" >/dev/null
done
$PSQL <<'SQL' >/dev/null
create table if not exists cc(k text primary key, v text);
set role authenticated; select set_config('request.uid','aaaaaaaa-0000-0000-0000-0000000000c1',false);
insert into cc select 'a', create_auction('Conc','','{"min_squad":1,"max_participants":20}',
  array(select id from teams limit 10), array(select id from players where full_name='Conc Player'))::text;
SQL
$PSQL -c "select v from cc where k='a'" -t -A > /tmp/cc_a; A=$(tr -d ' \n' < /tmp/cc_a)
CODE=$($PSQL -t -A -c "select code from auction_invitations where auction_id='$A'")
i=0
for T in $($PSQL -t -A -c "select id from auction_teams where auction_id='$A' order by id limit $N"); do
  i=$((i+1)); U="cccccccc-0000-0000-0000-$(printf %012d $i)"
  $PSQL -c "set role authenticated; select set_config('request.uid','$U',false); select join_auction('$CODE','P$i'); select claim_team('$A','$T');" >/dev/null
  echo "$U $T" >> /tmp/cc_pairs
done
$PSQL -c "set role authenticated; select set_config('request.uid','aaaaaaaa-0000-0000-0000-0000000000c1',false); select start_auction('$A'); select present_player('$A');" >/dev/null
# release all bids at the same instant
GO=$(( $(date +%s) + 2 ))
while read U T; do
  ( while [ $(date +%s) -lt $GO ]; do :; done
    $PSQL -c "set role authenticated; select set_config('request.uid','$U',false); select place_bid('$A','$T',200,gen_random_uuid());" >/dev/null 2>>/tmp/cc_err ) &
done < /tmp/cc_pairs
wait
echo "bids stored: $($PSQL -t -A -c "select count(*) from bids where auction_id='$A'")  (expect 1)"
echo "rejected:    $(grep -c 'below minimum valid bid' /tmp/cc_err)  (expect $((N-1)))"
echo "state version/bid: $($PSQL -t -A -c "select version||' / '||current_bid_lakh from auction_state where auction_id='$A'")"
rm -f /tmp/cc_pairs /tmp/cc_err /tmp/cc_a
