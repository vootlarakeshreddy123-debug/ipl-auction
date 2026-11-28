import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { api } from '../../services/api'
import { Button } from '../../components/ui/Button'
import { Checkbox, Field, Input, Select, Textarea, Toggle } from '../../components/ui/Form'
import { EmptyState, ErrorState, PageHeader, Skeleton } from '../../components/ui/Feedback'
import { useToast } from '../../components/ui/Toast'
import { TeamMark } from '../../components/TeamMark'
import { DEFAULT_RULES, RulesFields, int, rulesErrors, toPatch } from '../../components/RulesFields'
import type { RulesForm } from '../../components/RulesFields'
import { cn } from '../../lib/cn'
import { croreToLakh, formatLakh } from '../../lib/money'
import { errMsg, roleShort } from '../../lib/format'
import type { Player, Team } from '../../types/db'
import { ROLES } from '../../types/db'

type PlayerRow = Pick<Player, 'id' | 'full_name' | 'role' | 'is_overseas' | 'category' | 'base_price_lakh' | 'country'>
type Order = 'marquee' | 'shuffle' | 'listed'

interface Form extends RulesForm {
  name: string; description: string
  maxParticipants: string; requireApproval: boolean
  teamIds: string[]; playerIds: string[]; order: Order
}
const DEFAULTS: Form = {
  ...DEFAULT_RULES, name: 'IPL 2025 Mega Auction', description: '', maxParticipants: '4', requireApproval: false,
  teamIds: [], playerIds: [], order: 'marquee',
}
const STEPS = ['Basics', 'Rules', 'Teams', 'Player pool', 'Review']

function orderPlayers(ids: string[], players: Map<string, PlayerRow>, order: Order): string[] {
  const xs = [...ids]
  if (order === 'listed') return xs.sort((a, b) => players.get(a)!.full_name.localeCompare(players.get(b)!.full_name))
  if (order === 'shuffle') { for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]] } return xs }
  return xs.sort((a, b) => {
    const pa = players.get(a)!, pb = players.get(b)!
    const ma = pa.category === 'Marquee' ? 1 : 0, mb = pb.category === 'Marquee' ? 1 : 0
    return mb - ma || pb.base_price_lakh - pa.base_price_lakh || pa.full_name.localeCompare(pb.full_name)
  })
}

export default function CreateAuction() {
  const nav = useNavigate(); const toast = useToast()
  const [step, setStep] = useState(0)
  const [f, setF] = useState<Form>(DEFAULTS)
  const [teams, setTeams] = useState<Team[] | null>(null)
  const [players, setPlayers] = useState<PlayerRow[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(x => ({ ...x, [k]: v }))

  useEffect(() => {
    void Promise.all([
      supabase.from('teams').select('*').order('code'),
      supabase.from('players').select('id, full_name, role, is_overseas, category, base_price_lakh, country').eq('is_active', true).order('full_name').limit(3000),
    ]).then(([t, p]) => {
      if (t.error || p.error) { setLoadErr((t.error ?? p.error)!.message); return }
      setTeams(t.data as Team[]); setPlayers(p.data as PlayerRow[])
      setF(x => ({ ...x, teamIds: (t.data as Team[]).map(y => y.id) }))
    })
  }, [])

  const rErrs = useMemo(() => rulesErrors(f), [f])
  const mp = int(f.maxParticipants)
  const errs: Record<string, string> = { ...rErrs, ...(mp === null || mp < 1 || mp > 50 ? { maxParticipants: '1 to 50' } : {}) }
  const nameOk = f.name.trim().length > 0 && f.name.length <= 120
  const stepValid = [
    nameOk && !errs.maxParticipants,
    Object.keys(rErrs).length === 0,
    f.teamIds.length >= 2,
    f.playerIds.length >= 1,
    true,
  ]
  const allValid = stepValid.every(Boolean)

  const create = async () => {
    if (!players) return
    setBusy(true)
    try {
      const byId = new Map(players.map(p => [p.id, p]))
      const settings = {
        ...toPatch(f), max_participants: int(f.maxParticipants) as number,
        require_approval: f.requireApproval,
      }
      const id = await api.createAuction(f.name.trim(), f.description.trim(), settings, f.teamIds, orderPlayers(f.playerIds, byId, f.order))
      toast.success('Auction created. Share the invite code to bring participants in.')
      nav(`/admin/auctions/${id}`, { replace: true })
    } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }

  if (loadErr) return <ErrorState message={loadErr} />
  if (!teams || !players) return <div className="space-y-3"><Skeleton className="h-10 w-72" /><Skeleton className="h-96" /></div>

  return (
    <>
      <PageHeader title="New auction" eyebrow="Create" />
      <ol className="mb-6 grid grid-cols-5 border-y border-line" aria-label="Progress">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button onClick={() => (i <= step || stepValid.slice(0, i).every(Boolean)) && setStep(i)} aria-current={i === step ? 'step' : undefined}
              className={cn('flex w-full items-center justify-center gap-2 border-b-2 px-1 py-3 text-[12px] font-medium transition-colors sm:justify-start sm:px-3 sm:text-[13px]',
                i === step ? 'border-accent text-white' : 'border-transparent text-slate-500 hover:text-slate-300')}>
              <span className={cn('num text-[15px]', i < step ? 'text-sold' : i === step ? 'text-accent' : '')}>{i < step ? <Check className="h-4 w-4" /> : String(i + 1).padStart(2, '0')}</span>
              <span className="hidden sm:inline">{s}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="panel p-5 sm:p-6">
        {step === 0 && (
          <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
            <div className="space-y-5">
              <Field label="Auction name" htmlFor="n" error={nameOk ? null : 'Required (max 120 characters)'}><Input id="n" value={f.name} onChange={e => set('name', e.target.value)} maxLength={120} /></Field>
              <Field label="Description" htmlFor="d" hint="Optional. Visible to participants."><Textarea id="d" value={f.description} onChange={e => set('description', e.target.value)} /></Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Season"><Input value="IPL 2025" readOnly disabled /></Field>
                <Field label="Type"><Input value="Mega Auction" readOnly disabled /></Field>
              </div>
            </div>
            <div className="space-y-1">
              <Field label="Maximum participants" htmlFor="mp" error={errs.maxParticipants} hint="People who can join with the invite code."><Input id="mp" inputMode="numeric" value={f.maxParticipants} onChange={e => set('maxParticipants', e.target.value)} className="max-w-[120px]" /></Field>
              <div className="divide-y divide-line pt-3">
                <Toggle checked={f.requireApproval} onChange={v => set('requireApproval', v)} label="Approve participants manually" hint="New joiners wait as pending until you approve them." />
              </div>
            </div>
          </div>
        )}

        {step === 1 && <RulesFields value={f} onChange={p => setF(x => ({ ...x, ...p }))} errors={rErrs} />}

        {step === 2 && (
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-slate-400"><span className="num text-[18px] text-slate-100">{f.teamIds.length}</span> of {teams.length} franchises in this auction. Participants claim one each; unclaimed teams stay inactive and never bid.</p>
              <div className="flex gap-2"><Button size="sm" onClick={() => set('teamIds', teams.map(t => t.id))}>Select all</Button><Button size="sm" variant="ghost" onClick={() => set('teamIds', [])}>Clear</Button></div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {teams.map(t => {
                const on = f.teamIds.includes(t.id)
                return (
                  <button key={t.id} aria-pressed={on} onClick={() => set('teamIds', on ? f.teamIds.filter(x => x !== t.id) : [...f.teamIds, t.id])}
                    className={cn('flex items-center gap-3 rounded border px-3 py-3 text-left transition-colors', on ? 'border-accent/70 bg-ink-800' : 'border-line hover:border-line-strong')}>
                    <TeamMark team={t} size="md" />
                    <span className="min-w-0 flex-1 text-[13px] leading-tight text-slate-200">{t.name}</span>
                    <span className={cn('flex h-4 w-4 items-center justify-center rounded-sm border', on ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong')}>{on && <Check className="h-3 w-3" />}</span>
                  </button>
                )
              })}
            </div>
            {int(f.maxParticipants) !== null && f.teamIds.length > 0 && int(f.maxParticipants)! > f.teamIds.length && (
              <p className="mt-4 text-[13px] text-warn">You allow {f.maxParticipants} participants but only {f.teamIds.length} teams, so some participants cannot claim a team (each team has exactly one owner).</p>
            )}
          </div>
        )}

        {step === 3 && <PoolPicker players={players} value={f.playerIds} onChange={v => set('playerIds', v)} order={f.order} onOrder={v => set('order', v)} />}

        {step === 4 && (
          <div className="grid gap-8 lg:grid-cols-2">
            <dl className="divide-y divide-line text-[13px]">
              {([
                ['Name', f.name], ['Season', 'IPL 2025 · Mega Auction'], ['Teams', `${f.teamIds.length} selected`], ['Player pool', `${f.playerIds.length} players`],
                ['Participants', `up to ${f.maxParticipants}${f.requireApproval ? ' · manual approval' : ''}`],
                ['Purse', formatLakh(croreToLakh(f.purseCr))], ['Squad', `${f.minSquad}–${f.maxSquad}`], ['Overseas', `${f.maxOverseas} (XI ${f.maxOverseasXi})`],
                ['Timer', `${f.timer}s, ${f.timerReset}s after a bid`], ['Increments', f.autoInc ? `${f.increments.length} bands` : `fixed ${f.manualInc} L`],
              ] as const).map(([k, v]) => (<div key={k} className="grid grid-cols-[130px_1fr] gap-3 py-2.5"><dt className="label pt-0.5">{k}</dt><dd className="text-slate-200">{v}</dd></div>))}
            </dl>
            <div className="text-[13px] leading-relaxed text-slate-400">
              <p>Creating the auction generates an invite code. Nothing starts until you press Start in the live console. Rules marked “locked after start” (purse, squad and overseas limits) can still be edited in the lobby.</p>
              {!allValid && <p role="alert" className="mt-4 text-live">Some steps still need attention. Go back and fix the highlighted fields.</p>}
            </div>
          </div>
        )}
      </div>

      <div className="mt-5 flex items-center justify-between">
        <Button variant="ghost" onClick={() => (step === 0 ? nav('/admin') : setStep(step - 1))}>{step === 0 ? 'Cancel' : 'Back'}</Button>
        {step < 4 ? <Button variant="primary" disabled={!stepValid[step]} onClick={() => setStep(step + 1)}>Continue</Button>
          : <Button variant="primary" loading={busy} disabled={!allValid} onClick={() => void create()}>Create auction</Button>}
      </div>
    </>
  )
}

function PoolPicker({ players, value, onChange, order, onOrder }: { players: PlayerRow[]; value: string[]; onChange: (v: string[]) => void; order: Order; onOrder: (o: Order) => void }) {
  const [q, setQ] = useState(''); const [role, setRole] = useState(''); const [origin, setOrigin] = useState(''); const [cat, setCat] = useState(''); const [shown, setShown] = useState(120)
  const sel = useMemo(() => new Set(value), [value])
  const cats = useMemo(() => Array.from(new Set(players.map(p => p.category).filter(Boolean))) as string[], [players])
  const filtered = useMemo(() => players.filter(p =>
    (!q || p.full_name.toLowerCase().includes(q.toLowerCase())) && (!role || p.role === role) &&
    (!origin || (origin === 'overseas') === p.is_overseas) && (!cat || p.category === cat)), [players, q, role, origin, cat])
  if (players.length === 0) return <EmptyState title="The player database is empty" body="Add or import players first (Player database in the sidebar), then come back to build the pool." />
  const allOn = filtered.length > 0 && filtered.every(p => sel.has(p.id))
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label="Search" className="w-48"><Input value={q} onChange={e => { setQ(e.target.value); setShown(120) }} placeholder="Player name" /></Field>
        <Field label="Role" className="w-44"><Select value={role} onChange={e => setRole(e.target.value)}><option value="">All roles</option>{ROLES.map(r => <option key={r}>{r}</option>)}</Select></Field>
        <Field label="Origin" className="w-36"><Select value={origin} onChange={e => setOrigin(e.target.value)}><option value="">All</option><option value="indian">Indian</option><option value="overseas">Overseas</option></Select></Field>
        <Field label="Category" className="w-44"><Select value={cat} onChange={e => setCat(e.target.value)}><option value="">All categories</option>{cats.map(c => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Auction order" className="w-56"><Select value={order} onChange={e => onOrder(e.target.value as Order)}><option value="marquee">Marquee first, then base price</option><option value="shuffle">Random</option><option value="listed">Alphabetical</option></Select></Field>
      </div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-slate-400"><span className="num text-[18px] text-slate-100">{value.length}</span> selected · {filtered.length} match the filters</p>
        <div className="flex gap-2">
          <Button size="sm" onClick={() => onChange(Array.from(new Set([...value, ...filtered.map(p => p.id)])))}>Add all {filtered.length} shown</Button>
          <Button size="sm" variant="ghost" onClick={() => onChange(value.filter(id => !filtered.some(p => p.id === id)))} disabled={!filtered.some(p => sel.has(p.id))}>Remove shown</Button>
          <Button size="sm" variant="ghost" onClick={() => onChange([])} disabled={value.length === 0}>Clear all</Button>
        </div>
      </div>
      <div className="max-h-[460px] overflow-auto rounded border border-line">
        <table className="tbl">
          <thead className="sticky top-0"><tr>
            <th className="w-10"><Checkbox checked={allOn} onChange={on => onChange(on ? Array.from(new Set([...value, ...filtered.map(p => p.id)])) : value.filter(id => !filtered.some(p => p.id === id)))} /></th>
            <th>Player</th><th>Role</th><th>Origin</th><th>Category</th><th className="text-right">Base</th></tr></thead>
          <tbody>
            {filtered.slice(0, shown).map(p => (
              <tr key={p.id} className="cursor-pointer" onClick={() => onChange(sel.has(p.id) ? value.filter(x => x !== p.id) : [...value, p.id])}>
                <td onClick={e => e.stopPropagation()}><Checkbox checked={sel.has(p.id)} onChange={on => onChange(on ? [...value, p.id] : value.filter(x => x !== p.id))} /></td>
                <td className="text-slate-100">{p.full_name}<span className="ml-2 text-xs text-slate-500">{p.country}</span></td>
                <td>{roleShort(p.role)}</td><td>{p.is_overseas ? 'Overseas' : 'Indian'}</td><td>{p.category ?? <span className="text-slate-600">—</span>}</td>
                <td className="num text-right text-[15px]">{formatLakh(p.base_price_lakh)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-slate-500">No players match these filters.</p>}
      </div>
      {filtered.length > shown && <div className="mt-2 text-center"><Button size="sm" variant="ghost" onClick={() => setShown(shown + 200)}>Show more ({filtered.length - shown} hidden)</Button></div>}
    </div>
  )
}
