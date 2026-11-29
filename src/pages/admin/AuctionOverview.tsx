import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Copy, Play, RefreshCw } from 'lucide-react'
import { api } from '../../services/api'
import type { SettingsPatch } from '../../services/api'
import { useAuction } from '../../state/AuctionProvider'
import { useAdminActions } from '../../state/useAdminActions'
import { Button } from '../../components/ui/Button'
import { Field, Input, Toggle } from '../../components/ui/Form'
import { Dialog, useConfirm } from '../../components/ui/Overlay'
import { useToast } from '../../components/ui/Toast'
import { StatStrip } from '../../components/ui/Feedback'
import { TeamMark } from '../../components/TeamMark'
import { RulesFields, fromSettings, int, rulesErrors, toPatch } from '../../components/RulesFields'
import type { RulesForm } from '../../components/RulesFields'
import { eventLabel, timeAgo } from '../../lib/events'
import { fmtDateTime } from '../../lib/format'
import { formatLakh } from '../../lib/money'
import type { AuctionSettings } from '../../types/db'

function InvitePanel() {
  const { id, invitation, auction } = useAuction()
  const toast = useToast(); const confirm = useConfirm(); const { busy, run } = useAdminActions()
  const [exp, setExp] = useState('')
  if (!invitation || !auction) return null
  const link = `${window.location.origin}/join/${invitation.code}`
  const expired = !!invitation.expires_at && new Date(invitation.expires_at) < new Date()
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`) } catch { toast.error('Copy failed. Select the text and copy it manually.') } }
  const open = invitation.enabled && !expired && auction.status !== 'ended'
  return (
    <section className="panel">
      <div className="panel-head"><h2 className="label">Invitation</h2><span className={`text-[11px] font-semibold uppercase tracking-[0.1em] ${open ? 'text-sold' : 'text-slate-500'}`}>{open ? 'Open' : expired ? 'Expired' : 'Closed'}</span></div>
      <div className="space-y-4 p-4">
        <div>
          <p className="display select-all break-all text-[40px] tracking-[0.18em] text-slate-50">{invitation.code}</p>
          <p className="mt-1 break-all text-xs text-slate-500">{link}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copy(invitation.code, 'Code')}>Copy code</Button>
          <Button size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copy(link, 'Link')}>Copy link</Button>
          <Button size="sm" variant="ghost" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={busy === 'regen'}
            onClick={async () => { if (await confirm({ title: 'Regenerate invite code?', body: 'The current code and link stop working immediately. People who already joined keep their access.', confirmLabel: 'Regenerate', danger: true })) await run('regen', () => api.regenerateInvite(id), 'New invite code generated') }}>Regenerate</Button>
        </div>
        <div className="divide-y divide-line border-t border-line">
          <Toggle checked={invitation.enabled} label="Accept new participants" hint="Existing participants can always return." disabled={busy === 'inv'}
            onChange={v => void run('inv', () => api.setInvite(id, v, invitation.expires_at), v ? 'Invitation enabled' : 'Invitation disabled')} />
          <div className="pt-3">
            <Field label="Expires" htmlFor="exp" hint={invitation.expires_at ? `Currently ${fmtDateTime(invitation.expires_at)}` : 'Never expires'}>
              <div className="flex gap-2">
                <Input id="exp" type="datetime-local" value={exp} onChange={e => setExp(e.target.value)} />
                <Button size="sm" disabled={!exp} loading={busy === 'exp'} onClick={() => void run('exp', async () => { await api.setInvite(id, invitation.enabled, new Date(exp).toISOString()); setExp('') }, 'Expiry saved')}>Set</Button>
                {invitation.expires_at && <Button size="sm" variant="ghost" onClick={() => void run('exp', () => api.setInvite(id, invitation.enabled, null), 'Expiry cleared')}>Clear</Button>}
              </div>
            </Field>
          </div>
        </div>
      </div>
    </section>
  )
}

function SettingsDialog({ open, onClose, settings, started }: { open: boolean; onClose: () => void; settings: AuctionSettings; started: boolean }) {
  const { id } = useAuction(); const { busy, run } = useAdminActions()
  const [r, setR] = useState<RulesForm>(() => fromSettings(settings))
  const [maxP, setMaxP] = useState(String(settings.max_participants))
  const [approve, setApprove] = useState(settings.require_approval)
  const errs = rulesErrors(r)
  const mp = int(maxP)
  const bad = Object.keys(errs).length > 0 || (!started && (mp === null || mp < 1 || mp > 50))
  const save = async () => {
    const all = toPatch(r)
    const patch: SettingsPatch = started
      ? {
          max_wicketkeepers: all.max_wicketkeepers,
          max_batters: all.max_batters,
          max_bowlers: all.max_bowlers,
          max_all_rounders: all.max_all_rounders,
          timer_seconds: all.timer_seconds,
          timer_reset_seconds: all.timer_reset_seconds,
          auto_increment: all.auto_increment,
          manual_increment_lakh: all.manual_increment_lakh,
          bid_increments: all.bid_increments,
          require_approval: approve,
        }
      : { ...all, max_participants: mp as number, require_approval: approve }
    if (await run('settings', () => api.updateSettings(id, patch), 'Settings saved')) onClose()
  }
  return (
    <Dialog open={open} onClose={onClose} title="Auction settings" width="max-w-4xl" busy={busy === 'settings'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={bad} loading={busy === 'settings'} onClick={() => void save()}>Continue</Button></>}>
      <div className="space-y-8">
        <section>
          <h3 className="label mb-3">Participants</h3>
          <div className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
            <Field label="Maximum participants" htmlFor="s-mp" error={!started && (mp === null || mp < 1 || mp > 50) ? '1 to 50' : null}><Input id="s-mp" disabled={started} inputMode="numeric" value={maxP} onChange={e => setMaxP(e.target.value)} className="max-w-[120px]" /></Field>
            <div className="divide-y divide-line">
              <Toggle checked={approve} onChange={setApprove} label="Approve participants manually" />
            </div>
          </div>
        </section>
        <RulesFields value={r} onChange={p => setR(x => ({ ...x, ...p }))} errors={errs} locked={started} roleLimitsLocked={false} />
      </div>
    </Dialog>
  )
}

export default function AuctionOverview() {
  const { id, auction, settings, state, teams, participants, controllers, pool, events, isAdmin } = useAuction()
  const confirm = useConfirm(); const { busy, run } = useAdminActions()
  const [editing, setEditing] = useState(false)
  if (!auction || !settings || !state) return null
  const approved = participants.filter(p => p.status === 'approved')
  const pending = participants.filter(p => p.status === 'pending')
  const claimed = new Set(controllers.map(c => c.auction_team_id)).size
  const poolCount = pool.filter(p => p.status !== 'removed').length
  const pName = (pid: string) => participants.find(p => p.id === pid)?.display_name ?? '—'
  const rows: Array<[string, string]> = [
    ['Purse per team', formatLakh(settings.purse_lakh)], ['Squad size', `${settings.min_squad} – ${settings.max_squad}`], ['Overseas', `max ${settings.max_overseas}, XI ${settings.max_overseas_xi}`],
    ['Role limits', ([['WK', settings.max_wicketkeepers], ['Bat', settings.max_batters], ['Bowl', settings.max_bowlers], ['AR', settings.max_all_rounders]] as const).filter(x => x[1] !== null).map(x => `${x[0]} ${x[1]}`).join(' · ') || 'None'],
    ['Clock', `${settings.timer_seconds}s, resets to ${settings.timer_reset_seconds}s`],
    ['Increments', settings.auto_increment ? settings.bid_increments.map(b => `${formatLakh(b.from)}+ → ${formatLakh(b.inc)}`).join(' · ') : `Fixed ${formatLakh(settings.manual_increment_lakh)}`],
    ['Participants', `max ${settings.max_participants}${settings.require_approval ? ' · approval required' : ''}`],
  ]
  return (
    <div className="space-y-6">
      <StatStrip items={[
        { label: 'Status', value: <span className="capitalize">{state.status === 'ended' ? 'Completed' : state.status}</span> },
        { label: 'Participants', value: approved.length, sub: pending.length ? `${pending.length} awaiting approval` : `of ${settings.max_participants}` },
        { label: 'Teams', value: teams.length, sub: `${claimed} claimed` },
        { label: 'Player pool', value: poolCount },
        { label: 'Sold', value: pool.filter(p => p.status === 'sold').length },
        { label: 'Unsold', value: pool.filter(p => p.status === 'unsold').length },
      ]} />

      {state.status === 'lobby' && isAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-line-strong bg-ink-850 px-4 py-3">
          <p className="text-[13px] text-slate-300">{claimed === 0 ? 'No team has been claimed yet. Participants pick their franchise in the lobby.' : `${claimed} of ${teams.length} teams are claimed. Starting locks team selection.`}</p>
          <div className="flex gap-2">
            <Button variant="primary" icon={<Play className="h-4 w-4" />} disabled={claimed === 0} loading={busy === 'start'}
              onClick={async () => { if (await confirm({ title: 'Start the auction?', body: 'Team selection and purse, squad and overseas rules lock. You can then present players from the live console.', confirmLabel: 'Start auction' })) await run('start', () => api.start(id), 'Auction started') }}>Start auction</Button>
          </div>
        </div>
      )}
      {state.status !== 'lobby' && state.status !== 'ended' && <Link to={`/admin/auctions/${id}/live`} className="inline-flex text-[13px] text-accent hover:underline">Open the live console →</Link>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <section className="panel">
            <div className="panel-head"><h2 className="label">Rules</h2>{state.status !== 'ended' && isAdmin && <Button size="sm" onClick={() => setEditing(true)}>Edit settings</Button>}</div>
            <dl className="divide-y divide-line text-[13px]">{rows.map(([k, v]) => <div key={k} className="grid grid-cols-[130px_1fr] gap-3 px-4 py-2.5"><dt className="label pt-0.5">{k}</dt><dd className="text-slate-200">{v}</dd></div>)}</dl>
          </section>

          <section className="panel overflow-hidden">
            <div className="panel-head"><h2 className="label">Teams</h2></div>
            <div className="overflow-x-auto"><table className="tbl">
              <thead><tr><th>Team</th><th>Controlled by</th><th className="text-right">Purse</th><th className="text-right">Spent</th></tr></thead>
              <tbody>{teams.map(t => {
                const ctl = controllers.filter(c => c.auction_team_id === t.id).map(c => pName(c.participant_id))
                return (<tr key={t.id}><td><div className="flex items-center gap-3"><TeamMark team={t.team} /><span className="text-slate-100">{t.team.name}</span></div></td>
                  <td>{ctl.length ? ctl.join(', ') : <span className="text-slate-600">Unclaimed (inactive)</span>}</td>
                  <td className="num text-right text-[16px]">{formatLakh(t.budget_lakh)}</td><td className="num text-right text-[16px]">{formatLakh(t.spent_lakh)}</td></tr>)
              })}</tbody></table></div>
          </section>
        </div>

        <div className="space-y-6">
          <InvitePanel />
          <section className="panel">
            <div className="panel-head"><h2 className="label">Activity log</h2></div>
            {events.length === 0 ? <p className="px-4 py-8 text-center text-[13px] text-slate-500">No activity yet.</p> : (
              <ul className="max-h-[380px] divide-y divide-line overflow-y-auto">{events.slice(0, 40).map(e => (
                <li key={e.id} className="flex items-baseline justify-between gap-3 px-4 py-2"><span className="text-[13px] text-slate-200">{eventLabel(e)}</span><span className="shrink-0 text-xs text-slate-500">{timeAgo(e.created_at)}</span></li>))}</ul>
            )}
          </section>
        </div>
      </div>
      {editing && <SettingsDialog open onClose={() => setEditing(false)} settings={settings} started={state.status !== 'lobby'} />}
    </div>
  )
}
