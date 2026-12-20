import { ALGORITHM_VERSION, type Decision } from '../../lib/experiment/constants'
import type { ExperimentConfig } from '../../lib/experiment/config'
import { decideAssignment } from '../../lib/experiment/hash'
import {
  enableForeignKeys,
  getAssignment,
  lifecycleBucketKey,
  type AssignmentRow,
} from './db'

export interface BucketResult {
  assignment: AssignmentRow
  created: boolean
  /** True when a concurrent insert won and we re-read the authoritative row. */
  conflictReused: boolean
}

/**
 * Persist sticky assignment + experiment_bucketed in one D1 batch.
 * On UNIQUE conflict, return the existing authoritative row.
 */
export async function ensureAssignment(input: {
  db: D1Database
  secret: string
  visitorId: string
  experimentVersionId: number
  config: ExperimentConfig
  configDigest: string
  nowMs?: number
  enrollmentSource?: string
}): Promise<BucketResult> {
  const {
    db,
    secret,
    visitorId,
    experimentVersionId,
    config,
    configDigest,
    nowMs = Date.now(),
    enrollmentSource = 'committed_navigation',
  } = input

  await enableForeignKeys(db)

  const existing = await getAssignment(db, experimentVersionId, visitorId)
  if (existing) {
    return { assignment: existing, created: false, conflictReused: false }
  }

  const hashes = await decideAssignment({ secret, visitorId, config })
  const assignmentId = crypto.randomUUID()
  const eventId = crypto.randomUUID()
  const lifecycleKey = lifecycleBucketKey(experimentVersionId, visitorId)
  const decision: Decision = hashes.decision

  const properties = JSON.stringify({
    decision,
    u_rollout: hashes.uRollout,
    u_arm: hashes.uArm,
    traffic_fraction: config.traffic_fraction,
    allocation: config.allocation,
    config_digest: configDigest,
    algorithm_version: ALGORITHM_VERSION,
    seed: config.seed,
    bucketed_at: nowMs,
  })

  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO assignments (
            id, experiment_version_id, experiment_id, experiment_version,
            visitor_id, decision, u_rollout, u_arm, traffic_fraction,
            p_a, p_b, config_digest, algorithm_version, seed,
            bucketed_at, enrollment_source
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          assignmentId,
          experimentVersionId,
          config.experiment_id,
          config.version,
          visitorId,
          decision,
          hashes.uRollout,
          hashes.uArm,
          config.traffic_fraction,
          config.allocation.A,
          config.allocation.B,
          configDigest,
          ALGORITHM_VERSION,
          config.seed,
          nowMs,
          enrollmentSource,
        ),
      db
        .prepare(
          `INSERT INTO events (
            event_id, lifecycle_key, source, name, visitor_id,
            assignment_id, experiment_version_id, restaurant_id,
            properties_json, client_timestamp, received_at, payload_bytes
          ) VALUES (?, ?, 'server', 'experiment_bucketed', ?, ?, ?, NULL, ?, NULL, ?, ?)`,
        )
        .bind(
          eventId,
          lifecycleKey,
          visitorId,
          assignmentId,
          experimentVersionId,
          properties,
          nowMs,
          new TextEncoder().encode(properties).length,
        ),
    ])
  } catch (err) {
    // Concurrent insert: reuse winner. Lifecycle row must match winning assignment.
    const message = err instanceof Error ? err.message : String(err)
    if (!/UNIQUE/i.test(message)) throw err
    const winner = await getAssignment(db, experimentVersionId, visitorId)
    if (!winner) throw err
    return { assignment: winner, created: false, conflictReused: true }
  }

  const created = await getAssignment(db, experimentVersionId, visitorId)
  if (!created) {
    throw new Error('Assignment insert appeared to succeed but row is missing')
  }
  return { assignment: created, created: true, conflictReused: false }
}
