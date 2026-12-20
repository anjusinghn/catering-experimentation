import { redactId } from '../../lib/reports/format'

const FUNNEL_EVENTS = [
  'section_rendered',
  'menu_viewed',
  'add_to_cart',
  'checkout_started',
  'order_confirmation_viewed',
  'catering_selected',
] as const

export interface FunnelRow {
  name: string
  uniqueVisitorsA: number
  uniqueVisitorsB: number
  source: 'browser' | 'server'
}

export interface DrilldownEvent {
  eventId: string
  name: string
  visitor: string
  receivedAt: number
  restaurantId: string | null
}

export async function fetchFunnel(
  db: D1Database,
  experimentVersionId: number,
  analysisCutoffMs: number,
): Promise<FunnelRow[]> {
  const rows: FunnelRow[] = []
  const grouped = await db
    .prepare(
      `SELECT e.name AS name, a.decision AS decision, COUNT(DISTINCT e.visitor_id) AS n
       FROM events e
       JOIN assignments a ON a.id = e.assignment_id
       WHERE e.experiment_version_id = ?
         AND e.source = 'browser'
         AND e.received_at <= ?
         AND a.bucketed_at <= ?
         AND e.name IN (${FUNNEL_EVENTS.map(() => '?').join(', ')})
       GROUP BY e.name, a.decision`,
    )
    .bind(experimentVersionId, analysisCutoffMs, analysisCutoffMs, ...FUNNEL_EVENTS)
    .all<{ name: string; decision: string; n: number }>()
  const groupedMap = new Map<string, { A: number; B: number }>()
  for (const row of grouped.results ?? []) {
    const current = groupedMap.get(row.name) ?? { A: 0, B: 0 }
    if (row.decision === 'A' || row.decision === 'B') {
      current[row.decision] = Number(row.n)
    }
    groupedMap.set(row.name, current)
  }
  const sharedBrowser = [
    'section_rendered',
    'menu_viewed',
    'add_to_cart',
    'checkout_started',
  ] as const
  for (const name of sharedBrowser) {
    const map = groupedMap.get(name) ?? { A: 0, B: 0 }
    rows.push({
      name,
      uniqueVisitorsA: map.A,
      uniqueVisitorsB: map.B,
      source: 'browser',
    })
  }

  const purchasers = await db
    .prepare(
      `SELECT i.variant AS decision, COUNT(DISTINCT o.visitor_id) AS n
       FROM orders o
       JOIN inclusions i ON i.id = o.inclusion_id
       WHERE o.experiment_version_id = ?
         AND o.created_at <= ?
         AND i.included_at <= ?
         AND o.created_at >= i.included_at
         AND o.created_at < i.observation_deadline
       GROUP BY i.variant`,
    )
    .bind(experimentVersionId, analysisCutoffMs, analysisCutoffMs)
    .all<{ decision: string; n: number }>()
  const pmap = Object.fromEntries(
    (purchasers.results ?? []).map((r) => [r.decision, Number(r.n)]),
  )
  rows.push({
    name: 'purchasing_visitor',
    uniqueVisitorsA: pmap.A ?? 0,
    uniqueVisitorsB: pmap.B ?? 0,
    source: 'server',
  })

  const confirmation = groupedMap.get('order_confirmation_viewed') ?? { A: 0, B: 0 }
  rows.push({
    name: 'order_confirmation_viewed',
    uniqueVisitorsA: confirmation.A,
    uniqueVisitorsB: confirmation.B,
    source: 'browser',
  })

  const catering = groupedMap.get('catering_selected') ?? { A: 0, B: 0 }
  rows.push({
    name: 'catering_selected',
    uniqueVisitorsA: catering.A,
    uniqueVisitorsB: catering.B,
    source: 'browser',
  })
  return rows
}

export async function fetchMissingRenderAcks(
  db: D1Database,
  experimentVersionId: number,
  analysisCutoffMs: number,
): Promise<{ A: number; B: number }> {
  const rows = await db
    .prepare(
      `SELECT i.variant AS variant, COUNT(*) AS n
       FROM inclusions i
       LEFT JOIN events e ON e.visitor_id = i.visitor_id
         AND e.experiment_version_id = i.experiment_version_id
         AND e.name = 'section_rendered'
         AND e.source = 'browser'
         AND e.received_at <= ?
       WHERE i.experiment_version_id = ?
         AND i.included_at <= ?
         AND e.id IS NULL
       GROUP BY i.variant`,
    )
    .bind(analysisCutoffMs, experimentVersionId, analysisCutoffMs)
    .all<{ variant: string; n: number }>()
  const map = Object.fromEntries(
    (rows.results ?? []).map((r) => [r.variant, Number(r.n)]),
  )
  return { A: map.A ?? 0, B: map.B ?? 0 }
}

export async function fetchEventDrilldown(
  db: D1Database,
  experimentVersionId: number,
  limit: number,
  offset: number,
  analysisCutoffMs: number,
): Promise<{ total: number; rows: DrilldownEvent[] }> {
  const bounded = Math.min(Math.max(limit, 1), 50)
  const totalRow = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM events
       WHERE experiment_version_id = ? AND source = 'browser' AND received_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number }>()
  const page = await db
    .prepare(
      `SELECT event_id, name, visitor_id, received_at, restaurant_id
       FROM events
       WHERE experiment_version_id = ? AND source = 'browser' AND received_at <= ?
       ORDER BY received_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs, bounded, Math.max(offset, 0))
    .all<{
      event_id: string
      name: string
      visitor_id: string
      received_at: number
      restaurant_id: string | null
    }>()
  return {
    total: Number(totalRow?.n ?? 0),
    rows: (page.results ?? []).map((r) => ({
      eventId: r.event_id,
      name: r.name,
      visitor: redactId(r.visitor_id),
      receivedAt: r.received_at,
      restaurantId: r.restaurant_id,
    })),
  }
}

export async function fetchOrderReconciliation(
  db: D1Database,
  experimentVersionId: number,
  analysisCutoffMs: number,
) {
  const orders = await db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents
       FROM orders
       WHERE experiment_version_id = ? AND created_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number; cents: number }>()
  const adjustments = await db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(a.delta_cents), 0) AS cents
       FROM booking_adjustments a
       JOIN orders o ON o.id = a.order_id
       WHERE o.experiment_version_id = ?
         AND o.created_at <= ?
         AND a.created_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs, analysisCutoffMs)
    .first<{ n: number; cents: number }>()
  const uniqueKeys = await db
    .prepare(
      `SELECT COUNT(DISTINCT idempotency_key) AS n FROM orders
       WHERE experiment_version_id = ? AND created_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number }>()
  const orderAmountCents = Number(orders?.cents ?? 0)
  const adjustmentCents = Number(adjustments?.cents ?? 0)
  return {
    orderCount: Number(orders?.n ?? 0),
    orderAmountCents,
    adjustmentCount: Number(adjustments?.n ?? 0),
    adjustmentCents,
    netAmountCents: orderAmountCents + adjustmentCents,
    uniqueIdempotencyKeys: Number(uniqueKeys?.n ?? 0),
  }
}

export async function fetchMatureOrderCounts(
  db: D1Database,
  experimentVersionId: number,
  analysisCutoffMs: number,
  lagMs: number,
) {
  const rows = await db
    .prepare(
      `WITH mature AS (
         SELECT id, variant, included_at, observation_deadline FROM inclusions
         WHERE experiment_version_id = ?
           AND included_at <= ?
           AND (observation_deadline + ?) <= ?
       )
       SELECT m.variant AS variant, COUNT(o.id) AS n
       FROM mature m
       LEFT JOIN orders o ON o.inclusion_id = m.id
         AND o.created_at >= m.included_at
         AND o.created_at < m.observation_deadline
         AND o.created_at <= ?
       GROUP BY m.variant`,
    )
    .bind(experimentVersionId, analysisCutoffMs, lagMs, analysisCutoffMs, analysisCutoffMs)
    .all<{ variant: string; n: number }>()
  const map = Object.fromEntries(
    (rows.results ?? []).map((r) => [r.variant, Number(r.n)]),
  )
  return { A: map.A ?? 0, B: map.B ?? 0 }
}
