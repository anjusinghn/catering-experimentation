import { deriveOrderStatus } from '../../lib/maturity'
import { enableForeignKeys } from '../experiment/db'
import { tryGetExperimentEnv, type NoshlyEnv } from '../experiment/env'

export type AdjustmentReason =
  | 'cancel_full'
  | 'cancel_partial'
  | 'correction'

export interface CreateAdjustmentRequest {
  order_id: string
  delta_cents: number
  reason: AdjustmentReason
  idempotency_key: string
  /** Local tooling only — must match order visitor. */
  visitor_id: string
}

export type AdjustmentResult =
  | {
      ok: true
      adjustment_id: string
      remaining_cents: number
      status: string
      replayed: boolean
    }
  | { ok: false; status: number; error: string }

/**
 * Append-only booking adjustment. Not exposed as a public unauthenticated API.
 * Used by local scripts and integration tests.
 */
export async function applyBookingAdjustment(
  req: CreateAdjustmentRequest,
  envOverride?: NoshlyEnv | null,
): Promise<AdjustmentResult> {
  if (!req.idempotency_key || !req.order_id || !req.visitor_id) {
    return { ok: false, status: 400, error: 'missing_fields' }
  }
  if (!Number.isInteger(req.delta_cents) || req.delta_cents === 0) {
    return { ok: false, status: 400, error: 'invalid_delta' }
  }
  if (
    req.reason !== 'cancel_full' &&
    req.reason !== 'cancel_partial' &&
    req.reason !== 'correction'
  ) {
    return { ok: false, status: 400, error: 'invalid_reason' }
  }

  const env = envOverride ?? tryGetExperimentEnv()
  if (!env) return { ok: false, status: 503, error: 'storage_unavailable' }

  try {
    await enableForeignKeys(env.DB)

    const existingAdj = await env.DB.prepare(
      `SELECT id, order_id, delta_cents FROM booking_adjustments WHERE idempotency_key = ?`,
    )
      .bind(req.idempotency_key)
      .first<{ id: string; order_id: string; delta_cents: number }>()

    if (existingAdj) {
      if (existingAdj.order_id !== req.order_id || existingAdj.delta_cents !== req.delta_cents) {
        return { ok: false, status: 409, error: 'idempotency_conflict' }
      }
      const sums = await remainingForOrder(env.DB, req.order_id)
      return {
        ok: true,
        adjustment_id: existingAdj.id,
        remaining_cents: sums.remaining,
        status: sums.status,
        replayed: true,
      }
    }

    const order = await env.DB.prepare(
      `SELECT id, visitor_id, amount_cents, status FROM orders WHERE id = ?`,
    )
      .bind(req.order_id)
      .first<{ id: string; visitor_id: string; amount_cents: number; status: string }>()

    if (!order) return { ok: false, status: 404, error: 'order_not_found' }
    if (order.visitor_id !== req.visitor_id) {
      return { ok: false, status: 403, error: 'order_ownership' }
    }

    const current = await remainingForOrder(env.DB, order.id)
    const nextRemaining = current.remaining + req.delta_cents
    if (nextRemaining < 0) {
      return { ok: false, status: 400, error: 'would_go_negative' }
    }

    if (req.reason === 'cancel_full' && req.delta_cents !== -order.amount_cents && nextRemaining !== 0) {
      // Allow cancel_full only when it zeros the original amount path or remaining.
      if (current.remaining + req.delta_cents !== 0) {
        return { ok: false, status: 400, error: 'cancel_full_must_zero' }
      }
    }

    const adjustmentId = crypto.randomUUID()
    const now = Date.now()
    const nextStatus = deriveOrderStatus(order.amount_cents, current.adjustmentSum + req.delta_cents)

    try {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO booking_adjustments (
            id, order_id, visitor_id, delta_cents, reason, created_at, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          adjustmentId,
          order.id,
          order.visitor_id,
          req.delta_cents,
          req.reason,
          now,
          req.idempotency_key,
        ),
        env.DB.prepare(`UPDATE orders SET status = ? WHERE id = ?`).bind(
          nextStatus,
          order.id,
        ),
      ])
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (/UNIQUE/i.test(message)) {
        const again = await env.DB.prepare(
          `SELECT id FROM booking_adjustments WHERE idempotency_key = ?`,
        )
          .bind(req.idempotency_key)
          .first<{ id: string }>()
        if (again) {
          const sums = await remainingForOrder(env.DB, order.id)
          return {
            ok: true,
            adjustment_id: again.id,
            remaining_cents: sums.remaining,
            status: sums.status,
            replayed: true,
          }
        }
      }
      return { ok: false, status: 503, error: 'persist_failed' }
    }

    return {
      ok: true,
      adjustment_id: adjustmentId,
      remaining_cents: nextRemaining,
      status: nextStatus,
      replayed: false,
    }
  } catch {
    return { ok: false, status: 503, error: 'storage_unavailable' }
  }
}

async function remainingForOrder(db: D1Database, orderId: string) {
  const order = await db
    .prepare(`SELECT amount_cents FROM orders WHERE id = ?`)
    .bind(orderId)
    .first<{ amount_cents: number }>()
  const adj = await db
    .prepare(
      `SELECT COALESCE(SUM(delta_cents), 0) AS s FROM booking_adjustments WHERE order_id = ?`,
    )
    .bind(orderId)
    .first<{ s: number }>()
  const amount = order?.amount_cents ?? 0
  const adjustmentSum = Number(adj?.s ?? 0)
  const remaining = amount + adjustmentSum
  return {
    remaining,
    adjustmentSum,
    status: deriveOrderStatus(amount, adjustmentSum),
  }
}
