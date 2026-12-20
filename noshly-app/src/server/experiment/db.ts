import {
  parseAndValidateConfigJson,
  type ExperimentConfig,
} from '../../lib/experiment/config'
import type { Decision } from '../../lib/experiment/constants'

export interface ExperimentVersionRow {
  id: number
  experiment_id: string
  version: number
  content_digest: string
  config_json: string
  published_at: number
  schema_version: number
}

export interface AssignmentRow {
  id: string
  experiment_version_id: number
  experiment_id: string
  experiment_version: number
  visitor_id: string
  decision: Decision
  u_rollout: number
  u_arm: number | null
  traffic_fraction: number
  p_a: number
  p_b: number
  config_digest: string
  algorithm_version: string
  seed: string
  bucketed_at: number
  enrollment_source: string
}

export interface InclusionRow {
  id: string
  assignment_id: string
  visitor_id: string
  experiment_version_id: number
  variant: 'A' | 'B'
  inclusion_rule: string
  restaurant_id: string
  included_at: number
  observation_deadline: number
  outcome_window_days: number
}

export async function enableForeignKeys(db: D1Database): Promise<void> {
  await db.prepare('PRAGMA foreign_keys = ON').run()
}

export async function getExperimentVersion(
  db: D1Database,
  experimentId: string,
  version: number,
): Promise<ExperimentVersionRow | null> {
  return db
    .prepare(
      `SELECT id, experiment_id, version, content_digest, config_json,
              published_at, schema_version
       FROM experiment_versions
       WHERE experiment_id = ? AND version = ?`,
    )
    .bind(experimentId, version)
    .first<ExperimentVersionRow>()
}

export async function getExperimentVersionById(
  db: D1Database,
  id: number,
): Promise<ExperimentVersionRow | null> {
  return db
    .prepare(
      `SELECT id, experiment_id, version, content_digest, config_json,
              published_at, schema_version
       FROM experiment_versions WHERE id = ?`,
    )
    .bind(id)
    .first<ExperimentVersionRow>()
}

export async function insertExperimentVersion(
  db: D1Database,
  input: {
    experimentId: string
    version: number
    contentDigest: string
    configJson: string
    publishedAt: number
    schemaVersion: number
  },
): Promise<{ inserted: boolean; row: ExperimentVersionRow | null }> {
  try {
    await db
      .prepare(
        `INSERT INTO experiment_versions
          (experiment_id, version, content_digest, config_json, published_at, schema_version)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.experimentId,
        input.version,
        input.contentDigest,
        input.configJson,
        input.publishedAt,
        input.schemaVersion,
      )
      .run()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/UNIQUE/i.test(message)) {
      const existing = await getExperimentVersion(
        db,
        input.experimentId,
        input.version,
      )
      return { inserted: false, row: existing }
    }
    throw err
  }
  const row = await getExperimentVersion(db, input.experimentId, input.version)
  return { inserted: true, row }
}

export async function getAssignment(
  db: D1Database,
  experimentVersionId: number,
  visitorId: string,
): Promise<AssignmentRow | null> {
  return db
    .prepare(
      `SELECT id, experiment_version_id, experiment_id, experiment_version,
              visitor_id, decision, u_rollout, u_arm, traffic_fraction,
              p_a, p_b, config_digest, algorithm_version, seed,
              bucketed_at, enrollment_source
       FROM assignments
       WHERE experiment_version_id = ? AND visitor_id = ?`,
    )
    .bind(experimentVersionId, visitorId)
    .first<AssignmentRow>()
}

export async function getInclusionByAssignment(
  db: D1Database,
  assignmentId: string,
): Promise<InclusionRow | null> {
  return db
    .prepare(
      `SELECT id, assignment_id, visitor_id, experiment_version_id, variant,
              inclusion_rule, restaurant_id, included_at, observation_deadline,
              outcome_window_days
       FROM inclusions WHERE assignment_id = ?`,
    )
    .bind(assignmentId)
    .first<InclusionRow>()
}

/**
 * Unfinished live observation window for this visitor.
 * Isolated demo experiment IDs are excluded so synthetic rows never hold a visitor.
 */
export async function getUnfinishedCateringInclusion(
  db: D1Database,
  visitorId: string,
  nowMs: number,
): Promise<InclusionRow | null> {
  return db
    .prepare(
      `SELECT i.id, i.assignment_id, i.visitor_id, i.experiment_version_id, i.variant,
              i.inclusion_rule, i.restaurant_id, i.included_at, i.observation_deadline,
              i.outcome_window_days
       FROM inclusions i
       JOIN assignments a ON a.id = i.assignment_id
       WHERE i.visitor_id = ?
         AND a.experiment_id = 'catering-menu'
         AND i.observation_deadline > ?
       ORDER BY i.included_at ASC
       LIMIT 1`,
    )
    .bind(visitorId, nowMs)
    .first<InclusionRow>()
}

/**
 * Attribute a later write to the assignment that currently owns the visitor.
 * An unfinished catering-menu window wins over a newer version assignment.
 */
export async function resolveAssignmentForVisitorWrite(
  db: D1Database,
  visitorId: string,
  nowMs: number = Date.now(),
  requiredExperimentVersion: number | null = null,
): Promise<AssignmentRow | null> {
  const unfinished = await getUnfinishedCateringInclusion(db, visitorId, nowMs)
  if (unfinished) {
    const held = await getAssignment(db, unfinished.experiment_version_id, visitorId)
    if (
      held &&
      requiredExperimentVersion != null &&
      held.experiment_version !== requiredExperimentVersion
    ) {
      // Redesigned production storefront must not attribute new writes to a
      // v1 observation window. Abort the cutover if any such window remains.
      return null
    }
    return held
  }
  if (requiredExperimentVersion != null) {
    return db
      .prepare(
        `SELECT id, experiment_version_id, experiment_id, experiment_version,
                visitor_id, decision, u_rollout, u_arm, traffic_fraction,
                p_a, p_b, config_digest, algorithm_version, seed,
                bucketed_at, enrollment_source
         FROM assignments
         WHERE visitor_id = ? AND experiment_id = 'catering-menu'
           AND experiment_version = ?
         ORDER BY bucketed_at DESC
         LIMIT 1`,
      )
      .bind(visitorId, requiredExperimentVersion)
      .first<AssignmentRow>()
  }
  return db
    .prepare(
      `SELECT id, experiment_version_id, experiment_id, experiment_version,
              visitor_id, decision, u_rollout, u_arm, traffic_fraction,
              p_a, p_b, config_digest, algorithm_version, seed,
              bucketed_at, enrollment_source
       FROM assignments
       WHERE visitor_id = ? AND experiment_id = 'catering-menu'
       ORDER BY bucketed_at DESC
       LIMIT 1`,
    )
    .bind(visitorId)
    .first<AssignmentRow>()
}

export function lifecycleBucketKey(
  experimentVersionId: number,
  visitorId: string,
): string {
  return `bucket:${experimentVersionId}:${visitorId}`
}

export function lifecycleIncludeKey(assignmentId: string): string {
  return `include:${assignmentId}`
}

export function parseConfigFromVersionRow(
  row: ExperimentVersionRow,
): ExperimentConfig {
  const parsed = parseAndValidateConfigJson(row.config_json)
  if (!parsed.ok) {
    throw new Error('stored_config_invalid')
  }
  return parsed.config
}
