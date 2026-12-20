/** Shared browser analytics event contract. */

export const ANALYTICS_EVENT_NAME = 'analytics:event'

export const BROWSER_EVENT_NAMES = [
  'section_rendered',
  'menu_viewed',
  'catering_selected',
  'add_to_cart',
  'checkout_started',
  'order_confirmation_viewed',
] as const

export type BrowserEventName = (typeof BROWSER_EVENT_NAMES)[number]

export const RESERVED_SERVER_EVENT_NAMES = [
  'experiment_bucketed',
  'experiment_included',
] as const

export const MAX_EVENTS_PER_BATCH = 20
export const MAX_PENDING_EVENTS = 100
export const MAX_PROPERTY_BYTES = 2_048
export const MAX_BATCH_BYTES = 32_768

export type AnalyticsProperties = Record<
  string,
  string | number | boolean | null | undefined
>

export interface AnalyticsEventDetail {
  event_id: string
  name: BrowserEventName
  /** Client clock — diagnostic only. */
  client_timestamp?: number
  properties?: AnalyticsProperties
  /** Optional signed context; server still re-validates against D1. */
  context_token?: string | null
}

export interface AnalyticsBatchRequest {
  events: AnalyticsEventDetail[]
  /** Optional; HttpOnly cookie is authoritative for visitor_id. */
  context_token?: string | null
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isBrowserEventName(name: string): name is BrowserEventName {
  return (BROWSER_EVENT_NAMES as readonly string[]).includes(name)
}

export function isReservedServerEventName(name: string): boolean {
  return (RESERVED_SERVER_EVENT_NAMES as readonly string[]).includes(name)
}

export function isValidEventId(id: unknown): id is string {
  return typeof id === 'string' && UUID_RE.test(id)
}

const ALLOWED_PROPERTY_KEYS = new Set([
  'restaurant_id',
  'menu_type',
  'item_id',
  'section_id',
  'decision',
  'order_id',
  'quantity',
  'layout',
  'enrollment',
])

export type EventValidationError = { path: string; message: string }

export function validateAnalyticsEvent(
  raw: unknown,
): { ok: true; event: AnalyticsEventDetail } | { ok: false; errors: EventValidationError[] } {
  const errors: EventValidationError[] = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: [{ path: '', message: 'Event must be an object' }] }
  }
  const obj = raw as Record<string, unknown>

  if (!isValidEventId(obj.event_id)) {
    errors.push({ path: 'event_id', message: 'Must be a UUID' })
  }
  if (typeof obj.name !== 'string') {
    errors.push({ path: 'name', message: 'Required string' })
  } else if (isReservedServerEventName(obj.name)) {
    errors.push({ path: 'name', message: 'Reserved server lifecycle name' })
  } else if (!isBrowserEventName(obj.name)) {
    errors.push({ path: 'name', message: `Unknown event name: ${obj.name}` })
  }

  if (
    obj.client_timestamp !== undefined &&
    (typeof obj.client_timestamp !== 'number' ||
      !Number.isFinite(obj.client_timestamp))
  ) {
    errors.push({ path: 'client_timestamp', message: 'Must be a finite number' })
  }

  let properties: AnalyticsProperties = {}
  if (obj.properties !== undefined) {
    if (!obj.properties || typeof obj.properties !== 'object' || Array.isArray(obj.properties)) {
      errors.push({ path: 'properties', message: 'Must be an object' })
    } else {
      const props = obj.properties as Record<string, unknown>
      for (const [key, value] of Object.entries(props)) {
        if (!ALLOWED_PROPERTY_KEYS.has(key)) {
          errors.push({ path: `properties.${key}`, message: 'Property not allowlisted' })
          continue
        }
        if (
          value !== null &&
          value !== undefined &&
          typeof value !== 'string' &&
          typeof value !== 'number' &&
          typeof value !== 'boolean'
        ) {
          errors.push({ path: `properties.${key}`, message: 'Invalid property type' })
        }
      }
      properties = props as AnalyticsProperties
    }
  }

  if (obj.context_token != null && typeof obj.context_token !== 'string') {
    errors.push({ path: 'context_token', message: 'Must be a string when present' })
  }

  const encoded = JSON.stringify(obj)
  if (encoded.length > MAX_PROPERTY_BYTES + 512) {
    errors.push({ path: '', message: 'Event payload too large' })
  }

  if (errors.length) return { ok: false, errors }
  return {
    ok: true,
    event: {
      event_id: obj.event_id as string,
      name: obj.name as BrowserEventName,
      client_timestamp:
        typeof obj.client_timestamp === 'number' ? obj.client_timestamp : undefined,
      properties,
      context_token:
        typeof obj.context_token === 'string' ? obj.context_token : null,
    },
  }
}

export function validateAnalyticsBatch(
  raw: unknown,
):
  | { ok: true; batch: AnalyticsBatchRequest }
  | { ok: false; errors: EventValidationError[]; status: number } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      status: 400,
      errors: [{ path: '', message: 'Body must be a JSON object' }],
    }
  }
  const body = raw as Record<string, unknown>
  if (!Array.isArray(body.events)) {
    return {
      ok: false,
      status: 400,
      errors: [{ path: 'events', message: 'Must be an array' }],
    }
  }
  if (body.events.length === 0) {
    return {
      ok: false,
      status: 400,
      errors: [{ path: 'events', message: 'Batch must not be empty' }],
    }
  }
  if (body.events.length > MAX_EVENTS_PER_BATCH) {
    return {
      ok: false,
      status: 413,
      errors: [
        {
          path: 'events',
          message: `At most ${MAX_EVENTS_PER_BATCH} events per batch`,
        },
      ],
    }
  }

  const encoded = JSON.stringify(body)
  if (encoded.length > MAX_BATCH_BYTES) {
    return {
      ok: false,
      status: 413,
      errors: [{ path: '', message: 'Batch too large' }],
    }
  }

  const events: AnalyticsEventDetail[] = []
  const errors: EventValidationError[] = []
  body.events.forEach((entry, index) => {
    const result = validateAnalyticsEvent(entry)
    if (!result.ok) {
      for (const err of result.errors) {
        errors.push({ path: `events[${index}].${err.path}`, message: err.message })
      }
    } else {
      events.push(result.event)
    }
  })

  if (errors.length) return { ok: false, status: 400, errors }

  return {
    ok: true,
    batch: {
      events,
      context_token:
        typeof body.context_token === 'string' ? body.context_token : null,
    },
  }
}
