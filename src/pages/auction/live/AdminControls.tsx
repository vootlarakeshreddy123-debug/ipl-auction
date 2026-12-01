import { useState } from 'react'
import { Play, Pause, Square, Gavel, Ban, SkipForward, Undo2, Redo2, Timer, UserPlus, UserMinus, SlidersHorizontal, RotateCcw } from 'lucide-react'
import { useAuction } from '../../../state/AuctionProvider'
import { useLive } from './useLive'
import { useAdminActions } from '../../../state/useAdminActions'
import { useConfirm, Dialog } from '../../../components/ui/Overlay'
import { Button } from '../../../components/ui/Button'
import { Field, Input, Select } from '../../../components/ui/Form'
import { api, UNDO_LABEL } from '../../../services/api'
import { formatLakh, croreToLakh } from '../../../lib/money'
import { supabase } from '../../../lib/supabase'
import type { Player } from '../../../types/db'

type Dlg = null | 'present' | 'adjust' | 'timer' | 'add' | 'remove'

export function AdminControls() {
  const { id, state, settings, pool, history } = useAuction()
  const { live, bidder, bidding } = useLive()
  const { busy, run } = useAdminActions()
  const confirm = useConfirm()
  const [dlg, setDlg] = useState<Dlg>(null)
  if (!state || !settings) return null

  const st = state.status
  const upcoming = pool.filter(p => p.status === 'upcoming').sort((a, b) => a.seq - b.seq)
  const unsoldPlayers = pool.filter(p => p.status === 'unsold').sort((a, b) => a.seq - b.seq)
  const lastApplied = history.find(h => h.status === 'applied')
  const redoRow = history.find(h => h.status === 'undone') ?? null
  const label = (t: string) => UNDO_LABEL[t] ?? t

  async function sell() {
    if (!live) return
    if (!(await confirm({ title: 'Confirm sale', confirmLabel: 'Sell player', body: bidder && bidding !== null ? <>Sell <b>{live.player.full_name}</b> to <b>{bidder.team.name}</b> for <b>{formatLakh(bidding)}</b>? The purse is deducted immediately.</> : 'There is no bid on this player. Use Unsold instead.' }))) return
    await run('sell', () => api.sell(id), 'Sold')
  }
  async function unsold() {
    if (!live) return
    if (!(await confirm({ title: 'Mark as unsold', confirmLabel: 'Mark unsold', danger: true, body: <>Mark <b>{live.player.full_name}</b> as unsold{bidding !== null ? ', discarding the current bid' : ''}?</> }))) return
    await run('unsold', () => api.unsold(id), 'Marked unsold')
  }
  async function end() {
    if (!(await confirm({ title: 'End the auction', confirmLabel: 'End auction', danger: true, body: 'This closes the current auction round for everyone. You can later reopen it for a separate unsold-player re-auction from the Live Console.' }))) return
    await run('end', () => api.end(id), 'Auction ended')
  }

  async function startUnsoldRound() {
    if (unsoldPlayers.length === 0) return
    if (!(await confirm({
      title: 'Start unsold players re-auction',
      confirmLabel: 'Start re-auction',
      body: <>Bring all <b>{unsoldPlayers.length} unsold players</b> back into the auction queue. Sold players and existing team purchases will remain unchanged. The auction will reopen, and you can use <b>Next player</b> as usual.</>,
    }))) return
    await run('unsold-round', () => api.startUnsoldRound(id), 'Unsold players added back to the auction')
  }
  async function undo() {
    if (!lastApplied) return
    if (!(await confirm({ title: 'Undo last action', confirmLabel: 'Undo', body: <>Undo the last <b>{label(lastApplied.action_type)}</b>? Purses, squads and bids are restored exactly, and the live clock restarts at {settings!.timer_reset_seconds}s. The action stays in the audit history.</> }))) return
    await run('undo', () => api.undo(id), 'Undone')
  }
  async function redo() {
    if (!redoRow) return
    if (!(await confirm({ title: 'Redo action', confirmLabel: 'Redo', body: <>Re-apply the <b>{label(redoRow.action_type)}</b> that was undone?</> }))) return
    await run('redo', () => api.redo(id), 'Redone')
  }

  const Group = ({ title, children }: { title: string; children: React.ReactNode }) => <div><p className="label mb-2">{title}</p><div className="flex flex-wrap gap-2">{children}</div></div>
  const idle = busy !== null

  return (
    <section className="panel" aria-label="Auctioneer controls">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-2.5"><h2 className="label">Auctioneer</h2><span className="text-[11px] text-slate-500">Every action is checked and applied by the database</span></div>
      <div className="grid gap-x-6 gap-y-5 p-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))' }}>
        <Group title="Auction">
          {st === 'lobby' && <Button variant="primary" icon={<Play className="h-4 w-4" />} loading={busy === 'start'} disabled={idle} onClick={() => run('start', () => api.start(id), 'Auction started')}>Start</Button>}
          {st === 'running' && <Button icon={<Pause className="h-4 w-4" />} loading={busy === 'pause'} disabled={idle} onClick={() => run('pause', () => api.pause(id), 'Paused')}>Pause</Button>}
          {st === 'paused' && <Button variant="primary" icon={<Play className="h-4 w-4" />} loading={busy === 'resume'} disabled={idle} onClick={() => run('resume', () => api.resume(id), 'Resumed')}>Resume</Button>}
          {(st === 'running' || st === 'paused') && <Button variant="danger" icon={<Square className="h-4 w-4" />} disabled={idle} onClick={end}>End</Button>}
          {st === 'ended' && <span className="text-[13px] text-slate-400">Auction ended.</span>}
        </Group>
        <Group title="Player">
          <Button icon={<SkipForward className="h-4 w-4" />} loading={busy === 'present'} disabled={idle || (st !== 'running' && st !== 'paused') || !!live || upcoming.length === 0} onClick={() => run('present', () => api.present(id), 'Next player on the block')}>Next player</Button>
          <Button disabled={idle || (st !== 'running' && st !== 'paused') || !!live || upcoming.length === 0} onClick={() => setDlg('present')}>Choose…</Button>
          <Button variant="primary" icon={<Gavel className="h-4 w-4" />} loading={busy === 'sell'} disabled={idle || !live || bidding === null} onClick={sell}>Sell</Button>
          <Button variant="danger" icon={<Ban className="h-4 w-4" />} loading={busy === 'unsold'} disabled={idle || !live} onClick={unsold}>Unsold</Button>
        </Group>
        <Group title="Adjust">
          <Button icon={<SlidersHorizontal className="h-4 w-4" />} disabled={idle || !live} onClick={() => setDlg('adjust')}>Set bid</Button>
          <Button icon={<Timer className="h-4 w-4" />} disabled={idle || st === 'ended'} onClick={() => setDlg('timer')}>Timer</Button>
          <Button icon={<UserPlus className="h-4 w-4" />} disabled={idle || st === 'ended'} onClick={() => setDlg('add')}>Add player</Button>
          <Button icon={<UserMinus className="h-4 w-4" />} disabled={idle || st === 'ended'} onClick={() => setDlg('remove')}>Remove</Button>
        </Group>
        <Group title="History">
          <Button icon={<Undo2 className="h-4 w-4" />} loading={busy === 'undo'} disabled={idle || !lastApplied} onClick={undo}>{lastApplied ? `Undo ${label(lastApplied.action_type)}` : 'Undo'}</Button>
          <Button icon={<Redo2 className="h-4 w-4" />} loading={busy === 'redo'} disabled={idle || !redoRow} onClick={redo}>{redoRow ? `Redo ${label(redoRow.action_type)}` : 'Redo'}</Button>
        </Group>
        {st === 'ended' && unsoldPlayers.length > 0 && (
          <Group title="Unsold players re-auction">
            <Button variant="primary" icon={<RotateCcw className="h-4 w-4" />} loading={busy === 'unsold-round'} disabled={idle} onClick={startUnsoldRound}>
              Bring back {unsoldPlayers.length} unsold players
            </Button>
          </Group>
        )}
      </div>

      <PresentDialog open={dlg === 'present'} onClose={() => setDlg(null)} />
      <AdjustDialog open={dlg === 'adjust'} onClose={() => setDlg(null)} />
      <TimerDialog open={dlg === 'timer'} onClose={() => setDlg(null)} />
      <AddDialog open={dlg === 'add'} onClose={() => setDlg(null)} />
      <RemoveDialog open={dlg === 'remove'} onClose={() => setDlg(null)} />
    </section>
  )
}

function PresentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id, pool } = useAuction(); const { busy, run } = useAdminActions()
  const [sel, setSel] = useState('')
  const list = pool.filter(p => p.status === 'upcoming').sort((a, b) => a.seq - b.seq)
  return (
    <Dialog open={open} onClose={onClose} title="Present a specific player" busy={busy !== null}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!sel} loading={busy === 'p'} onClick={async () => { if (await run('p', () => api.present(id, sel), 'Player on the block')) onClose() }}>Present</Button></>}>
      <Field label="Upcoming players" hint="Skips the queue order. The skipped players stay upcoming.">
        <Select value={sel} onChange={e => setSel(e.target.value)}><option value="">Select a player</option>{list.map(p => <option key={p.id} value={p.id}>#{p.seq} {p.player.full_name} · {formatLakh(p.base_price_lakh)}</option>)}</Select>
      </Field>
    </Dialog>)
}

function AdjustDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id, teams } = useAuction(); const { live, bidding } = useLive(); const { busy, run } = useAdminActions()
  const [team, setTeam] = useState(''); const [amount, setAmount] = useState(''); const [reason, setReason] = useState('')
  const lakh = croreToLakh(amount)
  return (
    <Dialog open={open} onClose={onClose} title="Set current bid" busy={busy !== null}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!team || lakh === null || !reason.trim()} loading={busy === 'adj'}
        onClick={async () => { if (lakh !== null && await run('adj', () => api.adjustBid(id, team, lakh, reason.trim()), 'Bid adjusted')) { setAmount(''); setReason(''); onClose() } }}>Apply</Button></>}>
      <div className="space-y-4">
        <p className="text-[13px] text-slate-400">Overrides the bid on <b className="text-slate-200">{live?.player.full_name}</b> (currently {bidding === null ? 'no bid' : formatLakh(bidding)}). The server still enforces purse, squad and overseas limits. Fully reversible with Undo.</p>
        <Field label="Team"><Select value={team} onChange={e => setTeam(e.target.value)}><option value="">Select a team</option>{teams.map(t => <option key={t.id} value={t.id}>{t.team.name}</option>)}</Select></Field>
        <Field label="Amount (₹ crore)" hint={lakh === null && amount ? 'Enter a number such as 2.5' : undefined}><Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="e.g. 2.5" /></Field>
        <Field label="Reason (recorded in the audit log)"><Input value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Mis-clicked bid" /></Field>
      </div>
    </Dialog>)
}

function TimerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id, settings } = useAuction(); const { busy, run } = useAdminActions()
  const [secs, setSecs] = useState(''); const [reset, setReset] = useState('')
  const s = Number(secs), r = reset === '' ? null : Number(reset)
  const ok = Number.isInteger(s) && s >= 3 && s <= 600 && (r === null || (Number.isInteger(r) && r >= 3 && r <= 600))
  return (
    <Dialog open={open} onClose={onClose} title="Change timer" busy={busy !== null}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} loading={busy === 't'} onClick={async () => { if (await run('t', () => api.setTimer(id, s, r), 'Timer updated')) { setSecs(''); setReset(''); onClose() } }}>Apply</Button></>}>
      <div className="space-y-4">
        <Field label="Set the clock now (seconds)" hint="Applies to the player on the block. Between 3 and 600."><Input inputMode="numeric" value={secs} onChange={e => setSecs(e.target.value)} placeholder={String(settings?.timer_seconds ?? 30)} /></Field>
        <Field label="Reset after each bid (seconds, optional)" hint={`Currently ${settings?.timer_reset_seconds ?? 15}s. Leave blank to keep it.`}><Input inputMode="numeric" value={reset} onChange={e => setReset(e.target.value)} /></Field>
      </div>
    </Dialog>)
}

function AddDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id, pool } = useAuction(); const { busy, run } = useAdminActions()
  const [q, setQ] = useState(''); const [res, setRes] = useState<Player[]>([]); const [searching, setSearching] = useState(false)
  async function search(v: string) {
    setQ(v)
    if (v.trim().length < 2) { setRes([]); return }
    setSearching(true)
    const { data } = await supabase.from('players').select('*').ilike('full_name', `%${v.trim().replace(/[%_]/g, '')}%`).eq('is_active', true).limit(12)
    const inPool = new Set(pool.filter(p => p.status !== 'removed').map(p => p.player.id))
    setRes(((data ?? []) as Player[]).filter(p => !inPool.has(p.id))); setSearching(false)
  }
  return (
    <Dialog open={open} onClose={onClose} title="Add a player to the pool" busy={busy !== null}>
      <Field label="Search player database"><Input value={q} onChange={e => search(e.target.value)} placeholder="Type at least 2 letters" /></Field>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {res.map(p => <li key={p.id} className="flex items-center justify-between gap-3 py-2"><div className="min-w-0"><p className="truncate text-[13px] text-slate-100">{p.full_name}</p><p className="text-[11px] text-slate-500">{p.role} · {formatLakh(p.base_price_lakh)}</p></div>
          <Button size="sm" loading={busy === p.id} onClick={async () => { if (await run(p.id, () => api.addPlayer(id, p.id), `${p.full_name} added`)) { setRes(r => r.filter(x => x.id !== p.id)) } }}>Add</Button></li>)}
        {!searching && q.trim().length >= 2 && res.length === 0 && <li className="py-3 text-[13px] text-slate-500">No matching players outside the pool.</li>}
      </ul>
    </Dialog>)
}

function RemoveDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id, pool } = useAuction(); const { busy, run } = useAdminActions(); const confirm = useConfirm()
  const list = pool.filter(p => p.status === 'upcoming').sort((a, b) => a.seq - b.seq)
  return (
    <Dialog open={open} onClose={onClose} title="Remove an upcoming player" busy={busy !== null}>
      <p className="mb-3 text-[13px] text-slate-400">Only players who have not yet been on the block can be removed. Reversible with Undo.</p>
      <ul className="max-h-[320px] divide-y divide-line overflow-y-auto border-y border-line">
        {list.length === 0 && <li className="py-3 text-[13px] text-slate-500">No upcoming players.</li>}
        {list.map(p => <li key={p.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 truncate text-[13px] text-slate-100">#{p.seq} {p.player.full_name}</span>
          <Button size="sm" variant="danger" loading={busy === p.id} onClick={async () => { if (await confirm({ title: 'Remove player', danger: true, confirmLabel: 'Remove', body: <>Remove <b>{p.player.full_name}</b> from this auction?</> })) await run(p.id, () => api.removePlayer(id, p.id), 'Player removed') }}>Remove</Button></li>)}
      </ul>
    </Dialog>)
}
