import { rm } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { decideAssignment } from '../../src/lib/experiment/hash'
import { MS_PER_DAY, MATURITY_LAG_DAYS } from '../../src/lib/maturity'
import { analyzeExperiment } from '../../src/lib/statistics/analysis'
import { ensureAssignment } from '../../src/server/experiment/assign'
import {
  getExperimentVersion,
  parseConfigFromVersionRow,
} from '../../src/server/experiment/db'
import { createOrderForVisitor } from '../../src/server/orders/create-core'
import { applyBookingAdjustment } from '../../src/server/orders/adjust'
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
    const visitorId = `vid_m5_${salt}_${decision}_${i}`
    const d = await decideAssignment({
      secret: envSecret,
      visitorId,
      config,
    })
    if (d.decision === decision) return visitorId
  }
  throw new Error(`no ${decision}`)
}

describe('M5 SQL outcome reconciliation', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('reconciles a deterministic mature cohort against manual cents', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)

      const visitorA = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
        'a',
      )
      const visitorB = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'B',
        'b',
      )
      const visitorOut = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'OUT',
        'o',
      )

      for (const visitorId of [visitorA, visitorB, visitorOut]) {
        await ensureAssignment({
          db: env.DB,
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          experimentVersionId: version!.id,
          config,
          configDigest: version!.content_digest,
        })
      }

      const includedAt = Date.now() - 20 * MS_PER_DAY
      const deadline = includedAt + 14 * MS_PER_DAY
      for (const [visitorId, variant] of [
        [visitorA, 'A'],
        [visitorB, 'B'],
      ] as const) {
        const assignment = await ensureAssignment({
          db: env.DB,
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          experimentVersionId: version!.id,
          config,
          configDigest: version!.content_digest,
        })
        await env.DB.prepare(
          `INSERT INTO inclusions (
            id, assignment_id, visitor_id, experiment_version_id, variant,
            inclusion_rule, restaurant_id, included_at, observation_deadline, outcome_window_days
          ) VALUES (?, ?, ?, ?, ?, ?, 'resto-harbor-bowl', ?, ?, 14)`,
        )
          .bind(
            crypto.randomUUID(),
            assignment.assignment.id,
            visitorId,
            version!.id,
            variant,
            config.inclusion_rule,
            includedAt,
            deadline,
          )
          .run()
      }

      const orderA = await createOrderForVisitor(env, visitorA, {
        idempotency_key: 'm5-a-order',
        customer: { name: 'A', address: '1', phone: '1' },
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-miso-salmon',
            menuType: 'regular',
            quantity: 1,
          },
        ],
      })
      expect(orderA.ok).toBe(true)
      if (!orderA.ok) return

      // Backdate order into the observation window.
      await env.DB.prepare(`UPDATE orders SET created_at = ? WHERE id = ?`)
        .bind(includedAt + MS_PER_DAY, orderA.order.id)
        .run()

      const adj = await applyBookingAdjustment(
        {
          order_id: orderA.order.id,
          visitor_id: visitorA,
          delta_cents: -200,
          reason: 'cancel_partial',
          idempotency_key: 'm5-a-adj',
        },
        env,
      )
      expect(adj.ok).toBe(true)
      await env.DB.prepare(
        `UPDATE booking_adjustments SET created_at = ? WHERE idempotency_key = ?`,
      )
        .bind(includedAt + 2 * MS_PER_DAY, 'm5-a-adj')
        .run()

      const analysisCutoff = deadline + MATURITY_LAG_DAYS * MS_PER_DAY + 1
      const outcomes = await fetchVisitorOutcomes(
        env.DB,
        version!.id,
        analysisCutoff,
      )
      expect(outcomes).toHaveLength(2)
      const rowA = outcomes.find((r) => r.visitor_id === visitorA)
      const rowB = outcomes.find((r) => r.visitor_id === visitorB)
      expect(rowA?.bookings_cents).toBe(1499 - 200)
      expect(rowB?.bookings_cents).toBe(0)
      expect(outcomes.some((r) => r.visitor_id === visitorOut)).toBe(false)

      const counts = await fetchCohortCounts(env.DB, version!.id, analysisCutoff)
      expect(counts.mature_inclusions).toBe(2)
      const diag = await fetchArmDiagnostics(env.DB, version!.id)
      expect(diag.assignmentRows).toBe(diag.bucketEvents)
      expect(diag.inclusionRows).toBeGreaterThanOrEqual(2)

      const analysis = analyzeExperiment({
        experimentId: 'catering-menu',
        experimentVersion: 1,
        analysisCutoffMs: analysisCutoff,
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
      })
      expect(analysis.nA).toBe(1)
      expect(analysis.nB).toBe(1)
      expect(analysis.analysisStatus).toBe('interim_exploratory')
      expect(analysis.normalApproximation.status).toBe('insufficient_data')
    })
  })
})
