import { rm } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { decideAssignment } from '../../src/lib/experiment/hash'
import { MS_PER_DAY, MATURITY_LAG_DAYS } from '../../src/lib/maturity'
import { ensureAssignment } from '../../src/server/experiment/assign'
import {
  getExperimentVersion,
  parseConfigFromVersionRow,
} from '../../src/server/experiment/db'
import { ensureInclusion } from '../../src/server/experiment/include'
import { applyBookingAdjustment } from '../../src/server/orders/adjust'
import { createOrderForVisitor } from '../../src/server/orders/create-core'
import {
  fetchCohortCounts,
  fetchVisitorOutcomes,
  rate,
  summarizeOutcomes,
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
) {
  for (let i = 0; i < 50_000; i++) {
    const visitorId = `vid_m4_${decision}_${i}`
    const d = await decideAssignment({
      secret: envSecret,
      visitorId,
      config,
    })
    if (d.decision === decision) return visitorId
  }
  throw new Error(`no ${decision}`)
}

describe('orders, adjustments, and SQL outcomes (local D1)', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('creates idempotent server-priced orders and rejects price tampering via recompute', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorId = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
      )
      await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })
      await ensureInclusion({
        db: env.DB,
        assignment: (await ensureAssignment({
          db: env.DB,
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          experimentVersionId: version!.id,
          config,
          configDigest: version!.content_digest,
        })).assignment,
        config,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        enrollmentPaused: false,
      })

      const req = {
        idempotency_key: 'idem-1',
        customer: { name: 'Alex', address: '1 Main', phone: '555' },
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-miso-salmon',
            menuType: 'regular' as const,
            quantity: 2,
            priceCents: 1, // tampered — ignored
          },
        ],
      }
      const first = await createOrderForVisitor(env, visitorId, req)
      expect(first.ok).toBe(true)
      if (!first.ok) return
      expect(first.order.subtotalCents).toBe(1499 * 2)

      const replay = await createOrderForVisitor(env, visitorId, req)
      expect(replay.ok).toBe(true)
      if (!replay.ok) return
      expect(replay.replayed).toBe(true)
      expect(replay.order.id).toBe(first.order.id)

      const conflict = await createOrderForVisitor(env, visitorId, {
        ...req,
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-miso-salmon',
            menuType: 'regular',
            quantity: 3,
          },
        ],
      })
      expect(conflict.ok).toBe(false)
      if (!conflict.ok) expect(conflict.error).toBe('idempotency_payload_conflict')

      const badItem = await createOrderForVisitor(env, visitorId, {
        idempotency_key: 'idem-bad',
        customer: req.customer,
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'not-a-real-item',
            menuType: 'regular',
            quantity: 1,
          },
        ],
      })
      expect(badItem.ok).toBe(false)

      const cateringFromControl = await createOrderForVisitor(env, visitorId, {
        idempotency_key: 'idem-catering-control',
        customer: req.customer,
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-cat-tofu-tray',
            menuType: 'catering',
            quantity: 1,
          },
        ],
      })
      expect(cateringFromControl.ok).toBe(true)

      const unavailableCatering = await createOrderForVisitor(env, visitorId, {
        idempotency_key: 'idem-green-spoon-catering',
        customer: req.customer,
        lines: [
          {
            restaurantId: 'resto-green-spoon',
            itemId: 'gs-reg-harvest-bowl',
            menuType: 'catering',
            quantity: 1,
          },
        ],
      })
      expect(unavailableCatering.ok).toBe(false)
      if (!unavailableCatering.ok) {
        expect(unavailableCatering.error).toBe('catering_unavailable')
      }

      const mixed = await createOrderForVisitor(env, visitorId, {
        idempotency_key: 'idem-mixed',
        customer: req.customer,
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-miso-salmon',
            menuType: 'regular',
            quantity: 1,
          },
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-cat-tofu-tray',
            menuType: 'catering',
            quantity: 1,
          },
        ],
      })
      expect(mixed.ok).toBe(false)
      if (!mixed.ok) expect(mixed.error).toBe('mixed_menu_types')

      const count = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM orders WHERE visitor_id = ?`,
      )
        .bind(visitorId)
        .first<{ n: number }>()
      expect(count?.n).toBe(2)
    })
  })

  it('handles cancellations without going negative; late adjustments stay out of mature Y_i', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorId = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'B',
      )
      const bucket = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })
      const includedAt = Date.now() - 20 * MS_PER_DAY
      // Force inclusion timestamps via direct SQL for maturity control
      const inclusionId = crypto.randomUUID()
      const observationDeadline = includedAt + 14 * MS_PER_DAY
      await env.DB.prepare(
        `INSERT INTO inclusions (
          id, assignment_id, visitor_id, experiment_version_id, variant,
          inclusion_rule, restaurant_id, included_at, observation_deadline, outcome_window_days
        ) VALUES (?, ?, ?, ?, 'B', ?, 'resto-harbor-bowl', ?, ?, 14)`,
      )
        .bind(
          inclusionId,
          bucket.assignment.id,
          visitorId,
          version!.id,
          config.inclusion_rule,
          includedAt,
          observationDeadline,
        )
        .run()

      const order = await createOrderForVisitor(env, visitorId, {
        idempotency_key: 'idem-cancel',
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

      // Backdate order into the observation window
      await env.DB.prepare(
        `UPDATE orders SET created_at = ?, inclusion_id = ? WHERE id = ?`,
      )
        .bind(includedAt + 1000, inclusionId, order.order.id)
        .run()

      const partial = await applyBookingAdjustment(
        {
          order_id: order.order.id,
          visitor_id: visitorId,
          delta_cents: -200,
          reason: 'cancel_partial',
          idempotency_key: 'adj-1',
        },
        env,
      )
      expect(partial.ok).toBe(true)
      if (!partial.ok) return
      expect(partial.remaining_cents).toBe(499 - 200)

      // Backdate adjustment into the maturity window (inclusion was historical).
      await env.DB.prepare(
        `UPDATE booking_adjustments SET created_at = ? WHERE idempotency_key = 'adj-1'`,
      )
        .bind(includedAt + 5_000)
        .run()

      const tooMuch = await applyBookingAdjustment(
        {
          order_id: order.order.id,
          visitor_id: visitorId,
          delta_cents: -10_000,
          reason: 'cancel_partial',
          idempotency_key: 'adj-bad',
        },
        env,
      )
      expect(tooMuch.ok).toBe(false)

      // Mature analysis: maturity_cutoff = deadline + 2d
      const analysisCutoff =
        observationDeadline + MATURITY_LAG_DAYS * MS_PER_DAY + 1
      const outcomes = await fetchVisitorOutcomes(
        env.DB,
        version!.id,
        analysisCutoff,
      )
      const row = outcomes.find((o) => o.visitor_id === visitorId)
      expect(row?.bookings_cents).toBe(299)

      // Late adjustment after maturity cutoff — persisted but not in Y_i
      const lateAt = observationDeadline + MATURITY_LAG_DAYS * MS_PER_DAY + 5_000
      await env.DB.prepare(
        `INSERT INTO booking_adjustments (
          id, order_id, visitor_id, delta_cents, reason, created_at, idempotency_key
        ) VALUES (?, ?, ?, -50, 'correction', ?, 'adj-late')`,
      )
        .bind(crypto.randomUUID(), order.order.id, visitorId, lateAt)
        .run()

      const outcomes2 = await fetchVisitorOutcomes(
        env.DB,
        version!.id,
        analysisCutoff,
      )
      expect(
        outcomes2.find((o) => o.visitor_id === visitorId)?.bookings_cents,
      ).toBe(299)
    })
  })

  it('builds primary outcomes with zero-spend inclusions; excludes OUT and bucket-only', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)

      const visitorA = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
      )
      const visitorOut = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'OUT',
      )
      const visitorBucketOnly = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'B',
      )

      const includedAt = Date.now() - 20 * MS_PER_DAY
      for (const visitorId of [visitorA, visitorOut, visitorBucketOnly]) {
        await ensureAssignment({
          db: env.DB,
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          experimentVersionId: version!.id,
          config,
          configDigest: version!.content_digest,
          nowMs: includedAt - 1000,
        })
      }

      const aAssign = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId: visitorA,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
        nowMs: includedAt - 1000,
      })
      const deadline = includedAt + 14 * MS_PER_DAY
      await env.DB.prepare(
        `INSERT INTO inclusions (
          id, assignment_id, visitor_id, experiment_version_id, variant,
          inclusion_rule, restaurant_id, included_at, observation_deadline, outcome_window_days
        ) VALUES (?, ?, ?, ?, 'A', ?, 'resto-harbor-bowl', ?, ?, 14)`,
      )
        .bind(
          crypto.randomUUID(),
          aAssign.assignment.id,
          visitorA,
          version!.id,
          config.inclusion_rule,
          includedAt,
          deadline,
        )
        .run()

      // OUT places an order — still excluded from primary outcomes
      await createOrderForVisitor(env, visitorOut, {
        idempotency_key: 'out-order',
        customer: { name: 'O', address: '1', phone: '1' },
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-edamame',
            menuType: 'regular',
            quantity: 1,
          },
        ],
      })

      const analysisCutoff = deadline + MATURITY_LAG_DAYS * MS_PER_DAY + 1
      const outcomes = await fetchVisitorOutcomes(
        env.DB,
        version!.id,
        analysisCutoff,
      )
      expect(outcomes).toHaveLength(1)
      expect(outcomes[0]?.visitor_id).toBe(visitorA)
      expect(outcomes[0]?.bookings_cents).toBe(0)

      const summary = summarizeOutcomes(outcomes)
      expect(summary.n_A).toBe(1)
      expect(summary.zero_spend_A).toBe(1)
      expect(summary.mean_usd_A).toBe(0)

      const counts = await fetchCohortCounts(
        env.DB,
        version!.id,
        analysisCutoff,
      )
      expect(counts.bucketed_OUT).toBeGreaterThanOrEqual(1)
      expect(counts.mature_inclusions).toBe(1)
      expect(rate(counts.included_A, counts.bucketed_A)).not.toBeNull()
    })
  })

  it('does not multiply revenue when multiple events exist for a purchaser', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorId = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
      )
      const bucket = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
      })
      const includedAt = Date.now() - 20 * MS_PER_DAY
      const deadline = includedAt + 14 * MS_PER_DAY
      const inclusionId = crypto.randomUUID()
      await env.DB.prepare(
        `INSERT INTO inclusions (
          id, assignment_id, visitor_id, experiment_version_id, variant,
          inclusion_rule, restaurant_id, included_at, observation_deadline, outcome_window_days
        ) VALUES (?, ?, ?, ?, 'A', ?, 'resto-harbor-bowl', ?, ?, 14)`,
      )
        .bind(
          inclusionId,
          bucket.assignment.id,
          visitorId,
          version!.id,
          config.inclusion_rule,
          includedAt,
          deadline,
        )
        .run()

      const order = await createOrderForVisitor(env, visitorId, {
        idempotency_key: 'rev-1',
        customer: { name: 'A', address: '1', phone: '1' },
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-edamame',
            menuType: 'regular',
            quantity: 1,
          },
        ],
      })
      if (!order.ok) throw new Error('order failed')
      await env.DB.prepare(
        `UPDATE orders SET created_at = ?, inclusion_id = ? WHERE id = ?`,
      )
        .bind(includedAt + 10, inclusionId, order.order.id)
        .run()

      for (let i = 0; i < 5; i++) {
        await env.DB.prepare(
          `INSERT INTO events (
            event_id, source, name, visitor_id, assignment_id, inclusion_id,
            experiment_version_id, properties_json, received_at
          ) VALUES (?, 'browser', 'add_to_cart', ?, ?, ?, ?, '{}', ?)`,
        )
          .bind(
            crypto.randomUUID(),
            visitorId,
            bucket.assignment.id,
            inclusionId,
            version!.id,
            includedAt + 20,
          )
          .run()
      }

      const outcomes = await fetchVisitorOutcomes(
        env.DB,
        version!.id,
        deadline + MATURITY_LAG_DAYS * MS_PER_DAY + 1,
      )
      expect(outcomes[0]?.bookings_cents).toBe(499)
      expect(outcomes[0]?.order_count).toBe(1)
    })
  })
})
