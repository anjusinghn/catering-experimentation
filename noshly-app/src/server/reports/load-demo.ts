/**
 * Local-only synthetic D1 datasets for reporting demos.
 * Isolated experiment IDs so scenarios are never pooled with live v1 traffic.
 * Never call this from a public HTTP route.
 */
import { digestConfig, type ExperimentConfig } from '../../lib/experiment/config'
import { ALGORITHM_VERSION, type Decision } from '../../lib/experiment/constants'
import { decideAssignment } from '../../lib/experiment/hash'
import { mulberry32 } from '../../lib/statistics/prng'
import { inclusionSrm } from '../../lib/statistics/srm'
import { MATURITY_LAG_DAYS, MS_PER_DAY } from '../../lib/maturity'
import {
  enableForeignKeys,
  getAssignment,
  getExperimentVersion,
  getInclusionByAssignment,
  insertExperimentVersion,
  lifecycleBucketKey,
  lifecycleIncludeKey,
  parseConfigFromVersionRow,
  type AssignmentRow,
  type InclusionRow,
} from '../experiment/db'
import { createOrderForVisitor } from '../orders/create-core'
import { fetchVisitorOutcomes } from '../sql/outcomes'
import type { NoshlyEnv } from '../experiment/env'
import type { FixtureScenario } from '../../lib/reports/fixtures'
import { FIXTURE_SCENARIOS } from '../../lib/reports/fixtures'
import { demoExperimentId } from '../../lib/reports/demo-ids'

export { DEMO_EXPERIMENT_PREFIX, demoExperimentId } from '../../lib/reports/demo-ids'

const HARBOR = 'resto-harbor-bowl'
const DEMO_BATCH_SIZE = 40
const ORDER_OFFSET_MS = 8_000

export type DemoLoadMode = 'replace' | 'resume'
export type DemoLoadProgress = (message: string) => void

type BrowserEventName =
  | 'section_rendered'
  | 'menu_viewed'
  | 'catering_selected'
  | 'add_to_cart'
  | 'checkout_started'
  | 'order_confirmation_viewed'

interface DemoVisitorPlan {
  index: number
  visitorId: string
  decision: Decision
  assignment: AssignmentRow | null
  include: boolean
  events: Array<{ name: BrowserEventName; receivedAt: number }>
  purchase: boolean
  itemId: string | null
}

async function ensureDemoVersion(
  env: NoshlyEnv,
  scenario: FixtureScenario,
  v1: ExperimentConfig,
) {
  const experimentId = demoExperimentId(scenario)
  const existing = await getExperimentVersion(env.DB, experimentId, 1)
  if (existing) return existing
  const config: ExperimentConfig = {
    ...v1,
    experiment_id: experimentId,
    version: 1,
  }
  const { canonicalJson, digest } = await digestConfig(config)
  const inserted = await insertExperimentVersion(env.DB, {
    experimentId,
    version: 1,
    contentDigest: digest,
    configJson: canonicalJson,
    publishedAt: Date.now(),
    schemaVersion: 1,
  })
  if (!inserted.row) throw new Error(`demo version insert failed: ${scenario}`)
  return inserted.row
}

async function wipeDemoVersion(db: D1Database, experimentVersionId: number) {
  await db.batch([
    db
      .prepare(
        `DELETE FROM booking_adjustments WHERE order_id IN
         (SELECT id FROM orders WHERE experiment_version_id = ?)`,
      )
      .bind(experimentVersionId),
    db
      .prepare(`DELETE FROM orders WHERE experiment_version_id = ?`)
      .bind(experimentVersionId),
    db
      .prepare(`DELETE FROM events WHERE experiment_version_id = ?`)
      .bind(experimentVersionId),
    db
      .prepare(`DELETE FROM inclusions WHERE experiment_version_id = ?`)
      .bind(experimentVersionId),
    db
      .prepare(`DELETE FROM assignments WHERE experiment_version_id = ?`)
      .bind(experimentVersionId),
  ])
}

function defaultCandidates(scenario: FixtureScenario): number {
  if (scenario === 'inconclusive') return 80
  if (scenario === 'broken_inclusion') return 480
  return 240
}

function meanUsd(
  rows: Array<{ variant: 'A' | 'B'; bookings_cents: number }>,
  variant: 'A' | 'B',
): number | null {
  const list = rows.filter((r) => r.variant === variant)
  if (list.length === 0) return null
  return list.reduce((s, r) => s + r.bookings_cents, 0) / list.length / 100
}

function visitorIndex(visitorId: string, scenario: FixtureScenario, seed: number) {
  const prefix = `demo_${scenario}_${seed}_`
  if (!visitorId.startsWith(prefix)) return null
  const raw = visitorId.slice(prefix.length)
  if (!/^\d+$/.test(raw)) return null
  return Number(raw)
}

async function flushStatements(
  db: D1Database,
  statements: D1PreparedStatement[],
  progress: DemoLoadProgress,
  label: string,
) {
  if (statements.length === 0) return
  for (let i = 0; i < statements.length; i += DEMO_BATCH_SIZE) {
    const chunk = statements.slice(i, i + DEMO_BATCH_SIZE)
    progress(
      `${label}: writing batch ${Math.floor(i / DEMO_BATCH_SIZE) + 1} (${chunk.length} statements)`,
    )
    await db.batch(chunk)
  }
}

async function loadExistingState(db: D1Database, versionId: number) {
  const assignmentRows = await db
    .prepare(
      `SELECT id, experiment_version_id, experiment_id, experiment_version,
              visitor_id, decision, u_rollout, u_arm, traffic_fraction,
              p_a, p_b, config_digest, algorithm_version, seed,
              bucketed_at, enrollment_source
       FROM assignments WHERE experiment_version_id = ?`,
    )
    .bind(versionId)
    .all<AssignmentRow>()
  const inclusionRows = await db
    .prepare(
      `SELECT id, assignment_id, visitor_id, experiment_version_id, variant,
              inclusion_rule, restaurant_id, included_at, observation_deadline,
              outcome_window_days
       FROM inclusions WHERE experiment_version_id = ?`,
    )
    .bind(versionId)
    .all<InclusionRow>()
  const eventRows = await db
    .prepare(
      `SELECT visitor_id, name, source FROM events WHERE experiment_version_id = ?`,
    )
    .bind(versionId)
    .all<{ visitor_id: string; name: string; source: string }>()
  const orderRows = await db
    .prepare(
      `SELECT idempotency_key FROM orders WHERE experiment_version_id = ?`,
    )
    .bind(versionId)
    .all<{ idempotency_key: string }>()
  const includedAtRow = await db
    .prepare(
      `SELECT MIN(included_at) AS included_at FROM inclusions WHERE experiment_version_id = ?`,
    )
    .bind(versionId)
    .first<{ included_at: number | null }>()

  const assignments = new Map<string, AssignmentRow>()
  for (const row of assignmentRows.results ?? []) assignments.set(row.visitor_id, row)
  const inclusions = new Map<string, InclusionRow>()
  for (const row of inclusionRows.results ?? []) inclusions.set(row.assignment_id, row)
  const events = new Map<string, Set<string>>()
  for (const row of eventRows.results ?? []) {
    const key = `${row.visitor_id}|${row.source}|${row.name}`
    const set = events.get(row.visitor_id) ?? new Set<string>()
    set.add(key)
    events.set(row.visitor_id, set)
  }
  const orders = new Set((orderRows.results ?? []).map((row) => row.idempotency_key))
  return {
    assignments,
    inclusions,
    events,
    orders,
    includedAt: includedAtRow?.included_at ?? null,
  }
}

function hasEvent(
  events: Map<string, Set<string>>,
  visitorId: string,
  source: 'server' | 'browser',
  name: string,
) {
  return events.get(visitorId)?.has(`${visitorId}|${source}|${name}`) ?? false
}

function rememberEvent(
  events: Map<string, Set<string>>,
  visitorId: string,
  source: 'server' | 'browser',
  name: string,
) {
  const set = events.get(visitorId) ?? new Set<string>()
  set.add(`${visitorId}|${source}|${name}`)
  events.set(visitorId, set)
}

async function planScenario(input: {
  env: NoshlyEnv
  scenario: FixtureScenario
  config: ExperimentConfig
  seed: number
  nCandidates: number
  includedAt: number
  existing: Awaited<ReturnType<typeof loadExistingState>>
  progress: DemoLoadProgress
}): Promise<DemoVisitorPlan[]> {
  const rng = mulberry32(input.seed + input.scenario.length)
  const purchaseA =
    input.scenario === 'harmful' ? 0.7 : input.scenario === 'positive' ? 0.2 : 0.35
  const purchaseB =
    input.scenario === 'positive'
      ? 0.7
      : input.scenario === 'harmful'
        ? 0.15
        : input.scenario === 'equivalent'
          ? 0.35
          : 0.38

  const plans: DemoVisitorPlan[] = []
  for (let i = 0; i < input.nCandidates; i++) {
    const visitorId = `demo_${input.scenario}_${input.seed}_${i}`
    const existingAssignment = input.existing.assignments.get(visitorId) ?? null
    let decision: Decision
    if (existingAssignment) {
      decision = existingAssignment.decision
    } else {
      decision = (
        await decideAssignment({
          secret: input.env.ASSIGNMENT_HMAC_SECRET,
          visitorId,
          config: input.config,
        })
      ).decision
    }

    const plan: DemoVisitorPlan = {
      index: i,
      visitorId,
      decision,
      assignment: existingAssignment,
      include: false,
      events: [],
      purchase: false,
      itemId: null,
    }

    if (decision === 'A' || decision === 'B') {
      const eligible = rng() < 0.55
      const skipBroken =
        eligible &&
        input.scenario === 'broken_inclusion' &&
        decision === 'B' &&
        rng() < 0.8
      if (eligible && !skipBroken) {
        plan.include = true
        const skipAck =
          input.scenario === 'missing_acks' && decision === 'B' && rng() < 0.7
        if (!skipAck) {
          plan.events.push({
            name: 'section_rendered',
            receivedAt: input.includedAt + 1_000,
          })
        }
        plan.events.push({
          name: 'menu_viewed',
          receivedAt: input.includedAt + 2_000,
        })
        if (decision === 'B' && rng() < 0.45) {
          plan.events.push({
            name: 'catering_selected',
            receivedAt: input.includedAt + 2_500,
          })
        }
        const p = decision === 'B' ? purchaseB : purchaseA
        if (rng() < p) {
          plan.purchase = true
          plan.itemId =
            decision === 'B' && input.scenario === 'positive'
              ? 'hb-reg-miso-salmon'
              : decision === 'A' && input.scenario === 'harmful'
                ? 'hb-reg-miso-salmon'
                : 'hb-reg-spicy-tofu'
          plan.events.push(
            { name: 'add_to_cart', receivedAt: input.includedAt + 3_000 },
            { name: 'checkout_started', receivedAt: input.includedAt + 4_000 },
            {
              name: 'order_confirmation_viewed',
              receivedAt: input.includedAt + 6_000,
            },
          )
        }
      }
    }

    plans.push(plan)
    if ((i + 1) % 40 === 0 || i + 1 === input.nCandidates) {
      input.progress(
        `${input.scenario}: planned ${i + 1}/${input.nCandidates} visitors`,
      )
    }
  }
  return plans
}

async function writeScenario(input: {
  env: NoshlyEnv
  scenario: FixtureScenario
  versionId: number
  config: ExperimentConfig
  digest: string
  seed: number
  includedAt: number
  existing: Awaited<ReturnType<typeof loadExistingState>>
  plans: DemoVisitorPlan[]
  progress: DemoLoadProgress
}): Promise<number> {
  const db = input.env.DB
  const assignmentStatements: D1PreparedStatement[] = []
  const inclusionStatements: D1PreparedStatement[] = []
  const eventStatements: D1PreparedStatement[] = []
  let included = 0

  for (const plan of input.plans) {
    if (!plan.assignment) {
      const hashes = await decideAssignment({
        secret: input.env.ASSIGNMENT_HMAC_SECRET,
        visitorId: plan.visitorId,
        config: input.config,
      })
      const assignmentId = crypto.randomUUID()
      const nowMs = input.includedAt - 60_000
      const properties = JSON.stringify({
        decision: hashes.decision,
        u_rollout: hashes.uRollout,
        u_arm: hashes.uArm,
        traffic_fraction: input.config.traffic_fraction,
        allocation: input.config.allocation,
        config_digest: input.digest,
        algorithm_version: ALGORITHM_VERSION,
        seed: input.config.seed,
        bucketed_at: nowMs,
      })
      assignmentStatements.push(
        db
          .prepare(
            `INSERT INTO assignments (
              id, experiment_version_id, experiment_id, experiment_version,
              visitor_id, decision, u_rollout, u_arm, traffic_fraction,
              p_a, p_b, config_digest, algorithm_version, seed,
              bucketed_at, enrollment_source
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            assignmentId,
            input.versionId,
            input.config.experiment_id,
            input.config.version,
            plan.visitorId,
            hashes.decision,
            hashes.uRollout,
            hashes.uArm,
            input.config.traffic_fraction,
            input.config.allocation.A,
            input.config.allocation.B,
            input.digest,
            ALGORITHM_VERSION,
            input.config.seed,
            nowMs,
            'committed_navigation',
          ),
      )
      if (!hasEvent(input.existing.events, plan.visitorId, 'server', 'experiment_bucketed')) {
        assignmentStatements.push(
          db
            .prepare(
              `INSERT INTO events (
                event_id, lifecycle_key, source, name, visitor_id,
                assignment_id, experiment_version_id, restaurant_id,
                properties_json, client_timestamp, received_at, payload_bytes
              ) VALUES (?, ?, 'server', 'experiment_bucketed', ?, ?, ?, NULL, ?, NULL, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(),
              lifecycleBucketKey(input.versionId, plan.visitorId),
              plan.visitorId,
              assignmentId,
              input.versionId,
              properties,
              nowMs,
              new TextEncoder().encode(properties).length,
            ),
        )
        rememberEvent(
          input.existing.events,
          plan.visitorId,
          'server',
          'experiment_bucketed',
        )
      }
      plan.assignment = {
        id: assignmentId,
        experiment_version_id: input.versionId,
        experiment_id: input.config.experiment_id,
        experiment_version: input.config.version,
        visitor_id: plan.visitorId,
        decision: hashes.decision,
        u_rollout: hashes.uRollout,
        u_arm: hashes.uArm,
        traffic_fraction: input.config.traffic_fraction,
        p_a: input.config.allocation.A,
        p_b: input.config.allocation.B,
        config_digest: input.digest,
        algorithm_version: ALGORITHM_VERSION,
        seed: input.config.seed,
        bucketed_at: nowMs,
        enrollment_source: 'committed_navigation',
      }
    } else if (
      !hasEvent(input.existing.events, plan.visitorId, 'server', 'experiment_bucketed')
    ) {
      const properties = JSON.stringify({
        decision: plan.assignment.decision,
        u_rollout: plan.assignment.u_rollout,
        u_arm: plan.assignment.u_arm,
        traffic_fraction: plan.assignment.traffic_fraction,
        allocation: input.config.allocation,
        config_digest: plan.assignment.config_digest,
        algorithm_version: plan.assignment.algorithm_version,
        seed: plan.assignment.seed,
        bucketed_at: plan.assignment.bucketed_at,
      })
      assignmentStatements.push(
        db
          .prepare(
            `INSERT INTO events (
              event_id, lifecycle_key, source, name, visitor_id,
              assignment_id, experiment_version_id, restaurant_id,
              properties_json, client_timestamp, received_at, payload_bytes
            ) VALUES (?, ?, 'server', 'experiment_bucketed', ?, ?, ?, NULL, ?, NULL, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            lifecycleBucketKey(input.versionId, plan.visitorId),
            plan.visitorId,
            plan.assignment.id,
            input.versionId,
            properties,
            plan.assignment.bucketed_at,
            new TextEncoder().encode(properties).length,
          ),
      )
      rememberEvent(
        input.existing.events,
        plan.visitorId,
        'server',
        'experiment_bucketed',
      )
    }
  }

  await flushStatements(
    db,
    assignmentStatements,
    input.progress,
    `${input.scenario} assignments`,
  )

  for (const plan of input.plans) {
    if (!plan.include || !plan.assignment) continue
    included += 1
    let inclusion = input.existing.inclusions.get(plan.assignment.id) ?? null
    if (!inclusion) {
      const inclusionId = crypto.randomUUID()
      const windowDays = input.config.analysis.outcome_window_days
      const observationDeadline = input.includedAt + windowDays * MS_PER_DAY
      const variant = plan.assignment.decision as 'A' | 'B'
      const properties = JSON.stringify({
        variant,
        inclusion_rule: input.config.inclusion_rule,
        restaurant_id: HARBOR,
        included_at: input.includedAt,
        observation_deadline: observationDeadline,
        outcome_window_days: windowDays,
      })
      inclusionStatements.push(
        db
          .prepare(
            `INSERT INTO inclusions (
              id, assignment_id, visitor_id, experiment_version_id, variant,
              inclusion_rule, restaurant_id, included_at, observation_deadline,
              outcome_window_days
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            inclusionId,
            plan.assignment.id,
            plan.visitorId,
            input.versionId,
            variant,
            input.config.inclusion_rule,
            HARBOR,
            input.includedAt,
            observationDeadline,
            windowDays,
          ),
      )
      if (
        !hasEvent(input.existing.events, plan.visitorId, 'server', 'experiment_included')
      ) {
        inclusionStatements.push(
          db
            .prepare(
              `INSERT INTO events (
                event_id, lifecycle_key, source, name, visitor_id,
                assignment_id, inclusion_id, experiment_version_id, restaurant_id,
                properties_json, client_timestamp, received_at, payload_bytes
              ) VALUES (?, ?, 'server', 'experiment_included', ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(),
              lifecycleIncludeKey(plan.assignment.id),
              plan.visitorId,
              plan.assignment.id,
              inclusionId,
              input.versionId,
              HARBOR,
              properties,
              input.includedAt,
              new TextEncoder().encode(properties).length,
            ),
        )
        rememberEvent(
          input.existing.events,
          plan.visitorId,
          'server',
          'experiment_included',
        )
      }
      inclusion = {
        id: inclusionId,
        assignment_id: plan.assignment.id,
        visitor_id: plan.visitorId,
        experiment_version_id: input.versionId,
        variant,
        inclusion_rule: input.config.inclusion_rule,
        restaurant_id: HARBOR,
        included_at: input.includedAt,
        observation_deadline: observationDeadline,
        outcome_window_days: windowDays,
      }
      input.existing.inclusions.set(plan.assignment.id, inclusion)
    }

    for (const event of plan.events) {
      if (hasEvent(input.existing.events, plan.visitorId, 'browser', event.name)) {
        continue
      }
      const properties = JSON.stringify({ restaurant_id: HARBOR })
      eventStatements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO events (
              event_id, lifecycle_key, source, name, visitor_id,
              assignment_id, inclusion_id, experiment_version_id, restaurant_id,
              properties_json, client_timestamp, received_at, payload_bytes
            ) VALUES (?, NULL, 'browser', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            event.name,
            plan.visitorId,
            plan.assignment.id,
            inclusion.id,
            input.versionId,
            HARBOR,
            properties,
            event.receivedAt,
            new TextEncoder().encode(properties).length,
          ),
      )
      rememberEvent(input.existing.events, plan.visitorId, 'browser', event.name)
    }
  }

  await flushStatements(
    db,
    inclusionStatements,
    input.progress,
    `${input.scenario} inclusions`,
  )
  await flushStatements(
    db,
    eventStatements,
    input.progress,
    `${input.scenario} browser events`,
  )

  let createdOrders = 0
  for (const plan of input.plans) {
    if (!plan.purchase || !plan.itemId) continue
    const idempotencyKey = `demo-order-${input.scenario}-${input.seed}-${plan.index}`
    if (input.existing.orders.has(idempotencyKey)) continue
    const created = await createOrderForVisitor(
      input.env,
      plan.visitorId,
      {
        idempotency_key: idempotencyKey,
        customer: {
          name: 'Synthetic Demo',
          address: '1 Demo Street',
          phone: '000-000-0000',
        },
        lines: [
          {
            restaurantId: HARBOR,
            itemId: plan.itemId,
            menuType: 'regular',
            quantity: 1,
          },
        ],
      },
      { nowMs: input.includedAt + ORDER_OFFSET_MS },
    )
    if (!created.ok) {
      throw new Error(
        `demo order persist failed for ${plan.visitorId}: ${created.error}`,
      )
    }
    // createOrderForVisitor attributes live catering-menu writes only. Demo
    // visitors belong to isolated experiment IDs, so attach the known demo rows.
    const assignment = await getAssignment(db, input.versionId, plan.visitorId)
    const inclusion = assignment
      ? await getInclusionByAssignment(db, assignment.id)
      : null
    if (!assignment || !inclusion) {
      throw new Error(
        `demo order attribution failed for ${plan.visitorId}: missing assignment or inclusion`,
      )
    }
    await db
      .prepare(
        `UPDATE orders
         SET experiment_version_id = ?, assignment_id = ?, inclusion_id = ?
         WHERE id = ?`,
      )
      .bind(input.versionId, assignment.id, inclusion.id, created.order.id)
      .run()
    input.existing.orders.add(idempotencyKey)
    createdOrders += 1
    input.progress(
      `${input.scenario}: persisted order for visitor ${plan.index} (${createdOrders} new)`,
    )
  }

  input.progress(`${input.scenario}: stamping demo order timestamps into the outcome window`)
  await db
    .prepare(
      `UPDATE orders
       SET created_at = (
         SELECT included_at + ? FROM inclusions WHERE inclusions.id = orders.inclusion_id
       )
       WHERE experiment_version_id = ?
         AND inclusion_id IS NOT NULL`,
    )
    .bind(ORDER_OFFSET_MS, input.versionId)
    .run()

  return included
}

async function generateScenario(input: {
  env: NoshlyEnv
  scenario: FixtureScenario
  versionId: number
  config: ExperimentConfig
  digest: string
  seed: number
  nCandidates: number
  progress: DemoLoadProgress
}): Promise<number> {
  const existing = await loadExistingState(input.env.DB, input.versionId)
  for (const visitorId of existing.assignments.keys()) {
    const index = visitorIndex(visitorId, input.scenario, input.seed)
    if (index == null || index < 0 || index >= input.nCandidates) {
      throw new Error(
        `Existing demo visitor ${visitorId} does not match seed ${input.seed}. Resume refused.`,
      )
    }
  }
  const includedAt =
    existing.includedAt ?? Date.now() - (14 + MATURITY_LAG_DAYS + 2) * MS_PER_DAY
  input.progress(
    `${input.scenario}: existing assignments ${existing.assignments.size}/${input.nCandidates}; replaying RNG from visitor 0`,
  )
  const plans = await planScenario({
    env: input.env,
    scenario: input.scenario,
    config: input.config,
    seed: input.seed,
    nCandidates: input.nCandidates,
    includedAt,
    existing,
    progress: input.progress,
  })
  return writeScenario({
    ...input,
    includedAt,
    existing,
    plans,
  })
}

async function scenarioMeetsTeachingGoal(input: {
  env: NoshlyEnv
  scenario: FixtureScenario
  versionId: number
}): Promise<boolean> {
  if (
    input.scenario !== 'positive' &&
    input.scenario !== 'harmful' &&
    input.scenario !== 'broken_inclusion'
  ) {
    return true
  }
  if (input.scenario === 'broken_inclusion') {
    const rows = await input.env.DB.prepare(
      `SELECT variant, COUNT(*) AS n FROM inclusions
       WHERE experiment_version_id = ? GROUP BY variant`,
    )
      .bind(input.versionId)
      .all<{ variant: string; n: number }>()
    const map = Object.fromEntries(
      (rows.results ?? []).map((r) => [r.variant, Number(r.n)]),
    )
    return inclusionSrm(map.A ?? 0, map.B ?? 0, 0.5, 0.5).status === 'mismatch'
  }
  const outcomes = await fetchVisitorOutcomes(
    input.env.DB,
    input.versionId,
    Date.now(),
  )
  const meanA = meanUsd(outcomes, 'A')
  const meanB = meanUsd(outcomes, 'B')
  if (meanA == null || meanB == null) return false
  if (input.scenario === 'positive') return meanB > meanA
  return meanA > 0 && meanB < meanA
}

export async function loadDemoScenario(input: {
  env: NoshlyEnv
  scenario: FixtureScenario
  seed?: number
  nCandidates?: number
  mode?: DemoLoadMode
  onProgress?: DemoLoadProgress
}): Promise<{
  scenario: FixtureScenario
  experimentId: string
  versionId: number
  candidates: number
  included: number
  mode: DemoLoadMode
}> {
  const progress = input.onProgress ?? (() => undefined)
  const mode = input.mode ?? 'replace'
  await enableForeignKeys(input.env.DB)
  const v1Row = await getExperimentVersion(input.env.DB, 'catering-menu', 1)
  if (!v1Row) {
    throw new Error('Publish frozen v1 before loading isolated demo datasets.')
  }
  const v1 = parseConfigFromVersionRow(v1Row)
  const version = await ensureDemoVersion(input.env, input.scenario, v1)
  const config = parseConfigFromVersionRow(version)
  const seed = input.seed ?? 20261218
  const nCandidates = input.nCandidates ?? defaultCandidates(input.scenario)
  const needsTeachingCheck =
    input.scenario === 'positive' ||
    input.scenario === 'harmful' ||
    input.scenario === 'broken_inclusion'
  const maxAttempts =
    mode === 'resume' ? 1 : needsTeachingCheck && input.nCandidates == null ? 6 : 1

  let included = 0
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (mode === 'replace') {
      progress(`${input.scenario}: replace mode wiping isolated demo version ${version.id}`)
      await wipeDemoVersion(input.env.DB, version.id)
    } else {
      progress(
        `${input.scenario}: resume mode keeping existing isolated demo rows for version ${version.id}`,
      )
    }
    included = await generateScenario({
      env: input.env,
      scenario: input.scenario,
      versionId: version.id,
      config,
      digest: version.content_digest,
      seed: seed + attempt * 97,
      nCandidates,
      progress,
    })
    const metTeachingGoal = await scenarioMeetsTeachingGoal({
      env: input.env,
      scenario: input.scenario,
      versionId: version.id,
    })
    if (metTeachingGoal) break
    if (mode === 'resume') {
      progress(
        `${input.scenario}: resume finished; teaching goal not met. Existing rows were left in place.`,
      )
      break
    }
  }

  return {
    scenario: input.scenario,
    experimentId: demoExperimentId(input.scenario),
    versionId: version.id,
    candidates: nCandidates,
    included,
    mode,
  }
}

export async function loadAllDemoScenarios(
  env: NoshlyEnv,
  onProgress?: DemoLoadProgress,
) {
  const scenarios = Object.keys(FIXTURE_SCENARIOS) as FixtureScenario[]
  const results = []
  for (const scenario of scenarios) {
    results.push(await loadDemoScenario({ env, scenario, onProgress }))
  }
  return results
}
