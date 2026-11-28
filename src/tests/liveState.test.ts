import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  acceptState, explainRejection, mergeFetchedEvents, optimisticBid, upsertBid, upsertEvent, withPendingBid, EVENT_CAP,
} from '../lib/liveState'
import type { BidResult, PendingBid } from '../lib/liveState'
import type { AuctionEvent, AuctionState, Bid } from '../types/db'

const st = (version: number, over: Partial<AuctionState> = {}): AuctionState => ({
  auction_id: 'a', status: 'running', current_auction_player_id: 'p', current_bid_lakh: 200, current_bidder_team_id: null,
  timer_ends_at: '2026-01-01T00:00:10.000Z', paused_remaining_ms: null, version, updated_at: '', ...over,
})
const ev = (id: number, kind = 'bid_placed'): AuctionEvent => ({ id, auction_id: 'a', kind, payload: {}, actor: null, created_at: '' })
const bid = (id: string, amount: number, created_at: string, team = 't1'): Bid => ({
  id, auction_id: 'a', auction_player_id: 'p', auction_team_id: team, amount_lakh: amount, placed_by: null, is_void: false, created_at,
})

// ---------------------------------------------------------------- explainRejection
test('explainRejection maps the exact messages place_bid() raises', () => {
  const lost = explainRejection('bid below minimum valid bid')
  assert.match(lost.text, /Outbid/); assert.equal(lost.quiet, false); assert.equal(lost.resync, true)
  assert.deepEqual(explainRejection('you already hold the highest bid'), { text: '', quiet: true, resync: true })
  assert.match(explainRejection('bidding timer has expired').text, /Time is up/)
  assert.match(explainRejection('auction is paused').text, /paused/)
  assert.match(explainRejection('the auction has ended').text, /ended/)
  assert.match(explainRejection('player is not open for bidding').text, /no longer open/)
  assert.match(explainRejection('auction is not running').text, /no longer open/)
})

test('explainRejection: rules that are not races pass through unchanged and do not trigger a resync', () => {
  for (const m of ['insufficient purse', 'squad is full', 'overseas limit reached', 'role limit reached for Bowler', 'you do not control this team']) {
    assert.deepEqual(explainRejection(m), { text: m, quiet: false, resync: false })
  }
})

test('explainRejection: a network failure is reported as "not confirmed", never as an outbid', () => {
  for (const m of ['TypeError: Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'bid request timed out']) {
    const r = explainRejection(m)
    assert.match(r.text, /not confirmed/); assert.equal(r.quiet, false); assert.equal(r.resync, true)
  }
})

// ---------------------------------------------------------------- optimistic overlay
test('optimisticBid paints price, leader and the full new deadline, and keeps the version', () => {
  const base = st(7)
  const o = optimisticBid(base, 't1', 225, 1_700_000_015_000)
  assert.equal(o.current_bid_lakh, 225); assert.equal(o.current_bidder_team_id, 't1'); assert.equal(o.version, 7)
  assert.equal(new Date(o.timer_ends_at!).getTime(), 1_700_000_015_000); assert.equal(o.paused_remaining_ms, null)
  assert.equal(base.current_bid_lakh, 200)                                   // the authoritative object is never mutated
})

test('withPendingBid: shown only while the server has not moved on; never becomes the authoritative state', () => {
  const p: PendingBid = { teamId: 't1', amount: 225, baseVersion: 7, deadlineMs: 1_700_000_015_000 }
  const base = st(7)
  assert.equal(withPendingBid(null, p), null)
  assert.equal(withPendingBid(base, null), base)                             // no pending bid: same object, no re-render
  const shown = withPendingBid(base, p)!
  assert.equal(shown.current_bid_lakh, 225); assert.equal(shown.current_bidder_team_id, 't1')
  // the answer (or a rival's bid that beat this one) arrives: the overlay is gone by itself, with no rollback step
  const answer = st(8, { current_bid_lakh: 225, current_bidder_team_id: 't1' })
  assert.equal(withPendingBid(answer, p), answer)
  const rival = st(8, { current_bid_lakh: 225, current_bidder_team_id: 't2' })
  assert.equal(withPendingBid(rival, p), rival)
  assert.equal(withPendingBid(st(7, { status: 'paused' }), p)!.current_bidder_team_id, null)   // never painted over a paused clock
})

test('a rejected optimistic bid leaves nothing behind: dropping the overlay restores exactly the authoritative state', () => {
  const base = st(7, { current_bid_lakh: 200, current_bidder_team_id: 't2' })
  const p: PendingBid = { teamId: 't1', amount: 225, baseVersion: 7, deadlineMs: 1 }
  assert.equal(withPendingBid(base, p)!.current_bidder_team_id, 't1')
  assert.equal(withPendingBid(base, null), base)                             // rejected -> cleared -> identical object
})

// ---------------------------------------------------------------- events
test('upsertEvent keeps newest first, never duplicates, and returns the same list when nothing changed', () => {
  const l = upsertEvent([ev(1)], ev(3))
  assert.deepEqual(l.map(e => e.id), [3, 1])
  assert.equal(upsertEvent(l, ev(3)), l)
  assert.deepEqual(upsertEvent(l, ev(2)).map(e => e.id), [3, 2, 1])          // a late arrival goes to its place
  let big: AuctionEvent[] = []
  for (let i = 1; i <= EVENT_CAP + 20; i++) big = upsertEvent(big, ev(i))
  assert.equal(big.length, EVENT_CAP); assert.equal(big[0].id, EVENT_CAP + 20)
})

test('a refetch snapshot of events cannot erase an event that arrived after it was taken', () => {
  const fetched = [ev(5), ev(4)]
  const local = [ev(7), ev(6), ev(5)]
  assert.deepEqual(mergeFetchedEvents(fetched, local).map(e => e.id), [7, 6, 5, 4])
  assert.equal(mergeFetchedEvents(fetched, []), fetched)
  assert.equal(mergeFetchedEvents(fetched, [ev(4)]), fetched)
})

// ---------------------------------------------------------------- consistency under a storm
test('10 teams, duplicated and out-of-order responses and realtime echoes: the client always converges on the newest state, each bid once', () => {
  // authoritative history the database would have produced: version v = the v-th accepted bid
  const teams = Array.from({ length: 10 }, (_, i) => `T${i}`)
  const states: AuctionState[] = [st(1, { current_bid_lakh: 200, current_bidder_team_id: null })]
  const bids: Bid[] = []
  for (let n = 1; n <= 40; n++) {
    const team = teams[(n * 7) % 10], amount = 200 + 25 * n
    states.push(st(n + 1, { current_bid_lakh: amount, current_bidder_team_id: team }))
    bids.push(bid(`b${n}`, amount, `2026-01-01T00:00:${String(n).padStart(2, '0')}.000Z`, team))
  }
  // every accepted bid is delivered twice (the RPC response and the realtime echo), in a scrambled but reproducible order
  let seed = 42; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
  const deliveries: Array<{ s: AuctionState; b?: Bid }> = []
  states.slice(1).forEach((s, i) => { deliveries.push({ s, b: bids[i] }, { s, b: bids[i] }) })
  for (let i = deliveries.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [deliveries[i], deliveries[j]] = [deliveries[j], deliveries[i]] }

  let cur: AuctionState | null = states[0]; let list: Bid[] = []; let seenVersion = 0
  for (const d of deliveries) {
    const before: AuctionState | null = cur
    cur = acceptState(cur, d.s)
    assert.ok(cur!.version >= seenVersion, 'the displayed version never goes backwards'); seenVersion = cur!.version
    if (d.s.version < before!.version) assert.equal(cur, before, 'a stale delivery is ignored')
    if (d.b) list = upsertBid(list, d.b)
  }
  const last = states[states.length - 1]
  assert.equal(cur!.version, last.version); assert.equal(cur!.current_bid_lakh, last.current_bid_lakh); assert.equal(cur!.current_bidder_team_id, last.current_bidder_team_id)
  assert.equal(list.length, 40, 'every accepted bid is present exactly once')
  assert.deepEqual(list.map(b => b.amount_lakh), bids.map(b => b.amount_lakh).reverse(), 'newest first, strictly decreasing, no gaps')
})

test('BidResult accepts the response of every place_bid version (bid_id only, or the whole bid row)', () => {
  const old: BidResult = { ok: true, amount_lakh: 225, bid_id: 'b1', state: st(2) }
  const instant: BidResult = { ok: true, duplicate: false, amount_lakh: 225, bid: bid('b1', 225, '2026-01-01T00:00:00.000Z'), state: st(2), server_now: '2026-01-01T00:00:00Z' }
  assert.equal(old.bid, undefined); assert.equal(instant.bid?.id, 'b1')
})