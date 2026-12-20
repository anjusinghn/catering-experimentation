/**
 * Cookie-free order persistence for integration tests and local scripts.
 * Production HTTP path uses createAuthoritativeOrder (cookie + env bindings).
 */
import {
  getMenuItem,
  getMenuItems,
  getRestaurant,
} from '../../data/catalog'
import type { MenuType } from '../../data/types'
import {
  enableForeignKeys,
  getInclusionByAssignment,
  resolveAssignmentForVisitorWrite,
} from '../experiment/db'
import { productionEnrollmentVersion } from '../../lib/experiment/cutover'
import type { NoshlyEnv } from '../experiment/env'
import { incrementIngestCounter } from '../ingest/counters'
import { hashOrderPayload } from './hash'
import { parseCreateOrderRequest } from './validate'
import {
  rowToView,
  type CreateOrderRequest,
  type PersistedOrderView,
} from './types'

function replayExistingOrder(
  existing: Record<string, unknown>,
  visitorId: string,
  payloadHash: string,
):
  | { ok: true; order: PersistedOrderView; replayed: true }
  | { ok: false; status: number; error: string } {
  if (existing.visitor_id !== visitorId) {
    return { ok: false, status: 409, error: 'idempotency_owner_mismatch' }
  }
  if (existing.payload_hash !== payloadHash) {
    return { ok: false, status: 409, error: 'idempotency_payload_conflict' }
  }
  return { ok: true, replayed: true, order: rowToView(existing) }
}

export async function createOrderForVisitor(
  env: NoshlyEnv,
  visitorId: string,
  request: CreateOrderRequest | unknown,
  options?: { nowMs?: number },
): Promise<
  | { ok: true; order: PersistedOrderView; replayed: boolean }
  | { ok: false; status: number; error: string; details?: string }
> {
  const parsed = parseCreateOrderRequest(request)
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error }
  const orderRequest = parsed.request

  await enableForeignKeys(env.DB)

  const existing = await env.DB.prepare(
    `SELECT * FROM orders WHERE idempotency_key = ?`,
  )
    .bind(orderRequest.idempotency_key)
    .first<Record<string, unknown>>()

  const pricedLines = []
  let amount = 0
  let qtyTotal = 0
  let restaurantId = ''
  let menuType: MenuType = 'regular'

  for (const line of orderRequest.lines) {
    const restaurant = getRestaurant(line.restaurantId)
    if (!restaurant) return { ok: false, status: 400, error: 'invalid_restaurant' }
    if (line.menuType === 'catering' && !restaurant.cateringAvailable) {
      return { ok: false, status: 400, error: 'catering_unavailable' }
    }
    const item = getMenuItem(line.restaurantId, line.itemId)
    if (!item) return { ok: false, status: 400, error: 'invalid_item' }
    if (!getMenuItems(line.restaurantId, line.menuType).some((m) => m.id === item.id)) {
      return { ok: false, status: 400, error: 'item_menu_mismatch' }
    }
    if (restaurantId && restaurantId !== restaurant.id) {
      return { ok: false, status: 400, error: 'single_restaurant_required' }
    }
    restaurantId = restaurant.id
    menuType = line.menuType
    amount += item.priceCents * line.quantity
    qtyTotal += line.quantity
    pricedLines.push({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      itemId: item.id,
      menuType: line.menuType,
      name: item.name,
      priceCents: item.priceCents,
      quantity: line.quantity,
      image: item.image,
    })
  }

  const canonical = {
    idempotency_key: orderRequest.idempotency_key,
    visitor_id: visitorId,
    restaurant_id: restaurantId,
    menu_type: menuType,
    lines: pricedLines.map((l) => ({
      itemId: l.itemId,
      menuType: l.menuType,
      quantity: l.quantity,
      priceCents: l.priceCents,
    })),
    customer: {
      name: orderRequest.customer.name,
      address: orderRequest.customer.address,
      phone: orderRequest.customer.phone,
    },
  }
  const payloadHash = await hashOrderPayload(canonical)

  if (existing) {
    const replay = replayExistingOrder(existing, visitorId, payloadHash)
    if (replay.ok) {
      await incrementIngestCounter(
        env.DB,
        typeof existing.experiment_version_id === 'number'
          ? existing.experiment_version_id
          : null,
        'duplicate_order_attempts',
      )
    }
    return replay
  }

  const assignment = await resolveAssignmentForVisitorWrite(
    env.DB,
    visitorId,
    options?.nowMs ?? Date.now(),
    await productionEnrollmentVersion(),
  )
  const inclusion = assignment
    ? await getInclusionByAssignment(env.DB, assignment.id)
    : null

  const orderId = crypto.randomUUID()
  const now = options?.nowMs ?? Date.now()
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO orders (
          id, idempotency_key, visitor_id, experiment_version_id, assignment_id,
          inclusion_id, restaurant_id, menu_type, currency, amount_cents,
          quantity_total, created_at, status, lines_json, payload_hash,
          customer_name, customer_address, customer_phone
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, 'placed', ?, ?, ?, ?, ?)`,
      ).bind(
        orderId,
        orderRequest.idempotency_key,
        visitorId,
        assignment?.experiment_version_id ?? null,
        assignment?.id ?? null,
        inclusion?.id ?? null,
        restaurantId,
        menuType,
        amount,
        qtyTotal,
        now,
        JSON.stringify(pricedLines),
        payloadHash,
        canonical.customer.name,
        canonical.customer.address,
        canonical.customer.phone,
      ),
    ])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/UNIQUE/i.test(message)) {
      const again = await env.DB.prepare(
        `SELECT * FROM orders WHERE idempotency_key = ?`,
      )
        .bind(orderRequest.idempotency_key)
        .first<Record<string, unknown>>()
      if (again) {
        const replay = replayExistingOrder(again, visitorId, payloadHash)
        if (replay.ok) {
          await incrementIngestCounter(
            env.DB,
            typeof again.experiment_version_id === 'number'
              ? again.experiment_version_id
              : null,
            'duplicate_order_attempts',
          )
        }
        return replay
      }
    }
    console.error('[orders] persist_failed')
    return {
      ok: false,
      status: 503,
      error: 'persist_failed',
    }
  }

  const created = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`)
    .bind(orderId)
    .first<Record<string, unknown>>()
  if (!created) return { ok: false, status: 503, error: 'persist_failed' }
  return { ok: true, replayed: false, order: rowToView(created) }
}
