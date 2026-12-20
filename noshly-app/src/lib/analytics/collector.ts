/**
 * Browser analytics collector — document-level listener + bounded batching.
 *
 * Loss modes (documented):
 * - Buffer overflow: oldest pending events are dropped (count tracked).
 * - sendBeacon true: browser queued bytes; D1 commit is NOT guaranteed.
 * - Network failure after max retries: events remain pending until next flush
 *   or are dropped on overflow.
 * - SSR / prefetch: collector is client-only; never register during SSR.
 */

import {
  ANALYTICS_EVENT_NAME,
  MAX_EVENTS_PER_BATCH,
  MAX_PENDING_EVENTS,
  type AnalyticsEventDetail,
  type BrowserEventName,
  type AnalyticsProperties,
} from './schema'

export type CollectorOptions = {
  endpoint?: string
  /** When false, enqueue is a no-op (dev preview / SSR). */
  enabled?: boolean
  flushIntervalMs?: number
  maxRetries?: number
  getContextToken?: () => string | null | undefined
}

type Pending = AnalyticsEventDetail & { attempts: number }

const DEFAULT_ENDPOINT = '/api/events'

let singleton: AnalyticsCollector | null = null

export class AnalyticsCollector {
  private pending: Pending[] = []
  private flushing = false
  private timer: ReturnType<typeof setInterval> | null = null
  private bound = false
  private dropped = 0
  private consecutiveFailures = 0
  private retryAtMs = 0
  private readonly endpoint: string
  private enabled: boolean
  private readonly flushIntervalMs: number
  private readonly maxRetries: number
  private readonly getContextToken?: () => string | null | undefined
  private readonly onEvent = (event: Event) => {
    if (!(event instanceof CustomEvent)) return
    const detail = event.detail as AnalyticsEventDetail | undefined
    if (!detail?.event_id || !detail.name) return
    this.enqueue(detail)
  }
  private readonly onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.flushBeacon()
    }
  }

  constructor(options: CollectorOptions = {}) {
    this.endpoint = options.endpoint ?? DEFAULT_ENDPOINT
    this.enabled = options.enabled !== false
    this.flushIntervalMs = options.flushIntervalMs ?? 2_000
    this.maxRetries = options.maxRetries ?? 4
    this.getContextToken = options.getContextToken
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled
  }

  getDroppedCount() {
    return this.dropped
  }

  getPendingCount() {
    return this.pending.length
  }

  /** Idempotent under React Strict Mode double-mount. */
  start() {
    if (typeof document === 'undefined') return
    if (this.bound) return
    document.addEventListener(ANALYTICS_EVENT_NAME, this.onEvent)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.timer = setInterval(() => {
      void this.flush()
    }, this.flushIntervalMs)
    this.bound = true
  }

  stop() {
    if (typeof document === 'undefined') return
    if (!this.bound) return
    document.removeEventListener(ANALYTICS_EVENT_NAME, this.onEvent)
    document.removeEventListener('visibilitychange', this.onVisibility)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.bound = false
  }

  enqueue(detail: AnalyticsEventDetail) {
    if (!this.enabled) return
    if (this.pending.some((p) => p.event_id === detail.event_id)) return
    while (this.pending.length >= MAX_PENDING_EVENTS) {
      this.pending.shift()
      this.dropped += 1
    }
    this.pending.push({
      ...detail,
      client_timestamp: detail.client_timestamp ?? Date.now(),
      attempts: 0,
    })
  }

  async flush(): Promise<{ acked: string[]; failed: boolean }> {
    if (!this.enabled || this.flushing || this.pending.length === 0) {
      return { acked: [], failed: false }
    }
    if (Date.now() < this.retryAtMs) {
      return { acked: [], failed: true }
    }
    this.flushing = true
    const batch = this.pending.slice(0, MAX_EVENTS_PER_BATCH)
    try {
      const context_token = this.getContextToken?.() ?? null
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          events: batch.map(({ attempts: _a, ...rest }) => rest),
          context_token,
        }),
        credentials: 'same-origin',
      })
      if (!res.ok) {
        for (const item of batch) item.attempts += 1
        this.dropExhausted(batch)
        this.scheduleBackoff()
        return { acked: [], failed: true }
      }
      const body = (await res.json()) as { acked_event_ids?: string[] }
      const acked = new Set(body.acked_event_ids ?? [])
      this.pending = this.pending.filter((p) => !acked.has(p.event_id))
      for (const item of batch) {
        if (!acked.has(item.event_id)) {
          item.attempts += 1
        }
      }
      this.dropExhausted(batch)
      this.consecutiveFailures = 0
      this.retryAtMs = 0
      return { acked: [...acked], failed: false }
    } catch {
      for (const item of batch) item.attempts += 1
      this.dropExhausted(batch)
      this.scheduleBackoff()
      return { acked: [], failed: true }
    } finally {
      this.flushing = false
    }
  }

  private scheduleBackoff() {
    this.consecutiveFailures += 1
    const delay = Math.min(
      30_000,
      this.flushIntervalMs * 2 ** (this.consecutiveFailures - 1),
    )
    this.retryAtMs = Date.now() + delay
  }

  /** Best-effort final flush. true ⇒ browser queued; not D1 commit. */
  flushBeacon(): boolean {
    if (!this.enabled || typeof navigator === 'undefined' || !navigator.sendBeacon) {
      return false
    }
    if (this.pending.length === 0) return false
    const batch = this.pending.slice(0, MAX_EVENTS_PER_BATCH)
    const context_token = this.getContextToken?.() ?? null
    const blob = new Blob(
      [
        JSON.stringify({
          events: batch.map(({ attempts: _a, ...rest }) => rest),
          context_token,
        }),
      ],
      { type: 'application/json' },
    )
    const queued = navigator.sendBeacon(this.endpoint, blob)
    // Do not clear pending on beacon — ack only via fetch response path.
    return queued
  }

  private dropExhausted(batch: Pending[]) {
    const exhausted = new Set(
      batch.filter((b) => b.attempts > this.maxRetries).map((b) => b.event_id),
    )
    if (exhausted.size === 0) return
    this.pending = this.pending.filter((p) => !exhausted.has(p.event_id))
    this.dropped += exhausted.size
  }
}

export function getAnalyticsCollector(options?: CollectorOptions): AnalyticsCollector {
  if (!singleton) singleton = new AnalyticsCollector(options)
  return singleton
}

/** Reset singleton — tests only. */
export function resetAnalyticsCollectorForTests() {
  if (singleton) singleton.stop()
  singleton = null
}

export function dispatchAnalyticsEvent(
  target: EventTarget,
  name: BrowserEventName,
  properties?: AnalyticsProperties,
  contextToken?: string | null,
): string {
  const event_id = crypto.randomUUID()
  const detail: AnalyticsEventDetail = {
    event_id,
    name,
    client_timestamp: Date.now(),
    properties,
    context_token: contextToken ?? null,
  }
  target.dispatchEvent(
    new CustomEvent(ANALYTICS_EVENT_NAME, {
      bubbles: true,
      composed: true,
      detail,
    }),
  )
  return event_id
}
