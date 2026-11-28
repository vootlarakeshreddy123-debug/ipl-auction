import { Link } from 'react-router-dom'
import { useAuction } from '../../../state/AuctionProvider'
import { useLive } from './useLive'
import { TeamMark } from '../../../components/TeamMark'
import { formatLakh } from '../../../lib/money'
import { cn } from '../../../lib/cn'

/** Left rail: every franchise, purse and squad position. Highest bidder is edged in its own colour; "you" is marked. */
export function TeamsPanel({ admin, columns }: { admin?: boolean; columns?: boolean }) {
  const { id, settings, myTeamIds } = useAuction()
  const { stats, bidder, activeTeamIds } = useLive()
  const base = admin ? `/admin/auctions/${id}` : `/auction/${id}`
  if (!settings) return null
  return (
    <section className="panel">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5"><h2 className="label">Teams</h2><span className="text-[11px] text-slate-500">Purse · Squad · OS</span></div>
      <ul className={columns ? 'grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-px bg-line' : 'divide-y divide-line'}>
        {stats.map(s => {
          const lead = bidder?.id === s.team.id; const mine = myTeamIds.includes(s.team.id)
          return (
            <li key={s.team.id} className={cn('relative transition-colors', columns && 'bg-ink-900', lead && 'bg-ink-800')}>
              <span className="absolute inset-y-0 left-0 w-[3px] transition-opacity" style={{ background: s.team.team.primary_color, opacity: lead ? 1 : 0.35 }} />
              <Link to={`${base}/team/${s.team.id}`} className="flex items-center gap-3 py-2.5 pl-4 pr-3 hover:bg-ink-850">
                <TeamMark team={s.team.team} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-[13px] text-slate-100">
                    <span className="truncate">{s.team.team.name}</span>
                    {mine && <span className="rounded-sm bg-accent px-1 text-[10px] font-semibold uppercase text-accent-ink">You</span>}
                    {activeTeamIds.has(s.team.id) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sold" title="Has a controller" />}
                  </p>
                  <p className="text-[11px] text-slate-500">{lead ? <span className="text-accent">Highest bidder</span> : `${s.count}/${settings.max_squad} players`}</p>
                </div>
                <div className="text-right"><p className="num text-[17px] leading-none text-slate-100">{formatLakh(s.remaining)}</p><p className="mt-1 text-[11px] text-slate-500">{s.count} · {s.overseas}/{settings.max_overseas}</p></div>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
