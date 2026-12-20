/** @vitest-environment happy-dom */
import { describe, expect, it } from 'vitest'
import {
  validateAnalyticsBatch,
  validateAnalyticsEvent,
} from '../../src/lib/analytics/schema'
import {
  AnalyticsCollector,
  dispatchAnalyticsEvent,
  resetAnalyticsCollectorForTests,
} from '../../src/lib/analytics/collector'
import { MATURITY_LAG_DAYS, isInclusionMature } from '../../src/lib/maturity'

describe('analytics schema + collector + maturity', () => {
  it('accepts allowlisted browser events', () => {
    const result = validateAnalyticsEvent({
      event_id: '11111111-1111-4111-8111-111111111111',
      name: 'add_to_cart',
      properties: { restaurant_id: 'resto-harbor-bowl', quantity: 1 },
    })
    expect(result.ok).toBe(true)
  })

  it('rejects reserved server lifecycle names', () => {
    const result = validateAnalyticsEvent({
      event_id: '11111111-1111-4111-8111-111111111111',
      name: 'experiment_bucketed',
    })
    expect(result.ok).toBe(false)
  })

  it('rejects oversized batches', () => {
    const events = Array.from({ length: 21 }, (_, i) => ({
      event_id: `11111111-1111-4111-8111-1111111111${String(i).padStart(2, '0')}`,
      name: 'menu_viewed',
    }))
    // fix last ids to valid uuid - simpler use fixed
    const batch = validateAnalyticsBatch({
      events: Array.from({ length: 21 }, () => ({
        event_id: crypto.randomUUID(),
        name: 'menu_viewed',
      })),
    })
    expect(batch.ok).toBe(false)
    if (!batch.ok) expect(batch.status).toBe(413)
    void events
  })

  it('delays retries after a failed flush', async () => {
    resetAnalyticsCollectorForTests()
    const originalFetch = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => {
      calls += 1
      return new Response('unavailable', { status: 503 })
    }) as typeof fetch
    try {
      const collector = new AnalyticsCollector({
        enabled: true,
        flushIntervalMs: 50,
        maxRetries: 4,
      })
      collector.enqueue({
        event_id: crypto.randomUUID(),
        name: 'menu_viewed',
      })
      const first = await collector.flush()
      expect(first.failed).toBe(true)
      expect(calls).toBe(1)
      const second = await collector.flush()
      expect(second.failed).toBe(true)
      expect(calls).toBe(1)
    } finally {
      globalThis.fetch = originalFetch
      resetAnalyticsCollectorForTests()
    }
  })

  it('bounds pending buffer and drops oldest', () => {
    resetAnalyticsCollectorForTests()
    const c = new AnalyticsCollector({ enabled: true })
    for (let i = 0; i < 105; i++) {
      c.enqueue({
        event_id: crypto.randomUUID(),
        name: 'menu_viewed',
      })
    }
    expect(c.getPendingCount()).toBe(100)
    expect(c.getDroppedCount()).toBe(5)
    resetAnalyticsCollectorForTests()
  })

  it('dispatches bubbling CustomEvent with stable id', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    let seen: string | null = null
    root.addEventListener('analytics:event', (e) => {
      seen = (e as CustomEvent).detail.event_id
    })
    const id = dispatchAnalyticsEvent(root, 'menu_viewed', { restaurant_id: 'x' })
    expect(seen).toBe(id)
    root.remove()
  })

  it('applies maturity lag of 2 days', () => {
    expect(MATURITY_LAG_DAYS).toBe(2)
    const deadline = 1_000_000
    const lag = 2 * 24 * 60 * 60 * 1000
    expect(isInclusionMature(deadline, deadline + lag)).toBe(true)
    expect(isInclusionMature(deadline, deadline + lag - 1)).toBe(false)
  })
})
