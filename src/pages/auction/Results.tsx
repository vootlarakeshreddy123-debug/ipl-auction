import { Link } from 'react-router-dom'
import { Download, Printer, ArrowLeft } from 'lucide-react'
import { useAuction } from '../../state/AuctionProvider'
import { teamStats, summarize } from '../../lib/derive'
import { toCsv, download, slug, resultRows, teamRows, unsoldRows } from '../../services/export'
import { Button } from '../../components/ui/Button'
import { TeamMark } from '../../components/TeamMark'
import { PageSkeleton, EmptyState } from '../../components/ui/Feedback'
import { formatLakh } from '../../lib/money'
import { fmtDateTime } from '../../lib/format'

export default function Results({ admin = false }: { admin?: boolean }) {
  const { id, auction, teams, squads, pool, settings, state, loading } = useAuction()
  if (loading || !auction || !settings) return <PageSkeleton />
  const sum = summarize(pool)
  const stats = teamStats(teams, squads, pool, settings)
  const base = slug(auction.name)
  const back = admin ? `/admin/auctions/${id}` : `/auction/${id}/live`
  const ended = state?.status === 'ended'
  const exportJson = () => download(`${base}-results.json`, JSON.stringify({ auction: { id, name: auction.name, season: auction.season, status: state?.status }, summary: sum && { total: sum.total, sold: sum.sold, unsold: sum.unsold, spent_lakh: sum.spent }, teams: teamRows(teams, squads), purchases: resultRows(teams, squads, pool), unsold: unsoldRows(pool) }, null, 2), 'application/json')
  const soldLine = (p: typeof sum.highest) => p ? `${p.player.full_name} · ${formatLakh(p.sold_price_lakh)}` : 'N/A'

  return (
    <div className="mx-auto max-w-[1180px] px-3 pb-14 sm:px-5 print:max-w-none print:px-0">
      <div className="flex flex-wrap items-center gap-3 py-3 print:hidden">
        <Link to={back} className="inline-flex items-center gap-1.5 text-[13px] text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4" />Back</Link>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" icon={<Download className="h-4 w-4" />} disabled={squads.length === 0} onClick={() => download(`${base}-purchases.csv`, toCsv(resultRows(teams, squads, pool)), 'text/csv')}>Purchases CSV</Button>
          <Button size="sm" icon={<Download className="h-4 w-4" />} onClick={() => download(`${base}-teams.csv`, toCsv(teamRows(teams, squads)), 'text/csv')}>Teams CSV</Button>
          <Button size="sm" icon={<Download className="h-4 w-4" />} onClick={exportJson}>JSON</Button>
          <Button size="sm" variant="primary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>Print report</Button>
        </div>
      </div>

      <header className="border-b border-line pb-4">
        <p className="label">{auction.season} · {auction.auction_type}</p>
        <h1 className="display text-[38px] leading-none">{auction.name}</h1>
        <p className="mt-2 text-[13px] text-slate-400">{ended ? 'Final results' : 'Interim results. The auction has not ended.'} · Generated {fmtDateTime(new Date().toISOString())}</p>
      </header>

      <div className="mt-4 grid grid-cols-2 gap-px border border-line bg-line md:grid-cols-4">
        {[['Players sold', `${sum.sold} of ${sum.total}`], ['Unsold', String(sum.unsold)], ['Total spent', formatLakh(sum.spent)], ['Still to come', String(sum.remaining)]].map(([k, v]) => <div key={k} className="bg-ink-900 p-4"><p className="label">{k}</p><p className="num mt-1.5 text-[28px] leading-none">{v}</p></div>)}
      </div>
      <dl className="mt-3 grid gap-px border border-line bg-line md:grid-cols-3">
        {[['Most expensive', soldLine(sum.highest)], ['Most expensive Indian', soldLine(sum.highestIndian)], ['Most expensive overseas', soldLine(sum.highestOverseas)]].map(([k, v]) => <div key={k} className="bg-ink-900 p-4"><dt className="label">{k}</dt><dd className="mt-1.5 text-[14px] text-slate-100">{v}</dd></div>)}
      </dl>

      <section className="panel mt-4">
        <div className="border-b border-line px-4 py-2.5"><h2 className="label">Team summary</h2></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-[0.08em] text-slate-500"><th className="px-4 py-2 font-medium">Team</th><th className="px-2 py-2 text-right font-medium">Players</th><th className="px-2 py-2 text-right font-medium">Overseas</th><th className="px-2 py-2 text-right font-medium">Spent</th><th className="px-2 py-2 text-right font-medium">Purse left</th><th className="px-4 py-2 font-medium">Top buy</th></tr></thead>
          <tbody className="divide-y divide-line">
            {[...stats].sort((a, b) => b.spent - a.spent).map(s => (
              <tr key={s.team.id}>
                <td className="px-4 py-2"><Link to={admin ? `/admin/auctions/${id}/team/${s.team.id}` : `/auction/${id}/team/${s.team.id}`} className="flex items-center gap-2.5 text-[13px] text-slate-100 hover:text-accent"><TeamMark team={s.team.team} size="xs" />{s.team.team.name}</Link></td>
                <td className="num px-2 py-2 text-right text-[16px]">{s.count}</td><td className="num px-2 py-2 text-right text-[16px]">{s.overseas}</td>
                <td className="num px-2 py-2 text-right text-[16px]">{formatLakh(s.spent)}</td><td className="num px-2 py-2 text-right text-[16px]">{formatLakh(s.remaining)}</td>
                <td className="px-4 py-2 text-[13px] text-slate-400">{s.highest ? `${s.highest.pp.player.full_name} · ${formatLakh(s.highest.squad.price_lakh)}` : 'N/A'}</td>
              </tr>))}
          </tbody></table></div>
      </section>

      {stats.filter(s => s.count > 0).map(s => (
        <section key={s.team.id} className="panel mt-3 break-inside-avoid">
          <div className="flex items-center gap-3 border-b border-line px-4 py-2.5"><TeamMark team={s.team.team} size="xs" /><h3 className="text-[13px] font-medium text-slate-100">{s.team.team.name}</h3><span className="ml-auto text-[12px] text-slate-500">{s.count} players · {formatLakh(s.spent)}</span></div>
          <ul className="divide-y divide-line">{s.entries.map(e => <li key={e.pp.id} className="flex items-center gap-3 px-4 py-1.5 text-[13px]"><span className="min-w-0 flex-1 truncate text-slate-200">{e.pp.player.full_name}</span><span className="hidden text-slate-500 sm:block">{e.pp.player.role}</span><span className="w-12 text-right text-[11px] text-slate-500">{e.pp.player.is_overseas ? 'OS' : 'IND'}</span><span className="num w-24 text-right text-[16px]">{formatLakh(e.squad.price_lakh)}</span></li>)}</ul>
        </section>))}
      {sum.sold === 0 && <div className="mt-4"><EmptyState title="No purchases yet" body="Results fill in as players are sold." /></div>}

      {pool.some(p => p.status === 'unsold') && (
        <section className="panel mt-3 break-inside-avoid"><div className="border-b border-line px-4 py-2.5"><h2 className="label">Unsold players</h2></div>
          <ul className="grid divide-y divide-line sm:grid-cols-2 sm:divide-y-0">{pool.filter(p => p.status === 'unsold').map(p => <li key={p.id} className="flex justify-between gap-3 px-4 py-1.5 text-[13px]"><span className="truncate text-slate-200">{p.player.full_name}</span><span className="num text-[15px] text-slate-400">{formatLakh(p.base_price_lakh)}</span></li>)}</ul>
        </section>)}
    </div>
  )
}
