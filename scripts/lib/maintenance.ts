/**
 * Shared helpers for the trusted, LOCAL maintenance scripts (never bundled into the website).
 * Credentials come from `.env.maintenance` in the project root (gitignored) or the shell environment.
 *   SUPABASE_URL               https://<project-ref>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY  service-role / secret key  (NO "VITE_" prefix, ever)
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function loadEnvFile(file = '.env.maintenance'): void {
  const path = resolve(process.cwd(), file)
  if (!existsSync(path)) return
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2')
    if (process.env[key] === undefined) process.env[key] = val
  }
}

/** Never print a secret: show only its length and last 4 characters. */
export const mask = (s: string) => (s.length <= 8 ? '****' : `…${s.slice(-4)} (${s.length} chars)`)

export function adminClient(): SupabaseClient {
  loadEnvFile()
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error('Missing SUPABASE_URL and/or SUPABASE_SERVICE_ROLE_KEY.\nCopy .env.maintenance.example to .env.maintenance and fill them in (see MAINTENANCE.md).')
    process.exit(2)
  }
  if (Object.keys(process.env).some(k => k.startsWith('VITE_') && /SERVICE|SECRET/i.test(k))) {
    console.error('A VITE_* variable looks like a service key. Vite would ship it to the browser. Remove it and use the SUPABASE_* names above.')
    process.exit(2)
  }
  // Legacy keys are JWTs: refuse to run with the anon key by mistake. New-style "sb_secret_" keys are opaque.
  if (key.split('.').length === 3) {
    try {
      const role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role
      if (role !== 'service_role') { console.error(`SUPABASE_SERVICE_ROLE_KEY has role "${role}", expected "service_role".`); process.exit(2) }
    } catch { console.error('SUPABASE_SERVICE_ROLE_KEY is not a valid key.'); process.exit(2) }
  } else if (key.startsWith('sb_publishable_')) {
    console.error('That is a publishable key, not the secret/service-role key.'); process.exit(2)
  }
  console.log(`Project: ${url}\nKey:     ${mask(key)}`)
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export interface PlayerRecord {
  playerId: string; name: string; role: string; is_overseas: boolean; base_price_lakh: number
  [k: string]: unknown
}
export const ROLES = ['Batter', 'Bowler', 'All-Rounder', 'Wicketkeeper-Batter']

/** Validates the JSON file; returns problems instead of throwing so every issue is reported at once. */
export function validatePlayers(data: unknown): { records: PlayerRecord[]; problems: string[] } {
  const problems: string[] = []
  if (!Array.isArray(data)) return { records: [], problems: ['JSON root must be an array of player objects'] }
  const ids = new Map<string, number>(), names = new Map<string, number>()
  const records: PlayerRecord[] = []
  data.forEach((r: Record<string, unknown>, i) => {
    const at = `record #${i + 1}${r?.playerId ? ` (${String(r.playerId)})` : ''}`
    let ok = true
    const bad = (m: string) => { problems.push(`${at}: ${m}`); ok = false }
    if (!r || typeof r !== 'object') return bad('not an object')
    const id = typeof r.playerId === 'string' ? r.playerId.trim() : ''
    const name = typeof r.name === 'string' ? r.name.trim() : ''
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(id)) bad('playerId missing or has characters other than letters, digits, _ and -')
    if (!name) bad('name missing')
    if (!ROLES.includes(r.role as string)) bad(`role must be one of ${ROLES.join(', ')}`)
    if (typeof r.is_overseas !== 'boolean') bad('is_overseas must be true/false')
    if (!Number.isInteger(r.base_price_lakh) || (r.base_price_lakh as number) <= 0) bad('base_price_lakh must be a positive integer')
    if (id) { if (ids.has(id.toUpperCase())) bad(`duplicate playerId (also record #${ids.get(id.toUpperCase())})`); else ids.set(id.toUpperCase(), i + 1) }
    if (name) { if (names.has(name.toLowerCase())) bad(`duplicate name (also record #${names.get(name.toLowerCase())})`); else names.set(name.toLowerCase(), i + 1) }
    if (ok) records.push({ ...r, playerId: id, name } as PlayerRecord)
  })
  return { records, problems }
}

export async function fetchAll<T>(sb: SupabaseClient, table: string, columns: string, orderBy: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(columns).order(orderBy).range(from, from + 999)
    if (error) throw new Error(`reading ${table}: ${error.message}`)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) break
  }
  return out
}

export const flag = (name: string) => process.argv.includes(name)
export const positional = () => process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && ['--json', '--bucket'].includes(all[i - 1])))
export function option(name: string): string | undefined {
  const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined
}
