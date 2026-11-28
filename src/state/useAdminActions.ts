import { useCallback, useState } from 'react'
import { useAuction } from './AuctionProvider'
import { useToast } from '../components/ui/Toast'
import { errMsg } from '../lib/format'

/** Runs an admin RPC, refreshes authoritative state, and reports the database's verdict (including rejections). */
export function useAdminActions() {
  const { refresh } = useAuction()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const run = useCallback(async (key: string, fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    setBusy(key)
    try { await fn(); await refresh().catch(() => undefined); if (ok) toast.success(ok); return true }
    catch (e) { toast.error(errMsg(e)); return false }
    finally { setBusy(null) }
  }, [refresh, toast])
  return { busy, run }
}
