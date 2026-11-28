import { Suspense } from 'react'
import { Link, Outlet, useLocation, useParams } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { AuctionProvider, useAuction } from '../../state/AuctionProvider'
import { AuctionGate } from '../../components/AuctionGate'
import { ConnectionBanner } from '../../components/ConnectionBanner'
import { AuctionMusic } from '../../components/AuctionMusic'
import { NavTabs, PageSkeleton, StatusPill } from '../../components/ui/Feedback'

function Header() {
  const { auction, id } = useAuction()
  if (!auction) return null
  const base = `/admin/auctions/${id}`
  return (
    <header className="mb-6">
      <Link to="/admin" className="no-print mb-3 inline-flex items-center gap-1 text-[12px] text-slate-500 hover:text-slate-200"><ChevronLeft className="h-3.5 w-3.5" />All auctions</Link>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="display text-[30px] sm:text-[34px]">{auction.name}</h1>
        <StatusPill status={auction.status} />
      </div>
      {auction.description && <p className="mt-1.5 max-w-2xl text-[13px] text-slate-400">{auction.description}</p>}
      <div className="mt-5">
        <NavTabs items={[
          { to: base, label: 'Overview', end: true }, { to: `${base}/participants`, label: 'Participants' }, { to: `${base}/players`, label: 'Player pool' },
          { to: `${base}/live`, label: 'Live console' }, { to: `${base}/results`, label: 'Results' },
        ]} />
      </div>
    </header>
  )
}

export default function AdminAuctionLayout() {
  const { id = '' } = useParams()
  const { pathname } = useLocation()
  return (
    <AuctionProvider id={id} key={id}>
      <ConnectionBanner />
      <AuctionMusic />
      <AuctionGate>
        <Header />
        {/* only the tab body is replaced when switching tabs; the header, tabs and loaded auction data stay */}
        <div key={pathname} className="animate-rise"><Suspense fallback={<PageSkeleton />}><Outlet /></Suspense></div>
      </AuctionGate>
    </AuctionProvider>
  )
}