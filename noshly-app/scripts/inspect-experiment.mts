/**
 * Local-only experiment inspection helpers.
 *
 * Usage (PowerShell, from noshly-app/):
 *   npx tsx scripts/inspect-experiment.mts summary
 *   npx tsx scripts/inspect-experiment.mts assignment --visitor vid_...
 *   npx tsx scripts/inspect-experiment.mts inclusion --visitor vid_...
 *   npx tsx scripts/inspect-experiment.mts events --visitor vid_...
 *   npx tsx scripts/inspect-experiment.mts counts
 */
import path from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { LOCAL_PERSIST, ROOT_DIR, ensureLocalSchema } from './local-db.ts'

const PERSIST = LOCAL_PERSIST

async function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  const visitorIdx = rest.indexOf('--visitor')
  const visitorId = visitorIdx >= 0 ? rest[visitorIdx + 1] : undefined

  const proxy = await getPlatformProxy({
    configPath: path.join(ROOT_DIR, 'wrangler.jsonc'),
    persist: { path: PERSIST },
  })

  try {
    const db = (proxy.env as { DB: D1Database }).DB
    const kv = (proxy.env as { EXPERIMENT_KV: KVNamespace }).EXPERIMENT_KV
    await ensureLocalSchema(db)

    if (cmd === 'summary' || cmd === 'counts' || !cmd) {
      const versions = await db
        .prepare('SELECT id, experiment_id, version, content_digest, published_at FROM experiment_versions')
        .all()
      const buckets = await db
        .prepare(
          `SELECT experiment_id, experiment_version, experiment_version_id, decision, COUNT(*) AS n
           FROM assignments
           GROUP BY experiment_id, experiment_version, experiment_version_id, decision`,
        )
        .all()
      const inclusions = await db
        .prepare(
          `SELECT experiment_version_id, variant, COUNT(*) AS n
           FROM inclusions
           GROUP BY experiment_version_id, variant`,
        )
        .all()
      const lifecycle = await db
        .prepare(
          `SELECT name, COUNT(*) AS n FROM events WHERE source = 'server' GROUP BY name`,
        )
        .all()
      const pointer = await kv.get('experiments/catering-menu/active', 'text')
      console.log(
        JSON.stringify(
          {
            pointer: pointer ? JSON.parse(pointer) : null,
            versions: versions.results,
            bucketCounts: buckets.results,
            inclusionCounts: inclusions.results,
            lifecycleCounts: lifecycle.results,
          },
          null,
          2,
        ),
      )
      return
    }

    if (!visitorId) {
      console.error('Provide --visitor <id>')
      process.exit(1)
    }

    if (cmd === 'assignment') {
      const row = await db
        .prepare('SELECT * FROM assignments WHERE visitor_id = ?')
        .bind(visitorId)
        .all()
      console.log(JSON.stringify(row.results, null, 2))
      return
    }
    if (cmd === 'inclusion') {
      const row = await db
        .prepare('SELECT * FROM inclusions WHERE visitor_id = ?')
        .bind(visitorId)
        .all()
      console.log(JSON.stringify(row.results, null, 2))
      return
    }
    if (cmd === 'events') {
      const row = await db
        .prepare(
          `SELECT event_id, lifecycle_key, name, received_at, properties_json
           FROM events WHERE visitor_id = ? ORDER BY received_at`,
        )
        .bind(visitorId)
        .all()
      console.log(JSON.stringify(row.results, null, 2))
      return
    }

    console.error('Unknown command. Use summary|assignment|inclusion|events|counts')
    process.exit(1)
  } finally {
    await proxy.dispose()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
