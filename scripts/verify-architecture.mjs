// Offline static checks of the delivered architecture. No network, no credentials: `npm run verify:architecture`
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const walk = (d, o = []) => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? (e !== 'node_modules' && e !== 'dist' && walk(p, o)) : o.push(p) } return o }
const src = walk('src').filter(f => /\.(ts|tsx)$/.test(f)).map(f => [f, readFileSync(f, 'utf8')])
const mig = readdirSync('supabase/migrations').sort().map(f => [f, readFileSync(join('supabase/migrations', f), 'utf8')])
const results = []
const check = (name, ok, detail = '') => results.push({ name, ok, detail })
const hits = (re, files = src) => files.filter(([, t]) => re.test(t)).map(([f]) => f)

check('no player import / management page or service in the app', !existsSync('src/pages/admin/PlayersDb.tsx') && !existsSync('src/services/playerImport.ts') && hits(/PlayersDb|playerImport|import_ipl_2025_players/).length === 0, hits(/PlayersDb|playerImport|import_ipl_2025_players/).join(', '))
check('no /admin/players route or nav link', hits(/admin\/players/).length === 0, hits(/admin\/players/).join(', '))
check('browser code never writes the players table', hits(/from\(\s*['"]players['"]\s*\)\s*\.\s*(insert|update|upsert|delete)/).length === 0)
check('browser code never uploads/removes Storage objects', hits(/\.(upload|remove|move|copy|createSignedUploadUrl)\s*\(/).filter(f => /storage/.test(readFileSync(f, 'utf8'))).length === 0)
check('browser code has no service-role key', hits(/service_role|SERVICE_ROLE/i).length === 0 && !/service_role|SERVICE_ROLE/i.test(readFileSync('index.html', 'utf8')) && !/service_role|SERVICE_ROLE/i.test(readFileSync('vite.config.ts', 'utf8')) && !/service/i.test(readFileSync('.env.example', 'utf8').replace(/NEVER put the service_role key here\./, '')))
check('only VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are read from the environment', [...new Set(src.flatMap(([, t]) => [...t.matchAll(/import\.meta\.env\.(\w+)/g)].map(m => m[1])))].every(k => ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'DEV', 'PROD', 'MODE', 'BASE_URL'].includes(k)))
check('no multi-team / shared-team settings in the UI', hits(/allowMulti|allowShared|Allow shared team|control several teams/).length === 0)
check('localStorage is not used for auction, player, bid or team state', hits(/localStorage/).filter(f => !/lib\/supabase\.ts$/.test(f)).length === 0, hits(/localStorage/).join(', '))
const all = mig.map(([, t]) => t).join('\n')
check('migration drops the broad players write policy', /drop policy if exists players_admin_write/.test(all))
check('migration revokes API writes on players/teams/roster', /revoke insert, update, delete, truncate, references, trigger on public\.players/.test(all))
check('migration removes the player import RPC', /drop function if exists public\.import_ipl_2025_players/.test(all))
check('migration removes the storage admin-write policy and creates no storage write policy', /drop policy "player photos admin write"|drop policy if exists "player photos admin write"/.test(all) && !/create policy "[^"]*" on storage\.objects\s+for (insert|update|delete|all)/.test(all.split('0007_master_data_lockdown')[0] ? mig.filter(([f]) => f >= '0007').map(([, t]) => t).join('\n') : ''))
check('first sign-up no longer becomes owner (0008)', /return new;\s+-- no role is ever granted here/.test(all) && /drop function if exists public\._maybe_make_owner/.test(all))
check('assign_platform_owner is revoked from public/anon/authenticated', /revoke all on function public\.assign_platform_owner\(text, boolean\) from public, anon, authenticated/.test(all))
check('one team per participant / one owner per team are table constraints', /team_controllers_one_team_per_participant/.test(all) && /team_controllers_one_owner_per_team/.test(all))
check('auction state is never stored on the players table', !/alter table public\.players add column[^;]*(status|sold|bid)/i.test(all))
check('maintenance scripts exist', ['scripts/sync-players.ts', 'scripts/upload-player-photos.ts', 'scripts/set-owner.ts', 'MAINTENANCE.md', '.env.maintenance.example'].every(existsSync))
check('.env.maintenance is gitignored', /^\.env\.maintenance$/m.test(readFileSync('.gitignore', 'utf8')))

let bad = 0
for (const r of results) { console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : '  -> ' + r.detail}`); if (!r.ok) bad++ }
console.log(`\n${results.length - bad}/${results.length} checks passed`)
process.exit(bad ? 1 : 0)
