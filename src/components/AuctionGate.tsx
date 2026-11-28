import type { ReactNode } from 'react'
import { useAuction } from '../state/AuctionProvider'
import { ErrorState, PageSkeleton } from './ui/Feedback'

export function AuctionGate({ children }: { children: ReactNode }) {
  const { loading, error, auction, state, settings, refresh } = useAuction()
  if (loading) return <PageSkeleton />
  if (error || !auction || !state || !settings) return <ErrorState message={error ?? 'This auction could not be loaded.'} onRetry={() => void refresh()} />
  return <>{children}</>
}
