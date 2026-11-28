/**
 * Synchronises the verified player JSON into the Supabase master player table.
 *
 *   npm run players:sync                      # dry run: validates and prints the plan, writes NOTHING
 *   npm run players:sync -- --apply           # performs the inserts/updates
 *   npm run players:sync -- path/to/file.json --apply
 *
 * Safe to re-run. It never deletes rows, never changes an existing player's uuid, never clears
 * image_path, and never overwrites a stored value with an empty one. Players are matched by
 * player_code (the JSON "playerId"), then by the roster table from migration 0006, then by name.
 */
import { readFileSync } from 'node:fs'
import { adminClient, fetchAll, flag, positional, validatePlayers, type PlayerRecord } from './lib/maintenance'

interface DbPlayer { id: string; full_name: string; player_code: string | null; country: string | null; nationality: string | null
  role: string; batting_style: string | null; bowling_style: string | null; is_overseas: boolean; previous_team: string | null
  base_price_lakh: number; source_note: string | null }

const file = positional()[0] ?? 'ipl-2025-players-verified.json'
const apply = flag('--apply')
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

function desired(r: PlayerRecord) {
  return {
    full_name: r.name, player_code: r.playerId,
    country: str(r.country) ?? str(r.nationality), nationality: str(r.nationality) ?? str(r.country),
    role: r.role, batting_style: str(r.battingStyle), bowling_style: str(r.bowlingStyle),
    is_overseas: r.is_overseas, previous_team: str(r.teamCode), base_price_lakh: r.base_price_lakh, source_note: str(r.base_price_note),
  }
}

async function main() {
  const { records, problems } = validatePlayers(JSON.parse(readFileSync(file, 'utf8')))
  console.log(`\nFile: ${file}\nRecords valid: ${records.length}   Problems: ${problems.length}`)
  if (problems.length) { problems.forEach(p => console.log('  ✗', p)); console.log('\nFix the JSON first. Nothing was written.'); process.exit(1) }

  const sb = adminClient()
  const existing = await fetchAll<DbPlayer>(sb, 'players', 'id,full_name,player_code,country,nationality,role,batting_style,bowling_style,is_overseas,previous_team,base_price_lakh,source_note', 'id')
  const roster = await fetchAll<{ player_id: string; player_uuid: string }>(sb, 'ipl_2025_player_roster', 'player_id,player_uuid', 'player_id')
  const byCode = new Map(existing.filter(p => p.player_code).map(p => [p.player_code!.toUpperCase(), p]))
  const byId = new Map(existing.map(p => [p.id, p]))
  const byName = new Map(existing.map(p => [p.full_name.toLowerCase(), p]))
  const rosterUuid = new Map(roster.map(r => [r.player_id.toUpperCase(), r.player_uuid]))

  const inserts: PlayerRecord[] = [], updates: Array<{ rec: PlayerRecord; row: DbPlayer; patch: Record<string, unknown> }> = []
  const conflicts: string[] = []; let unchanged = 0; const claimed = new Map<string, string>()

  for (const rec of records) {
    const want = desired(rec)
    let row = byCode.get(rec.playerId.toUpperCase())
    if (!row) { const u = rosterUuid.get(rec.playerId.toUpperCase()); if (u) row = byId.get(u) }
    if (!row) row = byName.get(rec.name.toLowerCase())
    if (row?.player_code && row.player_code.toUpperCase() !== rec.playerId.toUpperCase()) {
      conflicts.push(`${rec.playerId} "${rec.name}" matches existing player ${row.player_code}. Refusing to re-key it.`); continue
    }
    if (row) {
      if (claimed.has(row.id)) { conflicts.push(`${rec.playerId} and ${claimed.get(row.id)} both resolve to existing player "${row.full_name}".`); continue }
      claimed.set(row.id, rec.playerId)
      const patch: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(want)) {
        const cur = (row as unknown as Record<string, unknown>)[k]
        if (v !== null && v !== cur) patch[k] = v          // never replace a stored value with an empty one
      }
      Object.keys(patch).length ? updates.push({ rec, row, patch }) : unchanged++
    } else inserts.push(rec)
  }
  const notInJson = existing.filter(p => !claimed.has(p.id)).length

  console.log(`\nPlan:  insert ${inserts.length}   update ${updates.length}   unchanged ${unchanged}   conflicts ${conflicts.length}`)
  console.log(`       ${notInJson} existing DB player(s) are not in this file and are left untouched (this script never deletes).`)
  conflicts.forEach(c => console.log('  ✗', c))
  updates.slice(0, 15).forEach(u => console.log(`  ~ ${u.rec.playerId} ${u.rec.name}: ${Object.keys(u.patch).join(', ')}`))
  if (updates.length > 15) console.log(`  … ${updates.length - 15} more updates`)
  if (!apply) { console.log('\nDRY RUN. Nothing written. Re-run with --apply to perform this plan.'); return }

  let failed = 0, done = 0
  const uuidFor = new Map<string, string>()
  for (let i = 0; i < inserts.length; i += 100) {
    const chunk = inserts.slice(i, i + 100)
    const { data, error } = await sb.from('players').insert(chunk.map(r => ({ ...desired(r), is_active: true, stats: {} }))).select('id,player_code')
    if (error) { failed += chunk.length; console.log(`  ✗ insert chunk ${i / 100 + 1}: ${error.message}`); continue }
    done += chunk.length; data!.forEach(d => uuidFor.set(String(d.player_code).toUpperCase(), d.id))
  }
  for (const u of updates) {
    const { error } = await sb.from('players').update(u.patch).eq('id', u.row.id)
    if (error) { failed++; console.log(`  ✗ update ${u.rec.playerId}: ${error.message}`) } else { done++; uuidFor.set(u.rec.playerId.toUpperCase(), u.row.id) }
  }
  for (const rec of records) { const row = byCode.get(rec.playerId.toUpperCase()) ?? byName.get(rec.name.toLowerCase()); if (row && !uuidFor.has(rec.playerId.toUpperCase()) && claimed.get(row.id) === rec.playerId) uuidFor.set(rec.playerId.toUpperCase(), row.id) }

  // keep the 0006 roster table consistent (player_id -> player uuid, plus the raw record)
  const rosterRows = records.filter(r => uuidFor.has(r.playerId.toUpperCase())).map(r => ({
    player_id: r.playerId, source_id: str(r.sourceId), player_uuid: uuidFor.get(r.playerId.toUpperCase()), full_name: r.name, role: r.role,
    batting_style: str(r.battingStyle), bowling_style: str(r.bowlingStyle), nationality: str(r.nationality), player_type: str(r.playerType),
    team: str(r.team), team_code: str(r.teamCode), base_price: r.basePrice == null ? null : String(r.basePrice), base_price_unit: str(r.basePriceUnit),
    base_price_type_original: str(r.basePriceType), auction_status: str(r.auctionStatus), image_url: str(r.imageUrl), country: str(r.country),
    is_overseas: r.is_overseas, base_price_lakh: r.base_price_lakh, base_price_inr: r.base_price_inr == null ? null : String(r.base_price_inr),
    base_price_type: str(r.base_price_type), base_price_note: str(r.base_price_note), role_source: str(r.role_source), raw_data: r, updated_at: new Date().toISOString(),
  }))
  for (let i = 0; i < rosterRows.length; i += 100) {
    const { error } = await sb.from('ipl_2025_player_roster').upsert(rosterRows.slice(i, i + 100), { onConflict: 'player_id' })
    if (error) { failed++; console.log(`  ✗ roster upsert: ${error.message}`) }
  }
  console.log(`\nDone. Written: ${done}   Failed: ${failed}   Roster rows synced: ${rosterRows.length}`)
  if (failed || conflicts.length) { console.log('Some records need attention; safe to re-run after fixing them.'); process.exit(1) }
}
main().catch(e => { console.error('Fatal:', e instanceof Error ? e.message : e); process.exit(1) })
