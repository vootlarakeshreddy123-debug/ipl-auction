
export type AuctionStatus = 'lobby' | 'running' | 'paused' | 'ended'

export type PlayerRole =
  | 'Batter'
  | 'Bowler'
  | 'All-Rounder'
  | 'Wicketkeeper-Batter'

export type PoolStatus =
  | 'upcoming'
  | 'live'
  | 'sold'
  | 'unsold'
  | 'removed'

export type ParticipantStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'removed'

export const ROLES: PlayerRole[] = [
  'Batter',
  'Bowler',
  'All-Rounder',
  'Wicketkeeper-Batter',
]

export interface Team {
  id: string
  code: string
  name: string
  primary_color: string
  secondary_color: string | null
  logo_path: string | null
}

export interface PlayerStats {
  batting?: {
    matches?: number
    innings?: number
    runs?: number
    highest?: string | number
    average?: number
    strike_rate?: number
    hundreds?: number
    fifties?: number
    fours?: number
    sixes?: number
  }

  bowling?: {
    matches?: number
    innings?: number
    wickets?: number
    average?: number
    economy?: number
    strike_rate?: number
    best?: string
  }

  [k: string]: unknown
}

export interface Player {
  id: string
  full_name: string
  country: string | null
  nationality: string | null
  role: PlayerRole
  batting_style: string | null
  bowling_style: string | null
  is_overseas: boolean
  is_capped: boolean | null
  category: string | null
  ipl_experience_years: number | null
  previous_team: string | null
  base_price_lakh: number
  image_path: string | null
  stats: PlayerStats
  source_note: string | null
  is_active: boolean
  created_at: string
}

export interface Auction {
  id: string
  name: string
  description: string | null
  season: string
  auction_type: string
  created_by: string
  status: AuctionStatus
  created_at: string
}

export interface IncrementRule {
  from: number
  inc: number
}

export interface AuctionSettings {
  auction_id: string
  purse_lakh: number
  min_squad: number
  max_squad: number
  max_overseas: number
  max_overseas_xi: number
  max_wicketkeepers: number | null
  max_batters: number | null
  max_bowlers: number | null
  max_all_rounders: number | null
  max_participants: number
  require_approval: boolean
  timer_seconds: number
  timer_reset_seconds: number
  auto_increment: boolean
  manual_increment_lakh: number | null
  bid_increments: IncrementRule[]
}

export interface AuctionState {
  auction_id: string
  status: AuctionStatus
  current_auction_player_id: string | null
  current_bid_lakh: number | null
  current_bidder_team_id: string | null
  timer_ends_at: string | null
  paused_remaining_ms: number | null
  version: number
  updated_at: string
}

export interface Invitation {
  id: string
  auction_id: string
  code: string
  enabled: boolean
  expires_at: string | null
}

export interface AuctionTeam {
  id: string
  auction_id: string
  team_id: string
  budget_lakh: number
  spent_lakh: number
  team: Team
}

export interface Participant {
  id: string
  auction_id: string
  user_id: string
  display_name: string
  status: ParticipantStatus
  joined_at: string
  last_seen_at: string | null
}

export interface Controller {
  auction_team_id: string
  participant_id: string
}

export interface PoolPlayer {
  id: string
  auction_id: string
  player_id: string
  seq: number
  base_price_lakh: number
  status: PoolStatus
  sold_to: string | null
  sold_price_lakh: number | null
  player: Player
}

export interface Squad {
  auction_id: string
  auction_team_id: string
  auction_player_id: string
  price_lakh: number
  acquired_at: string
}

export interface Bid {
  id: string
  auction_id: string
  auction_player_id: string
  auction_team_id: string
  amount_lakh: number
  placed_by: string | null
  is_void: boolean
  created_at: string
}

export interface BidResult {
  ok: boolean
  duplicate?: boolean
  amount_lakh?: number
  bid_id?: string
  state?: AuctionState
  server_now?: string
}

export interface AuctionEvent {
  id: number
  auction_id: string
  kind: string
  payload: Record<string, unknown>
  actor: string | null
  created_at: string
}

export interface HistoryRow {
  id: number
  auction_id: string
  user_id: string | null
  action_type: string
  reason: string | null
  status: 'applied' | 'undone' | 'superseded'
  created_at: string
}

export interface JoinResult {
  auction_id: string
  auction_name: string
  participant_id: string
  status: ParticipantStatus
  display_name: string
  returning: boolean
}

export type AdminRole = 'owner' | 'admin'
