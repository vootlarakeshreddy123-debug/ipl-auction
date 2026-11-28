import { useMemo } from 'react'
import { useAuction } from '../../../state/AuctionProvider'
import { teamStats } from '../../../lib/derive'
import { incrementAt, minNextBid } from '../../../lib/money'

/** Everything the room needs, derived from the authoritative state. No bidding rules live here. */
export function useLive() {
  const { pool, state, settings, teams, squads, bids, myTeamIds, controllers } = useAuction()
  // Squad/purse statistics only change when a sale, undo or settings change happens, not on every bid.
  const stats = useMemo(() => teamStats(teams, squads, pool, settings), [teams, squads, pool, settings])
  return useMemo(() => {
    const current = pool.find(p => p.id === state?.current_auction_player_id) ?? null
    const live = current && current.status === 'live' ? current : null
    const bidding = live && state && settings ? state.current_bid_lakh : null
    const minNext = live && state && settings
      ? minNextBid(live.base_price_lakh, state.current_bid_lakh, settings.bid_increments, settings.auto_increment, settings.manual_increment_lakh) : null
    const step = live && state && settings && state.current_bid_lakh !== null
      ? incrementAt(state.current_bid_lakh, settings.bid_increments, settings.auto_increment ? null : settings.manual_increment_lakh) : null
    const inPlay = pool.filter(p => p.status !== 'removed')
    const done = inPlay.filter(p => p.status === 'sold' || p.status === 'unsold').length
    const lot = Math.min(inPlay.length, done + (live ? 1 : 0))
    const bidder = state?.current_bidder_team_id ? teams.find(t => t.id === state.current_bidder_team_id) ?? null : null
    const activeTeamIds = new Set(controllers.map(c => c.auction_team_id))
    const playerBids = live ? bids.filter(b => b.auction_player_id === live.id) : []
    return { current, live, stats, bidding, minNext, step, lot, total: inPlay.length, bidder, activeTeamIds, playerBids, myTeams: teams.filter(t => myTeamIds.includes(t.id)) }
  }, [pool, state, settings, teams, bids, myTeamIds, controllers, stats])
}
