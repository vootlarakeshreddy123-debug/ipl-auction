import type { PlayerStats } from '../types/db'

const NA = <span className="text-slate-600">N/A</span>
const v = (x: unknown) => (x === undefined || x === null || x === '' ? NA : <>{String(x)}</>)

function Block({ title, rows }: { title: string; rows: Array<[string, unknown]> }) {
  return (
    <div>
      <h4 className="label mb-2">{title}</h4>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3 lg:grid-cols-5">
        {rows.map(([k, val]) => (
          <div key={k} className="flex items-baseline justify-between gap-2 border-b border-line/60 pb-1">
            <dt className="text-xs text-slate-500">{k}</dt><dd className="num text-[16px] text-slate-100">{v(val)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Career figures exactly as stored. Anything not verified is shown as N/A; nothing is estimated. */
export function PlayerStatsGrid({ stats }: { stats: PlayerStats | null | undefined }) {
  const b = stats?.batting ?? {}; const w = stats?.bowling ?? {}
  const any = Object.keys(b).length + Object.keys(w).length > 0
  return (
    <div className="space-y-5">
      <Block title="Batting" rows={[['Matches', b.matches], ['Innings', b.innings], ['Runs', b.runs], ['High score', b.highest], ['Average', b.average], ['Strike rate', b.strike_rate], ['100s', b.hundreds], ['50s', b.fifties], ['Fours', b.fours], ['Sixes', b.sixes]]} />
      <Block title="Bowling" rows={[['Matches', w.matches], ['Innings', w.innings], ['Wickets', w.wickets], ['Average', w.average], ['Economy', w.economy], ['Strike rate', w.strike_rate], ['Best', w.best]]} />
      {!any && <p className="text-xs text-slate-500">No verified career statistics are on file for this player.</p>}
    </div>
  )
}
