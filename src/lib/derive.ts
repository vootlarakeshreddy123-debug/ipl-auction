import type { AuctionSettings, AuctionTeam, PlayerRole, PoolPlayer, Squad } from '../types/db'
import { ROLES } from '../types/db'
import { formatLakh } from './money'

export interface SquadEntry { squad: Squad; pp: PoolPlayer }
export interface TeamStat {
  team: AuctionTeam
  entries: SquadEntry[]
  count: number
  overseas: number
  indian: number
  roles: Record<PlayerRole, number>
  spent: number
  remaining: number
  slotsLeft: number
  overseasLeft: number
  highest: SquadEntry | null
  average: number | null
}

export function teamStats(teams: AuctionTeam[], squads: Squad[], pool: PoolPlayer[], s: AuctionSettings | null): TeamStat[] {
  const byId = new Map(pool.map(p => [p.id, p]))
  return teams.map(team => {
    const entries = squads.filter(q => q.auction_team_id === team.id)
      .map(squad => ({ squad, pp: byId.get(squad.auction_player_id) as PoolPlayer }))
      .filter(e => !!e.pp)
      .sort((a, b) => b.squad.price_lakh - a.squad.price_lakh)
    const roles = Object.fromEntries(ROLES.map(r => [r, 0])) as Record<PlayerRole, number>
    let overseas = 0
    for (const e of entries) { roles[e.pp.player.role]++; if (e.pp.player.is_overseas) overseas++ }
    const total = entries.reduce((a, e) => a + e.squad.price_lakh, 0)
    return {
      team, entries, count: entries.length, overseas, indian: entries.length - overseas, roles,
      spent: team.spent_lakh, remaining: team.budget_lakh - team.spent_lakh,
      slotsLeft: Math.max(0, (s?.max_squad ?? 25) - entries.length),
      overseasLeft: Math.max(0, (s?.max_overseas ?? 8) - overseas),
      highest: entries[0] ?? null,
      average: entries.length ? Math.round(total / entries.length) : null,
    }
  })
}

/** Client-side mirror of the server's _check_team_can_take(). Only used to explain a disabled button. */
export function bidBlockReason(t: TeamStat, pp: PoolPlayer, amount: number, s: AuctionSettings): string | null {
  if (amount > t.remaining) return `Needs ${formatLakh(amount)}, purse left ${formatLakh(t.remaining)}`
  if (t.count >= s.max_squad) return 'Squad is full'
  if (pp.player.is_overseas && t.overseas >= s.max_overseas) return 'Overseas limit reached'
  const caps: Record<PlayerRole, number | null> = {
    'Wicketkeeper-Batter': s.max_wicketkeepers, Batter: s.max_batters, Bowler: s.max_bowlers, 'All-Rounder': s.max_all_rounders,
  }
  const cap = caps[pp.player.role]
  if (cap !== null && t.roles[pp.player.role] >= cap) return `${pp.player.role} limit reached`
  return null
}

export interface Summary {
  total: number; sold: number; unsold: number; remaining: number; spent: number
  highest: PoolPlayer | null; highestIndian: PoolPlayer | null; highestOverseas: PoolPlayer | null
}
export function summarize(pool: PoolPlayer[]): Summary {
  const live = pool.filter(p => p.status !== 'removed')
  const sold = live.filter(p => p.status === 'sold')
  const top = (xs: PoolPlayer[]) => xs.reduce<PoolPlayer | null>((m, p) => (!m || (p.sold_price_lakh ?? 0) > (m.sold_price_lakh ?? 0) ? p : m), null)
  return {
    total: live.length, sold: sold.length, unsold: live.filter(p => p.status === 'unsold').length,
    remaining: live.filter(p => p.status === 'upcoming' || p.status === 'live').length,
    spent: sold.reduce((a, p) => a + (p.sold_price_lakh ?? 0), 0),
    highest: top(sold), highestIndian: top(sold.filter(p => !p.player.is_overseas)), highestOverseas: top(sold.filter(p => p.player.is_overseas)),
  }
}
