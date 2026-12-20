/**
 * Local Phase 4 verification via HTTP + local D1 (no cloudflare:workers import).
 * Usage: npx tsx scripts/verify-m4-flow.mts
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { parseAndValidateConfigJson } from '../src/lib/experiment/config.ts'
import { decideAssignment } from '../src/lib/experiment/hash.ts'
import { signVisitorCookieValue } from '../src/lib/experiment/visitor-identity.ts'
import {
  fetchCohortCounts,
  fetchVisitorOutcomes,
  summarizeOutcomes,
} from '../src/server/sql/outcomes.ts'
import { LOCAL_PERSIST, ROOT_DIR, ensureLocalSchema } from './local-db.ts'

const BASE = process.env.NOSHLY_BASE ?? 'http://localhost:3000'

async function findB(
  secret: string,
  config: Parameters<typeof decideAssignment>[0]['config'],
) {
  for (let i = 0; i < 200_000; i++) {
    const visitorId = `vid_m4_flow_${i}`
    const d = await decideAssignment({ secret, visitorId, config })
    if (d.decision === 'B') return visitorId
  }
  throw new Error('no B')
}

async function main() {
  const raw = (
    await readFile(
      path.join(ROOT_DIR, 'experiments', 'catering-menu', 'v1.json'),
      'utf8',
    )
  ).replace(/\r\n/g, '\n')
  const parsed = parseAndValidateConfigJson(raw)
  if (!parsed.ok) throw new Error('bad config')

  const hmac = 'local-dev-assignment-hmac-secret-not-for-production'
  const vSecret = 'local-dev-visitor-signing-secret-not-for-production'
  const visitorId = await findB(hmac, parsed.config)
  const cookie = await signVisitorCookieValue(vSecret, visitorId)
  const cookieHeader = `noshly_visitor_v1=${cookie}`

  const page = await fetch(`${BASE}/restaurant/resto-harbor-bowl`, {
    headers: { Cookie: cookieHeader },
  })
  const html = await page.text()
  const hasToggle =
    html.includes('Menu mode') ||
    /showToggle:!0/.test(html) ||
    /"showToggle":true/.test(html)

  const eventId = crypto.randomUUID()
  const batch = {
    events: [
      {
        event_id: eventId,
        name: 'menu_viewed',
        client_timestamp: Date.now(),
        properties: {
          restaurant_id: 'resto-harbor-bowl',
          menu_type: 'regular',
        },
      },
      {
        event_id: crypto.randomUUID(),
        name: 'add_to_cart',
        client_timestamp: Date.now(),
        properties: {
          restaurant_id: 'resto-harbor-bowl',
          item_id: 'hb-reg-miso-salmon',
          quantity: 1,
        },
      },
    ],
  }

  const postJson = async (url: string, body: unknown) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
      },
      body: JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }

  const e1 = await postJson(`${BASE}/api/events`, batch)
  const e2 = await postJson(`${BASE}/api/events`, batch)

  const idem = `idem_m4_${crypto.randomUUID()}`
  const orderBody = {
    idempotency_key: idem,
    customer: {
      name: 'M4 Verifier',
      address: '1 Lab Lane',
      phone: '555-0100',
    },
    lines: [
      {
        restaurantId: 'resto-harbor-bowl',
        itemId: 'hb-reg-miso-salmon',
        menuType: 'regular',
        quantity: 2,
        priceCents: 1,
      },
    ],
  }
  const o1 = await postJson(`${BASE}/api/orders`, orderBody)
  const o2 = await postJson(`${BASE}/api/orders`, orderBody)

  const orderId = (o1.body as { order?: { id: string } }).order?.id
  const subtotal = (o1.body as { order?: { subtotalCents: number } }).order
    ?.subtotalCents

  const proxy = await getPlatformProxy({
    configPath: path.join(ROOT_DIR, 'wrangler.jsonc'),
    persist: { path: LOCAL_PERSIST },
  })
  try {
    const db = (proxy.env as { DB: D1Database }).DB
    await ensureLocalSchema(db)

    let adjustment: Record<string, unknown> | null = null
    if (orderId && typeof subtotal === 'number') {
      const adjId = crypto.randomUUID()
      const adjKey = `adj_${idem}`
      const delta = -500
      await db
        .prepare(
          `INSERT INTO booking_adjustments
            (id, order_id, visitor_id, delta_cents, reason, created_at, idempotency_key)
           VALUES (?, ?, ?, ?, 'cancel_partial', ?, ?)`,
        )
        .bind(adjId, orderId, visitorId, delta, Date.now(), adjKey)
        .run()
      await db
        .prepare(`UPDATE orders SET status = 'adjusted' WHERE id = ?`)
        .bind(orderId)
        .run()
      adjustment = { id: adjId, delta_cents: delta, order_id: orderId }
    }

    const eventRows = await db
      .prepare(`SELECT COUNT(*) AS n FROM events WHERE event_id = ?`)
      .bind(eventId)
      .first<{ n: number }>()
    const orderRows = await db
      .prepare(`SELECT COUNT(*) AS n FROM orders WHERE idempotency_key = ?`)
      .bind(idem)
      .first<{ n: number }>()
    const orderRow = orderId
      ? await db
          .prepare(
            `SELECT id, amount_cents, status, visitor_id FROM orders WHERE id = ?`,
          )
          .bind(orderId)
          .first()
      : null

    const version = await db
      .prepare(
        `SELECT id FROM experiment_versions WHERE experiment_id = ? AND version = 1`,
      )
      .bind('catering-menu')
      .first<{ id: number }>()

    const far = Date.now() + 20 * 24 * 60 * 60 * 1000
    const outcomes = version
      ? await fetchVisitorOutcomes(db, version.id, far)
      : []
    const counts = version
      ? await fetchCohortCounts(db, version.id, far)
      : null

    console.log(
      JSON.stringify(
        {
          visitorId,
          pageStatus: page.status,
          hasToggle,
          events: {
            first: e1,
            retry: e2,
            uniqueEventRows: eventRows?.n,
          },
          orders: {
            first: o1,
            retry: {
              status: o2.status,
              ok: (o2.body as { ok?: boolean }).ok,
              replayed: (o2.body as { replayed?: boolean }).replayed,
              orderId: (o2.body as { order?: { id: string } }).order?.id,
              subtotalCents: (o2.body as { order?: { subtotalCents: number } })
                .order?.subtotalCents,
            },
            uniqueOrderRows: orderRows?.n,
            persisted: orderRow,
          },
          adjustment,
          outcomes: {
            counts,
            summary: summarizeOutcomes(outcomes),
            sample: outcomes.slice(0, 3),
          },
        },
        null,
        2,
      ),
    )
  } finally {
    await proxy.dispose()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
