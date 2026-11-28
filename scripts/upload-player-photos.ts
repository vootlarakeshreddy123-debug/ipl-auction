
/**
 * Upload real player photographs to Supabase Storage and update players.image_path.
 *
 * Dry run:
 * npm run players:photos -- "./player-photos"
 *
 * Apply:
 * npm run players:photos -- "./player-photos" --apply
 *
 * ZIP:
 * npm run players:photos -- "./player-photos.zip" --apply
 *
 * Matching:
 * The filename (without extension) must exactly match playerId.
 * Example: IPL2025_001.jpg -> IPL2025_001
 *
 * Storage path:
 * <playerId>-<first 12 characters of SHA-256>.<extension>
 *
 * A changed image gets a new path and therefore a new public URL.
 */

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import {
  basename,
  extname,
  join,
  resolve,
} from 'node:path'

import {
  adminClient,
  fetchAll,
  validatePlayers,
} from './lib/maintenance'

const args = process.argv.slice(2)

function getOption(name: string): string | undefined {
  const index = args.indexOf(name)

  if (index === -1) return undefined

  return args[index + 1]
}

const BUCKET = getOption('--bucket') ?? 'player-photos'
const JSON_FILE =
  getOption('--json') ?? 'ipl-2025-players-verified.json'

const APPLY = args.includes('--apply')
const MAX_BYTES = 5 * 1024 * 1024

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

/**
 * Read the source folder or ZIP path directly from npm arguments.
 * This avoids depending on the positional() argument parser.
 */
const SOURCE = args.find((arg, index) => {
  if (arg.startsWith('--')) return false
  if (args[index - 1] === '--json') return false
  if (args[index - 1] === '--bucket') return false
  return true
})

function showUsage(): never {
  console.error(
    '\nUsage:\n' +
      'npm run players:photos -- <folder-or-zip> [--json file] [--apply]\n\n' +
      'Examples:\n' +
      'npm run players:photos -- "./player-photos"\n' +
      'npm run players:photos -- "./player-photos.zip" --apply\n',
  )

  process.exit(2)
}

function sniff(buffer: Buffer): string | null {
  if (
    buffer.length > 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg'
  }

  if (
    buffer.length > 8 &&
    buffer
      .subarray(0, 8)
      .equals(
        Buffer.from([
          0x89, 0x50, 0x4e, 0x47,
          0x0d, 0x0a, 0x1a, 0x0a,
        ]),
      )
  ) {
    return 'image/png'
  }

  if (
    buffer.length > 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }

  return null
}

function walk(dir: string, output: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name.startsWith('.') ||
      entry.name === '__MACOSX'
    ) {
      continue
    }

    const filePath = join(dir, entry.name)

    if (entry.isDirectory()) {
      walk(filePath, output)
    } else if (entry.isFile()) {
      output.push(filePath)
    }
  }

  return output
}

function extractZip(zipPath: string): string {
  const destination = mkdtempSync(
    join(tmpdir(), 'ipl-photos-'),
  )

  const commands: Array<[string, string[]]> = [
    ['tar', ['-xf', zipPath, '-C', destination]],
    ['unzip', ['-q', '-o', zipPath, '-d', destination]],
  ]

  for (const [command, commandArgs] of commands) {
    try {
      execFileSync(command, commandArgs, {
        stdio: 'ignore',
      })

      return destination
    } catch {
      // Try the next extraction command.
    }
  }

  throw new Error(
    'Could not extract ZIP. Extract it manually and pass the folder path instead.',
  )
}

type ImageItem = {
  file: string
  code: string
  ext: string
  type: string
  bytes: Buffer
  hash: string
}

async function main(): Promise<void> {
  if (!SOURCE) {
    showUsage()
  }

  const sourcePath = resolve(SOURCE)

  if (!existsSync(sourcePath)) {
    throw new Error(`Source folder or ZIP does not exist: ${sourcePath}`)
  }

  const jsonPath = resolve(JSON_FILE)

  if (!existsSync(jsonPath)) {
    throw new Error(
      `Player JSON file not found: ${jsonPath}\n` +
        'Check that ipl-2025-players-verified.json exists in the project root.',
    )
  }

  console.log('\nIPL PLAYER PHOTO UPLOADER')
  console.log('-------------------------')
  console.log(`Source: ${sourcePath}`)
  console.log(`JSON: ${jsonPath}`)
  console.log(`Bucket: ${BUCKET}`)
  console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY RUN'}`)

  const playerJson = JSON.parse(
    readFileSync(jsonPath, 'utf8'),
  )

  const {
    records,
    problems,
  } = validatePlayers(playerJson)

  if (problems.length > 0) {
    console.error(
      `\n${problems.length} player JSON problem(s) found.`,
    )

    console.error(
      'Run players:sync first and check the validation errors.',
    )

    process.exit(1)
  }

  const sourceDirectory = statSync(sourcePath).isDirectory()
    ? sourcePath
    : extractZip(sourcePath)

  const files = walk(sourceDirectory)

  console.log(`\nImage files discovered: ${files.length}`)
  console.log(`Player records: ${records.length}`)

  const supabase = adminClient()

  const bucketResult = await supabase.storage.getBucket(BUCKET)

  if (bucketResult.error) {
    throw new Error(
      `Bucket "${BUCKET}" could not be accessed: ${bucketResult.error.message}`,
    )
  }

  const databasePlayers = await fetchAll<{
    id: string
    player_code: string | null
    image_path: string | null
  }>(
    supabase,
    'players',
    'id,player_code,image_path',
    'id',
  )

  const knownPlayers = new Map(
    databasePlayers
      .filter((player) => player.player_code)
      .map((player) => [
        player.player_code!.toUpperCase(),
        player,
      ]),
  )

  const jsonPlayerCodes = new Set(
    records.map((record) => record.playerId.toUpperCase()),
  )

  const skipped: Array<{
    file: string
    reason: string
  }> = []

  const byPlayerCode = new Map<string, ImageItem[]>()

  for (const filePath of files) {
    const relativePath = filePath.slice(
      sourceDirectory.length + 1,
    )

    const extension = extname(filePath).toLowerCase()
    const stem = basename(filePath, extname(filePath)).trim()

    if (!TYPES[extension]) {
      skipped.push({
        file: relativePath,
        reason: `Unsupported file type: ${extension || 'none'}`,
      })

      continue
    }

    const code = stem.toUpperCase()

    if (!jsonPlayerCodes.has(code)) {
      skipped.push({
        file: relativePath,
        reason: 'Filename does not match a playerId in the JSON.',
      })

      continue
    }

    if (!knownPlayers.has(code)) {
      skipped.push({
        file: relativePath,
        reason: 'Player is missing from the database. Run players:sync --apply first.',
      })

      continue
    }

    const size = statSync(filePath).size

    if (size === 0) {
      skipped.push({
        file: relativePath,
        reason: 'Empty image file.',
      })

      continue
    }

    if (size > MAX_BYTES) {
      skipped.push({
        file: relativePath,
        reason: `Image exceeds 5 MB (${(size / 1048576).toFixed(1)} MB).`,
      })

      continue
    }

    const bytes = readFileSync(filePath)
    const actualType = sniff(bytes)

    if (!actualType) {
      skipped.push({
        file: relativePath,
        reason: 'Invalid or unsupported image content.',
      })

      continue
    }

    if (actualType !== TYPES[extension]) {
      skipped.push({
        file: relativePath,
        reason: `Extension mismatch. Expected ${TYPES[extension]}, found ${actualType}.`,
      })

      continue
    }

    const hash = createHash('sha256')
      .update(bytes)
      .digest('hex')

    const item: ImageItem = {
      file: relativePath,
      code,
      ext: extension === '.jpeg' ? '.jpg' : extension,
      type: actualType,
      bytes,
      hash,
    }

    byPlayerCode.set(code, [
      ...(byPlayerCode.get(code) ?? []),
      item,
    ])
  }

  const candidates: ImageItem[] = []

  for (const [code, items] of byPlayerCode) {
    if (items.length > 1) {
      for (const item of items) {
        skipped.push({
          file: item.file,
          reason: `Multiple images match ${code}. Keep only one image for this player.`,
        })
      }

      continue
    }

    candidates.push(items[0])
  }

  // Prevent the same image from being assigned to multiple players.
  const byHash = new Map<string, ImageItem[]>()

  for (const item of candidates) {
    byHash.set(item.hash, [
      ...(byHash.get(item.hash) ?? []),
      item,
    ])
  }

  const ready: ImageItem[] = []

  for (const items of byHash.values()) {
    if (items.length > 1) {
      for (const item of items) {
        skipped.push({
          file: item.file,
          reason: 'Identical image content is assigned to multiple players.',
        })
      }

      continue
    }

    ready.push(items[0])
  }

  const uploaded: string[] = []
  const uploadedCodes: string[] = []

  const failed: Array<{
    file: string
    reason: string
  }> = []

  if (APPLY) {
    console.log('\nUploading images...\n')

    for (const item of ready) {
      const storagePath =
        `${item.code}-${item.hash.slice(0, 12)}${item.ext}`

      console.log(`Uploading ${item.code}...`)

      const uploadResult = await supabase.storage
        .from(BUCKET)
        .upload(storagePath, item.bytes, {
          contentType: item.type,
          upsert: true,
          cacheControl: '3600',
        })

      if (uploadResult.error) {
        failed.push({
          file: item.file,
          reason: `Upload failed: ${uploadResult.error.message}`,
        })

        continue
      }

      const updateResult = await supabase
        .from('players')
        .update({
          image_path: storagePath,
        })
        .eq('player_code', item.code)
        .select('id')

      if (
        updateResult.error ||
        !updateResult.data ||
        updateResult.data.length === 0
      ) {
        failed.push({
          file: item.file,
          reason:
            `Image uploaded, but database update failed: ${
              updateResult.error?.message ?? 'No player row updated.'
            }`,
        })

        continue
      }

      uploaded.push(storagePath)
      uploadedCodes.push(item.code)

      console.log(`  Success: ${storagePath}`)
    }
  }

  const withPhoto = new Set(
    APPLY
      ? uploadedCodes
      : ready.map((item) => item.code),
  )

  const alreadyStored = new Set(
    databasePlayers
      .filter((player) => player.image_path)
      .map((player) => player.player_code?.toUpperCase())
      .filter((code): code is string => Boolean(code)),
  )

  const playersWithoutPhoto = records.filter((record) => {
    const code = record.playerId.toUpperCase()

    return (
      !withPhoto.has(code) &&
      !alreadyStored.has(code)
    )
  })

  const report = {
    when: new Date().toISOString(),
    mode: APPLY ? 'apply' : 'dry-run',
    bucket: BUCKET,
    totalPlayerRecords: records.length,
    imageFilesFound: files.length,
    matchedImages: ready.length,
    uploadedImages: uploaded.length,
    failedUploads: failed,
    unmatchedOrSkipped: skipped,
    playersWithoutPhoto: playersWithoutPhoto.map(
      (record) => record.playerId,
    ),
  }

  mkdirSync('scripts/reports', {
    recursive: true,
  })

  const reportPath =
    `scripts/reports/photos-${Date.now()}.json`

  writeFileSync(
    reportPath,
    JSON.stringify(report, null, 2),
  )

  console.log('\n========== PHOTO UPLOAD REPORT ==========')
  console.log(`Total player records:       ${report.totalPlayerRecords}`)
  console.log(`Image files found:          ${report.imageFilesFound}`)
  console.log(`Matched valid images:       ${report.matchedImages}`)
  console.log(`Uploaded images:            ${APPLY ? report.uploadedImages : 'Not uploaded (dry run)'}`)
  console.log(`Failed uploads:             ${failed.length}`)
  console.log(`Skipped / unmatched files:  ${skipped.length}`)
  console.log(`Players without photo:      ${playersWithoutPhoto.length}`)

  for (const item of skipped.slice(0, 25)) {
    console.log(`  - ${item.file}: ${item.reason}`)
  }

  if (skipped.length > 25) {
    console.log(
      `  ... ${skipped.length - 25} additional skipped files are in the report.`,
    )
  }

  for (const item of failed) {
    console.log(`  FAILED: ${item.file}: ${item.reason}`)
  }

  console.log(`\nFull report: ${reportPath}`)

  if (!APPLY) {
    console.log(
      '\nDRY RUN COMPLETE. Nothing was uploaded or changed in the database.',
    )

    console.log(
      'If the matched image count looks correct, rerun with --apply.',
    )
  }

  if (failed.length > 0) {
    process.exit(1)
  }
}

main().catch((error: unknown) => {
  console.error(
    '\nFatal error:',
    error instanceof Error ? error.message : error,
  )

  process.exit(1)
})
