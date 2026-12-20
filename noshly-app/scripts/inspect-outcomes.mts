/**
 * Local SQL outcome inspection / export.
 *
 * Usage:
 *   npx tsx scripts/inspect-outcomes.mts --version-id 1 --cutoff now
 *   npx tsx scripts/inspect-outcomes.mts --version-id 1 --cutoff 1798000000000
 */
import path from 'node:path'
import { getPlatformProxy } from 'wrangler'
import {
  fetchCohortCounts,
  fetchVisitorOutcomes,
  rate,
  summarizeOutcomes,
} from '../src/server/sql/outcomes.ts'
import { LOCAL_PERSIST, ROOT_DIR, ensureLocalSchema } from './local-db.ts'

function arg(name: string) {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

async function main() {
  const versionId = Number(arg('--version-id') ?? '1')
  const cutoffArg = arg('--cutoff') ?? 'now'
  const analysisCutoffMs =
    cutoffArg === 'now' ? Date.now() : Number(cutoffArg)

  const proxy = await getPlatformProxy({
    configPath: path.join(ROOT_DIR, 'wrangler.jsonc'),
    persist: { path: LOCAL_PERSIST },
  })
  try {
    const db = (proxy.env as { DB: D1Database }).DB
    await ensureLocalSchema(db)
    const outcomes = await fetchVisitorOutcomes(db, versionId, analysisCutoffMs)
    const counts = await fetchCohortCounts(db, versionId, analysisCutoffMs)
    console.log(
      JSON.stringify(
        {
          analysis_cutoff_ms: analysisCutoffMs,
          experiment_version_id: versionId,
          counts,
          inclusion_rate_A: rate(counts.included_A, counts.bucketed_A),
          inclusion_rate_B: rate(counts.included_B, counts.bucketed_B),
          render_ack_rate: rate(
            counts.section_rendered_acks,
            counts.included_A + counts.included_B,
          ),
          summary: summarizeOutcomes(outcomes),
          outcomes,
        },
        null,
        2,
      ),
    )
  } finally {
    await proxy.dispose()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
