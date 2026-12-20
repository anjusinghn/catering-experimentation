import { rm } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { decideAssignment } from '../../src/lib/experiment/hash'
import { MATURITY_LAG_DAYS, MS_PER_DAY } from '../../src/lib/maturity'
import { ensureAssignment } from '../../src/server/experiment/assign'
import {
  getExperimentVersion,
  parseConfigFromVersionRow,
} from '../../src/server/experiment/db'
import { createOrderForVisitor } from '../../src/server/orders/create-core'
import {
  fetchArmDiagnostics,
  fetchCohortCounts,
  fetchVisitorOutcomes,
} from '../../src/server/sql/outcomes'
import {
  TEST_PERSIST,
  TEST_SECRETS,
  publishV1Local,
  withLocalPlatform,
} from '../helpers/local-platform'

async function findVisitor(
  envSecret: string,
  config: Parameters<typeof decideAssignment>[0]['config'],
  decision: 'A' | 'B' | 'OUT',
  salt: string,
) {
  for (let i = 0; i < 50_000; i++) {
    const visitorId = `vid_diag_${salt}_${decision}_${i}`
    const d = await decideAssignment({
      secret: envSecret,
      visitorId,
      config,
    })
    if (d.decision === decision) return visitorId
  }
  throw new Error(`no ${decision}`)
}

describe('SQL diagnostic definitions', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('counts render acks only when received at or after inclusion', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorId = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
        'ack',
      )
      const assignment = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })

      const includedAt = Date.now() - MS_PER_DAY
      const inclusionId = crypto.randomUUID()
      await env.DB.prepare(
        `INSERT INTO inclusions (
          id, assignment_id, visitor_id, experiment_version_id, variant,
          inclusion_rule, restaurant_id, included_at, observation_deadline, outcome_window_days
        ) VALUES (?, ?, ?, ?, 'A', ?, 'resto-harbor-bowl', ?, ?, 14)`,
      )
        .bind(
          inclusionId,
          assignment.assignment.id,
          visitorId,
          version!.id,
          config.inclusion_rule,
          includedAt,
          includedAt + 14 * MS_PER_DAY,
        )
        .run()

      await env.DB.prepare(
        `INSERT INTO events (
          event_id, lifecycle_key, source, name, visitor_id,
          assignment_id, inclusion_id, experiment_version_id, restaurant_id,
          properties_json, client_timestamp, received_at, payload_bytes
        ) VALUES (?, NULL, 'browser', 'section_rendered', ?, ?, NULL, ?, 'resto-harbor-bowl', '{}', NULL, ?, 2)`,
      )
        .bind(
          crypto.randomUUID(),
          visitorId,
          assignment.assignment.id,
          version!.id,
          includedAt - 1_000,
        )
        .run()

      const beforePostInclusion = await fetchArmDiagnostics(
        env.DB,
        version!.id,
        Date.now(),
      )
      expect(beforePostInclusion.renderAcksA).toBe(0)
      expect(beforePostInclusion.includedA).toBe(1)

      await env.DB.prepare(
        `INSERT INTO events (
          event_id, lifecycle_key, source, name, visitor_id,
          assignment_id, inclusion_id, experiment_version_id, restaurant_id,
          properties_json, client_timestamp, received_at, payload_bytes
        ) VALUES (?, NULL, 'browser', 'section_rendered', ?, ?, ?, ?, 'resto-harbor-bowl', '{}', NULL, ?, 2)`,
      )
        .bind(
          crypto.randomUUID(),
          visitorId,
          assignment.assignment.id,
          inclusionId,
          version!.id,
          includedAt + 1_000,
        )
        .run()

      const afterPostInclusion = await fetchArmDiagnostics(
        env.DB,
        version!.id,
        Date.now(),
      )
      expect(afterPostInclusion.renderAcksA).toBe(1)
    })
  })

  it('keeps purchaser diagnostics aligned with maturity-cutoff outcomes after a late cancellation', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorId = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'B',
        'late',
      )
      const assignment = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })

      const includedAt = Date.now() - 20 * MS_PER_DAY
      const observationDeadline = includedAt + 14 * MS_PER_DAY
      const inclusionId = crypto.randomUUID()
      await env.DB.prepare(
        `INSERT INTO inclusions (
          id, assignment_id, visitor_id, experiment_version_id, variant,
          inclusion_rule, restaurant_id, included_at, observation_deadline, outcome_window_days
        ) VALUES (?, ?, ?, ?, 'B', ?, 'resto-harbor-bowl', ?, ?, 14)`,
      )
        .bind(
          inclusionId,
          assignment.assignment.id,
          visitorId,
          version!.id,
          config.inclusion_rule,
          includedAt,
          observationDeadline,
        )
        .run()

      const order = await createOrderForVisitor(env, visitorId, {
        idempotency_key: 'diag-late-cancel-order',
        customer: { name: 'Alex', address: '1', phone: '555' },
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-edamame',
            menuType: 'regular',
            quantity: 1,
          },
        ],
      })
      expect(order.ok).toBe(true)
      if (!order.ok) return

      await env.DB.prepare(
        `UPDATE orders SET created_at = ?, inclusion_id = ? WHERE id = ?`,
      )
        .bind(includedAt + 1_000, inclusionId, order.order.id)
        .run()

      const maturityCutoff =
        observationDeadline + MATURITY_LAG_DAYS * MS_PER_DAY
      const lateCancelAt = maturityCutoff + 5_000
      const analysisCutoff = lateCancelAt + 5_000
      await env.DB.prepare(
        `INSERT INTO booking_adjustments (
          id, order_id, visitor_id, delta_cents, reason, created_at, idempotency_key
        ) VALUES (?, ?, ?, ?, 'cancel_full', ?, 'diag-late-cancel')`,
      )
        .bind(
          crypto.randomUUID(),
          order.order.id,
          visitorId,
          -order.order.subtotalCents,
          lateCancelAt,
        )
        .run()

      const outcomes = await fetchVisitorOutcomes(
        env.DB,
        version!.id,
        analysisCutoff,
      )
      const row = outcomes.find((o) => o.visitor_id === visitorId)
      expect(row?.bookings_cents).toBe(order.order.subtotalCents)
      expect(row?.bookings_cents).toBeGreaterThan(0)

      const counts = await fetchCohortCounts(env.DB, version!.id, analysisCutoff)
      expect(counts.mature_inclusions).toBe(1)
      expect(counts.purchasers_among_mature).toBe(1)
    })
  })
})
