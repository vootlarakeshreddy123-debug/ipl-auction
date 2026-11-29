import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useAuction } from '../../../state/AuctionProvider'
import { useLive } from './useLive'
import { useToast } from '../../../components/ui/Toast'
import { Button } from '../../../components/ui/Button'
import { TeamMark } from '../../../components/TeamMark'
import { api } from '../../../services/api'
import { createBidSubmitter } from '../../../lib/bidSubmitter'
import { bidBlockReason } from '../../../lib/derive'
import { formatLakh } from '../../../lib/money'
import { errMsg, fmtTime } from '../../../lib/format'
import { explainRejection } from '../../../lib/liveState'
import { cn } from '../../../lib/cn'

function History() {
  const { teams } = useAuction()
  const { playerBids } = useLive()
  const rows = useMemo(() => playerBids.filter(b => !b.is_void).sort((a, b) => b.amount_lakh - a.amount_lakh || b.created_at.localeCompare(a.created_at)).slice(0, 8), [playerBids])
  return (
    <div>
      <h3 className="label mb-2">Bid history</h3>
      {rows.length === 0 ? <p className="border-t border-line pt-3 text-[13px] text-slate-500">No bids on this player yet.</p> : (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((b, i) => { const t = teams.find(x => x.id === b.auction_team_id); return (
            <li key={b.id} className={cn('flex items-center gap-3 py-2', i === 0 ? 'text-slate-50' : 'text-slate-400')}>
              {t && <TeamMark team={t.team} size="xs" />}<span className="min-w-0 flex-1 truncate text-[13px]">{t?.team.name}</span>
              <span className="num text-[16px]">{formatLakh(b.amount_lakh)}</span><span className="w-[52px] text-right text-[11px] text-slate-600">{fmtTime(b.created_at)}</span>
            </li>) })}
        </ul>)}
    </div>
  )
}

/**
 * One place for "can this team bid right now, and why not". Used by the panel and the mobile bar.
 *
 * Speed and correctness, in the order things happen on a click:
 *  1. The request starts synchronously inside the click handler (createBidSubmitter), and the new price, leader and clock are
 *     painted at once. The paint is a display overlay only; the authoritative state is never touched by a guess.
 *  2. The database serialises every bid of the auction under a row lock, validates team, state, increment and purse, and answers
 *     with the accepted bid and the new state in the same response. That answer is applied immediately (applyBid), with no refetch.
 *     Every other browser gets the same state through Realtime. Both paths are version-guarded, so whichever arrives second is a no-op.
 *  3. A rejected bid just removes its paint. The screen already shows the winner's state (delivered by Realtime), so nothing is
 *     refetched, unless that state has still not arrived shortly after the rejection (a dropped event): then one resynchronisation.
 *
 * Nothing here disables the button because a request is in flight, and nothing blocks it because Realtime is reconnecting:
 * bids travel over a plain request, and the database decides. A second click while the same bid is still on its way joins that
 * request (same team, same amount); a click at a new price goes out at once. A click is never queued behind another.
 */
function useBidAction() {
  const { id, state, settings, applyBid, setOptimisticBid, clearOptimisticBid, refresh } = useAuction()
  const { live, minNext, stats, bidder } = useLive()
  const toast = useToast()

  // what the click handler needs, read at click time so the handler never works from a stale render
  const latest = useRef({ minNext, live, bidder, version: state?.version ?? -1, running: state?.status === 'running' })
  latest.current = { minNext, live, bidder, version: state?.version ?? -1, running: state?.status === 'running' }
  const toastRef = useRef(toast); toastRef.current = toast
  const sentOn = useRef(new Map<string, number>())                 // `${team}:${amount}` -> state version the click was made on
  const lastToast = useRef({ text: '', at: 0 })
  const resyncTimer = useRef<number | null>(null)

  const resyncSoon = useCallback((sentVersion: number) => {
    if (resyncTimer.current !== null) return
    resyncTimer.current = window.setTimeout(() => {
      resyncTimer.current = null
      if (latest.current.version > sentVersion) return              // Realtime already delivered a newer state: nothing to fetch
      // Realtime evidently missed the winning bid. Only the state is needed to refresh the price/leader;
      // keep this fallback small so a ten-phone bid burst does not trigger a fan-out of table reads.
      void refresh(['state']).catch(() => undefined)
    }, 100)
  }, [refresh])
  useEffect(() => () => { if (resyncTimer.current !== null) window.clearTimeout(resyncTimer.current) }, [])

  const submitter = useMemo(() => createBidSubmitter({
    send: (teamId, amount, clientBidId) => api.placeBid(id, teamId, amount, clientBidId),   // amount, purse and team are re-validated by the database
    onAccepted: (result, info) => {
      sentOn.current.delete(`${info.teamId}:${info.amount}`)
      applyBid(result)
      clearOptimisticBid(info.teamId, info.amount)
    },
    onRejected: (error, info) => {
      const key = `${info.teamId}:${info.amount}`
      const sentVersion = sentOn.current.get(key) ?? -1
      sentOn.current.delete(key)
      clearOptimisticBid(info.teamId, info.amount)
      const message = errMsg(error)
      const r = explainRejection(message)

      // 0009's hardened place_bid() attaches the state observed under the auction row lock
      // to a stale-bid rejection. Apply it immediately: the losing phone sees the new leader
      // and next price without waiting for a Realtime round trip or a manual page refresh.
      const details = (error as { details?: unknown } | null)?.details
      if (typeof details === 'string') {
        try {
          const parsed = JSON.parse(details) as { state?: import('../../../types/db').AuctionState }
          if (parsed.state?.auction_id === id) applyBid({ ok: false, state: parsed.state })
        } catch { /* older database versions do not include structured error details */ }
      }

      const staleRace = /below minimum|already hold the highest bid/i.test(message)
      const now = Date.now()
      // A stale click is a normal auction race, not an error worth interrupting the bidder with.
      if (!staleRace && !r.quiet && r.text && !(lastToast.current.text === r.text && now - lastToast.current.at < 1500)) {
        lastToast.current = { text: r.text, at: now }
        toastRef.current.error(r.text)
      }
      if (r.resync) resyncSoon(sentVersion)
    },
  }), [id, applyBid, clearOptimisticBid, resyncSoon])

  const bid = useCallback((teamId: string) => {
    const { minNext: amount, live: lot, bidder: leader, running, version } = latest.current
    if (amount === null || !lot || !running || leader?.id === teamId) return
    sentOn.current.set(`${teamId}:${amount}`, version)
    const { coalesced } = submitter.submit(teamId, amount)           // the request is already on its way when this returns
    if (!coalesced) setOptimisticBid(teamId, amount)
  }, [submitter, setOptimisticBid])

  function reasonFor(teamId: string): string | null {
    const st = stats.find(s => s.team.id === teamId)
    if (!live || !state || !settings || !st) return null
    if (bidder?.id === teamId) return 'You hold the highest bid'
    if (state.status !== 'running') return 'Bidding is paused'
    return minNext !== null ? bidBlockReason(st, live, minNext, settings) : null
  }
  return { bid, reasonFor }
}

/** Phone-only action bar so the bid button stays under the thumb while watching the stage or the teams. */
export function MobileBidBar() {
  const { state, myTeamIds } = useAuction()
  const { live, minNext, myTeams, bidder } = useLive()
  const { bid, reasonFor } = useBidAction()
  const t = myTeams[0]
  if (!state || !live || minNext === null || myTeamIds.length === 0 || !t) return null
  const reason = reasonFor(t.id), holding = bidder?.id === t.id
  return (
    <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line-strong bg-ink-900 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-[560px] items-center gap-3">
        <div className="min-w-0 flex-1"><p className="label">{holding ? 'Your bid leads' : 'Next valid bid'}</p><p className="num text-[24px] text-slate-50">{formatLakh(minNext)}</p></div>
        <Button size="lg" variant="primary" disabled={!!reason} onClick={() => bid(t.id)} icon={<TeamMark team={t.team} size="xs" />}>{holding ? 'Highest bidder' : 'Bid'}</Button>
      </div>
      {reason && !holding && <p className="mx-auto mt-1 max-w-[560px] text-[11px] text-warn">{reason}</p>}
    </div>
  )
}

export function BidPanel() {
  const { state, settings, myTeamIds } = useAuction()
  const { live, minNext, step, stats, myTeams, bidder } = useLive()
  const { bid, reasonFor } = useBidAction()
  if (!state || !settings) return null

  return (
    <section className="panel">
      <div className="border-b border-line px-4 py-2.5"><h2 className="label">Bidding</h2></div>
      <div className="space-y-5 p-4">
        {live && minNext !== null && (
          <div className="grid grid-cols-2 gap-px bg-line">
            <div className="bg-ink-900 p-3"><p className="label">Next valid bid</p><p className="num mt-1 text-[26px] text-slate-50">{formatLakh(minNext)}</p></div>
            <div className="bg-ink-900 p-3"><p className="label">Increment</p><p className="num mt-1 text-[26px] text-slate-300">{step ? formatLakh(step) : '—'}</p></div>
          </div>)}

        {myTeamIds.length === 0 ? (
          <p className="border border-line bg-ink-850 px-3 py-3 text-[13px] text-slate-400">You are watching. Claim a team in the lobby to bid.</p>
        ) : !live ? (
          <p className="border border-line bg-ink-850 px-3 py-3 text-[13px] text-slate-400">Bidding opens when the next player is on the block.</p>
        ) : (
          <div className="space-y-2">
            {myTeams.map(t => {
              const st = stats.find(s => s.team.id === t.id)!
              const holding = bidder?.id === t.id
              const reason = reasonFor(t.id)
              return (
                <div key={t.id}>
                  <Button size="lg" variant="primary" block disabled={!!reason} onClick={() => bid(t.id)}
                    icon={<TeamMark team={t.team} size="xs" />}>
                    {holding ? 'Highest bidder' : `Bid ${formatLakh(minNext)}`}{myTeams.length > 1 && !holding && ` as ${t.team.code}`}
                  </Button>
                  <p className={cn('mt-1 text-[12px]', reason && !holding ? 'text-warn' : 'text-slate-500')}>
                    {reason ?? `Purse after: ${formatLakh(st.remaining - (minNext ?? 0))}`}
                  </p>
                </div>)
            })}
          </div>)}
        {live && <History />}
      </div>
    </section>
  )
}