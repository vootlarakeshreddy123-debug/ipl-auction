// Offline static checks that the instant-bidding fixes are present. No network, no database.
// usage: node scripts/verify-bidding.mjs [projectRoot]      (default: current directory)
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2] ?? '.'
const read = p => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : '')
const mig = readdirSync(join(root, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort().map(f => [f, read(`supabase/migrations/${f}`)])

// the LAST migration that defines a function wins, exactly as when they are applied in order
const lastDef = name => {
  const re = new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n(?:end|\\$\\$;)[^\\n]*\\$\\$;`, 'i')
  let found = null
  for (const [f, t] of mig) { const m = t.match(re); if (m) found = { file: f, body: m[0] } }
  return found
}
const pb = lastDef('place_bid'), se = lastDef('settle_if_expired')
const bid = read('src/pages/auction/live/BidPanel.tsx'), prov = read('src/state/AuctionProvider.tsx'), api = read('src/services/api.ts')

const results = []
const check = (name, ok) => results.push({ name, ok: !!ok })
const body = pb?.body ?? ''
check('place_bid: no greatest() on the deadline (a bid fully resets the timer)', pb && !/greatest\s*\(/i.test(body))
check('place_bid: deadline = acceptance time + timer_reset_seconds', /timer_ends_at\s*=\s*\w+\s*\+\s*make_interval\(secs => cfg\.timer_reset_seconds\)/i.test(body))
check('place_bid: exactly one UPDATE of auction_state per bid', pb && (body.match(/update auction_state/gi) ?? []).length === 1)
check('place_bid: no separate _bump() (that was a 2nd state write / 2nd realtime event)', pb && !/_bump\s*\(/i.test(body))
check('place_bid: version bumped inside the same UPDATE', /version\s*=\s*version \+ 1/i.test(body))
check('place_bid: returns the authoritative state and the accepted bid', /'state',\s*to_jsonb\(st\)/i.test(body) && /'bid',\s*to_jsonb\(b\)/i.test(body))
check('place_bid: lost races attach the current state to the error DETAIL', (body.match(/using detail/gi) ?? []).length >= 3)
check('place_bid: deadline/expiry use clock_timestamp() after the row lock', /clock_timestamp\(\)/i.test(body) && /_lock_state/i.test(body))
check('place_bid: still serialises on the auction row, validates purse/squad/role, idempotent', /_lock_state/.test(body) && /_check_team_can_take/.test(body) && /client_bid_id/.test(body) && /you do not control this team/.test(body))
check('settle_if_expired: compares against the real clock under the lock', se && /timer_ends_at <= clock_timestamp\(\)/i.test(se.body) && /_lock_state/.test(se.body))

check('Bid button: no loading/spinner prop on any Bid button', !/loading=\{/.test(bid))
check('Bid button: no pending flag in a disabled expression', !/disabled=\{[^}]*pending/.test(bid))
check('Bid button: click handler does not await (synchronous start)', !/async function bid|await api\.placeBid/.test(bid))
check('Bid button: no debounce/throttle', !/debounce|throttle/i.test(bid))
check('Bid button: not blocked by realtime reconnecting', !/Reconnecting/.test(bid))
check('Bid button: goes through the concurrency-safe submitter', /createBidSubmitter/.test(bid) && existsSync(join(root, 'src/lib/bidSubmitter.ts')))
check('bid response is applied directly (no waiting for realtime/refetch)', /applyBid/.test(bid) && /applyBid/.test(prov))
check('api.placeBid returns the typed BidResult', /rpc<BidResult>\('place_bid'/.test(api))
check('realtime: state row applied from the payload, not refetched per event', /putState\(next as AuctionState\)/.test(prov))
check('realtime: bids applied in place, not refetched (400 rows) per bid', /upsertBid\(d\.bids, b as Bid\)/.test(prov))
check('realtime: bid_placed events do not trigger controllers/invitation/history refetch fan-out', /e\.kind === 'bid_placed'/.test(prov))
check('expiry timer ignores stale callbacks (deadline re-checked before settling)', /timer_ends_at !== deadline/.test(prov))
check('stale-state protection (version guard) present', existsSync(join(root, 'src/lib/liveState.ts')) && /next\.version < cur\.version/.test(read('src/lib/liveState.ts')))

let bad = 0
for (const r of results) { console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}`); if (!r.ok) bad++ }
console.log(`\n${results.length - bad}/${results.length} checks passed  (place_bid defined last in: ${pb?.file ?? 'n/a'})`)
process.exit(bad ? 1 : 0)
