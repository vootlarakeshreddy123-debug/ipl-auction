import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown } from 'lucide-react'
import { useAuction } from '../../../state/AuctionProvider'
import { useLive } from './useLive'
import { Countdown } from './Clock'
import { PlayerPhoto } from '../../../components/PlayerPhoto'
import { PlayerStatsGrid } from '../../../components/PlayerStats'
import { TeamMark } from '../../../components/TeamMark'
import { lakhParts, formatLakh } from '../../../lib/money'
import { cn } from '../../../lib/cn'
import type { PoolPlayer } from '../../../types/db'

function Tag({ children, tone }: { children: React.ReactNode; tone?: 'accent' }) {
  return <span className={cn('inline-block rounded-sm border px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.08em]', tone === 'accent' ? 'border-accent/60 text-accent' : 'border-line-strong text-slate-300')}>{children}</span>
}

function Money({ lakh, className, unitClass }: { lakh: number | null; className?: string; unitClass?: string }) {
  const { value, unit } = lakhParts(lakh)
  return <span className={cn('num', className)}>₹{value}{unit && <span className={cn('ml-1.5 text-[0.42em] font-medium uppercase tracking-wider text-slate-400', unitClass)}>{unit}</span>}</span>
}

/** Sold / unsold banner. Driven by the database event, shown for a few seconds, then gone. */
function Announcement() {
  const { announcement, dismissAnnouncement, pool, teams } = useAuction()
  useEffect(() => { if (!announcement) return; const t = window.setTimeout(dismissAnnouncement, 6000); return () => window.clearTimeout(t) }, [announcement, dismissAnnouncement])
  if (!announcement) return null
  const p = pool.find(x => x.id === announcement.auctionPlayerId); const t = teams.find(x => x.id === announcement.teamId)
  const sold = announcement.kind === 'sold'
  return (
    <div role="status" key={announcement.eventId} className={cn('absolute inset-x-0 top-0 z-10 flex animate-sweep items-center gap-4 border-b-2 bg-ink-950/95 px-5 py-3', sold ? 'border-sold' : 'border-warn')}>
      <span className={cn('display text-[34px]', sold ? 'text-sold' : 'text-warn')}>{sold ? 'Sold' : 'Unsold'}</span>
      <div className="min-w-0 flex-1"><p className="truncate text-[15px] font-medium text-slate-50">{p?.player.full_name ?? 'Player'}</p>{sold && t && <p className="text-xs text-slate-400">to {t.team.name}</p>}</div>
      {sold && t && <TeamMark team={t.team} size="md" />}
      {sold && announcement.price !== null && <Money lakh={announcement.price} className="text-[34px] text-slate-50" />}
    </div>
  )
}

function Profile({ pp }: { pp: PoolPlayer }) {
  const p = pp.player
  const country = p.nationality ?? p.country
  const details = [
    ['Batting', p.batting_style],
    ['Bowling', p.bowling_style],
    ['Previous team', p.previous_team],
    ['IPL experience', p.ipl_experience_years === null ? null : `${p.ipl_experience_years} ${p.ipl_experience_years === 1 ? 'year' : 'years'}`],
    ['Base price', formatLakh(pp.base_price_lakh)],
  ] as const
  return (
    <div className="grid items-stretch gap-5 sm:grid-cols-[minmax(200px,0.8fr)_minmax(0,1.6fr)] sm:gap-7">
      <div className="relative flex items-center justify-center">
        <PlayerPhoto
          name={p.full_name}
          path={p.image_path}
          className="aspect-square w-full max-w-[280px] rounded-full border border-line-strong shadow-lg [&_img]:object-center sm:max-w-[280px]"
          textClass="text-6xl"
        />
        <span className="num absolute left-0 top-0 bg-ink-950/90 px-2 py-1 text-[15px] text-slate-300">#{pp.seq}</span>
      </div>
      <div className="flex min-w-0 flex-col justify-center py-1 sm:min-h-[280px]">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {p.category === 'Marquee' && <Tag tone="accent">Marquee</Tag>}
          <Tag>{p.role}</Tag>
          <Tag>{p.is_overseas ? 'Overseas' : 'Indian'}</Tag>
          {p.is_capped !== null && <Tag>{p.is_capped ? 'Capped' : 'Uncapped'}</Tag>}
        </div>
        <h2 className="display break-words text-[36px] leading-[1.02] text-slate-50 sm:text-[48px]">{p.full_name}</h2>

        <dl className="mt-4 grid grid-cols-2 gap-3">
          <div className="border-l-2 border-accent/70 bg-ink-850/60 px-3 py-2.5">
            <dt className="label">Country</dt>
            <dd className="mt-1 text-[15px] font-medium text-slate-100">{country ?? <span className="text-slate-500">N/A</span>}</dd>
          </div>
          <div className="border-l-2 border-line-strong bg-ink-850/60 px-3 py-2.5">
            <dt className="label">Player type</dt>
            <dd className="mt-1 text-[15px] font-medium text-slate-100">{p.role || <span className="text-slate-500">N/A</span>}</dd>
          </div>
        </dl>

        <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3">
          {details.map(([k, v]) => (
            <div key={k} className="border-t border-line pt-2">
              <dt className="label">{k}</dt>
              <dd className="mt-1 text-[14px] text-slate-100">{v ?? <span className="text-slate-600">N/A</span>}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}

export function Stage() {
  const { id, state, settings, pool, teams, squads } = useAuction()
  const { live, current, bidding, bidder, lot, total } = useLive()
  const [stats, setStats] = useState(false)
  if (!state || !settings) return null

  if (state.status === 'ended') return (
    <section className="panel flex min-h-[420px] flex-col items-center justify-center px-6 text-center">
      <p className="label">Auction complete</p><h2 className="display mt-3 text-[44px]">That’s the hammer</h2>
      <p className="mt-2 text-[13px] text-slate-400">Every purchase and purse is final.</p>
      <Link to={`/auction/${id}/results`} className="mt-5 rounded bg-accent px-5 py-2.5 text-[13px] font-medium text-accent-ink hover:bg-accent-strong">View results</Link>
    </section>
  )

  const subject = live ?? (current && (current.status === 'sold' || current.status === 'unsold') ? current : null)
  if (!subject) {
    const left = pool.filter(p => p.status === 'upcoming').length
    return (
      <section className="panel relative flex min-h-[420px] flex-col items-center justify-center px-6 text-center">
        <Announcement />
        <p className="label">{state.status === 'paused' ? 'Paused' : 'Between lots'}</p>
        <h2 className="display mt-3 text-[40px]">{state.status === 'paused' ? 'The auctioneer has paused the room' : 'Waiting for the next player'}</h2>
        <p className="mt-2 text-[13px] text-slate-400">{left > 0 ? `${left} players still to come.` : 'No upcoming players remain.'}</p>
      </section>
    )
  }

  const result = subject.status === 'sold' ? { kind: 'sold' as const, team: teams.find(t => t.id === subject.sold_to), price: subject.sold_price_lakh } : subject.status === 'unsold' ? { kind: 'unsold' as const } : null
  void squads
  return (
    <section className="panel relative overflow-hidden">
      <Announcement />
      <div className="flex items-center justify-between border-b border-line px-5 py-2.5">
        <p className="label">Lot <span className="num text-[16px] text-slate-200">{lot}</span> of {total}</p>
        {live && <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-live"><span className={cn('h-1.5 w-1.5 rounded-full bg-live', state.status === 'running' && 'animate-beat')} />{state.status === 'paused' ? 'On the block · paused' : 'On the block'}</span>}
        {result && <span className={cn('text-[11px] font-semibold uppercase tracking-[0.12em]', result.kind === 'sold' ? 'text-sold' : 'text-warn')}>Last lot · {result.kind}</span>}
      </div>
      <div className="p-5"><Profile pp={subject} /></div>

      <div className="grid items-stretch border-t border-line sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="border-b border-line p-5 sm:border-b-0 sm:border-r">
          {live ? (<>
            <p className="label">{bidding === null ? 'Opening price' : 'Current bid'}</p>
            <Money lakh={bidding ?? live.base_price_lakh} className="mt-1.5 block text-[68px] text-slate-50 sm:text-[84px]" />
            <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
              {bidder ? (<><span className="h-8 w-[3px]" style={{ background: bidder.team.primary_color }} /><TeamMark team={bidder.team} size="md" /><div className="min-w-0"><p className="label">Highest bidder</p><p className="truncate text-[14px] text-slate-100">{bidder.team.name}</p></div></>)
                : <p className="text-[13px] text-slate-500">No bids yet. The first bid opens at the base price.</p>}
            </div>
          </>) : result?.kind === 'sold' ? (<>
            <p className="label text-sold">Sold</p><Money lakh={result.price ?? null} className="mt-1.5 block text-[68px] text-slate-50" />
            <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">{result.team && <><TeamMark team={result.team.team} size="md" /><p className="text-[14px] text-slate-100">{result.team.team.name}</p></>}</div>
          </>) : (<><p className="label text-warn">Unsold</p><p className="display mt-2 text-[44px] text-slate-300">No bid met the base price</p></>)}
        </div>
        {live && <div className="flex items-center justify-end p-5"><Countdown /></div>}
      </div>

      <div className="border-t border-line">
        <button onClick={() => setStats(s => !s)} aria-expanded={stats} className="flex w-full items-center justify-between px-5 py-3 text-[13px] font-medium text-slate-300 hover:bg-ink-850">
          Career statistics<ChevronDown className={cn('h-4 w-4 transition-transform', stats && 'rotate-180')} />
        </button>
        {stats && <div className="animate-fade border-t border-line px-5 py-4"><PlayerStatsGrid stats={subject.player.stats} />{subject.player.source_note && <p className="mt-4 text-xs text-slate-600">Source: {subject.player.source_note}</p>}</div>}
      </div>
    </section>
  )
}
