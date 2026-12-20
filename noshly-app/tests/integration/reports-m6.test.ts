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
import { createOrderForVisitor } from '../../src/server/orders/create-core'
import { buildExperimentReport, reportToCsv } from '../../src/server/reports/build-report'
import { loadDemoScenario } from '../../src/server/reports/load-demo'
import { fetchVisitorOutcomes } from '../../src/server/sql/outcomes'
import { redactId } from '../../src/lib/reports/format'
import {
  TEST_PERSIST,
  TEST_SECRETS,
  publishV1Local,
  withLocalPlatform,
} from '../helpers/local-platform'

async function findVisitor(
  secret: string,
  config: Parameters<typeof decideAssignment>[0]['config'],
  decision: 'A' | 'B' | 'OUT',
  salt: string,
) {
  for (let i = 0; i < 50_000; i++) {
    const visitorId = `vid_m6_${salt}_${decision}_${i}`
    const d = await decideAssignment({ secret, visitorId, config })
    if (d.decision === decision) return visitorId
  }
  throw new Error(`no ${decision}`)
}

describe('M6 report API pipeline', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('isolates versions, respects cutoff, and redacts exports', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const visitorA = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
        'cut',
      )
      const visitorA2 = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
        'cut2',
      )
      const visitorB = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'B',
        'cut',
      )
      const visitorB2 = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'B',
        'cut2',
      )
      const includedAt = Date.now() - (14 + MATURITY_LAG_DAYS + 1) * MS_PER_DAY
      for (const visitorId of [visitorA, visitorA2, visitorB, visitorB2]) {
        const bucket = await ensureAssignment({
          db: env.DB,
          secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          experimentVersionId: version!.id,
          config,
          configDigest: version!.content_digest,
          nowMs: includedAt - 1000,
        })
        await ensureInclusion({
          db: env.DB,
          assignment: bucket.assignment,
          config,
          restaurantId: 'resto-harbor-bowl',
          cateringAvailable: true,
          enrollmentPaused: false,
          nowMs: includedAt,
        })
      }
      await createOrderForVisitor(env, visitorA, {
        idempotency_key: 'm6-order-a',
        customer: { name: 'Secret Name', address: 'Hidden', phone: '555-0100' },
        lines: [
          {
            restaurantId: 'resto-harbor-bowl',
            itemId: 'hb-reg-spicy-tofu',
            menuType: 'regular',
            quantity: 1,
          },
        ],
      })
      await env.DB.prepare(
        `UPDATE orders SET created_at = ? WHERE visitor_id = ?`,
      )
        .bind(includedAt + 5000, visitorA)
        .run()

      const pendingCutoff = includedAt + 2 * MS_PER_DAY
      const pendingReport = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: pendingCutoff,
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(pendingReport.ok).toBe(true)
      if (!pendingReport.ok) return
      expect(pendingReport.matureInclusions).toBe(0)
      expect(pendingReport.pendingInclusions).toBe(4)
      expect(pendingReport.analysis?.normalApproximation.status).toBe('insufficient_data')

      const matureCutoff = Date.now()
      const mature = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: matureCutoff,
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(mature.ok).toBe(true)
      if (!mature.ok) return
      expect(mature.matureInclusions).toBe(4)
      expect(mature.analysisStatus).toBe('interim_exploratory')
      expect(mature.causalTrustworthy).toBe(false)
      const json = JSON.stringify(mature)
      expect(json).not.toContain('Secret Name')
      expect(json).not.toContain('555-0100')
      expect(json).not.toContain(visitorA)
      expect(json).not.toContain(visitorA2)
      expect(json).not.toContain(TEST_SECRETS.ASSIGNMENT_HMAC_SECRET)

      const missing = await buildExperimentReport({
        env,
        version: 99,
        cutoffMs: matureCutoff,
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(missing.ok).toBe(false)
      if (!missing.ok) expect(missing.error).toBe('version_not_found')

      const outcomes = await fetchVisitorOutcomes(env.DB, version!.id, matureCutoff)
      const csv = reportToCsv(
        mature,
        outcomes.map((r) => ({
          visitor: redactId(r.visitor_id),
          variant: r.variant,
          bookingsCents: r.bookings_cents,
        })),
      )
      expect(csv).toContain('redacted_visitor')
      expect(csv).not.toContain(visitorA)
      expect(csv).not.toContain(visitorA2)
      const meanA =
        outcomes
          .filter((r) => r.variant === 'A')
          .reduce((s, r) => s + r.bookings_cents, 0) /
        outcomes.filter((r) => r.variant === 'A').length /
        100
      expect(mature.armSummaries?.A.meanUsd).toBeCloseTo(meanA, 8)
      expect(mature.analysis?.normalApproximation.meanA).toBeCloseTo(meanA, 8)
    })
  })

  it('keeps isolated demo scenarios out of the live v1 report', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      await loadDemoScenario({
        env: { ...env, ...TEST_SECRETS },
        scenario: 'positive',
        seed: 3,
      })
      const demoVersion = await getExperimentVersion(
        env.DB,
        'noshly-demo-positive',
        1,
      )
      const demoOrders = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM orders WHERE experiment_version_id = ?`,
      )
        .bind(demoVersion!.id)
        .first<{ n: number }>()
      expect(demoOrders?.n).toBeGreaterThan(0)
      const live = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: Date.now(),
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(live.ok).toBe(true)
      if (!live.ok) return
      expect(live.provenance).toBe('d1_observed')
      expect(live.label).toBe('Observed D1 records for this experiment version')
      expect(live.candidates).toBe(0)

      const demo = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: Date.now(),
        source: 'demo',
        scenario: 'positive',
        page: 1,
      })
      expect(demo.ok).toBe(true)
      if (!demo.ok) return
      expect(demo.provenance).toBe('d1_demo_scenario')
      expect(demo.label).toBe('Isolated D1 demo dataset: positive')
      expect((demo.candidates ?? 0) > 0).toBe(true)
      expect(demo.analysisStatus).toBe('interim_exploratory')
    })
  })

  it('flags treatment-dependent inclusion on an isolated demo dataset', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      await loadDemoScenario({
        env: { ...env, ...TEST_SECRETS },
        scenario: 'broken_inclusion',
        nCandidates: 480,
        seed: 11,
      })
      const demo = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: Date.now(),
        source: 'demo',
        scenario: 'broken_inclusion',
        page: 1,
      })
      expect(demo.ok).toBe(true)
      if (!demo.ok) return
      expect(demo.provenance).toBe('d1_demo_scenario')
      expect(demo.label).toBe('Isolated D1 demo dataset: broken_inclusion')
      expect(demo.qualityFlags).toContain('inclusion_srm_mismatch')
      expect(demo.causalTrustworthy).toBe(false)
    })
  })

  it('resumes a partial demo dataset without duplicating rows or leaving orders outside the window', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const demoEnv = { ...env, ...TEST_SECRETS }
      await loadDemoScenario({
        env: demoEnv,
        scenario: 'positive',
        nCandidates: 12,
        seed: 3,
        mode: 'replace',
      })
      const version = await getExperimentVersion(env.DB, 'noshly-demo-positive', 1)
      expect(version).toBeTruthy()
      const before = await env.DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM assignments WHERE experiment_version_id = ?) AS assignments,
           (SELECT COUNT(*) FROM events WHERE experiment_version_id = ?) AS events,
           (SELECT COUNT(*) FROM orders WHERE experiment_version_id = ?) AS orders`,
      )
        .bind(version!.id, version!.id, version!.id)
        .first<{ assignments: number; events: number; orders: number }>()
      expect(before?.assignments).toBe(12)

      await loadDemoScenario({
        env: demoEnv,
        scenario: 'positive',
        nCandidates: 24,
        seed: 3,
        mode: 'resume',
      })
      const after = await env.DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM assignments WHERE experiment_version_id = ?) AS assignments,
           (SELECT COUNT(*) FROM events WHERE experiment_version_id = ?) AS events,
           (SELECT COUNT(*) FROM orders WHERE experiment_version_id = ?) AS orders`,
      )
        .bind(version!.id, version!.id, version!.id)
        .first<{ assignments: number; events: number; orders: number }>()
      expect(after?.assignments).toBe(24)

      await loadDemoScenario({
        env: demoEnv,
        scenario: 'positive',
        nCandidates: 24,
        seed: 3,
        mode: 'resume',
      })
      const again = await env.DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM assignments WHERE experiment_version_id = ?) AS assignments,
           (SELECT COUNT(*) FROM events WHERE experiment_version_id = ?) AS events,
           (SELECT COUNT(*) FROM orders WHERE experiment_version_id = ?) AS orders`,
      )
        .bind(version!.id, version!.id, version!.id)
        .first<{ assignments: number; events: number; orders: number }>()
      expect(again).toEqual(after)

      const windowed = await env.DB.prepare(
        `SELECT COUNT(*) AS n
         FROM orders o
         JOIN inclusions i ON i.id = o.inclusion_id
         WHERE o.experiment_version_id = ?
           AND o.created_at >= i.included_at
           AND o.created_at < i.observation_deadline`,
      )
        .bind(version!.id)
        .first<{ n: number }>()
      const orderCount = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM orders WHERE experiment_version_id = ?`,
      )
        .bind(version!.id)
        .first<{ n: number }>()
      expect(windowed?.n).toBe(orderCount?.n)

      const outcomes = await fetchVisitorOutcomes(env.DB, version!.id, Date.now())
      if ((orderCount?.n ?? 0) > 0) {
        expect(outcomes.some((row) => row.bookings_cents > 0)).toBe(true)
      }
    })
  })

  it('reports an empty published version without inventing inference', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const empty = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: Date.now(),
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(empty.ok).toBe(true)
      if (!empty.ok) return
      expect(empty.candidates).toBe(0)
      expect(empty.analysis?.descriptive.meanUsdA).toBeNull()
      expect(empty.analysis?.normalApproximation.pTwoSided).toBeNull()
    })
  })

  it('excludes buckets and inclusions recorded after the analysis cutoff', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const config = parseConfigFromVersionRow(version!)
      const earlyVisitor = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'A',
        'early',
      )
      const lateVisitor = await findVisitor(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        config,
        'B',
        'late',
      )
      const earlyAt = Date.now() - 5_000
      const lateAt = Date.now() + 60_000
      const early = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId: earlyVisitor,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
        nowMs: earlyAt,
      })
      await ensureInclusion({
        db: env.DB,
        assignment: early.assignment,
        config,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        enrollmentPaused: false,
        nowMs: earlyAt + 10,
      })
      const late = await ensureAssignment({
        db: env.DB,
        secret: TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        visitorId: lateVisitor,
        experimentVersionId: version!.id,
        config,
        configDigest: version!.content_digest,
        nowMs: lateAt,
      })
      await ensureInclusion({
        db: env.DB,
        assignment: late.assignment,
        config,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        enrollmentPaused: false,
        nowMs: lateAt + 10,
      })

      const report = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: earlyAt + 1_000,
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(report.ok).toBe(true)
      if (!report.ok) return
      expect(report.candidates).toBe(1)
      expect(report.bucketed?.A).toBe(1)
      expect(report.bucketed?.B).toBe(0)
      expect(report.included?.A).toBe(1)
      expect(report.included?.B).toBe(0)
      expect(report.diagnostics?.assignmentRows).toBe(1)
      expect(report.diagnostics?.inclusionRows).toBe(1)

      await env.DB.prepare(
        `INSERT INTO events (
          event_id, lifecycle_key, source, name, visitor_id,
          assignment_id, inclusion_id, experiment_version_id, restaurant_id,
          properties_json, client_timestamp, received_at, payload_bytes
        ) VALUES (?, NULL, 'browser', 'menu_viewed', ?, ?, NULL, ?, 'resto-harbor-bowl', '{}', NULL, ?, 2)`,
      )
        .bind(
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          earlyVisitor,
          early.assignment.id,
          version!.id,
          earlyAt + 20,
        )
        .run()
      await env.DB.prepare(
        `INSERT INTO events (
          event_id, lifecycle_key, source, name, visitor_id,
          assignment_id, inclusion_id, experiment_version_id, restaurant_id,
          properties_json, client_timestamp, received_at, payload_bytes
        ) VALUES (?, NULL, 'browser', 'menu_viewed', ?, ?, NULL, ?, 'resto-harbor-bowl', '{}', NULL, ?, 2)`,
      )
        .bind(
          'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          lateVisitor,
          late.assignment.id,
          version!.id,
          lateAt + 20,
        )
        .run()

      const withFunnel = await buildExperimentReport({
        env,
        version: 1,
        cutoffMs: earlyAt + 1_000,
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(withFunnel.ok).toBe(true)
      if (!withFunnel.ok) return
      const menuViewed = withFunnel.funnel?.find((row) => row.name === 'menu_viewed')
      expect(menuViewed?.uniqueVisitorsA).toBe(1)
      expect(menuViewed?.uniqueVisitorsB).toBe(0)
      expect(withFunnel.drilldown?.total).toBe(1)
    })
  })
})
