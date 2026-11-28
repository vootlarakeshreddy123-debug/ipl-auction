import { Suspense } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { LogOut } from 'lucide-react'
import { useAuth } from '../state/AuthProvider'
import { Wordmark } from './Wordmark'
import { cn } from '../lib/cn'
import { PageSkeleton } from './ui/Feedback'

export function AdminShell() {
  const { email, adminRole, signOut } = useAuth()
  const nav = useNavigate()
  const { pathname } = useLocation()
  const pageKey = pathname.match(/^\/admin\/auctions\/(?!new(?:\/|$))[^/]+/)?.[0] ?? pathname
  const items = [
    { to: '/admin', label: 'Dashboard', end: true },
    ...(adminRole === 'owner' ? [{ to: '/admin/administrators', label: 'Administrators' }] : []),
  ]
  return (
    <div className="min-h-screen md:grid md:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="no-print border-b border-line bg-ink-900 md:sticky md:top-0 md:h-screen md:border-b-0 md:border-r">
        <div className="flex items-center justify-between px-4 py-3 md:block md:px-5 md:py-5"><Wordmark to="/admin" /></div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2 md:block md:space-y-0.5 md:px-3 md:pb-0" aria-label="Administration">
          {items.map(i => (
            <NavLink key={i.to} to={i.to} end={i.end}
              className={({ isActive }) => cn('block whitespace-nowrap rounded px-3 py-2.5 text-[13px] md:py-2 font-medium transition-colors md:border-l-2 md:rounded-l-none',
                isActive ? 'bg-ink-700 text-white md:border-accent' : 'text-slate-400 hover:bg-ink-800 hover:text-slate-100 md:border-transparent')}>
              {i.label}
            </NavLink>
          ))}
        </nav>
        <div className="hidden border-t border-line px-4 py-4 md:absolute md:inset-x-0 md:bottom-0 md:block">
          <p className="truncate text-[12px] text-slate-300">{email}</p>
          <p className="label mt-0.5">{adminRole === 'owner' ? 'Owner' : 'Administrator'}</p>
          <button onClick={() => void signOut().then(() => nav('/', { replace: true }))} className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-slate-400 hover:text-white">
            <LogOut className="h-3.5 w-3.5" />Sign out
          </button>
        </div>
      </aside>
      <div className="min-w-0">
        <div className="flex items-center justify-end gap-3 border-b border-line px-4 py-2 md:hidden">
          <span className="truncate text-xs text-slate-400">{email}</span>
          <button onClick={() => void signOut().then(() => nav('/', { replace: true }))} className="inline-flex h-9 items-center px-2 text-xs text-slate-300 hover:text-white">Sign out</button>
        </div>
        {/* Keyed per page, but all tabs of one auction share a key: switching tabs must not tear down the auction's data and realtime channel. */}
        <div key={pageKey} className={cn('mx-auto w-full animate-rise', pathname.endsWith('/live') ? 'max-w-none px-3 py-4 md:px-5 md:py-6' : 'max-w-[1280px] px-4 py-6 md:px-8 md:py-8 2xl:max-w-[1440px]')}>
          {/* A page that is still downloading shows its skeleton here; the sidebar stays on screen. */}
          <Suspense fallback={<PageSkeleton />}><Outlet /></Suspense>
        </div>
      </div>
    </div>
  )
}