/**
 * Establishes (or transfers) the platform owner. Run by YOU, locally, with the service-role key.
 *
 *   npm run owner:set -- you@example.com              # first assignment
 *   npm run owner:set -- new.owner@example.com --replace   # transfer; the old owner stays an ordinary administrator
 *
 * The person must already have signed up on the site and confirmed their e-mail. Nobody can do this through the
 * website or the public API: the database function is executable only by service_role / a direct DB connection.
 */
import { adminClient, flag, positional } from './lib/maintenance'

async function main() {
  const email = positional()[0]
  if (!email || !email.includes('@')) { console.error('Usage: npm run owner:set -- <email> [--replace]'); process.exit(2) }
  const sb = adminClient()
  const { data, error } = await sb.rpc('assign_platform_owner', { p_email: email, p_replace: flag('--replace') })
  if (error) { console.error(`Failed: ${error.message}`); process.exit(1) }
  console.log('Result:', JSON.stringify(data))
}
main().catch(e => { console.error('Fatal:', e instanceof Error ? e.message : e); process.exit(1) })
