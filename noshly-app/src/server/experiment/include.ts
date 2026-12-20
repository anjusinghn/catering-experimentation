import type { ExperimentConfig } from '../../lib/experiment/config'
import {
  enableForeignKeys,
  getInclusionByAssignment,
  lifecycleIncludeKey,
  type AssignmentRow,
  type InclusionRow,
} from './db'

export interface InclusionResult {
  inclusion: InclusionRow | null
  created: boolean
  conflictReused: boolean
  skippedReason?:
    | 'out'
    | 'ineligible_restaurant'
    | 'already_included'
    | 'enrollment_paused'
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Shared pretreatment eligibility: restaurant has catering available.
 * Same predicate in A and B; never depends on toggle clicks.
 */
export function isRestaurantEligibleForInclusion(
  cateringAvailable: boolean,
): boolean {
  return cateringAvailable === true
}

/**
 * First inclusion for an A/B assignment at an eligible restaurant.
 * Atomic with experiment_included lifecycle event.
 */
export async function ensureInclusion(input: {
  db: D1Database
  assignment: AssignmentRow
  config: ExperimentConfig
  restaurantId: string
  cateringAvailable: boolean
  enrollmentPaused: boolean
  nowMs?: number
}): Promise<InclusionResult> {
  const {
    db,
    assignment,
    config,
    restaurantId,
    cateringAvailable,
    enrollmentPaused,
    nowMs = Date.now(),
  } = input

  await enableForeignKeys(db)

  if (assignment.decision === 'OUT') {
    return { inclusion: null, created: false, conflictReused: false, skippedReason: 'out' }
  }

  const existing = await getInclusionByAssignment(db, assignment.id)
  if (existing) {
    return {
      inclusion: existing,
      created: false,
      conflictReused: false,
      skippedReason: 'already_included',
    }
  }

  if (enrollmentPaused) {
    return {
      inclusion: null,
      created: false,
      conflictReused: false,
      skippedReason: 'enrollment_paused',
    }
  }

  if (!isRestaurantEligibleForInclusion(cateringAvailable)) {
    return {
      inclusion: null,
      created: false,
      conflictReused: false,
      skippedReason: 'ineligible_restaurant',
    }
  }

  const inclusionId = crypto.randomUUID()
  const eventId = crypto.randomUUID()
  const lifecycleKey = lifecycleIncludeKey(assignment.id)
  const windowDays = config.analysis.outcome_window_days
  const observationDeadline = nowMs + windowDays * MS_PER_DAY
  const variant = assignment.decision as 'A' | 'B'

  const properties = JSON.stringify({
    variant,
    inclusion_rule: config.inclusion_rule,
    restaurant_id: restaurantId,
    included_at: nowMs,
    observation_deadline: observationDeadline,
    outcome_window_days: windowDays,
  })

  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO inclusions (
            id, assignment_id, visitor_id, experiment_version_id, variant,
            inclusion_rule, restaurant_id, included_at, observation_deadline,
            outcome_window_days
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          inclusionId,
          assignment.id,
          assignment.visitor_id,
          assignment.experiment_version_id,
          variant,
          config.inclusion_rule,
          restaurantId,
          nowMs,
          observationDeadline,
          windowDays,
        ),
      db
        .prepare(
          `INSERT INTO events (
            event_id, lifecycle_key, source, name, visitor_id,
            assignment_id, inclusion_id, experiment_version_id, restaurant_id,
            properties_json, client_timestamp, received_at, payload_bytes
          ) VALUES (?, ?, 'server', 'experiment_included', ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        )
        .bind(
          eventId,
          lifecycleKey,
          assignment.visitor_id,
          assignment.id,
          inclusionId,
          assignment.experiment_version_id,
          restaurantId,
          properties,
          nowMs,
          new TextEncoder().encode(properties).length,
        ),
    ])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (!/UNIQUE/i.test(message)) throw err
    const winner = await getInclusionByAssignment(db, assignment.id)
    return {
      inclusion: winner,
      created: false,
      conflictReused: true,
      skippedReason: winner ? 'already_included' : undefined,
    }
  }

  const created = await getInclusionByAssignment(db, assignment.id)
  return {
    inclusion: created,
    created: Boolean(created),
    conflictReused: false,
  }
}
