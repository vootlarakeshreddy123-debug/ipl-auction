import { Plus, Trash2 } from 'lucide-react'
import { Button } from './ui/Button'
import { Field, Input, Toggle } from './ui/Form'
import { croreToLakh, formatLakh, lakhToCroreInput } from '../lib/money'
import type { SettingsPatch } from '../services/api'
import type { AuctionSettings, IncrementRule } from '../types/db'

export interface RulesForm {
  purseCr: string; minSquad: string; maxSquad: string; maxOverseas: string; maxOverseasXi: string
  maxWk: string; maxBat: string; maxBowl: string; maxAr: string
  timer: string; timerReset: string; autoInc: boolean; manualInc: string; increments: IncrementRule[]
}
export const DEFAULT_RULES: RulesForm = {
  purseCr: '120', minSquad: '18', maxSquad: '25', maxOverseas: '8', maxOverseasXi: '4', maxWk: '', maxBat: '', maxBowl: '', maxAr: '',
  timer: '30', timerReset: '15', autoInc: true, manualInc: '',
  increments: [{ from: 0, inc: 10 }, { from: 100, inc: 20 }, { from: 200, inc: 25 }, { from: 500, inc: 50 }, { from: 1000, inc: 100 }],
}

export const int = (s: string): number | null => (/^\d+$/.test(s.trim()) ? parseInt(s, 10) : null)
export const optInt = (s: string): number | null | 'bad' => (s.trim() === '' ? null : int(s) ?? 'bad')

export function fromSettings(s: AuctionSettings): RulesForm {
  const o = (n: number | null) => (n === null ? '' : String(n))
  return {
    purseCr: lakhToCroreInput(s.purse_lakh), minSquad: String(s.min_squad), maxSquad: String(s.max_squad), maxOverseas: String(s.max_overseas),
    maxOverseasXi: String(s.max_overseas_xi), maxWk: o(s.max_wicketkeepers), maxBat: o(s.max_batters), maxBowl: o(s.max_bowlers), maxAr: o(s.max_all_rounders),
    timer: String(s.timer_seconds), timerReset: String(s.timer_reset_seconds), autoInc: s.auto_increment, manualInc: o(s.manual_increment_lakh), increments: s.bid_increments,
  }
}

export function toPatch(f: RulesForm): SettingsPatch {
  return {
    purse_lakh: croreToLakh(f.purseCr) as number, min_squad: int(f.minSquad) as number, max_squad: int(f.maxSquad) as number,
    max_overseas: int(f.maxOverseas) as number, max_overseas_xi: int(f.maxOverseasXi) as number,
    max_wicketkeepers: optInt(f.maxWk) as number | null, max_batters: optInt(f.maxBat) as number | null,
    max_bowlers: optInt(f.maxBowl) as number | null, max_all_rounders: optInt(f.maxAr) as number | null,
    timer_seconds: int(f.timer) as number, timer_reset_seconds: int(f.timerReset) as number,
    auto_increment: f.autoInc, manual_increment_lakh: f.autoInc ? null : int(f.manualInc), bid_increments: f.increments,
  }
}

/** Mirrors the database's _validate_settings(); the database re-checks everything. */
export function rulesErrors(f: RulesForm): Record<string, string> {
  const e: Record<string, string> = {}
  const purse = croreToLakh(f.purseCr)
  if (purse === null || purse < 100 || purse > 1_000_000) e.purseCr = 'Between ₹1 Cr and ₹10,000 Cr'
  const min = int(f.minSquad), max = int(f.maxSquad), os = int(f.maxOverseas), xi = int(f.maxOverseasXi)
  if (min === null || min < 1) e.minSquad = 'At least 1'
  if (max === null || max > 100) e.maxSquad = 'Between 1 and 100'
  if (min !== null && max !== null && min > max) e.minSquad = 'Cannot exceed the maximum squad'
  if (os === null || (max !== null && os > max)) e.maxOverseas = 'Between 0 and the maximum squad'
  if (xi === null || xi > 11 || (os !== null && xi > os)) e.maxOverseasXi = 'Between 0 and min(11, overseas limit)'
  for (const [k, v] of [['maxWk', f.maxWk], ['maxBat', f.maxBat], ['maxBowl', f.maxBowl], ['maxAr', f.maxAr]] as const) {
    const n = optInt(v); if (n === 'bad' || (n !== null && (n < 1 || (max !== null && n > max)))) e[k] = 'Blank, or 1 to max squad'
  }
  const t = int(f.timer), r = int(f.timerReset)
  if (t === null || t < 3 || t > 600) e.timer = '3 to 600 seconds'
  if (r === null || r < 3 || r > 600) e.timerReset = '3 to 600 seconds'
  if (!f.autoInc) { const m = int(f.manualInc); if (m === null || m < 1) e.manualInc = 'Positive increment in lakh' }
  const inc = f.increments
  if (inc.length === 0 || inc[0].from !== 0 || inc.some(x => !Number.isInteger(x.from) || !Number.isInteger(x.inc) || x.inc <= 0 || x.from < 0) || inc.some((x, i) => i > 0 && x.from <= inc[i - 1].from))
    e.increments = 'Start at 0, strictly ascending, every increment above 0'
  return e
}

/** `locked` freezes the fields that cannot change once an auction has started (purse, squad and overseas rules). */
export function RulesFields({ value: f, onChange, errors, locked, roleLimitsLocked }: { value: RulesForm; onChange: (patch: Partial<RulesForm>) => void; errors: Record<string, string>; locked?: boolean; roleLimitsLocked?: boolean }) {
  const set = <K extends keyof RulesForm>(k: K) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ [k]: e.target.value } as Pick<RulesForm, K>)
  const last = f.increments[f.increments.length - 1]
  return (
    <div className="space-y-8">
      {locked && <p className="rounded border border-line-strong bg-ink-850 px-3 py-2 text-[13px] text-slate-400">The auction has started. Purse, squad and overseas limits are locked. Role limits, clock and bid increments can still be changed.</p>}
      <section>
        <h3 className="label mb-3">Purse and squad</h3>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Purse per team (₹ Cr)" htmlFor="r-p" error={errors.purseCr}><Input id="r-p" disabled={locked} inputMode="decimal" value={f.purseCr} onChange={set('purseCr')} /></Field>
          <Field label="Minimum squad" htmlFor="r-a" error={errors.minSquad}><Input id="r-a" disabled={locked} inputMode="numeric" value={f.minSquad} onChange={set('minSquad')} /></Field>
          <Field label="Maximum squad" htmlFor="r-b" error={errors.maxSquad}><Input id="r-b" disabled={locked} inputMode="numeric" value={f.maxSquad} onChange={set('maxSquad')} /></Field>
          <Field label="Max overseas" htmlFor="r-c" error={errors.maxOverseas}><Input id="r-c" disabled={locked} inputMode="numeric" value={f.maxOverseas} onChange={set('maxOverseas')} /></Field>
          <Field label="Max overseas in XI" htmlFor="r-x" error={errors.maxOverseasXi}><Input id="r-x" disabled={locked} inputMode="numeric" value={f.maxOverseasXi} onChange={set('maxOverseasXi')} /></Field>
        </div>
      </section>
      <section>
        <h3 className="label mb-1">Role limits <span className="normal-case tracking-normal text-slate-600">(optional, blank = no limit)</span></h3>
        <div className="mt-3 grid gap-5 sm:grid-cols-4">
          <Field label="Wicketkeepers" htmlFor="r-w" error={errors.maxWk}><Input id="r-w" disabled={roleLimitsLocked ?? locked} inputMode="numeric" value={f.maxWk} onChange={set('maxWk')} /></Field>
          <Field label="Batters" htmlFor="r-bt" error={errors.maxBat}><Input id="r-bt" disabled={roleLimitsLocked ?? locked} inputMode="numeric" value={f.maxBat} onChange={set('maxBat')} /></Field>
          <Field label="Bowlers" htmlFor="r-bw" error={errors.maxBowl}><Input id="r-bw" disabled={roleLimitsLocked ?? locked} inputMode="numeric" value={f.maxBowl} onChange={set('maxBowl')} /></Field>
          <Field label="All-rounders" htmlFor="r-ar" error={errors.maxAr}><Input id="r-ar" disabled={roleLimitsLocked ?? locked} inputMode="numeric" value={f.maxAr} onChange={set('maxAr')} /></Field>
        </div>
      </section>
      <section>
        <h3 className="label mb-3">Clock</h3>
        <div className="grid gap-5 sm:grid-cols-4">
          <Field label="Opening timer (s)" htmlFor="r-t" error={errors.timer}><Input id="r-t" inputMode="numeric" value={f.timer} onChange={set('timer')} /></Field>
          <Field label="Reset after a bid (s)" htmlFor="r-tr" error={errors.timerReset} hint="Clock never drops below this after a bid."><Input id="r-tr" inputMode="numeric" value={f.timerReset} onChange={set('timerReset')} /></Field>
        </div>
      </section>
      <section>
        <h3 className="label mb-2">Bid increments</h3>
        <Toggle checked={f.autoInc} onChange={v => onChange({ autoInc: v })} label="Automatic increments" hint="The step grows with the current bid, using the table below. Turn off for one fixed step." />
        {f.autoInc ? (
          <div className="mt-3 max-w-md">
            <table className="tbl"><thead><tr><th>When bid reaches (lakh)</th><th>Step (lakh)</th><th className="w-10" /></tr></thead>
              <tbody>
                {f.increments.map((r, i) => (
                  <tr key={i}>
                    <td><div className="flex items-center gap-2"><Input aria-label={`From ${i + 1}`} inputMode="numeric" disabled={i === 0} className="h-8 w-24" value={String(r.from)} onChange={e => onChange({ increments: f.increments.map((x, j) => j === i ? { ...x, from: Number(e.target.value.replace(/\D/g, '')) } : x) })} /><span className="text-xs text-slate-500">{formatLakh(r.from)}</span></div></td>
                    <td><div className="flex items-center gap-2"><Input aria-label={`Step ${i + 1}`} inputMode="numeric" className="h-8 w-24" value={String(r.inc)} onChange={e => onChange({ increments: f.increments.map((x, j) => j === i ? { ...x, inc: Number(e.target.value.replace(/\D/g, '')) } : x) })} /><span className="text-xs text-slate-500">{formatLakh(r.inc)}</span></div></td>
                    <td>{i > 0 && <button aria-label="Remove row" onClick={() => onChange({ increments: f.increments.filter((_, j) => j !== i) })} className="rounded p-1.5 text-slate-500 hover:bg-ink-700 hover:text-live"><Trash2 className="h-3.5 w-3.5" /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Button size="sm" variant="ghost" className="mt-2" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => onChange({ increments: [...f.increments, { from: (last?.from ?? 0) + 100, inc: last?.inc ?? 10 }] })}>Add row</Button>
            {errors.increments && <p role="alert" className="mt-2 text-xs text-live">{errors.increments}</p>}
          </div>
        ) : (
          <Field className="mt-3 max-w-[200px]" label="Fixed increment (lakh)" htmlFor="r-mi" error={errors.manualInc}><Input id="r-mi" inputMode="numeric" value={f.manualInc} onChange={set('manualInc')} /></Field>
        )}
      </section>
    </div>
  )
}
