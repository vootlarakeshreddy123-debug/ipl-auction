import type { AuctionEvent, AuctionState, Bid, BidResult as DbBidResult } from '../types/db'
import { defaultIsTransient } from './bidSubmitter'

/**
 * What place_bid returns: the accepted bid and the authoritative state, in ONE response.
 * `bid_id` is returned by every version of place_bid; `bid` (the whole row) by migration 0009_instant_bidding.
 * The client works with either, so it never depends on which one the database is running.
 */
export interface BidResult extends DbBidResult {
  bid?: Bid
}

export const BID_CAP = 400
export const EVENT_CAP = 60

const sameState = (a: AuctionState, b: AuctionState) =>
  a.version === b.version && a.status === b.status && a.timer_ends_at === b.timer_ends_at &&
  a.paused_remaining_ms === b.paused_remaining_ms && a.current_bid_lakh === b.current_bid_lakh &&
  a.current_bidder_team_id === b.current_bidder_team_id && a.current_auction_player_id === b.current_auction_player_id

/**
 * Stale-overwrite protection. The server bumps `version` on every change, so an older snapshot
 * (a slow refetch, a late realtime event) can never replace a newer one. Returns the SAME object
 * when nothing changed, so React skips the re-render.
 */
export function acceptState(cur: AuctionState | null, next: AuctionState | null | undefined): AuctionState | null {
  if (!next) return cur
  if (!cur) return next
  if (next.version < cur.version) return cur
  return sameState(cur, next) ? cur : next
}

const newestFirst = (a: Bid, b: Bid) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)

/** Insert/replace one bid without refetching. Voided bids leave the list. Never duplicates an id. */
export function upsertBid(list: Bid[], bid: Bid): Bid[] {
  if (bid.is_void) return removeBid(list, bid.id)
  const i = list.findIndex(b => b.id === bid.id)
  if (i >= 0) {
    if (list[i].amount_lakh === bid.amount_lakh && list[i].auction_team_id === bid.auction_team_id) return list
    const c = list.slice(); c[i] = bid; return c
  }
  const out = list.length === 0 || bid.created_at >= list[0].created_at ? [bid, ...list] : [...list, bid].sort(newestFirst)
  return out.length > BID_CAP ? out.slice(0, BID_CAP) : out
}

export function removeBid(list: Bid[], id: string): Bid[] {
  return list.some(b => b.id === id) ? list.filter(b => b.id !== id) : list
}

/**
 * A full refetch is a snapshot taken at some moment. Bids that arrived by realtime or by the bid response
 * AFTER that snapshot are newer than everything in it, so keep them instead of letting the snapshot erase them.
 */
export function mergeFetchedBids(fetched: Bid[], local: Bid[]): Bid[] {
  if (local.length === 0) return fetched
  const ids = new Set(fetched.map(b => b.id))
  const newest = fetched.length ? fetched.reduce((m, b) => (b.created_at > m ? b.created_at : m), fetched[0].created_at) : ''
  const extra = local.filter(b => !ids.has(b.id) && !b.is_void && b.created_at > newest)
  if (extra.length === 0) return fetched
  return [...fetched, ...extra].sort(newestFirst).slice(0, BID_CAP)
}

/** Insert one event (newest id first) without refetching. Never duplicates an id; returns the SAME list when nothing changed. */
export function upsertEvent(list: AuctionEvent[], ev: AuctionEvent): AuctionEvent[] {
  if (list.some(e => e.id === ev.id)) return list
  const out = list.length === 0 || ev.id > list[0].id ? [ev, ...list] : [...list, ev].sort((a, b) => b.id - a.id)
  return out.length > EVENT_CAP ? out.slice(0, EVENT_CAP) : out
}

/** Same idea as mergeFetchedBids for events: a refetch snapshot must not erase an event that arrived after it was taken. */
export function mergeFetchedEvents(fetched: AuctionEvent[], local: AuctionEvent[]): AuctionEvent[] {
  if (local.length === 0) return fetched
  const ids = new Set(fetched.map(e => e.id))
  const newest = fetched.reduce((m, e) => (e.id > m ? e.id : m), 0)
  const extra = local.filter(e => !ids.has(e.id) && e.id > newest)
  if (extra.length === 0) return fetched
  return [...fetched, ...extra].sort((a, b) => b.id - a.id).slice(0, EVENT_CAP)
}

/**
 * What the screen shows the instant a team clicks Bid, before the database has answered.
 * It is a DISPLAY overlay on top of the authoritative state: the version is deliberately unchanged, and the
 * result is never stored as the authoritative state (see withPendingBid).
 */
export function optimisticBid(state: AuctionState, teamId: string, amount: number, deadlineMs: number): AuctionState {
  return { ...state, current_bid_lakh: amount, current_bidder_team_id: teamId, timer_ends_at: new Date(deadlineMs).toISOString(), paused_remaining_ms: null }
}

/** A bid that was clicked and has not been answered yet, remembered together with the state version it was made on. */
export interface PendingBid { teamId: string; amount: number; baseVersion: number; deadlineMs: number }

/**
 * The state to DISPLAY: the authoritative state, with the pending bid painted over it for as long as the server has not
 * moved on. The moment any newer version arrives (this bid's own answer, or a rival's bid that beat it) the overlay stops
 * applying by itself, so a rejected or outbid optimistic bid can never linger and never needs a refetch to be undone.
 */
export function withPendingBid(state: AuctionState | null, p: PendingBid | null): AuctionState | null {
  if (!state || !p) return state
  if (state.status !== 'running' || state.version !== p.baseVersion) return state
  return optimisticBid(state, p.teamId, p.amount, p.deadlineMs)
}

export interface Rejection {
  /** What to tell the bidder. */
  text: string
  /** Do not show an error: the bidder's screen was merely behind. */
  quiet: boolean
  /** The state on screen is probably out of date, so resynchronise it if Realtime has not already. */
  resync: boolean
}

/**
 * Map a database (or network) rejection of a bid to something a bidder can act on.
 * Matches the exact messages raised by place_bid(): 'bid below minimum valid bid', 'you already hold the highest bid',
 * 'bidding timer has expired', 'auction is paused', 'player is not open for bidding', 'auction is not running',
 * 'the auction has ended'. Anything else (purse, squad size, overseas and role limits, permissions) is shown as the
 * database worded it.
 */
export function explainRejection(message: string): Rejection {
  const m = message.toLowerCase()
  if (m.includes('already hold')) return { text: '', quiet: true, resync: true }
  if (m.includes('below minimum')) return { text: 'Outbid. Another team bid first. The next valid bid is updated.', quiet: false, resync: true }
  if (m.includes('timer has expired')) return { text: 'Time is up for this lot.', quiet: false, resync: true }
  if (m.includes('paused')) return { text: 'The auction is paused.', quiet: false, resync: true }
  if (m.includes('has ended')) return { text: 'The auction has ended.', quiet: false, resync: true }
  if (m.includes('not open for bidding') || m.includes('not running')) return { text: 'This lot is no longer open for bidding.', quiet: false, resync: true }
  if (defaultIsTransient(message)) return { text: 'Could not reach the server, so this bid is not confirmed. Check the current price before bidding again.', quiet: false, resync: true }
  return { text: message, quiet: false, resync: false }
}