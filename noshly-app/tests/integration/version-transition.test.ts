import { rm } from 'node:fs/promises'
import { beforeEach, describe, expect, it } from 'vitest'
import { decideAssignment } from '../../src/lib/experiment/hash'
import { signVisitorCookieValue } from '../../src/lib/experiment/visitor-identity'
import { decideExperimentExperience } from '../../src/server/experiment/decide'
import {
  getExperimentVersion,
  parseConfigFromVersionRow,
} from '../../src/server/experiment/db'
import { createOrderForVisitor } from '../../src/server/orders/create-core'
import { buildExperimentReport } from '../../src/server/reports/build-report'
import {
  TEST_PERSIST,
  TEST_SECRETS,
  publishV1Local,
  publishV2Local,
  withLocalPlatform,
} from '../helpers/local-platform'

async function findVisitorForDecision(
  secret: string,
  config: ReturnType<typeof parseConfigFromVersionRow>,
  decision: 'A' | 'B',
  prefix: string,
): Promise<string> {
  for (let i = 0; i < 20_000; i++) {
    const id = `${prefix}_${i}`
    const hashed = await decideAssignment({ secret, visitorId: id, config })
    if (hashed.decision === decision) return id
  }
  throw new Error(`No ${decision} visitor found for ${prefix}`)
}

describe('catering-menu v1 to v2 transition', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  it('publishes v2 without rewriting v1 and distinguishes version numbers from D1 IDs', async () => {
    await withLocalPlatform(async (env) => {
      const v1Publish = await publishV1Local(env)
      expect(v1Publish.ok).toBe(true)
      const v1 = await getExperimentVersion(env.DB, 'catering-menu', 1)
      expect(v1).toBeTruthy()

      const demoInsert = await env.DB.prepare(
        `INSERT INTO experiment_versions (
          experiment_id, version, content_digest, config_json, published_at, schema_version
        ) VALUES ('noshly-demo-positive', 1, 'demo-digest', '{}', ?, 1)`,
      )
        .bind(Date.now())
        .run()
      expect(demoInsert.success).toBe(true)

      const v2Publish = await publishV2Local(env, { skipActivate: true })
      expect(v2Publish.ok).toBe(true)
      const v1After = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const v2 = await getExperimentVersion(env.DB, 'catering-menu', 2)
      expect(v1After?.config_json).toBe(v1?.config_json)
      expect(v1After?.content_digest).toBe(v1?.content_digest)
      expect(v2?.version).toBe(2)
      expect(v2?.id).not.toBe(2)
      expect(v2?.id).not.toBe(v1?.id)
      expect(v2Publish.d1VersionId).toBe(v2?.id)
    })
  })

  it('keeps an unfinished v1 window on v1 after v2 activation and does not pool reports', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const v1 = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const v1Config = parseConfigFromVersionRow(v1!)
      const visitorId = await findVisitorForDecision(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        v1Config,
        'B',
        'vid_hold',
      )
      const cookie = await signVisitorCookieValue(
        TEST_SECRETS.VISITOR_SIGNING_SECRET,
        visitorId,
      )
      const enrolled = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      expect(enrolled.enrollment).toBe('enrolled')
      expect(enrolled.experimentVersionId).toBe(v1!.id)
      expect(enrolled.inclusionId).toBeTruthy()

      const order = await createOrderForVisitor(
        { ...env, ...TEST_SECRETS },
        visitorId,
        {
          idempotency_key: 'v1-hold-order',
          customer: {
            name: 'Alex Rivera',
            address: '12 Harbor Lane',
            phone: '555-0100',
          },
          lines: [
            {
              restaurantId: 'resto-harbor-bowl',
              itemId: 'hb-reg-miso-salmon',
              menuType: 'regular',
              quantity: 1,
            },
          ],
        },
      )
      expect(order.ok).toBe(true)

      await publishV2Local(env)
      const v2 = await getExperimentVersion(env.DB, 'catering-menu', 2)
      expect(v2).toBeTruthy()

      const continued = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      expect(continued.enrollment).toBe('enrolled')
      expect(continued.experimentVersionId).toBe(v1!.id)
      expect(continued.diagnostic).toBe(
        'continuing_unfinished_observation_window',
      )
      expect(continued.inclusionId).toBe(enrolled.inclusionId)

      const v2Assignments = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM assignments WHERE experiment_version_id = ? AND visitor_id = ?`,
      )
        .bind(v2!.id, visitorId)
        .first<{ n: number }>()
      expect(v2Assignments?.n).toBe(0)

      const heldOrder = await createOrderForVisitor(
        { ...env, ...TEST_SECRETS },
        visitorId,
        {
          idempotency_key: 'v1-hold-order-2',
          customer: {
            name: 'Alex Rivera',
            address: '12 Harbor Lane',
            phone: '555-0100',
          },
          lines: [
            {
              restaurantId: 'resto-harbor-bowl',
              itemId: 'hb-reg-spicy-tofu',
              menuType: 'regular',
              quantity: 1,
            },
          ],
        },
      )
      expect(heldOrder.ok).toBe(true)
      if (heldOrder.ok) {
        const row = await env.DB.prepare(
          `SELECT experiment_version_id FROM orders WHERE id = ?`,
        )
          .bind(heldOrder.order.id)
          .first<{ experiment_version_id: number }>()
        expect(row?.experiment_version_id).toBe(v1!.id)
      }

      const fresh = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: undefined,
        isSecure: false,
      })
      expect(fresh.enrollment).toBe('enrolled')
      expect(fresh.experimentVersionId).toBe(v2!.id)

      const v1Report = await buildExperimentReport({
        env: { ...env, ...TEST_SECRETS },
        version: 1,
        cutoffMs: Date.now(),
        source: 'd1',
        scenario: null,
        page: 1,
      })
      const v2Report = await buildExperimentReport({
        env: { ...env, ...TEST_SECRETS },
        version: 2,
        cutoffMs: Date.now(),
        source: 'd1',
        scenario: null,
        page: 1,
      })
      expect(v1Report.ok).toBe(true)
      expect(v2Report.ok).toBe(true)
      if (!v1Report.ok || !v2Report.ok) return
      expect(v1Report.experimentVersion).toBe(1)
      expect(v2Report.experimentVersion).toBe(2)
      expect(v1Report.candidates).toBe(1)
      expect(v2Report.candidates).toBe(1)
      expect(v1Report.included?.B).toBe(1)
      expect(v2Report.included?.B).toBe(fresh.decision === 'B' ? 1 : 0)
    })
  })

  it('enrolls a visitor in v2 after the v1 observation window ends', async () => {
    await withLocalPlatform(async (env) => {
      await publishV1Local(env)
      const v1 = await getExperimentVersion(env.DB, 'catering-menu', 1)
      const v1Config = parseConfigFromVersionRow(v1!)
      const visitorId = await findVisitorForDecision(
        TEST_SECRETS.ASSIGNMENT_HMAC_SECRET,
        v1Config,
        'A',
        'vid_done',
      )
      const cookie = await signVisitorCookieValue(
        TEST_SECRETS.VISITOR_SIGNING_SECRET,
        visitorId,
      )
      const enrolled = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      expect(enrolled.inclusionId).toBeTruthy()

      await env.DB.prepare(
        `UPDATE inclusions SET observation_deadline = ? WHERE id = ?`,
      )
        .bind(Date.now() - 1, enrolled.inclusionId)
        .run()

      await publishV2Local(env)
      const v2 = await getExperimentVersion(env.DB, 'catering-menu', 2)
      const next = await decideExperimentExperience({
        env,
        committed: true,
        restaurantId: 'resto-harbor-bowl',
        cateringAvailable: true,
        rawVisitorCookie: cookie,
        isSecure: false,
      })
      expect(next.enrollment).toBe('enrolled')
      expect(next.experimentVersionId).toBe(v2!.id)
      expect(next.diagnostic).toBeNull()

      const v1StillThere = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM inclusions WHERE id = ?`,
      )
        .bind(enrolled.inclusionId)
        .first<{ n: number }>()
      expect(v1StillThere?.n).toBe(1)
    })
  })
})
