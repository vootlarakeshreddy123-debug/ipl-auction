import { lazy, Suspense, useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { ToastProvider } from './components/ui/Toast'
import { ConfirmProvider } from './components/ui/Overlay'
import { AuthProvider } from './state/AuthProvider'
import { RequireAdmin, RequireOwner, RequireSession } from './components/Guards'
import { AdminShell } from './components/AdminShell'
import { PageSkeleton } from './components/ui/Feedback'
import Landing from './pages/Landing'
import AuthCallback from './pages/AuthCallback'
import ResetPassword from './pages/ResetPassword'
import NotFound from './pages/NotFound'
import AdminAuctionLayout from './pages/admin/AuctionLayout'
import AuctionRoute from './pages/auction/AuctionRoute'

const pages = {
  Dashboard: () => import('./pages/admin/Dashboard'),
  CreateAuction: () => import('./pages/admin/CreateAuction'),
  Administrators: () => import('./pages/admin/Administrators'),
  AuctionOverview: () => import('./pages/admin/AuctionOverview'),
  AuctionParticipants: () => import('./pages/admin/AuctionParticipants'),
  AuctionPool: () => import('./pages/admin/AuctionPool'),
  Lobby: () => import('./pages/auction/Lobby'),
  LiveRoom: () => import('./pages/auction/live/LiveRoom'),
  TeamDashboard: () => import('./pages/auction/TeamDashboard'),
  Results: () => import('./pages/auction/Results'),
}
const Dashboard = lazy(pages.Dashboard)
const CreateAuction = lazy(pages.CreateAuction)
const Administrators = lazy(pages.Administrators)
const AuctionOverview = lazy(pages.AuctionOverview)
const AuctionParticipants = lazy(pages.AuctionParticipants)
const AuctionPool = lazy(pages.AuctionPool)
const Lobby = lazy(pages.Lobby)
const LiveRoom = lazy(pages.LiveRoom)
const TeamDashboard = lazy(pages.TeamDashboard)
const Results = lazy(pages.Results)

/** Once the page in front of the user is up, download the screens they are about to open, so the first click has no download wait. */
function usePrefetch() {
  const { pathname } = useLocation()
  const area = pathname.startsWith('/admin/') || pathname === '/admin' ? 'admin' : pathname.startsWith('/auction/') ? 'auction' : null
  useEffect(() => {
    if (!area) return
    const names = area === 'admin'
      ? ['Dashboard', 'AuctionOverview', 'AuctionParticipants', 'AuctionPool', 'LiveRoom', 'Results', 'CreateAuction', 'Administrators'] as const
      : ['Lobby', 'LiveRoom', 'TeamDashboard', 'Results'] as const
    const run = () => names.forEach(n => { void pages[n]().catch(() => undefined) })
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void }
    if (w.requestIdleCallback) { const h = w.requestIdleCallback(run, { timeout: 2500 }); return () => w.cancelIdleCallback?.(h) }
    const t = window.setTimeout(run, 800); return () => window.clearTimeout(t)
  }, [area])
}

export default function App() {
  usePrefetch()
  return (
    <ToastProvider>
      <ConfirmProvider>
        <AuthProvider>
          <Suspense fallback={<PageSkeleton />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/join" element={<Landing initialTab="join" />} />
              <Route path="/join/:code" element={<Landing initialTab="join" />} />
              <Route path="/join" element={<Landing initialTab="join" />} />
              <Route path="/join/:code" element={<Landing initialTab="join" />} />
              <Route path="/admin/login" element={<Landing initialTab="admin" initialMode="in" />} />
              <Route path="/admin/register" element={<Landing initialTab="admin" initialMode="up" />} />
              <Route path="/auth/callback" element={<AuthCallback />} />
              <Route path="/auth/reset" element={<ResetPassword />} />

              <Route element={<RequireAdmin />}>
                <Route path="/admin" element={<AdminShell />}>
                  <Route index element={<Dashboard />} />
                  <Route path="auctions/new" element={<CreateAuction />} />
                  <Route element={<RequireOwner />}><Route path="administrators" element={<Administrators />} /></Route>
                  <Route path="auctions/:id" element={<AdminAuctionLayout />}>
                    <Route index element={<AuctionOverview />} />
                    <Route path="participants" element={<AuctionParticipants />} />
                    <Route path="players" element={<AuctionPool />} />
                    <Route path="live" element={<LiveRoom admin />} />
                    <Route path="team/:teamId" element={<TeamDashboard admin />} />
                    <Route path="results" element={<Results admin />} />
                  </Route>
                </Route>
              </Route>

              <Route element={<RequireSession />}>
                <Route path="/auction/:id" element={<AuctionRoute />}>
                  <Route path="lobby" element={<Lobby />} />
                  <Route path="live" element={<LiveRoom />} />
                  <Route path="team/:teamId" element={<TeamDashboard />} />
                  <Route path="results" element={<Results />} />
                </Route>
              </Route>

              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </AuthProvider>
      </ConfirmProvider>
    </ToastProvider>
  )
}