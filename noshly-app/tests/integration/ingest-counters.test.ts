import { createServer, type Server } from 'node:http'
import { rm } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { env as workerEnv } from '../mocks/cloudflare-workers'
import { VISITOR_COOKIE_NAME } from '../../src/lib/experiment/constants'
import { decideExperimentExperience } from '../../src/server/experiment/decide'
import { getExperimentVersion } from '../../src/server/experiment/db'
import { createOrderForVisitor } from '../../src/server/orders/create-core'
import { buildExperimentReport } from '../../src/server/reports/build-report'
import { handleEventsPost } from '../../src/routes/api/events'
import {
  TEST_PERSIST,
  publishV1Local,
  withLocalPlatform,
} from '../helpers/local-platform'

type TestEnv = {
  DB: D1Database
  EXPERIMENT_KV: KVNamespace
  ASSIGNMENT_HMAC_SECRET: string
  VISITOR_SIGNING_SECRET: string
}

async function listen(
  handler: (request: Request) => Promise<Response>,
): Promise<{ server: Server; base: string }> {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks)
    const request = new Request(`http://127.0.0.1${req.url ?? '/'}`, {
      method: req.method,
      headers: req.headers as HeadersInit,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    })
    const response = await handler(request)
    res.statusCode = response.status
    response.headers.forEach((value, key) => res.setHeader(key, value))
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return { server, base: `http://127.0.0.1:${address.port}` }
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()))
  })
}

function bindEnv(env: TestEnv): void {
  workerEnv.DB = env.DB
  workerEnv.EXPERIMENT_KV = env.EXPERIMENT_KV
  workerEnv.ASSIGNMENT_HMAC_SECRET = env.ASSIGNMENT_HMAC_SECRET
  workerEnv.VISITOR_SIGNING_SECRET = env.VISITOR_SIGNING_SECRET
}

async function enrollCookie(env: TestEnv): Promise<{
  cookie: string
  visitorId: string
  contextToken: string
}> {
  const decision = await decideExperimentExperience({
    env,
    committed: true,
    restaurantId: 'resto-harbor-bowl',
    cateringAvailable: true,
    rawVisitorCookie: undefined,
    isSecure: false,
  })
  if (!decision.setVisitorCookie || !decision.contextToken || !decision.visitorId) {
    throw new Error('missing enrolled visitor')
  }
  return {
    cookie: `${VISITOR_COOKIE_NAME}=${decision.setVisitorCookie}`,
    visitorId: decision.visitorId,
    contextToken: decision.contextToken,
  }
}

describe('ingest counter attribution', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  afterEach(() => {
    for (const key of Object.keys(workerEnv)) delete workerEnv[key]
  })

  it('persists attributed and unattributed counters on the report', async () => {
    await withLocalPlatform(async (env) => {
      bindEnv(env)
      await publishV1Local(env)
      const version = await getExperimentVersion(env.DB, 'catering-menu', 1)
      expect(version?.id).toBeGreaterThan(0)

      const visitor = await enrollCookie(env)
      const { server, base } = await listen(handleEventsPost)
      const eventId = '33333333-3333-4333-8333-333333333333'
      const batch = {
        context_token: visitor.contextToken,
        events: [
          {
            event_id: eventId,
            name: 'menu_viewed',
            properties: { restaurant_id: 'resto-harbor-bowl', menu_type: 'regular' },
          },
        ],
      }

      try {
        const unattributedReject = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            events: [
              {
                event_id: '44444444-4444-4444-8444-444444444444',
                name: 'experiment_bucketed',
              },
            ],
          }),
        })
        expect(unattributedReject.status).toBe(400)

        const attributedReject = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: visitor.cookie },
          body: JSON.stringify({
            events: [
              {
                event_id: '55555555-5555-4555-8555-555555555555',
                name: 'experiment_bucketed',
              },
            ],
          }),
        })
        expect(attributedReject.status).toBe(400)

        const first = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: visitor.cookie },
          body: JSON.stringify(batch),
        })
        expect(first.status).toBe(200)

        const retry = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: visitor.cookie },
          body: JSON.stringify(batch),
        })
        expect(retry.status).toBe(200)

        const missingToken = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: visitor.cookie },
          body: JSON.stringify({ events: batch.events }),
        })
        expect(missingToken.status).toBe(401)

        const orderReq = {
          idempotency_key: 'counter-order-1',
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
        }
        const created = await createOrderForVisitor(env, visitor.visitorId, orderReq)
        expect(created.ok).toBe(true)
        const replay = await createOrderForVisitor(env, visitor.visitorId, orderReq)
        expect(replay.ok).toBe(true)
        if (replay.ok) expect(replay.replayed).toBe(true)

        const rows = await env.DB.prepare(
          `SELECT experiment_version_id, counter_name, n
           FROM ingest_counters
           ORDER BY experiment_version_id, counter_name`,
        ).all<{
          experiment_version_id: number
          counter_name: string
          n: number
        }>()
        const byKey = Object.fromEntries(
          (rows.results ?? []).map((row) => [
            `${row.experiment_version_id}:${row.counter_name}`,
            Number(row.n),
          ]),
        )
        expect(byKey[`0:rejected_events`]).toBe(1)
        expect(byKey[`${version!.id}:rejected_events`]).toBe(2)
        expect(byKey[`${version!.id}:duplicate_event_attempts`]).toBe(1)
        expect(byKey[`${version!.id}:duplicate_order_attempts`]).toBe(1)
        expect(byKey[`0:duplicate_event_attempts`]).toBeUndefined()
        expect(byKey[`0:duplicate_order_attempts`]).toBeUndefined()

        const report = await buildExperimentReport({
          env,
          version: 1,
          cutoffMs: Date.now(),
          source: 'd1',
          scenario: null,
          page: 1,
        })
        expect(report.ok).toBe(true)
        if (!report.ok) return
        expect(report.unavailableCounters.rejectedEvents).toBe(2)
        expect(report.unavailableCounters.duplicateEventAttempts).toBe(1)
        expect(report.unavailableCounters.duplicateOrderAttempts).toBe(1)
        expect(report.unavailableCounters.unattributedRejectedEvents).toBe(1)
        expect(report.unavailableCounters.unattributedDuplicateEventAttempts).toBe(0)
        expect(report.unavailableCounters.unattributedDuplicateOrderAttempts).toBe(0)
      } finally {
        await closeServer(server)
      }
    })
  })
})
