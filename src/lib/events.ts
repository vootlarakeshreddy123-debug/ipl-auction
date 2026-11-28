import { formatLakh } from './money'
import type { AuctionEvent } from '../types/db'

const LABEL: Record<string, string> = {
  auction_created: 'Auction created', participant_joined: 'Participant joined', participant_status: 'Participant access changed',
  team_claimed: 'Team claimed', team_released: 'Team released', auction_started: 'Auction started', auction_paused: 'Auction paused',
  auction_resumed: 'Auction resumed', auction_ended: 'Auction ended', player_presented: 'Player presented', bid_placed: 'Bid placed',
  bid_adjusted: 'Bid adjusted by auctioneer', player_sold: 'Player sold', player_unsold: 'Player unsold', settings_updated: 'Settings updated',
  undo: 'Action undone', redo: 'Action redone', player_added: 'Player added to pool', player_removed: 'Player removed from pool',
}
export function eventLabel(e: AuctionEvent): string {
  const base = LABEL[e.kind] ?? e.kind.replace(/_/g, ' ')
  const p = e.payload as { price?: number | null; amount?: number; type?: string }
  if (e.kind === 'player_sold' && p.price) return `${base} · ${formatLakh(p.price)}`
  if ((e.kind === 'bid_placed' || e.kind === 'bid_adjusted') && p.amount) return `${base} · ${formatLakh(p.amount)}`
  if ((e.kind === 'undo' || e.kind === 'redo') && p.type) return `${base} (${p.type.replace(/_/g, ' ')})`
  return base
}
export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}
