import { useMemo, useState } from 'react'
import { useAuction } from '../../../state/AuctionProvider'
import { PlayerPhoto } from '../../../components/PlayerPhoto'
import { TeamMark } from '../../../components/TeamMark'
import { formatLakh } from '../../../lib/money'
import { eventLabel, timeAgo } from '../../../lib/events'
import { cn } from '../../../lib/cn'
import type { PoolPlayer } from '../../../types/db'

type Tab = 'upcoming' | 'sold' | 'unsold' | 'activity'

function Row({ pp, right }: { pp: PoolPlayer; right?: React.ReactNode }) {
  return (
    <li className="flex w-[188px] shrink-0 items-center gap-2.5 border border-line bg-ink-850 p-2">
      <PlayerPhoto name={pp.player.full_name} path={pp.player.image_path} className="h-10 w-10 shrink-0 rounded-sm" textClass="text-sm" />
      <div className="min-w-0 flex-1"><p className="truncate text-[12.5px] text-slate-100">{pp.player.full_name}</p><p className="truncate text-[11px] text-slate-500">{pp.player.role}</p></div>
      {right}
    </li>
  )
}

export function QueueStrip() {
  const { pool, teams, events } = useAuction()
  const [tab, setTab] = useState<Tab>('upcoming')
  const g = useMemo(() => ({
    upcoming: pool.filter(p => p.status === 'upcoming').sort((a, b) => a.seq - b.seq),
    sold: pool.filter(p => p.status === 'sold').sort((a, b) => b.seq - a.seq),
    unsold: pool.filter(p => p.status === 'unsold').sort((a, b) => b.seq - a.seq),
  }), [pool])
  const tabs: Array<[Tab, string, number | null]> = [['upcoming', 'Up next', g.upcoming.length], ['sold', 'Sold', g.sold.length], ['unsold', 'Unsold', g.unsold.length], ['activity', 'Activity', null]]
  const list = tab === 'activity' ? [] : g[tab]
  return (
    <section className="panel">
      <div role="tablist" className="flex overflow-x-auto border-b border-line">
        {tabs.map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-3 text-[12px] md:py-2.5 font-medium uppercase tracking-[0.08em] transition-colors', tab === k ? 'border-accent text-slate-50' : 'border-transparent text-slate-500 hover:text-slate-200')}>
            {label}{n !== null && <span className="num ml-1.5 text-[14px] text-slate-400">{n}</span>}
          </button>))}
      </div>
      <div className="p-3">
        {tab === 'activity' ? (
          events.length === 0 ? <p className="px-1 py-3 text-[13px] text-slate-500">Nothing has happened yet.</p> :
          <ul className="max-h-[132px] divide-y divide-line overflow-y-auto">{events.slice(0, 20).map(e => <li key={e.id} className="flex justify-between gap-3 py-1.5 text-[12.5px]"><span className="truncate text-slate-300">{eventLabel(e)}</span><span className="shrink-0 text-slate-600">{timeAgo(e.created_at)}</span></li>)}</ul>
        ) : list.length === 0 ? <p className="px-1 py-3 text-[13px] text-slate-500">{tab === 'upcoming' ? 'No upcoming players.' : tab === 'sold' ? 'No players sold yet.' : 'No unsold players.'}</p> : (
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {list.map(pp => <Row key={pp.id} pp={pp} right={tab === 'sold' ? (<div className="text-right">{teams.find(t => t.id === pp.sold_to) && <TeamMark team={teams.find(t => t.id === pp.sold_to)!.team} size="xs" />}<p className="num text-[13px] text-slate-200">{formatLakh(pp.sold_price_lakh)}</p></div>) : tab === 'upcoming' ? <span className="num text-[12px] text-slate-500">{formatLakh(pp.base_price_lakh)}</span> : undefined} />)}
          </ul>)}
      </div>
    </section>
  )
}
