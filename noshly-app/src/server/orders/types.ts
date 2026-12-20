import type { MenuType } from '../../data/types'

export interface OrderLineInput {
  restaurantId: string
  itemId: string
  menuType: MenuType
  quantity: number
  /** Ignored — server recomputes. */
  priceCents?: number
  name?: string
}

export interface CreateOrderRequest {
  idempotency_key: string
  customer: { name: string; address: string; phone: string }
  lines: OrderLineInput[]
}

export interface PersistedOrderView {
  id: string
  createdAt: string
  customer: { name: string; address: string; phone: string }
  lines: Array<{
    restaurantId: string
    restaurantName: string
    itemId: string
    menuType: MenuType
    name: string
    priceCents: number
    quantity: number
    image: string
  }>
  subtotalCents: number
  paymentNote: string
  status: string
  visitorId: string
}

export function rowToView(row: Record<string, unknown>): PersistedOrderView {
  const lines = JSON.parse(
    String(row.lines_json || '[]'),
  ) as PersistedOrderView['lines']
  return {
    id: String(row.id),
    createdAt: new Date(Number(row.created_at)).toISOString(),
    customer: {
      name: String(row.customer_name ?? ''),
      address: String(row.customer_address ?? ''),
      phone: String(row.customer_phone ?? ''),
    },
    lines,
    subtotalCents: Number(row.amount_cents),
    paymentNote: 'Simulated — no charge',
    status: String(row.status ?? 'placed'),
    visitorId: String(row.visitor_id),
  }
}
