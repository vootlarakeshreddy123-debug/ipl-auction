import type { BidResult } from './liveState'

/**
 * Bid concurrency strategy (framework-free so it can be tested without a browser).
 *
 *  - NOTHING here ever disables the Bid button. Every click is sent immediately; the server serialises
 *    and orders bids under a row lock, so concurrent requests are safe.
 *  - A second click for the SAME team at the SAME amount while the first is still in flight is the same
 *    intent, so it joins the in-flight request instead of creating a duplicate (it resolves with the same
 *    outcome; it is not dropped). A click at a different amount (the price moved) goes out at once, in parallel.
 *  - Each request carries its own client_bid_id. A transient network failure is retried ONCE with the SAME id,
 *    and the server returns the original bid if the first attempt had actually been accepted: no double bid.
 *  - Every request has a hard timeout, so the pending counter can never get stuck.
 */
export type Settled = { ok: true; result: BidResult; rttMs: number } | { ok: false; error: unknown; rttMs: number }

export interface BidInfo { teamId: string; amount: number; clientBidId: string }

export interface SubmitterOptions {
  send: (teamId: string, amount: number, clientBidId: string) => Promise<BidResult>
  onAccepted?: (result: BidResult, info: BidInfo, rttMs: number) => void
  onRejected?: (error: unknown, info: BidInfo, rttMs: number) => void
  onPending?: (total: number) => void
  newId?: () => string
  now?: () => number
  timeoutMs?: number
  retryDelayMs?: number
  isTransient?: (e: unknown) => boolean
}

export const defaultIsTransient = (e: unknown): boolean => {
  const code = (e as { code?: string } | null)?.code
  if (code) return false                                   // the database answered: a verdict, not a network fault
  return /failed to fetch|network|load failed|timed? ?out|abort|fetch/i.test(e instanceof Error ? e.message : String(e))
}

export function createBidSubmitter(o: SubmitterOptions) {
  const newId = o.newId ?? (() => crypto.randomUUID())
  const now = o.now ?? (() => performance.now())
  const timeoutMs = o.timeoutMs ?? 10_000
  const retryDelayMs = o.retryDelayMs ?? 120
  const isTransient = o.isTransient ?? defaultIsTransient
  const inflight = new Map<string, Promise<Settled>>()
  const perTeam = new Map<string, number>()
  const rtts: number[] = []
  let pending = 0

  const notify = () => o.onPending?.(pending)
  const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

  function withTimeout<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('bid request timed out')), timeoutMs)
      p.then(v => { clearTimeout(t); resolve(v) }, e => { clearTimeout(t); reject(e) })
    })
  }

  async function attempt(teamId: string, amount: number, id: string, n: number): Promise<BidResult> {
    try { return await withTimeout(o.send(teamId, amount, id)) }
    catch (e) {
      if (n === 0 && isTransient(e)) { await sleep(retryDelayMs); return attempt(teamId, amount, id, 1) }
      throw e
    }
  }

  /** Starts the request synchronously. The returned promise never rejects. */
  function submit(teamId: string, amount: number): { clientBidId: string; coalesced: boolean; settled: Promise<Settled> } {
    const key = `${teamId}:${amount}`
    const existing = inflight.get(key)
    if (existing) return { clientBidId: '', coalesced: true, settled: existing }

    const clientBidId = newId()
    const info: BidInfo = { teamId, amount, clientBidId }
    const t0 = now()
    pending++; perTeam.set(teamId, (perTeam.get(teamId) ?? 0) + 1); notify()

    const settled: Promise<Settled> = attempt(teamId, amount, clientBidId, 0).then(
      (result): Settled => {
        const rttMs = now() - t0
        rtts.push(rttMs); if (rtts.length > 200) rtts.shift()
        o.onAccepted?.(result, info, rttMs)
        return { ok: true, result, rttMs }
      },
      (error): Settled => {
        const rttMs = now() - t0
        o.onRejected?.(error, info, rttMs)
        return { ok: false, error, rttMs }
      },
    ).finally(() => {
      inflight.delete(key)
      pending--
      const c = (perTeam.get(teamId) ?? 1) - 1
      if (c <= 0) perTeam.delete(teamId); else perTeam.set(teamId, c)
      notify()
    })
    inflight.set(key, settled)
    return { clientBidId, coalesced: false, settled }
  }

  return {
    submit,
    pending: () => pending,
    pendingFor: (teamId: string) => perTeam.get(teamId) ?? 0,
    /** Click-to-confirmation round trip of accepted bids seen by this client (includes network). */
    stats() {
      if (rtts.length === 0) return { count: 0, last: null as number | null, p50: null as number | null, p95: null as number | null }
      const s = [...rtts].sort((a, b) => a - b)
      const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]
      return { count: s.length, last: rtts[rtts.length - 1], p50: q(0.5), p95: q(0.95) }
    },
  }
}
