import { useRemainingMs, useAuction } from '../../../state/AuctionProvider'
import { cn } from '../../../lib/cn'

export function formatClock(ms: number | null): string {
  if (ms === null) return '--'
  const s = Math.ceil(ms / 1000)
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : String(s)
}

/** Server-authoritative countdown: frozen while paused, driven by the stored deadline while running. */
export function Countdown({ size = 'lg' }: { size?: 'sm' | 'lg' }) {
  const ms = useRemainingMs()
  const { state, settings } = useAuction()
  if (!state || !settings) return null
  const paused = state.status === 'paused'
  const max = Math.max(settings.timer_seconds, settings.timer_reset_seconds) * 1000
  const frac = ms === null ? 0 : Math.min(1, ms / max)
  const secs = ms === null ? null : Math.ceil(ms / 1000)
  const tone = paused ? 'text-warn' : secs !== null && secs <= 5 ? 'text-live' : secs !== null && secs <= 10 ? 'text-warn' : 'text-slate-50'
  const bar = paused ? 'bg-warn' : secs !== null && secs <= 5 ? 'bg-live' : secs !== null && secs <= 10 ? 'bg-warn' : 'bg-accent'
  return (
    <div className={cn(size === 'lg' ? 'w-[132px]' : 'w-[72px]')} role="timer" aria-label={paused ? 'Clock paused' : 'Time remaining'}>
      <p className="label mb-1.5 text-right">{paused ? 'Paused' : 'Time left'}</p>
      <p className={cn('num text-right', size === 'lg' ? 'text-[64px]' : 'text-[34px]', tone)}>{formatClock(ms)}</p>
      <div className="mt-2 h-[3px] overflow-hidden bg-ink-700"><div className={cn('h-full transition-[width] duration-100 ease-linear', bar)} style={{ width: `${frac * 100}%` }} /></div>
    </div>
  )
}
