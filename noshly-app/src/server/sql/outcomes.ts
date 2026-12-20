import {
  MATURITY_LAG_DAYS,
  MATURITY_POLICY_VERSION,
  MS_PER_DAY,
} from '../../lib/maturity'

/**
 * Primary outcome construction for mature inclusions.
 *
 * Denominator = mature included visitors (A/B only), including $0 non-buyers.
 * Money = orders in [included_at, observation_deadline) + adjustments with
 * created_at <= maturity_cutoff, aggregated per order before summing — never
 * join events to orders for revenue.
 */

export interface VisitorOutcomeRow {
  inclusion_id: string
  assignment_id: string
  visitor_id: string
  variant: 'A' | 'B'
  included_at: number
  observation_deadline: number
  maturity_cutoff: number
  bookings_cents: number
  order_count: number
}

export interface CohortCounts {
  bucketed_A: number
  bucketed_B: number
  bucketed_OUT: number
  included_A: number
  included_B: number
  pending_inclusions: number
  mature_inclusions: number
  section_rendered_acks: number
  purchasers_among_mature: number
}

/** Rate helper — undefined when denominator is 0. */
export function rate(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null
  return numerator / denominator
}

export async function fetchVisitorOutcomes(
  db: D1Database,
  experimentVersionId: number,
  analysisCutoffMs: number,
): Promise<VisitorOutcomeRow[]> {
  // Pre-aggregate order+adjustment money per inclusion without event joins.
  const sql = `
WITH mature AS (
  SELECT
    i.id AS inclusion_id,
    i.assignment_id,
    i.visitor_id,
    i.variant,
    i.included_at,
    i.observation_deadline,
    (i.observation_deadline + ?1) AS maturity_cutoff
  FROM inclusions i
  WHERE i.experiment_version_id = ?2
    AND (i.observation_deadline + ?1) <= ?3
),
order_money AS (
  SELECT
    o.inclusion_id AS inclusion_id,
    o.id AS order_id,
    o.amount_cents
      + COALESCE((
        SELECT SUM(a.delta_cents)
        FROM booking_adjustments a
        WHERE a.order_id = o.id
          AND a.created_at <= m.maturity_cutoff
      ), 0) AS net_cents
  FROM orders o
  JOIN mature m ON m.inclusion_id = o.inclusion_id
  WHERE o.created_at >= m.included_at
    AND o.created_at < m.observation_deadline
),
per_inclusion AS (
  SELECT
    inclusion_id,
    COALESCE(SUM(net_cents), 0) AS bookings_cents,
    COUNT(*) AS order_count
  FROM order_money
  GROUP BY inclusion_id
)
SELECT
  m.inclusion_id,
  m.assignment_id,
  m.visitor_id,
  m.variant,
  m.included_at,
  m.observation_deadline,
  m.maturity_cutoff,
  COALESCE(p.bookings_cents, 0) AS bookings_cents,
  COALESCE(p.order_count, 0) AS order_count
FROM mature m
LEFT JOIN per_inclusion p ON p.inclusion_id = m.inclusion_id
ORDER BY m.variant, m.included_at
`
  const lagMs = MATURITY_LAG_DAYS * MS_PER_DAY
  const result = await db
    .prepare(sql)
    .bind(lagMs, experimentVersionId, analysisCutoffMs)
    .all<VisitorOutcomeRow>()
  return result.results ?? []
}

export async function fetchCohortCounts(
  db: D1Database,
  experimentVersionId: number,
  analysisCutoffMs: number,
): Promise<CohortCounts> {
  const lagMs = MATURITY_LAG_DAYS * MS_PER_DAY

  const buckets = await db
    .prepare(
      `SELECT decision, COUNT(*) AS n FROM assignments
       WHERE experiment_version_id = ? AND bucketed_at <= ? GROUP BY decision`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .all<{ decision: string; n: number }>()

  const map = Object.fromEntries(
    (buckets.results ?? []).map((r) => [r.decision, Number(r.n)]),
  )

  const inclusions = await db
    .prepare(
      `SELECT variant, COUNT(*) AS n FROM inclusions
       WHERE experiment_version_id = ? AND included_at <= ? GROUP BY variant`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .all<{ variant: string; n: number }>()
  const imap = Object.fromEntries(
    (inclusions.results ?? []).map((r) => [r.variant, Number(r.n)]),
  )

  const maturity = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN (observation_deadline + ?) <= ? THEN 1 ELSE 0 END) AS mature,
         SUM(CASE WHEN (observation_deadline + ?) > ? THEN 1 ELSE 0 END) AS pending
       FROM inclusions
       WHERE experiment_version_id = ? AND included_at <= ?`,
    )
    .bind(
      lagMs,
      analysisCutoffMs,
      lagMs,
      analysisCutoffMs,
      experimentVersionId,
      analysisCutoffMs,
    )
    .first<{ mature: number; pending: number }>()

  const acks = await db
    .prepare(
      `SELECT COUNT(DISTINCT visitor_id) AS n FROM events
       WHERE experiment_version_id = ?
         AND name = 'section_rendered'
         AND source = 'browser'
         AND received_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number }>()

  const purchasers = await db
    .prepare(
      `WITH mature AS (
         SELECT
           id,
           (observation_deadline + ?) AS maturity_cutoff
         FROM inclusions
         WHERE experiment_version_id = ?
           AND (observation_deadline + ?) <= ?
       )
       SELECT COUNT(DISTINCT o.visitor_id) AS n
       FROM orders o
       JOIN mature m ON m.id = o.inclusion_id
       JOIN inclusions i ON i.id = o.inclusion_id
       WHERE o.created_at >= i.included_at
         AND o.created_at < i.observation_deadline
         AND o.created_at <= ?
         AND (
           o.amount_cents + COALESCE((
             SELECT SUM(a.delta_cents)
             FROM booking_adjustments a
             WHERE a.order_id = o.id AND a.created_at <= m.maturity_cutoff
           ), 0)
         ) > 0`,
    )
    .bind(
      lagMs,
      experimentVersionId,
      lagMs,
      analysisCutoffMs,
      analysisCutoffMs,
    )
    .first<{ n: number }>()

  return {
    bucketed_A: map.A ?? 0,
    bucketed_B: map.B ?? 0,
    bucketed_OUT: map.OUT ?? 0,
    included_A: imap.A ?? 0,
    included_B: imap.B ?? 0,
    pending_inclusions: Number(maturity?.pending ?? 0),
    mature_inclusions: Number(maturity?.mature ?? 0),
    section_rendered_acks: Number(acks?.n ?? 0),
    purchasers_among_mature: Number(purchasers?.n ?? 0),
  }
}

export function summarizeOutcomes(rows: VisitorOutcomeRow[]) {
  const byVariant = (v: 'A' | 'B') => rows.filter((r) => r.variant === v)
  const mean = (list: VisitorOutcomeRow[]) => {
    if (list.length === 0) return null
    const sum = list.reduce((s, r) => s + r.bookings_cents, 0)
    return sum / list.length / 100
  }
  const a = byVariant('A')
  const b = byVariant('B')
  return {
    maturity_policy_version: MATURITY_POLICY_VERSION,
    maturity_lag_days: MATURITY_LAG_DAYS,
    n_A: a.length,
    n_B: b.length,
    mean_usd_A: mean(a),
    mean_usd_B: mean(b),
    total_bookings_cents_A: a.reduce((s, r) => s + r.bookings_cents, 0),
    total_bookings_cents_B: b.reduce((s, r) => s + r.bookings_cents, 0),
    zero_spend_A: a.filter((r) => r.bookings_cents === 0).length,
    zero_spend_B: b.filter((r) => r.bookings_cents === 0).length,
  }
}

export interface ArmDiagnostics {
  includedA: number
  includedB: number
  renderAcksA: number
  renderAcksB: number
  bucketEvents: number
  includeEvents: number
  assignmentRows: number
  inclusionRows: number
}

/**
 * Per-arm delivery diagnostics. Missing render acks never drop included visitors
 * from fetchVisitorOutcomes.
 */
export async function fetchArmDiagnostics(
  db: D1Database,
  experimentVersionId: number,
  analysisCutoffMs: number = Date.now(),
): Promise<ArmDiagnostics> {
  const inclusions = await db
    .prepare(
      `SELECT variant, COUNT(*) AS n FROM inclusions
       WHERE experiment_version_id = ? AND included_at <= ? GROUP BY variant`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .all<{ variant: string; n: number }>()
  const imap = Object.fromEntries(
    (inclusions.results ?? []).map((r) => [r.variant, Number(r.n)]),
  )

  const acks = await db
    .prepare(
      `SELECT i.variant AS variant, COUNT(DISTINCT i.visitor_id) AS n
       FROM inclusions i
       JOIN events e ON e.visitor_id = i.visitor_id
         AND e.experiment_version_id = i.experiment_version_id
         AND e.name = 'section_rendered'
         AND e.source = 'browser'
         AND e.received_at >= i.included_at
         AND e.received_at <= ?
       WHERE i.experiment_version_id = ?
         AND i.included_at <= ?
       GROUP BY i.variant`,
    )
    .bind(analysisCutoffMs, experimentVersionId, analysisCutoffMs)
    .all<{ variant: string; n: number }>()
  const amap = Object.fromEntries(
    (acks.results ?? []).map((r) => [r.variant, Number(r.n)]),
  )

  const bucketEvents = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM events
       WHERE experiment_version_id = ? AND name = 'experiment_bucketed'
         AND received_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number }>()
  const includeEvents = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM events
       WHERE experiment_version_id = ? AND name = 'experiment_included'
         AND received_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number }>()
  const assignmentRows = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM assignments
       WHERE experiment_version_id = ? AND bucketed_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number }>()
  const inclusionRows = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM inclusions
       WHERE experiment_version_id = ? AND included_at <= ?`,
    )
    .bind(experimentVersionId, analysisCutoffMs)
    .first<{ n: number }>()

  return {
    includedA: imap.A ?? 0,
    includedB: imap.B ?? 0,
    renderAcksA: amap.A ?? 0,
    renderAcksB: amap.B ?? 0,
    bucketEvents: Number(bucketEvents?.n ?? 0),
    includeEvents: Number(includeEvents?.n ?? 0),
    assignmentRows: Number(assignmentRows?.n ?? 0),
    inclusionRows: Number(inclusionRows?.n ?? 0),
  }
}
