import { Link, NavLink } from 'react-router-dom'
import { useAuction } from '../state/AuctionProvider'
import { StatusPill } from './ui/Feedback'
import { Wordmark } from './Wordmark'
import { TeamMark } from './TeamMark'
import { cn } from '../lib/cn'

export function ParticipantBar() {
  const { id, auction, isAdmin, myTeamIds, teams, state } = useAuction()
  if (!auction) return null
  const links = [
    { to: `/auction/${id}/lobby`, label: 'Lobby' }, { to: `/auction/${id}/live`, label: 'Live auction' },
    ...(myTeamIds[0] ? [{ to: `/auction/${id}/team/${myTeamIds[0]}`, label: 'My team' }] : []), { to: `/auction/${id}/results`, label: 'Results' },
  ]
  const mine = teams.filter(t => myTeamIds.includes(t.id))
  return (
    <header className="no-print border-b border-line bg-ink-900">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5">
        <Wordmark compact />
        <div className="min-w-0"><p className="truncate text-[13px] font-medium text-slate-100">{auction.name}</p></div>
        {state && <StatusPill status={state.status} />}
        <nav className="order-last flex w-full gap-1 overflow-x-auto md:order-none md:ml-4 md:w-auto" aria-label="Auction">
          {links.map(l => <NavLink key={l.to} to={l.to} className={({ isActive }) => cn('whitespace-nowrap rounded px-3 py-2.5 text-[13px] md:py-1.5 font-medium', isActive ? 'bg-ink-700 text-white' : 'text-slate-400 hover:text-slate-100')}>{l.label}</NavLink>)}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {mine.map(t => <TeamMark key={t.id} team={t.team} size="sm" />)}
          {isAdmin && <Link to={`/admin/auctions/${id}`} className="text-[12px] text-slate-400 hover:text-white">Admin view</Link>}
        </div>
      </div>
    </header>
  )
}
