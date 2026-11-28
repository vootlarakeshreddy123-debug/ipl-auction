import { api } from '../../services/api'
import { useAuction } from '../../state/AuctionProvider'
import { useAdminActions } from '../../state/useAdminActions'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/Feedback'
import { useConfirm } from '../../components/ui/Overlay'
import { TeamMark } from '../../components/TeamMark'
import { fmtDateTime } from '../../lib/format'
import { timeAgo } from '../../lib/events'
import { cn } from '../../lib/cn'
import type { ParticipantStatus } from '../../types/db'

const tone: Record<ParticipantStatus, string> = { approved: 'text-sold', pending: 'text-warn', rejected: 'text-live', removed: 'text-slate-500' }

export default function AuctionParticipants() {
  const { participants, controllers, teams, settings, isAdmin } = useAuction()
  const confirm = useConfirm(); const { busy, run } = useAdminActions()
  const order: Record<ParticipantStatus, number> = { pending: 0, approved: 1, rejected: 2, removed: 3 }
  const list = [...participants].sort((a, b) => order[a.status] - order[b.status] || a.joined_at.localeCompare(b.joined_at))
  const pending = participants.filter(p => p.status === 'pending').length

  if (list.length === 0) return <section className="panel"><EmptyState title="Nobody has joined yet" body="Share the invite code from the Overview tab. Participants appear here the moment they join." /></section>
  return (
    <section className="panel overflow-hidden">
      <div className="panel-head">
        <h2 className="label">Participants · {participants.filter(p => p.status === 'approved').length} of {settings?.max_participants} seats</h2>
        {pending > 0 && <span className="text-[12px] font-medium text-warn">{pending} awaiting approval</span>}
      </div>
      <div className="overflow-x-auto"><table className="tbl">
        <thead><tr><th>Name</th><th>Status</th><th>Team</th><th>Joined</th><th>Last seen</th><th className="text-right">Actions</th></tr></thead>
        <tbody>{list.map(p => {
          const mine = controllers.filter(c => c.participant_id === p.id).map(c => teams.find(t => t.id === c.auction_team_id)).filter(Boolean)
          return (
            <tr key={p.id}>
              <td className="font-medium text-slate-100">{p.display_name}</td>
              <td><span className={cn('text-[11px] font-semibold uppercase tracking-[0.1em]', tone[p.status])}>{p.status}</span></td>
              <td>{mine.length ? <div className="flex flex-wrap gap-1">{mine.map(t => <TeamMark key={t!.id} team={t!.team} size="xs" />)}</div> : <span className="text-slate-600">—</span>}</td>
              <td className="whitespace-nowrap text-xs text-slate-400">{fmtDateTime(p.joined_at)}</td>
              <td className="whitespace-nowrap text-xs text-slate-400">{p.last_seen_at ? timeAgo(p.last_seen_at) : '—'}</td>
              <td className="text-right">{isAdmin && (
                <div className="flex justify-end gap-1.5">
                  {(p.status === 'pending' || p.status === 'rejected') && <Button size="sm" variant="primary" loading={busy === `a${p.id}`} onClick={() => void run(`a${p.id}`, () => api.setParticipantStatus(p.id, 'approved'), `${p.display_name} approved`)}>Approve</Button>}
                  {p.status === 'pending' && <Button size="sm" loading={busy === `r${p.id}`} onClick={() => void run(`r${p.id}`, () => api.setParticipantStatus(p.id, 'rejected'), `${p.display_name} rejected`)}>Reject</Button>}
                  {p.status === 'approved' && <Button size="sm" variant="danger" loading={busy === `x${p.id}`}
                    onClick={async () => { if (await confirm({ title: `Remove ${p.display_name}?`, body: 'They lose access and release any team they hold. Bids they already placed stay on the record. They cannot rejoin with the code.', confirmLabel: 'Remove', danger: true })) await run(`x${p.id}`, () => api.setParticipantStatus(p.id, 'removed'), `${p.display_name} removed`) }}>Remove</Button>}
                </div>)}
              </td>
            </tr>)
        })}</tbody></table></div>
    </section>
  )
}
