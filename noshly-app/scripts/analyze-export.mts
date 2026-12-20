/**
 * Export a reproducible statistical result from local D1 outcomes.
 * npx tsx scripts/analyze-export.mts --version-id 1 --cutoff now
 */
import path from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { analyzeExperiment } from '../src/lib/statistics/analysis.ts'
import {
  fetchArmDiagnostics,
  fetchCohortCounts,
  fetchVisitorOutcomes,
} from '../src/server/sql/outcomes.ts'
import { LOCAL_PERSIST, ROOT_DIR, ensureLocalSchema } from './local-db.ts'

function arg(name: string) {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

async function main() {
  const versionId = Number(arg('--version-id') ?? '1')
  const cutoffArg = arg('--cutoff') ?? 'now'
  const analysisCutoffMs = cutoffArg === 'now' ? Date.now() : Number(cutoffArg)

  const proxy = await getPlatformProxy({
    configPath: path.join(ROOT_DIR, 'wrangler.jsonc'),
    persist: { path: LOCAL_PERSIST },
  })
  try {
    const db = (proxy.env as { DB: D1Database }).DB
    await ensureLocalSchema(db)
    const outcomes = await fetchVisitorOutcomes(db, versionId, analysisCutoffMs)
    const counts = await fetchCohortCounts(db, versionId, analysisCutoffMs)
    const diag = await fetchArmDiagnostics(db, versionId)
    const result = analyzeExperiment({
      experimentId: 'catering-menu',
      experimentVersion: 1,
      analysisCutoffMs,
      outcomes: outcomes.map((r) => ({
        variant: r.variant,
        bookingsCents: r.bookings_cents,
      })),
      pendingInclusions: counts.pending_inclusions,
      matureInclusions: counts.mature_inclusions,
      bucketed: {
        A: counts.bucketed_A,
        B: counts.bucketed_B,
        OUT: counts.bucketed_OUT,
      },
      included: { A: counts.included_A, B: counts.included_B },
      renderAcks: { A: diag.renderAcksA, B: diag.renderAcksB },
      includeBootstrap: outcomes.length >= 4 && outcomes.length <= 5000,
    })
    console.log(JSON.stringify({ diagnostics: diag, result }, null, 2))
  } finally {
    await proxy.dispose()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
