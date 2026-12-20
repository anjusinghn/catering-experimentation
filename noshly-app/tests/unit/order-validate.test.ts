import { describe, expect, it } from 'vitest'
import { parseCreateOrderRequest } from '../../src/server/orders/validate'

const valid = {
  idempotency_key: 'order-1',
  customer: { name: 'Alex Rivera', address: '12 Harbor Lane', phone: '555-0100' },
  lines: [
    {
      restaurantId: 'resto-harbor-bowl',
      itemId: 'hb-reg-spicy-tofu',
      menuType: 'regular',
      quantity: 1,
    },
  ],
}

describe('order request validation', () => {
  it('accepts a well-formed single-menu order', () => {
    const parsed = parseCreateOrderRequest(valid)
    expect(parsed.ok).toBe(true)
  })

  it('rejects a missing customer object', () => {
    const parsed = parseCreateOrderRequest({
      idempotency_key: 'order-1',
      lines: valid.lines,
    })
    expect(parsed).toEqual({ ok: false, error: 'customer_required' })
  })

  it('rejects mixed regular and catering lines', () => {
    const parsed = parseCreateOrderRequest({
      ...valid,
      lines: [
        valid.lines[0],
        {
          restaurantId: 'resto-harbor-bowl',
          itemId: 'hb-cat-party-tray',
          menuType: 'catering',
          quantity: 1,
        },
      ],
    })
    expect(parsed).toEqual({ ok: false, error: 'mixed_menu_types' })
  })
})
