import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { api } from '../../services/api'
import { useAuction } from '../../state/AuctionProvider'
import { useAdminActions } from '../../state/useAdminActions'
import { Button } from '../../components/ui/Button'
import { Field, Input, Select } from '../../components/ui/Form'
import { Dialog, useConfirm } from '../../components/ui/Overlay'
import { EmptyState } from '../../components/ui/Feedback'
import { TeamMark } from '../../components/TeamMark'
import { formatLakh } from '../../lib/money'
import { roleShort } from '../../lib/format'
import { cn } from '../../lib/cn'
import type { Player, PoolStatus } from '../../types/db'

const tone: Record<PoolStatus, string> = { upcoming: 'text-slate-300', live: 'text-live', sold: 'text-sold', unsold: 'text-warn', removed: 'text-slate-600' }

function AddPlayers({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id, pool } = useAuction(); const { busy, run } = useAdminActions()
  const [all, setAll] = useState<Pick<Player, 'id' | 'full_name' | 'role' | 'base_price_lakh' | 'is_overseas'>[]>([])
  const [q, setQ] = useState('')
  useEffect(() => { if (open) void supabase.from('players').select('id, full_name, role, base_price_lakh, is_overseas').eq('is_active', true).order('full_name').limit(3000).then(r => setAll((r.data ?? []) as typeof all)) }, [open])
  const inPool = useMemo(() => new Set(pool.filter(p => p.status !== 'removed').map(p => p.player_id)), [pool])
  const rows = all.filter(p => !inPool.has(p.id) && (!q || p.full_name.toLowerCase().includes(q.toLowerCase()))).slice(0, 80)
  return (
    <Dialog open={open} onClose={onClose} title="Add player to this auction" width="max-w-2xl">
      <Field label="Search players not yet in the pool" htmlFor="ap-q"><Input id="ap-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Player name" /></Field>
      <div className="mt-3 max-h-[360px] overflow-auto rounded border border-line">
        {rows.length === 0 ? <p className="px-4 py-8 text-center text-[13px] text-slate-500">No matching players available.</p> : (
          <table className="tbl"><tbody>{rows.map(p => (
            <tr key={p.id}><td className="text-slate-100">{p.full_name}</td><td>{roleShort(p.role)}</td><td>{p.is_overseas ? 'Overseas' : 'Indian'}</td><td className="num text-right text-[15px]">{formatLakh(p.base_price_lakh)}</td>
              <td className="text-right"><Button size="sm" loading={busy === p.id} onClick={() => void run(p.id, () => api.addPlayer(id, p.id), `${p.full_name} added to the end of the queue`)}>Add</Button></td></tr>))}</tbody></table>
        )}
      </div>
    </Dialog>
  )
}

export default function AuctionPool() {
  const { id, pool, teams, isAdmin, state } = useAuction()
  const confirm = useConfirm(); const { busy, run } = useAdminActions()
  const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [adding, setAdding] = useState(false)
  const rows = pool.filter(p => (!q || p.player.full_name.toLowerCase().includes(q.toLowerCase())) && (status ? p.status === status : p.status !== 'removed'))
  const tm = (tid: string | null) => teams.find(t => t.id === tid)
  const counts = (s: PoolStatus) => pool.filter(p => p.status === s).length
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Search" className="w-56"><Input value={q} onChange={e => setQ(e.target.value)} placeholder="Player name" /></Field>
          <Field label="Status" className="w-44"><Select value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">In play ({pool.length - counts('removed')})</option><option value="upcoming">Upcoming ({counts('upcoming')})</option><option value="sold">Sold ({counts('sold')})</option>
            <option value="unsold">Unsold ({counts('unsold')})</option><option value="removed">Removed ({counts('removed')})</option></Select></Field>
        </div>
        {isAdmin && state?.status !== 'ended' && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add player</Button>}
      </div>
      <section className="panel overflow-hidden">
        {rows.length === 0 ? <EmptyState title="No players match" /> : (
          <div className="max-h-[620px] overflow-auto"><table className="tbl">
            <thead className="sticky top-0"><tr><th className="w-12 text-right">#</th><th>Player</th><th>Role</th><th>Origin</th><th className="text-right">Base</th><th>Status</th><th>Sold to</th><th className="text-right">Price</th><th className="w-24" /></tr></thead>
            <tbody>{rows.map(p => (
              <tr key={p.id}>
                <td className="num text-right text-[15px] text-slate-500">{p.seq}</td>
                <td className="text-slate-100">{p.player.full_name}{p.player.category === 'Marquee' && <span className="ml-2 text-[10px] font-semibold uppercase tracking-wider text-accent">Marquee</span>}</td>
                <td>{roleShort(p.player.role)}</td><td>{p.player.is_overseas ? 'Overseas' : 'Indian'}</td>
                <td className="num text-right text-[15px]">{formatLakh(p.base_price_lakh)}</td>
                <td><span className={cn('text-[11px] font-semibold uppercase tracking-[0.1em]', tone[p.status])}>{p.status}</span></td>
                <td>{tm(p.sold_to) ? <TeamMark team={tm(p.sold_to)!.team} size="xs" /> : <span className="text-slate-600">—</span>}</td>
                <td className="num text-right text-[15px]">{p.sold_price_lakh ? formatLakh(p.sold_price_lakh) : <span className="text-slate-600">—</span>}</td>
                <td className="text-right">{isAdmin && (p.status === 'upcoming' || p.status === 'unsold') && state?.status !== 'ended' && (
                  <Button size="sm" variant="ghost" loading={busy === p.id}
                    onClick={async () => { if (await confirm({ title: `Remove ${p.player.full_name}?`, body: 'The player leaves this auction’s pool. This is recorded in the audit history and can be undone from the live console.', confirmLabel: 'Remove', danger: true })) await run(p.id, () => api.removePlayer(id, p.id), 'Player removed') }}>Remove</Button>)}</td>
              </tr>))}</tbody></table></div>
        )}
      </section>
      {adding && <AddPlayers open onClose={() => setAdding(false)} />}
    </>
  )
}
