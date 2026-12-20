import { tryGetExperimentEnv } from '../experiment/env'
import { createOrderForVisitor } from './create-core'
import {
  rowToView,
  type CreateOrderRequest,
  type PersistedOrderView,
} from './types'

export type { CreateOrderRequest, OrderLineInput, PersistedOrderView } from './types'
export { rowToView } from './types'

export type CreateOrderResult =
  | {
      ok: true
      order: PersistedOrderView
      replayed: boolean
      setVisitorCookie: string | null
    }
  | { ok: false; status: number; error: string; details?: unknown }

/**
 * HTTP-facing order create — visitor identity is passed in (resolved by the route).
 * Do not import @tanstack/react-start/server from this module (client graph safe).
 */
export async function createAuthoritativeOrderForVisitor(
  visitorId: string,
  request: CreateOrderRequest,
  setVisitorCookie: string | null = null,
): Promise<CreateOrderResult> {
  const env = tryGetExperimentEnv()
  if (!env) return { ok: false, status: 503, error: 'storage_unavailable' }
  const result = await createOrderForVisitor(env, visitorId, request)
  if (!result.ok) return result
  return {
    ok: true,
    order: result.order,
    replayed: result.replayed,
    setVisitorCookie,
  }
}

export async function fetchOrderForVisitor(
  orderId: string,
  visitorId: string | null,
): Promise<PersistedOrderView | null> {
  const env = tryGetExperimentEnv()
  if (!env || !visitorId) return null
  const row = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`)
    .bind(orderId)
    .first<Record<string, unknown>>()
  if (!row) return null
  if (row.visitor_id !== visitorId) return null
  return rowToView(row)
}
