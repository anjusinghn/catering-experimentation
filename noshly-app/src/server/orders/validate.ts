import type { MenuType } from '../../data/types'
import type { CreateOrderRequest, OrderLineInput } from './types'

const MAX_LINES = 30
const MAX_QTY = 50
const MAX_KEY_LENGTH = 128
const MAX_CUSTOMER_FIELD = 200

export type OrderParseResult =
  | { ok: true; request: CreateOrderRequest }
  | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max) return null
  return trimmed
}

export function parseCreateOrderRequest(raw: unknown): OrderParseResult {
  if (!isRecord(raw)) return { ok: false, error: 'invalid_body' }

  const idempotencyKey = requiredText(raw.idempotency_key, MAX_KEY_LENGTH)
  if (!idempotencyKey) return { ok: false, error: 'idempotency_key_required' }

  if (!isRecord(raw.customer)) return { ok: false, error: 'customer_required' }
  const name = requiredText(raw.customer.name, MAX_CUSTOMER_FIELD)
  const address = requiredText(raw.customer.address, MAX_CUSTOMER_FIELD)
  const phone = requiredText(raw.customer.phone, MAX_CUSTOMER_FIELD)
  if (!name || !address || !phone) return { ok: false, error: 'customer_invalid' }

  if (!Array.isArray(raw.lines) || raw.lines.length === 0) {
    return { ok: false, error: 'lines_required' }
  }
  if (raw.lines.length > MAX_LINES) return { ok: false, error: 'too_many_lines' }

  const lines: OrderLineInput[] = []
  for (const entry of raw.lines) {
    if (!isRecord(entry)) return { ok: false, error: 'invalid_line' }
    if (typeof entry.restaurantId !== 'string' || !entry.restaurantId) {
      return { ok: false, error: 'invalid_restaurant' }
    }
    if (typeof entry.itemId !== 'string' || !entry.itemId) {
      return { ok: false, error: 'invalid_item' }
    }
    if (entry.menuType !== 'regular' && entry.menuType !== 'catering') {
      return { ok: false, error: 'invalid_menu_type' }
    }
    if (
      typeof entry.quantity !== 'number' ||
      !Number.isInteger(entry.quantity) ||
      entry.quantity < 1 ||
      entry.quantity > MAX_QTY
    ) {
      return { ok: false, error: 'invalid_quantity' }
    }
    lines.push({
      restaurantId: entry.restaurantId,
      itemId: entry.itemId,
      menuType: entry.menuType as MenuType,
      quantity: entry.quantity,
    })
  }

  const menuTypes = new Set(lines.map((line) => line.menuType))
  if (menuTypes.size !== 1) return { ok: false, error: 'mixed_menu_types' }

  return {
    ok: true,
    request: {
      idempotency_key: idempotencyKey,
      customer: { name, address, phone },
      lines,
    },
  }
}
