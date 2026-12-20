/**
 * Fail if the production build contains local secret files or placeholder IDs.
 * Does not print secret values.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { ROOT_DIR } from './local-db.ts'
import {
  PLACEHOLDER_D1_ID,
  PLACEHOLDER_KV_ID,
  readWranglerConfig,
} from './remote-bindings.ts'

const forbiddenNames = new Set([
  '.dev.vars',
  '.dev.vars.local',
  '.env',
  '.env.local',
  '.env.production',
])

const exampleNeedles = [
  'local-dev-assignment-hmac-secret-not-for-production',
  'local-dev-visitor-signing-secret-not-for-production',
]

function walk(dir: string, hits: string[]) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      walk(full, hits)
      continue
    }
    if (forbiddenNames.has(entry) || entry.startsWith('.env') || entry.startsWith('.dev.vars')) {
      hits.push(path.relative(ROOT_DIR, full))
      continue
    }
    if (stat.size > 2_000_000) continue
    const text = readFileSync(full, 'utf8')
    for (const needle of exampleNeedles) {
      if (text.includes(needle)) hits.push(`${path.relative(ROOT_DIR, full)} contains a local example secret string`)
    }
  }
}

const hits: string[] = []
walk(path.join(ROOT_DIR, 'dist'), hits)

const config = readWranglerConfig()
const d1 = config.d1_databases?.[0]?.database_id
const kv = config.kv_namespaces?.[0]?.id
if (d1 === PLACEHOLDER_D1_ID) hits.push('wrangler.jsonc still has the local placeholder D1 database_id')
if (kv === PLACEHOLDER_KV_ID) hits.push('wrangler.jsonc still has the local placeholder KV id')
if (config.d1_databases?.some((db) => db.remote) || config.kv_namespaces?.some((ns) => ns.remote)) {
  hits.push('Committed wrangler.jsonc must not set remote:true; local development would talk to production')
}

if (!existsSync(path.join(ROOT_DIR, 'dist'))) {
  hits.push('dist/ is missing; run npm run build first')
}

if (hits.length) {
  console.error(JSON.stringify({ ok: false, hits }, null, 2))
  process.exit(1)
}

console.log(JSON.stringify({ ok: true, distScanned: true, placeholdersAbsent: true }, null, 2))
