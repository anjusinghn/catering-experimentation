/**
 * Reset the explicitly isolated LOCAL experiment dataset.
 * Deletes Miniflare persistence under .wrangler/state.
 * Never touches remote Cloudflare resources.
 *
 * Usage:
 *   npx tsx scripts/reset-local-experiment.mts --yes
 */
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const PERSIST = path.join(ROOT, '.wrangler', 'state')

async function main() {
  if (!process.argv.includes('--yes')) {
    console.error('Refusing to delete local state without --yes')
    process.exit(1)
  }
  await rm(PERSIST, { recursive: true, force: true })
  console.log(`Deleted local persistence: ${PERSIST}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
