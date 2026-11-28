import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Button } from '../../components/ui/Button'
import { EmptyState, ErrorState, PageHeader, Skeleton, StatStrip, StatusPill } from '../../components/ui/Feedback'
import { eventLabel, timeAgo } from '../../lib/events'
import { fmtDateTime, errMsg } from '../../lib/format'
import type { Auction, AuctionEvent, AuctionStatus } from '../../types/db'

interface Row extends Auction { auction_teams: [{ count: number }]; participants: [{ count: number }]; auction_players: [{ count: number }] }
interface Feed extends AuctionEvent { auctions: { name: string } | null }
interface Sold { auction_id: string }

/** What the last visit loaded. Shown immediately on the next visit while fresh data is fetched in the background. */
let lastLoad: { rows: Row[]; feed: Feed[]; playerCount: number; soldBy: Record<string, number> } | null = null

export default function Dashboard() {
  const nav = useNavigate()
  const [rows, setRows] = useState<Row[] | null>(lastLoad?.rows ?? null)
  const [feed, setFeed] = useState<Feed[]>(lastLoad?.feed ?? [])
  const [playerCount, setPlayerCount] = useState(lastLoad?.playerCount ?? 0)
  const [soldBy, setSoldBy] = useState<Record<string, number>>(lastLoad?.soldBy ?? {})
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [a, e, p, s] = await Promise.all([
        supabase.from('auctions').select('*, auction_teams(count), participants(count), auction_players(count)').order('created_at', { ascending: false }),
        supabase.from('auction_events').select('*, auctions(name)').order('id', { ascending: false }).limit(14),
        supabase.from('players').select('id', { count: 'exact', head: true }).eq('is_active', true),
        supabase.from('auction_players').select('auction_id').eq('status', 'sold'),
      ])
      for (const r of [a, e, p, s]) if (r.error) throw new Error(r.error.message)
      const nextRows = (a.data ?? []) as unknown as Row[]
      const nextFeed = (e.data ?? []) as unknown as Feed[]
      const m: Record<string, number> = {}
      for (const x of (s.data ?? []) as Sold[]) m[x.auction_id] = (m[x.auction_id] ?? 0) + 1
      lastLoad = { rows: nextRows, feed: nextFeed, playerCount: p.count ?? 0, soldBy: m }
      setRows(nextRows); setFeed(nextFeed); setPlayerCount(p.count ?? 0); setSoldBy(m)
    } catch (err) { setError(errMsg(err)) }
  }, [])
  useEffect(() => { void load() }, [load])

  if (error && rows === null) return <ErrorState message={error} onRetry={() => void load()} />
  const count = (st: AuctionStatus[]) => rows?.filter(r => st.includes(r.status)).length ?? 0
  const participants = rows?.reduce((a, r) => a + (r.participants[0]?.count ?? 0), 0) ?? 0

  return (
    <>
      <PageHeader title="Dashboard" eyebrow="Administration" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => nav('/admin/auctions/new')}>New auction</Button>} />

      {rows === null ? <Skeleton className="h-24" /> : (
        <StatStrip items={[
          { label: 'Auctions', value: rows.length },
          { label: 'Active', value: count(['running', 'paused']), sub: 'live or paused' },
          { label: 'In lobby', value: count(['lobby']) },
          { label: 'Completed', value: count(['ended']) },
          { label: 'Participants', value: participants },
          { label: 'Players in database', value: playerCount },
        ]} />
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="panel overflow-hidden">
          <div className="panel-head"><h2 className="label">Auctions</h2></div>
          {rows === null ? <div className="space-y-2 p-4"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
            : rows.length === 0 ? <EmptyState title="No auctions yet" body="Create your first auction: pick teams, a player pool and the rules, then share the invite code." action={<Button variant="primary" onClick={() => nav('/admin/auctions/new')}>Create an auction</Button>} />
            : (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Auction</th><th>Status</th><th className="text-right">Teams</th><th className="text-right">People</th><th className="text-right">Sold / pool</th><th>Created</th></tr></thead>
                  <tbody>
                    {rows.map(r => (
                      <tr key={r.id}>
                        <td><Link to={`/admin/auctions/${r.id}`} className="font-medium text-slate-100 hover:text-accent">{r.name}</Link><div className="text-xs text-slate-500">{r.season} · {r.auction_type}</div></td>
                        <td><StatusPill status={r.status} /></td>
                        <td className="num text-right text-[16px]">{r.auction_teams[0]?.count ?? 0}</td>
                        <td className="num text-right text-[16px]">{r.participants[0]?.count ?? 0}</td>
                        <td className="num text-right text-[16px]">{soldBy[r.id] ?? 0}<span className="text-slate-600"> / {r.auction_players[0]?.count ?? 0}</span></td>
                        <td className="whitespace-nowrap text-xs text-slate-400">{fmtDateTime(r.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>

        <section className="panel self-start">
          <div className="panel-head"><h2 className="label">Recent activity</h2></div>
          {feed.length === 0 ? <p className="px-4 py-8 text-center text-[13px] text-slate-500">Nothing has happened yet.</p> : (
            <ul className="divide-y divide-line">
              {feed.map(e => (
                <li key={e.id} className="px-4 py-2.5">
                  <p className="text-[13px] text-slate-200">{eventLabel(e)}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{e.auctions?.name ?? 'Auction'} · {timeAgo(e.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}