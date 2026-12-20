import { createServer, type Server } from 'node:http'
import { rm } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { env as workerEnv } from '../mocks/cloudflare-workers'
import { VISITOR_COOKIE_NAME } from '../../src/lib/experiment/constants'
import { decideExperimentExperience } from '../../src/server/experiment/decide'
import { handleEventsPost } from '../../src/routes/api/events'
import { handleOrdersPost } from '../../src/routes/api/orders'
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
  if (!decision.setVisitorCookie) throw new Error('missing visitor cookie')
  if (!decision.contextToken) throw new Error('missing context token')
  return {
    cookie: `${VISITOR_COOKIE_NAME}=${decision.setVisitorCookie}`,
    contextToken: decision.contextToken,
  }
}

const orderBody = {
  idempotency_key: 'http-order-1',
  customer: { name: 'Alex Rivera', address: '12 Harbor Lane', phone: '555-0100' },
  lines: [
    {
      restaurantId: 'resto-harbor-bowl',
      itemId: 'hb-reg-spicy-tofu',
      menuType: 'regular',
      quantity: 1,
      priceCents: 1,
    },
  ],
}

describe('HTTP order and event endpoints', () => {
  beforeEach(async () => {
    await rm(TEST_PERSIST, { recursive: true, force: true })
  })

  afterEach(() => {
    for (const key of Object.keys(workerEnv)) delete workerEnv[key]
  })

  it('rejects malformed orders and missing visitor cookies', async () => {
    await withLocalPlatform(async (env) => {
      bindEnv(env)
      await publishV1Local(env)
      const { server, base } = await listen(handleOrdersPost)
      try {
        const malformed = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ lines: [] }),
        })
        expect(malformed.status).toBe(400)
        expect(await malformed.json()).toMatchObject({
          error: 'idempotency_key_required',
        })

        const missingCustomer = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            idempotency_key: 'x',
            lines: orderBody.lines,
          }),
        })
        expect(missingCustomer.status).toBe(400)

        const invalidJson = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{',
        })
        expect(invalidJson.status).toBe(400)
        expect(await invalidJson.json()).toMatchObject({ error: 'invalid_json' })

        const noCookie = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(orderBody),
        })
        expect(noCookie.status).toBe(401)
      } finally {
        await closeServer(server)
      }
    })
  })

  it('prices orders on the server, retries idempotently, and hides another visitor order', async () => {
    await withLocalPlatform(async (env) => {
      bindEnv(env)
      await publishV1Local(env)
      const visitorA = await enrollCookie(env)
      const visitorB = await enrollCookie(env)
      const cookieA = visitorA.cookie
      const cookieB = visitorB.cookie
      const { server, base } = await listen(handleOrdersPost)
      try {
        const first = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: cookieA,
          },
          body: JSON.stringify(orderBody),
        })
        expect(first.status).toBe(200)
        const firstJson = (await first.json()) as {
          replayed: boolean
          order: { subtotalCents: number; customer: { name: string }; visitorId?: string }
        }
        expect(firstJson.replayed).toBe(false)
        expect(firstJson.order.subtotalCents).toBe(1299)
        expect(firstJson.order.visitorId).toBeUndefined()

        const retry = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: cookieA,
          },
          body: JSON.stringify(orderBody),
        })
        const retryJson = (await retry.json()) as { replayed: boolean }
        expect(retry.status).toBe(200)
        expect(retryJson.replayed).toBe(true)

        const conflict = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: cookieB,
          },
          body: JSON.stringify(orderBody),
        })
        expect(conflict.status).toBe(409)
        const conflictText = await conflict.text()
        expect(conflictText).toContain('idempotency_owner_mismatch')
        expect(conflictText).not.toContain('Alex Rivera')
        expect(conflictText).not.toContain('555-0100')

        const payloadConflict = await fetch(`${base}/api/orders`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: cookieA,
          },
          body: JSON.stringify({
            ...orderBody,
            lines: [{ ...orderBody.lines[0], quantity: 2 }],
          }),
        })
        expect(payloadConflict.status).toBe(409)
        const payloadText = await payloadConflict.text()
        expect(payloadText).toContain('idempotency_payload_conflict')
        expect(payloadText).not.toContain('Alex Rivera')

        const count = await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM orders`,
        ).first<{ n: number }>()
        expect(Number(count?.n)).toBe(1)
      } finally {
        await closeServer(server)
      }
    })
  })

  it('validates events, requires a visitor cookie, and dedupes retries', async () => {
    await withLocalPlatform(async (env) => {
      bindEnv(env)
      await publishV1Local(env)
      const visitor = await enrollCookie(env)
      const cookie = visitor.cookie
      const { server, base } = await listen(handleEventsPost)
      const eventId = '11111111-1111-4111-8111-111111111111'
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
        const reserved = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            events: [
              {
                event_id: '22222222-2222-4222-8222-222222222222',
                name: 'experiment_bucketed',
              },
            ],
          }),
        })
        expect(reserved.status).toBe(400)

        const noCookie = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(batch),
        })
        expect(noCookie.status).toBe(401)

        const first = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify(batch),
        })
        expect(first.status).toBe(200)
        const firstJson = (await first.json()) as {
          acked_event_ids: string[]
          duplicate_event_ids: string[]
        }
        expect(firstJson.acked_event_ids).toEqual([eventId])
        expect(firstJson.duplicate_event_ids).toEqual([])

        const retry = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify(batch),
        })
        const retryJson = (await retry.json()) as {
          duplicate_event_ids: string[]
        }
        expect(retry.status).toBe(200)
        expect(retryJson.duplicate_event_ids).toEqual([eventId])

        const missingToken = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            events: batch.events,
          }),
        })
        expect(missingToken.status).toBe(401)
        expect(await missingToken.json()).toMatchObject({
          error: 'missing_context_token',
        })

        const payloadConflict = await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            context_token: visitor.contextToken,
            events: [
              {
                event_id: eventId,
                name: 'menu_viewed',
                properties: {
                  restaurant_id: 'resto-harbor-bowl',
                  menu_type: 'catering',
                },
              },
            ],
          }),
        })
        expect(payloadConflict.status).toBe(409)
        expect(await payloadConflict.json()).toMatchObject({
          error: 'event_payload_conflict',
        })

        const rows = await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM events WHERE event_id = ?`,
        )
          .bind(eventId)
          .first<{ n: number }>()
        expect(Number(rows?.n)).toBe(1)
      } finally {
        await closeServer(server)
      }
    })
  })
})
