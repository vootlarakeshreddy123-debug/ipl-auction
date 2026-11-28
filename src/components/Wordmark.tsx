import { Link } from 'react-router-dom'
export function Wordmark({ to = '/', compact }: { to?: string; compact?: boolean }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2.5" aria-label="IPL Auction Room home">
      {/* The supplied logo, shown as-is (square, never stretched or cropped). */}
      <img src="/logo.jpg" alt="" width={36} height={36} decoding="async" className="h-9 w-9 shrink-0 rounded-sm object-contain" />
      {!compact && <span className="display text-[17px] tracking-[0.06em] text-slate-100">Auction Room</span>}
    </Link>
  )
}
