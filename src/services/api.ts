import { supabase } from '../lib/supabase'
import type { AuctionSettings, BidResult, JoinResult } from '../types/db'

/** Keep the database error metadata: concurrent bid rejections include the authoritative
 * state in `details`, allowing the losing phones to update immediately without a popup/refetch. */
export class RpcError extends Error {
  readonly code?: string
  readonly details?: string
  readonly hint?: string

  constructor(error: { message: string; code?: string; details?: string; hint?: string }) {
    super(error.message)
    this.name = 'RpcError'
    this.code = error.code
    this.details = error.details
    this.hint = error.hint
  }
}

/** Every state change goes through a database RPC. The database validates; the UI reports its verdict. */
async function rpc<T = void>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new RpcError(error)
  return data as T
}

export type SettingsPatch = Partial<Omit<AuctionSettings, 'auction_id'>>

export const api = {
  createAuction: (name: string, description: string, settings: SettingsPatch, teamIds: string[], playerIds: string[]) =>
    rpc<string>('create_auction', { p_name: name, p_description: description, p_settings: settings, p_team_ids: teamIds, p_player_ids: playerIds }),
  updateSettings: (auction: string, patch: SettingsPatch) => rpc('update_auction_settings', { p_auction: auction, p_settings: patch }),
  regenerateInvite: (auction: string) => rpc<string>('regenerate_invite', { p_auction: auction }),
  setInvite: (auction: string, enabled: boolean, expiresAt: string | null) =>
    rpc('set_invite', { p_auction: auction, p_enabled: enabled, p_expires_at: expiresAt }),
  join: (code: string, name: string) => rpc<JoinResult>('join_auction', { p_code: code, p_name: name }),
  claimTeam: (auction: string, team: string) => rpc('claim_team', { p_auction: auction, p_auction_team: team }),
  releaseTeam: (auction: string, team: string) => rpc('release_team', { p_auction: auction, p_auction_team: team }),
  setParticipantStatus: (participant: string, status: 'approved' | 'rejected' | 'removed') =>
    rpc('set_participant_status', { p_participant: participant, p_status: status }),

  start: (a: string) => rpc('start_auction', { p_auction: a }),
  pause: (a: string) => rpc('pause_auction', { p_auction: a }),
  resume: (a: string) => rpc('resume_auction', { p_auction: a }),
  end: (a: string) => rpc('end_auction', { p_auction: a }),
  present: (a: string, ap: string | null = null) => rpc<string>('present_player', { p_auction: a, p_auction_player: ap }),
  sell: (a: string, reason: string | null = null) => rpc<string>('admin_sell', { p_auction: a, p_reason: reason }),
  unsold: (a: string, reason: string | null = null) => rpc<string>('admin_unsold', { p_auction: a, p_reason: reason }),
  adjustBid: (a: string, team: string, amount: number, reason: string | null) =>
    rpc('admin_adjust_bid', { p_auction: a, p_team: team, p_amount: amount, p_reason: reason }),
  setTimer: (a: string, seconds: number, resetSeconds: number | null) =>
    rpc('admin_set_timer', { p_auction: a, p_seconds: seconds, p_reset_seconds: resetSeconds }),
  removePlayer: (a: string, ap: string) => rpc('admin_remove_player', { p_auction: a, p_auction_player: ap }),
  addPlayer: (a: string, player: string) => rpc('admin_add_player', { p_auction: a, p_player: player }),
  undo: (a: string) => rpc<string>('undo_action', { p_auction: a }),
  redo: (a: string) => rpc<string>('redo_action', { p_auction: a }),

  placeBid: (a: string, team: string, amount: number, clientBidId: string) =>
    rpc<BidResult>('place_bid', { p_auction: a, p_auction_team: team, p_amount_lakh: amount, p_client_bid_id: clientBidId }),
  settleIfExpired: (a: string) => rpc<string>('settle_if_expired', { p_auction: a }),

  grantAdmin: (user: string) => rpc('grant_admin', { p_user: user }),
  revokeAdmin: (user: string) => rpc('revoke_admin', { p_user: user }),
  serverNow: () => rpc<string>('server_now'),
}

export const UNDO_LABEL: Record<string, string> = {
  bid: 'bid', sale: 'sale', unsold: 'unsold decision', present: 'player presentation', adjust_bid: 'bid adjustment',
  remove_player: 'player removal', add_player: 'player addition',
}