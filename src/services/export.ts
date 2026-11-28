import type { AuctionTeam, PoolPlayer, Squad } from '../types/db'

function cell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return ''
  const cols = Object.keys(rows[0])
  return [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\r\n')
}
export function download(filename: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }))
  const a = document.createElement('a'); a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
}
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'auction'

/** One row per purchase, straight from the database records (all figures in lakh, plus a crore column). */
export function resultRows(teams: AuctionTeam[], squads: Squad[], pool: PoolPlayer[]) {
  const t = new Map(teams.map(x => [x.id, x])); const p = new Map(pool.map(x => [x.id, x]))
  return squads.flatMap(q => {
    const team = t.get(q.auction_team_id); const pp = p.get(q.auction_player_id)
    if (!team || !pp) return []
    return [{
      team: team.team.code, team_name: team.team.name, player: pp.player.full_name, role: pp.player.role,
      nationality: pp.player.nationality ?? pp.player.country ?? '', overseas: pp.player.is_overseas ? 'Yes' : 'No',
      base_price_lakh: pp.base_price_lakh, sale_price_lakh: q.price_lakh, sale_price_crore: q.price_lakh / 100,
    }]
  }).sort((a, b) => a.team.localeCompare(b.team) || b.sale_price_lakh - a.sale_price_lakh)
}
export function teamRows(teams: AuctionTeam[], squads: Squad[]) {
  return teams.map(t => ({
    team: t.team.code, team_name: t.team.name, budget_lakh: t.budget_lakh, spent_lakh: t.spent_lakh,
    remaining_lakh: t.budget_lakh - t.spent_lakh, players: squads.filter(q => q.auction_team_id === t.id).length,
  }))
}
export function unsoldRows(pool: PoolPlayer[]) {
  return pool.filter(p => p.status === 'unsold').map(p => ({ player: p.player.full_name, role: p.player.role, base_price_lakh: p.base_price_lakh }))
}
