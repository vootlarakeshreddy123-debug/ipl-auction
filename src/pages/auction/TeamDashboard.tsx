import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useAuction } from '../../state/AuctionProvider'
import { teamStats } from '../../lib/derive'
import { TeamMark } from '../../components/TeamMark'
import { PlayerPhoto } from '../../components/PlayerPhoto'
import { EmptyState, PageSkeleton } from '../../components/ui/Feedback'
import { formatLakh } from '../../lib/money'
import { ROLES } from '../../types/db'
import { cn } from '../../lib/cn'

function Stat({ label, value, sub, warn }: { label: string; value: React.ReactNode; sub?: string; warn?: boolean }) {
  return <div className="bg-ink-900 p-4"><p className="label">{label}</p><p className={cn('num mt-1.5 text-[30px] leading-none', warn ? 'text-warn' : 'text-slate-50')}>{value}</p>{sub && <p className="mt-1.5 text-[12px] text-slate-500">{sub}</p>}</div>
}

export default function TeamDashboard({ admin = false }: { admin?: boolean }) {
  const { id, teams, squads, pool, settings, loading, myTeamIds } = useAuction()
  const { teamId } = useParams()
  if (loading || !settings) return <PageSkeleton />
  const stat = teamStats(teams, squads, pool, settings).find(s => s.team.id === teamId)
  const back = admin ? `/admin/auctions/${id}/live` : `/auction/${id}/live`
  if (!stat) return <div className="mx-auto max-w-3xl px-5 py-10"><EmptyState title="Team not found" body="This team is not part of the auction." action={<Link className="text-accent hover:underline" to={back}>Back to the auction</Link>} /></div>
  const t = stat.team
  const need = Math.max(0, settings.min_squad - stat.count)
  const mine = myTeamIds.includes(t.id)

  return (
    <div className="mx-auto max-w-[1180px] px-3 pb-12 sm:px-5">
      <div className="py-3"><Link to={back} className="inline-flex items-center gap-1.5 text-[13px] text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" />Auction</Link></div>
      <header className="panel relative overflow-hidden">
        <span className="absolute inset-y-0 left-0 w-1" style={{ background: t.team.primary_color }} />
        <div className="flex flex-wrap items-center gap-4 py-5 pl-7 pr-5">
          <TeamMark team={t.team} size="lg" />
          <div className="min-w-0 flex-1"><p className="label">{mine ? 'Your team' : 'Franchise'}</p><h1 className="display text-[34px] leading-none">{t.team.name}</h1></div>
          <div className="text-right"><p className="label">Purse remaining</p><p className="num text-[44px] leading-none">{formatLakh(stat.remaining)}</p></div>
        </div>
      </header>

      <div className="mt-3 grid grid-cols-2 gap-px border border-line bg-line md:grid-cols-4">
        <Stat label="Spent" value={formatLakh(stat.spent)} sub={`of ${formatLakh(t.budget_lakh)}`} />
        <Stat label="Squad" value={`${stat.count}/${settings.max_squad}`} sub={need > 0 ? `${need} more to reach the minimum of ${settings.min_squad}` : 'Minimum squad met'} warn={need > 0 && stat.slotsLeft === 0} />
        <Stat label="Overseas" value={`${stat.overseas}/${settings.max_overseas}`} sub={`${stat.overseasLeft} slots left`} />
        <Stat label="Average price" value={stat.average === null ? 'N/A' : formatLakh(stat.average)} sub={stat.highest ? `Top: ${stat.highest.pp.player.full_name}` : 'No purchases yet'} />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="panel">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5"><h2 className="label">Squad</h2><span className="text-[11px] text-slate-500">Sorted by price</span></div>
          {stat.entries.length === 0 ? <div className="p-4"><EmptyState title="No players yet" body="Purchases appear here the moment they are sold." /></div> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left">
                <thead><tr className="border-b border-line text-[11px] uppercase tracking-[0.08em] text-slate-500"><th className="px-4 py-2 font-medium">Player</th><th className="px-2 py-2 font-medium">Role</th><th className="px-2 py-2 font-medium">Origin</th><th className="px-4 py-2 text-right font-medium">Price</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {stat.entries.map(e => (
                    <tr key={e.pp.id} className="hover:bg-ink-850">
                      <td className="px-4 py-2"><div className="flex items-center gap-3"><PlayerPhoto name={e.pp.player.full_name} path={e.pp.player.image_path} className="h-9 w-9 rounded-sm" textClass="text-xs" /><span className="text-[13px] text-slate-100">{e.pp.player.full_name}</span></div></td>
                      <td className="px-2 py-2 text-[13px] text-slate-400">{e.pp.player.role}</td>
                      <td className="px-2 py-2 text-[13px] text-slate-400">{e.pp.player.is_overseas ? 'Overseas' : 'Indian'}</td>
                      <td className="num px-4 py-2 text-right text-[17px]">{formatLakh(e.squad.price_lakh)}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>)}
        </section>
        <section className="panel self-start">
          <div className="border-b border-line px-4 py-2.5"><h2 className="label">Composition</h2></div>
          <dl className="divide-y divide-line">
            {ROLES.map(r => <div key={r} className="flex items-center justify-between px-4 py-2.5"><dt className="text-[13px] text-slate-300">{r}</dt><dd className="num text-[18px]">{stat.roles[r]}</dd></div>)}
            <div className="flex items-center justify-between px-4 py-2.5"><dt className="text-[13px] text-slate-300">Indian players</dt><dd className="num text-[18px]">{stat.indian}</dd></div>
            <div className="flex items-center justify-between px-4 py-2.5"><dt className="text-[13px] text-slate-300">Overseas players</dt><dd className="num text-[18px]">{stat.overseas}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  )
}
