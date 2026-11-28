#!/bin/sh
# Real parallel sessions against a scratch DB with migrations 0001-0009 applied (stub auth as in concurrency_test.sh).
# 10 teams, 10 participants. Every round ALL 10 fire at the same instant at the price they all see.
# Checks per round: exactly one accepted, price ladder correct, leader = the accepted bidder, deadline fully reset.
# Then: server-side finalisation to the last bidder, no duplicate bid rows, bids strictly increasing.
# usage: PSQL="psql -h HOST -p PORT -U postgres -q -X -d DB" N=10 ROUNDS=8 ./bid_storm_test.sh
N=${N:-10}; ROUNDS=${ROUNDS:-8}; FAIL=0
chk() { if [ "$2" = "$3" ]; then echo "PASS  $1 ($2)"; else echo "FAIL  $1: got '$2' expected '$3'"; FAIL=1; fi; }
q() { $PSQL -t -A -c "$1"; }
q "insert into auth.users(id,email,is_anonymous,email_confirmed_at) values ('aaaaaaaa-0000-0000-0000-0000000000d1','d@x.com',false,now())" >/dev/null
q "select assign_platform_owner('d@x.com')" >/dev/null
q "insert into players(full_name,role,is_overseas,base_price_lakh) values ('Storm Player','Batter',false,200)" >/dev/null
for i in $(seq 1 $N); do q "insert into auth.users(id,is_anonymous) values ('dddddddd-0000-0000-0000-$(printf %012d $i)',true)" >/dev/null; done
A=$($PSQL -t -A <<'SQL' | tail -1
set role authenticated; select set_config('request.uid','aaaaaaaa-0000-0000-0000-0000000000d1',false);
select create_auction('Storm','','{"min_squad":1,"max_participants":20,"timer_seconds":10,"timer_reset_seconds":10}',
  array(select id from teams limit 10), array(select id from players where full_name='Storm Player'));
SQL
)
A=$(echo "$A" | tr -d ' \n'); CODE=$(q "select code from auction_invitations where auction_id='$A'")
rm -f /tmp/storm_pairs; i=0
for T in $(q "select id from auction_teams where auction_id='$A' order by id limit $N"); do
  i=$((i+1)); U="dddddddd-0000-0000-0000-$(printf %012d $i)"
  $PSQL -c "set role authenticated; select set_config('request.uid','$U',false); select join_auction('$CODE','P$i'); select claim_team('$A','$T');" >/dev/null
  echo "$U $T" >> /tmp/storm_pairs
done
$PSQL -c "set role authenticated; select set_config('request.uid','aaaaaaaa-0000-0000-0000-0000000000d1',false); select start_auction('$A'); select present_player('$A');" >/dev/null

rm -f /tmp/storm_ms; round=0
while [ $round -lt $ROUNDS ]; do
  round=$((round+1))
  PRICE=$(q "select public._min_next_bid('$A', 200, current_bid_lakh) from auction_state where auction_id='$A'")
  BEFORE=$(q "select count(*) from bids where auction_id='$A'")
  GO=$(( $(date +%s) + 1 ))
  while read U T; do
    ( while [ "$(date +%s)" -lt $GO ]; do :; done
      # \timing prints the SERVER-side execution time of place_bid (lock wait included, connection setup excluded)
      printf "set role authenticated;\nselect set_config('request.uid','$U',false);\n\\\\timing on\nselect place_bid('$A','$T',$PRICE,gen_random_uuid());\n" \
        | $PSQL -t -A 2>/dev/null | sed -n 's/^Time: \([0-9.]*\) ms.*/\1/p' >> /tmp/storm_ms ) &
  done < /tmp/storm_pairs
  wait
  AFTER=$(q "select count(*) from bids where auction_id='$A'")
  chk "round $round: exactly one of $N simultaneous bids accepted" $((AFTER-BEFORE)) 1
  chk "round $round: price is $PRICE" "$(q "select current_bid_lakh from auction_state where auction_id='$A'")" "$PRICE"
  chk "round $round: leader is the accepted bidder" "$(q "select (s.current_bidder_team_id = b.auction_team_id)::text from auction_state s join lateral (select auction_team_id from bids where auction_id=s.auction_id order by created_at desc limit 1) b on true where s.auction_id='$A'")" true
  chk "round $round: deadline fully reset to ~10 s" "$(q "select (timer_ends_at > clock_timestamp() + interval '7 seconds' and timer_ends_at <= clock_timestamp() + interval '10 seconds')::text from auction_state where auction_id='$A'")" true
done
chk "bid rows stored" "$(q "select count(*) from bids where auction_id='$A'")" $ROUNDS
chk "no duplicate client_bid_id" "$(q "select count(*) from (select client_bid_id from bids where auction_id='$A' group by 1 having count(*)>1) x")" 0
chk "amounts strictly increasing" "$(q "select (count(*)=count(*) filter (where prev is null or amount_lakh>prev))::text from (select amount_lakh, lag(amount_lakh) over (order by created_at) prev from bids where auction_id='$A') z")" true
LASTT=$(q "select current_bidder_team_id from auction_state where auction_id='$A'"); LASTP=$(q "select current_bid_lakh from auction_state where auction_id='$A'")
q "update auction_state set timer_ends_at = clock_timestamp() - interval '1 second' where auction_id='$A'" >/dev/null
chk "server finalises after the real deadline" "$(q "select public.settle_expired_auctions()")" 1
chk "sold to the last valid bidder at the last price" "$(q "select (sold_to='$LASTT' and sold_price_lakh=$LASTP)::text from auction_players where auction_id='$A' and status='sold'")" true
if [ -s /tmp/storm_ms ]; then
  echo "server-side place_bid time over $(wc -l < /tmp/storm_ms) calls (ms, includes waiting for the row lock; excludes connection setup):"
  sort -n /tmp/storm_ms | awk '{a[NR]=$1} END{printf "  min %.1f  median %.1f  p95 %.1f  max %.1f\n", a[1], a[int((NR+1)/2)], a[int(NR*0.95)>0?int(NR*0.95):1], a[NR]}'
fi
rm -f /tmp/storm_pairs /tmp/storm_ms
[ $FAIL -eq 0 ] && echo "STORM TEST PASSED" || { echo "STORM TEST FAILED"; exit 1; }
