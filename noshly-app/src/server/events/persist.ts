import type { AnalyticsBatchRequest, AnalyticsEventDetail } from '../../lib/analytics/schema'
import { VISITOR_COOKIE_NAME } from '../../lib/experiment/constants'
import {
  verifyAssignmentContextToken,
  verifyVisitorCookieValue,
} from '../../lib/experiment/visitor-identity'
import {
  enableForeignKeys,
  getAssignment,
  getInclusionByAssignment,
  resolveAssignmentForVisitorWrite,
  type AssignmentRow,
  type InclusionRow,
} from '../experiment/db'
import type { NoshlyEnv } from '../experiment/env'
import { tryGetExperimentEnv } from '../experiment/env'
import { productionEnrollmentVersion } from '../../lib/experiment/cutover'
import { isPreviewAllowed, LAYOUT_COOKIE, parseLayout } from '../../lib/layout'
import { readCookieHeader } from '../http/cookies'
import { resolveIngestCounterVersionId } from '../ingest/attribution'
import { incrementIngestCounter } from '../ingest/counters'

export type PersistEventsResult =
  | {
      ok: true
      acked_event_ids: string[]
      duplicate_event_ids: string[]
      skipped_preview: boolean
    }
  | {
      ok: false
      status: number
      error: string
      details?: unknown
    }

function clientPropertiesJson(properties: Record<string, unknown> | undefined): string {
  const copy = { ...(properties ?? {}) }
  delete copy._server_decision
  delete copy._server_assignment_id
  return JSON.stringify(copy, Object.keys(copy).sort())
}

function storedClientPropertiesJson(propertiesJson: string): string {
  try {
    const parsed = JSON.parse(propertiesJson) as Record<string, unknown>
    return clientPropertiesJson(parsed)
  } catch {
    return propertiesJson
  }
}

function sameEventPayload(
  existing: { name: string; visitor_id: string; properties_json: string },
  event: AnalyticsEventDetail,
  visitorId: string,
): boolean {
  return (
    existing.name === event.name &&
    existing.visitor_id === visitorId &&
    storedClientPropertiesJson(existing.properties_json) ===
      clientPropertiesJson(event.properties as Record<string, unknown> | undefined)
  )
}

async function resolveTrustedContext(
  env: NoshlyEnv,
  batchToken: string | null | undefined,
  events: AnalyticsEventDetail[],
  rawCookie: string | undefined,
): Promise<
  | {
      ok: true
      visitorId: string
      assignment: AssignmentRow | null
      inclusion: InclusionRow | null
    }
  | { ok: false; status: number; error: string }
> {
  const verified = await verifyVisitorCookieValue(
    env.VISITOR_SIGNING_SECRET,
    rawCookie,
  )
  if (!verified) {
    return { ok: false, status: 401, error: 'missing_or_invalid_visitor_cookie' }
  }

  const token =
    batchToken ||
    events.find((e) => e.context_token)?.context_token ||
    null

  const existingAssignment = await resolveAssignmentForVisitorWrite(
    env.DB,
    verified.visitorId,
    Date.now(),
    await productionEnrollmentVersion(),
  )

  if (!token) {
    if (existingAssignment) {
      return { ok: false, status: 401, error: 'missing_context_token' }
    }
    return {
      ok: true,
      visitorId: verified.visitorId,
      assignment: null,
      inclusion: null,
    }
  }

  const payload = await verifyAssignmentContextToken(
    env.VISITOR_SIGNING_SECRET,
    token,
  )
  if (!payload) {
    return { ok: false, status: 401, error: 'invalid_context_token' }
  }
  if (payload.visitor_id !== verified.visitorId) {
    return { ok: false, status: 401, error: 'context_visitor_mismatch' }
  }
  const assignment = await getAssignment(
    env.DB,
    payload.experiment_version_id,
    verified.visitorId,
  )
  if (!assignment || assignment.id !== payload.assignment_id) {
    return { ok: false, status: 401, error: 'context_assignment_mismatch' }
  }
  if (assignment.decision !== payload.decision) {
    return { ok: false, status: 401, error: 'context_decision_mismatch' }
  }
  const required = await productionEnrollmentVersion()
  if (
    required != null &&
    assignment.experiment_id === 'catering-menu' &&
    assignment.experiment_version !== required
  ) {
    const live = await resolveAssignmentForVisitorWrite(
      env.DB,
      verified.visitorId,
      Date.now(),
      required,
    )
    if (!live) {
      return { ok: false, status: 401, error: 'context_assignment_mismatch' }
    }
    const inclusion = await getInclusionByAssignment(env.DB, live.id)
    return {
      ok: true,
      visitorId: verified.visitorId,
      assignment: live,
      inclusion,
    }
  }
  const inclusion = await getInclusionByAssignment(env.DB, assignment.id)
  return {
    ok: true,
    visitorId: verified.visitorId,
    assignment,
    inclusion,
  }
}

export async function persistAnalyticsBatch(
  batch: AnalyticsBatchRequest,
  cookieHeader: string | null = null,
): Promise<PersistEventsResult> {
  if (
    isPreviewAllowed() &&
    parseLayout(readCookieHeader(cookieHeader, LAYOUT_COOKIE))
  ) {
    return {
      ok: true,
      acked_event_ids: batch.events.map((e) => e.event_id),
      duplicate_event_ids: [],
      skipped_preview: true,
    }
  }

  const env = tryGetExperimentEnv()
  if (!env) {
    return { ok: false, status: 503, error: 'storage_unavailable' }
  }

  try {
    await enableForeignKeys(env.DB)
    const ctx = await resolveTrustedContext(
      env,
      batch.context_token,
      batch.events,
      readCookieHeader(cookieHeader, VISITOR_COOKIE_NAME),
    )
    if (!ctx.ok) {
      const versionId = await resolveIngestCounterVersionId(env, cookieHeader)
      await incrementIngestCounter(env.DB, versionId, 'rejected_events')
      return { ok: false, status: ctx.status, error: ctx.error }
    }

    const acked: string[] = []
    const duplicates: string[] = []
    const now = Date.now()
    const versionId = ctx.assignment?.experiment_version_id ?? null

    for (const event of batch.events) {
      const props = {
        ...(event.properties ?? {}),
        _server_decision: ctx.assignment?.decision ?? null,
        _server_assignment_id: ctx.assignment?.id ?? null,
      }
      const propertiesJson = JSON.stringify(props)
      const existing = await env.DB.prepare(
        `SELECT event_id, name, visitor_id, properties_json FROM events WHERE event_id = ?`,
      )
        .bind(event.event_id)
        .first<{
          event_id: string
          name: string
          visitor_id: string
          properties_json: string
        }>()

      if (existing) {
        if (sameEventPayload(existing, event, ctx.visitorId)) {
          acked.push(event.event_id)
          duplicates.push(event.event_id)
          await incrementIngestCounter(
            env.DB,
            versionId,
            'duplicate_event_attempts',
          )
          continue
        }
        await incrementIngestCounter(env.DB, versionId, 'rejected_events')
        return {
          ok: false,
          status: 409,
          error: 'event_payload_conflict',
        }
      }

      try {
        await env.DB.prepare(
          `INSERT INTO events (
            event_id, lifecycle_key, source, name, visitor_id,
            assignment_id, inclusion_id, experiment_version_id, restaurant_id,
            properties_json, client_timestamp, received_at, payload_bytes
          ) VALUES (?, NULL, 'browser', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            event.event_id,
            event.name,
            ctx.visitorId,
            ctx.assignment?.id ?? null,
            ctx.inclusion?.id ?? null,
            ctx.assignment?.experiment_version_id ?? null,
            typeof event.properties?.restaurant_id === 'string'
              ? event.properties.restaurant_id
              : null,
            propertiesJson,
            event.client_timestamp ?? null,
            now,
            new TextEncoder().encode(propertiesJson).length,
          )
          .run()
        acked.push(event.event_id)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (/UNIQUE/i.test(message)) {
          const again = await env.DB.prepare(
            `SELECT event_id, name, visitor_id, properties_json FROM events WHERE event_id = ?`,
          )
            .bind(event.event_id)
            .first<{
              event_id: string
              name: string
              visitor_id: string
              properties_json: string
            }>()
          if (again && sameEventPayload(again, event, ctx.visitorId)) {
            acked.push(event.event_id)
            duplicates.push(event.event_id)
            await incrementIngestCounter(
              env.DB,
              versionId,
              'duplicate_event_attempts',
            )
            continue
          }
          await incrementIngestCounter(env.DB, versionId, 'rejected_events')
          return {
            ok: false,
            status: 409,
            error: 'event_payload_conflict',
          }
        }
        console.error('[events] persist_failed')
        return {
          ok: false,
          status: 503,
          error: 'persist_failed',
        }
      }
    }

    return {
      ok: true,
      acked_event_ids: acked,
      duplicate_event_ids: duplicates,
      skipped_preview: false,
    }
  } catch {
    return { ok: false, status: 503, error: 'storage_unavailable' }
  }
}
