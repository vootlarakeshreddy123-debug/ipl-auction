import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../state/AuthProvider'
import { PageSkeleton } from './ui/Feedback'
import { Button } from './ui/Button'
import { Wordmark } from './Wordmark'

/** Route guard for administrators. Real enforcement is in the database (RLS + RPC checks); this only shapes the UI. */
export function RequireAdmin() {
  const { loading, session, isAnonymous, adminRole, email, signOut } = useAuth()
  const loc = useLocation()
  if (loading) return <PageSkeleton />
  if (!session || isAnonymous) return <Navigate to="/admin/login" replace state={{ from: loc.pathname }} />
  if (!adminRole) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <Wordmark />
        <h1 className="display mt-8 text-[28px]">Waiting for administrator access</h1>
        <p className="mt-3 text-[13px] leading-relaxed text-slate-400">
          You are signed in as <span className="text-slate-200">{email}</span>, but this account has not been granted administrator rights.
          Ask the system owner to approve it, then reload this page.
        </p>
        <div className="mt-6 flex gap-2">
          <Button onClick={() => window.location.reload()}>Reload</Button>
          <Button variant="ghost" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </main>
    )
  }
  return <Outlet />
}

export function RequireOwner() {
  const { adminRole } = useAuth()
  if (adminRole !== 'owner') return <Navigate to="/admin" replace />
  return <Outlet />
}

/** Participants need any session (anonymous is fine). Membership is decided by the database. */
export function RequireSession() {
  const { loading, session } = useAuth()
  if (loading) return <PageSkeleton />
  if (!session) return <Navigate to="/" replace />
  return <Outlet />
}
