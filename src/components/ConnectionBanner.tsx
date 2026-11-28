import { WifiOff } from 'lucide-react'
import { useAuction } from '../state/AuctionProvider'

export function ConnectionBanner() {
  const { connection } = useAuction()
  if (connection !== 'reconnecting') return null
  return (
    <div role="status" className="no-print flex items-center justify-center gap-2 border-b border-warn/40 bg-warn/10 px-4 py-1.5 text-[12px] text-warn">
      <WifiOff className="h-3.5 w-3.5" />
      Reconnecting… your team and bids are saved. The latest auction state loads automatically once you are back.
    </div>
  )
}
