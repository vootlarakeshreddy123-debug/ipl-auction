import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'
import { Button } from './Button'
import { cn } from '../../lib/cn'
import type { AuctionStatus } from '../../types/db'

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-beat rounded bg-ink-700/70', className)} />
}

export function PageSkeleton() {
  return (
    <div className="space-y-4 p-6" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-64" />
      <div className="grid gap-3 sm:grid-cols-4"><Skeleton className="h-20" /><Skeleton className="h-20" /><Skeleton className="h-20" /><Skeleton className="h-20" /></div>
      <Skeleton className="h-64" />
    </div>
  )
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <p className="display text-[20px] text-slate-200">{title}</p>
      {body && <p className="mt-2 max-w-sm text-[13px] text-slate-500">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <AlertTriangle className="h-6 w-6 text-live" />
      <p className="display mt-3 text-[20px]">Couldn’t load this</p>
      <p className="mt-2 text-[13px] text-slate-400">{message}</p>
      {onRetry && <Button className="mt-4" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

const statusStyle: Record<AuctionStatus, { label: string; dot: string; text: string }> = {
  lobby: { label: 'Lobby', dot: 'bg-slate-400', text: 'text-slate-300' },
  running: { label: 'Live', dot: 'bg-live animate-beat', text: 'text-live' },
  paused: { label: 'Paused', dot: 'bg-warn', text: 'text-warn' },
  ended: { label: 'Completed', dot: 'bg-slate-600', text: 'text-slate-400' },
}
export function StatusPill({ status }: { status: AuctionStatus }) {
  const s = statusStyle[status]
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em]', s.text)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />{s.label}
    </span>
  )
}

/** Compact, single-row statistic strip (not a grid of cards). */
export function StatStrip({ items }: { items: Array<{ label: string; value: ReactNode; sub?: string }> }) {
  return (
    <dl className="grid grid-cols-2 divide-x divide-y divide-line overflow-hidden rounded border border-line bg-ink-900 sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-6">
      {items.map(i => (
        <div key={i.label} className="px-4 py-3.5">
          <dt className="label">{i.label}</dt>
          <dd className="num mt-1.5 text-[28px] text-slate-50">{i.value}</dd>
          {i.sub && <p className="mt-1 text-xs text-slate-500">{i.sub}</p>}
        </div>
      ))}
    </dl>
  )
}

export function PageHeader({ title, eyebrow, actions, children }: { title: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && <div className="label mb-1.5">{eyebrow}</div>}
        <h1 className="display text-[30px] sm:text-[34px]">{title}</h1>
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function NavTabs({ items }: { items: Array<{ to: string; label: string; end?: boolean }> }) {
  return (
    <nav className="no-print -mb-px flex gap-1 overflow-x-auto border-b border-line" aria-label="Sections">
      {items.map(i => (
        <NavLink key={i.to} to={i.to} end={i.end}
          className={({ isActive }) => cn('whitespace-nowrap border-b-2 px-3.5 py-3 text-[13px] md:py-2.5 font-medium transition-colors',
            isActive ? 'border-accent text-white' : 'border-transparent text-slate-400 hover:text-slate-200')}>
          {i.label}
        </NavLink>
      ))}
    </nav>
  )
}
