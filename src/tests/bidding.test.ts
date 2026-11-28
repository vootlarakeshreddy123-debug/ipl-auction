import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBidSubmitter } from '../lib/bidSubmitter'
import type { BidResult } from '../lib/liveState'
import { acceptState, upsertBid, removeBid, mergeFetchedBids } from '../lib/liveState'
import type { AuctionState, Bid } from '../types/db'

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
const st = (version: number, over: Partial<AuctionState> = {}): AuctionState => ({
  auction_id: 'a', status: 'running', current_auction_player_id: 'p', current_bid_lakh: 200, current_bidder_team_id: 't1',
  timer_ends_at: '2026-01-01T00:00:10Z', paused_remaining_ms: null, version, updated_at: '', ...over,
})
const bid = (id: string, amount: number, created_at: string, over: Partial<Bid> = {}): Bid => ({
  id, auction_id: 'a', auction_player_id: 'p', auction_team_id: 't1', amount_lakh: amount, placed_by: null, is_void: false, created_at, ...over,
})
const ok = (amount: number): BidResult => ({ ok: true, amount_lakh: amount })

// ---------------------------------------------------------------- liveState
test('stale state never overwrites a newer one', () => {
  const cur = st(5)
  assert.equal(acceptState(cur, st(4, { current_bid_lakh: 100 })), cur)
  assert.equal(acceptState(cur, st(5)), cur)                       // same version, same content: same object (no re-render)
  const n = st(6, { current_bid_lakh: 225 })
  assert.equal(acceptState(cur, n), n)
  assert.equal(acceptState(null, n), n)
  assert.equal(acceptState(cur, undefined), cur)
})

test('bid response + realtime echo of the same bid never duplicates it', () => {
  let l: Bid[] = []
  l = upsertBid(l, bid('b1', 200, '2026-01-01T00:00:01Z'))
  l = upsertBid(l, bid('b1', 200, '2026-01-01T00:00:01Z'))
  l = upsertBid(l, bid('b2', 225, '2026-01-01T00:00:02Z'))
  assert.deepEqual(l.map(b => b.id), ['b2', 'b1'])
  l = upsertBid(l, bid('b0', 150, '2026-01-01T00:00:00Z'))        // late arrival goes to its place
  assert.deepEqual(l.map(b => b.id), ['b2', 'b1', 'b0'])
})

test('voided bids (undo) leave the list; redo brings them back', () => {
  let l = [bid('b2', 225, '2026-01-01T00:00:02Z'), bid('b1', 200, '2026-01-01T00:00:01Z')]
  l = upsertBid(l, bid('b2', 225, '2026-01-01T00:00:02Z', { is_void: true }))
  assert.deepEqual(l.map(b => b.id), ['b1'])
  assert.equal(removeBid(l, 'nope'), l)
  l = upsertBid(l, bid('b2', 225, '2026-01-01T00:00:02Z'))
  assert.deepEqual(l.map(b => b.id), ['b2', 'b1'])
})

test('a refetch snapshot cannot erase a bid that arrived after it was taken', () => {
  const fetched = [bid('b1', 200, '2026-01-01T00:00:01Z')]
  const local = [bid('b2', 225, '2026-01-01T00:00:02Z'), bid('b1', 200, '2026-01-01T00:00:01Z')]
  assert.deepEqual(mergeFetchedBids(fetched, local).map(b => b.id), ['b2', 'b1'])
  // a bid the snapshot is OLDER than... but that the snapshot lacks because it was voided: not resurrected
  const voided = [bid('b0', 100, '2026-01-01T00:00:00Z', { is_void: true })]
  assert.deepEqual(mergeFetchedBids(fetched, voided).map(b => b.id), ['b1'])
})

// ---------------------------------------------------------------- submitter
test('click -> request starts synchronously (no queueing delay, no lock)', () => {
  let sent = 0
  const s = createBidSubmitter({ send: () => { sent++; return new Promise(() => {}) }, timeoutMs: 50 })
  s.submit('csk', 225)
  assert.equal(sent, 1)                                            // started inside the click handler
  s.submit('csk', 250); s.submit('dc', 250)
  assert.equal(sent, 3)                                            // other amounts/teams are never blocked by a pending request
  assert.equal(s.pending(), 3)
})

test('same team + same amount while in flight joins the request: one send, both clicks get the outcome', async () => {
  let sent = 0
  const s = createBidSubmitter({ send: async () => { sent++; await sleep(20); return ok(225) } })
  const a = s.submit('csk', 225), b = s.submit('csk', 225), c = s.submit('csk', 225)
  assert.equal(sent, 1); assert.equal(a.coalesced, false); assert.equal(b.coalesced, true); assert.equal(c.coalesced, true)
  const [ra, rb] = await Promise.all([a.settled, b.settled])
  assert.ok(ra.ok && rb.ok)
  assert.equal(s.pending(), 0)
  s.submit('csk', 225)                                             // after completion the same amount is a NEW request
  assert.equal(sent, 2)
})

test('transient network failure is retried once with the SAME client_bid_id; success is reported once', async () => {
  const ids: string[] = []; let n = 0; const accepted: string[] = []
  const s = createBidSubmitter({
    retryDelayMs: 1,
    send: async (_t, _a, id) => { ids.push(id); if (++n === 1) throw new Error('TypeError: Failed to fetch'); return { ok: true, duplicate: false } },
    onAccepted: (_r, i) => accepted.push(i.clientBidId),
  })
  const r = await s.submit('csk', 225).settled
  assert.ok(r.ok); assert.equal(ids.length, 2); assert.equal(ids[0], ids[1]); assert.deepEqual(accepted, [ids[0]])
})

test('a database verdict (has code) is NOT retried and is reported with its authoritative state', async () => {
  let n = 0; const rejected: unknown[] = []
  const err = Object.assign(new Error('bid below minimum valid bid'), { code: 'P0001', state: st(7) })
  const s = createBidSubmitter({ send: async () => { n++; throw err }, onRejected: e => rejected.push(e) })
  const r = await s.submit('dc', 225).settled
  assert.equal(r.ok, false); assert.equal(n, 1); assert.equal(rejected[0], err)
  assert.equal(s.pending(), 0)
})

test('pending can never get stuck: a hung request times out and releases', async () => {
  const s = createBidSubmitter({ send: () => new Promise(() => {}), timeoutMs: 30, retryDelayMs: 1, isTransient: () => false })
  const r = await s.submit('csk', 225).settled
  assert.equal(r.ok, false); assert.equal(s.pending(), 0); assert.equal(s.pendingFor('csk'), 0)
})

test('10 participants clicking rapidly in parallel: every request completes, none lost, pending returns to 0', async () => {
  // Stand-in server: serialises bids like the row lock does, 5 ms apiece, applies the same rules as place_bid.
  let current = 200, leader = '', accepted = 0, rejected = 0, lock: Promise<void> = Promise.resolve()
  const server = (team: string, amount: number): Promise<BidResult> => {
    const run = lock.then(async () => {
      await sleep(5)
      if (leader === team) { rejected++; throw Object.assign(new Error('you already hold the highest bid'), { code: 'P0001' }) }
      if (amount < current + 25) { rejected++; throw Object.assign(new Error('bid below minimum valid bid'), { code: 'P0001' }) }
      current = amount; leader = team; accepted++
      return ok(amount)
    })
    lock = run.then(() => {}, () => {})
    return run
  }
  const teams = Array.from({ length: 10 }, (_, i) => `T${i}`)
  const subs = teams.map(() => createBidSubmitter({ send: (team, amount) => server(team, amount) }))
  const ladder: number[] = []
  for (let round = 0; round < 6; round++) {
    const price = current + 25                                     // every participant sees the same price and clicks at once
    const before = accepted
    await Promise.all(subs.map((s, i) => s.submit(teams[i], price).settled))
    assert.equal(accepted - before, 1, `round ${round}: exactly one of the 10 simultaneous bids wins`)
    ladder.push(current)
  }
  assert.equal(accepted + rejected, 60)                            // every one of the 60 clicks got a verdict, none lost
  assert.deepEqual(ladder, [225, 250, 275, 300, 325, 350])         // strictly increasing, no skipped or duplicated step
  assert.ok(subs.every(s => s.pending() === 0))
})
