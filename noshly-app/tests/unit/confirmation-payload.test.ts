import { describe, expect, it } from 'vitest'
import { toPublicPersistedOrder } from '../../src/server/orders'
import type { PersistedOrderView } from '../../src/server/orders/types'

describe('confirmation browser payload', () => {
  it('omits raw visitor identity', () => {
    const view: PersistedOrderView = {
      id: 'ord_1',
      createdAt: '2026-12-20T00:00:00.000Z',
      customer: { name: 'Alex Rivera', address: '12 Harbor Lane', phone: '555-0100' },
      lines: [],
      subtotalCents: 1299,
      paymentNote: 'Simulated — no charge',
      status: 'placed',
      visitorId: 'vid_secret_identity',
    }
    const payload = toPublicPersistedOrder(view)
    expect(payload).not.toHaveProperty('visitorId')
    expect(JSON.stringify(payload)).not.toContain('vid_secret_identity')
  })
})
