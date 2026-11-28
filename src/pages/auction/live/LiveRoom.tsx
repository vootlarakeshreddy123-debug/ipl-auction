import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useAuction } from '../../../state/AuctionProvider'
import { StatusPill } from '../../../components/ui/Feedback'
import { PageSkeleton } from '../../../components/ui/Feedback'
import { TeamsPanel } from './TeamsPanel'
import { Stage } from './Stage'
import { BidPanel, MobileBidBar } from './BidPanel'
import { QueueStrip } from './QueueStrip'
import { AdminControls } from './AdminControls'
import { useWidth } from '../../../lib/useWidth'
import { cn } from '../../../lib/cn'

type Pane = 'stage' | 'teams' | 'bid'

/**
 * Broadcast layout that follows the width the room really has (not the browser window, which the admin sidebar eats into):
 *   narrow  (< 880px)   tabs: Player | Bid | Teams
 *   medium  (880-1239)  player stage + bidding side by side, teams as a grid underneath
 *   wide    (>= 1240)   teams rail | player stage | bidding, queue strip beneath
 */
export default function LiveRoom({ admin = false }: { admin?: boolean }) {
  const { id, auction, state, loading, myTeamIds } = useAuction()
  const [pane, setPane] = useState<Pane>('stage')
  const [ref, w] = useWidth<HTMLDivElement>()
  const mode = w === 0 ? 'medium' : w < 880 ? 'narrow' : w < 1240 ? 'medium' : 'wide'
  if (loading || !state || !auction) return <PageSkeleton />
  const back = admin ? `/admin/auctions/${id}` : `/auction/${id}/lobby`
  const shown = (p: Pane) => mode !== 'narrow' || pane === p
  const tabs: Array<[Pane, string]> = [['stage', 'Player'], ['bid', myTeamIds.length ? 'Bid' : 'Bids'], ['teams', 'Teams']]
  const cols = mode === 'wide' ? (w >= 1560 ? 'grid-cols-[300px_minmax(0,1fr)_400px]' : 'grid-cols-[280px_minmax(0,1fr)_350px]')
    : mode === 'medium' ? 'grid-cols-[minmax(0,1fr)_minmax(300px,360px)]' : 'grid-cols-1'

  return (
    <div ref={ref} className={cn('mx-auto w-full max-w-[1760px] px-3 sm:px-5', mode === 'narrow' && pane !== 'bid' ? 'pb-28' : 'pb-10')}>
      {!admin && (
        <div className="flex h-12 items-center gap-3">
          <Link to={back} className="-ml-1 inline-flex items-center gap-1.5 rounded px-1 text-[13px] text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" />Lobby</Link>
          <span className="h-4 w-px bg-line" /><h1 className="display min-w-0 truncate text-[18px]">{auction.name}</h1><StatusPill status={state.status} />
        </div>)}

      {mode === 'narrow' && (
        <div role="tablist" className="sticky top-0 z-20 mb-3 grid grid-cols-3 border border-line bg-ink-950">
          {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={pane === k} onClick={() => setPane(k)} className={cn('h-11 text-[12px] font-medium uppercase tracking-[0.08em]', pane === k ? 'bg-ink-700 text-white' : 'text-slate-500')}>{l}</button>)}
        </div>)}

      <div className={cn('grid items-start gap-3', cols)}>
        {shown('teams') && <div className={cn(mode === 'wide' && 'order-1', mode === 'medium' && 'order-3 col-span-2')}><TeamsPanel admin={admin} columns={mode === 'medium'} /></div>}
        {shown('stage') && <div className={cn('min-w-0 space-y-3', mode === 'wide' && 'order-2', mode === 'medium' && 'order-1')}><Stage />{admin && <AdminControls />}</div>}
        {shown('bid') && <div className={cn(mode === 'wide' && 'order-3', mode === 'medium' && 'order-2')}><BidPanel /></div>}
      </div>
      <div className="mt-3"><QueueStrip /></div>
      {mode === 'narrow' && pane !== 'bid' && <MobileBidBar />}
    </div>
  )
}
