import { Suspense, useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../state/AuthProvider'
import { AuctionProvider } from '../../state/AuctionProvider'
import { AuctionGate } from '../../components/AuctionGate'
import { ConnectionBanner } from '../../components/ConnectionBanner'
import { AuctionMusic } from '../../components/AuctionMusic'
import { ParticipantBar } from '../../components/ParticipantBar'
import { Wordmark } from '../../components/Wordmark'
import { PageSkeleton } from '../../components/ui/Feedback'
import { Button } from '../../components/ui/Button'
import type { ParticipantStatus } from '../../types/db'

function Notice({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <Wordmark />
      <h1 className="display mt-8 text-[28px]">{title}</h1>
      <p className="mt-3 text-[13px] leading-relaxed text-slate-400">{body}</p>
      <div className="mt-6 flex gap-2">{action}</div>
    </main>
  )
}

/**
 * Decides whether this browser may enter the auction. Admins go straight in. Participants are checked against their own
 * participant row (readable by them even while pending). Approval is polled, and re-checked whenever the tab refocuses.
 */
export default function AuctionRoute() {
  const { id = '' } = useParams()
  const { userId, adminRole } = useAuth()
  const loc = useLocation()
  const [status, setStatus] = useState<ParticipantStatus | 'none' | null>(null)
  const isLive = loc.pathname.endsWith('/live')

  useEffect(() => {
    if (adminRole || !userId) return
    let stop = false
    const check = async () => {
      const { data } = await supabase.from('participants').select('status').eq('auction_id', id).eq('user_id', userId).maybeSingle()
      if (stop) return
      const st = (data?.status as ParticipantStatus | undefined) ?? 'none'
      setStatus(prev => (prev === st ? prev : st))
    }
    void check()
    const t = window.setInterval(() => void check(), 4000)
    const vis = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', vis)
    return () => { stop = true; window.clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [id, userId, adminRole])

  if (!adminRole) {
    if (status === null) return <PageSkeleton />
    if (status === 'none') return <Notice title="You haven’t joined this auction" body="Enter the invite code from your auctioneer to take a seat." action={<Link to="/"><Button variant="primary">Enter an invite code</Button></Link>} />
    if (status === 'pending') return <Notice title="Waiting for approval" body="The auctioneer reviews each person who joins. You will be let in automatically the moment you are approved. You can leave this page open." />
    if (status === 'rejected' || status === 'removed') return <Notice title="Access removed" body="The auctioneer has not given you a seat in this auction." action={<Link to="/"><Button>Back to start</Button></Link>} />
  }
  return (
    <AuctionProvider id={id} key={id}>
      <ConnectionBanner />
      <AuctionMusic />
      <AuctionGate>
        {!isLive && <ParticipantBar />}
        <Suspense fallback={<PageSkeleton />}><Outlet /></Suspense>
      </AuctionGate>
    </AuctionProvider>
  )
}