import { analyzeExperiment } from '../../lib/statistics/analysis'
import { parseConfigFromVersionRow, getExperimentVersion } from '../experiment/db'
import type { NoshlyEnv } from '../experiment/env'
import {
  fetchArmDiagnostics,
  fetchCohortCounts,
  fetchVisitorOutcomes,
} from '../sql/outcomes'
import { MATURITY_LAG_DAYS, MATURITY_POLICY_VERSION, MS_PER_DAY } from '../../lib/maturity'
import { rateOrNull } from '../../lib/statistics/srm'
import { tostFromDifference } from '../../lib/statistics/tost'
import {
  FIXTURE_SCENARIOS,
  buildFixtureAnalysis,
  type FixtureScenario,
} from '../../lib/reports/fixtures'
import { bucketingSrm, inclusionSrm } from '../../lib/statistics/srm'
import {
  fetchEventDrilldown,
  fetchFunnel,
  fetchMatureOrderCounts,
  fetchMissingRenderAcks,
  fetchOrderReconciliation,
} from './queries'
import { centsToUsd, describeSample } from '../../lib/statistics/descriptive'
import { demoExperimentId } from '../../lib/reports/demo-ids'
import { readIngestCounters } from '../ingest/counters'
import { validateExperimentConfig, type ExperimentConfig } from '../../lib/experiment/config'
import v1ConfigJson from '../../../experiments/catering-menu/v1.json'
import v2ConfigJson from '../../../experiments/catering-menu/v2.json'

export type ReportProvenance =
  | 'd1_observed'
  | 'd1_demo_scenario'
  | 'reference_statistical_fixture'
  | 'unavailable'

export type ReportError = {
  ok: false
  status: number
  error: string
  message: string
}

export interface ArmSummary {
  matureIncluded: number
  purchasingVisitors: number | null
  conversion: number | null
  orderCount: number | null
  totalBookingsCents: number | null
  meanUsd: number | null
  variance: number | null
  stdDev: number | null
}

export type ReportOk = {
  ok: true
  provenance: ReportProvenance
  label: string
  experimentId: string
  experimentVersion: number
  configDigest: string | null
  analysisCutoffMs: number
  populationDefinition: string
  observationWindowDays: number
  maturityLagDays: number
  maturityPolicyVersion: string
  statisticalMethod: 'normal_approximation'
  frozenConfig: {
    traffic_fraction: number
    allocation: { A: number; B: number }
    analysis: {
      primary_metric: string
      outcome_window_days: number
      alpha: number
      target_power: number
      planning_baseline_usd: number
      planning_sd_usd: number
      target_effect_usd: number
      equivalence_margin_usd: number
      sample_target_per_arm: number
      stopping_rule: string
    }
    variants: {
      A: { section: string }
      B: { section: string }
    }
  } | null
  candidates: number | null
  bucketed: { A: number; B: number; OUT: number } | null
  included: { A: number; B: number } | null
  pendingInclusions: number | null
  matureInclusions: number | null
  armSummaries: { A: ArmSummary; B: ArmSummary } | null
  analysis: ReturnType<typeof analyzeExperiment> | null
  fixture: ReturnType<typeof buildFixtureAnalysis> | null
  funnel: Awaited<ReturnType<typeof fetchFunnel>> | null
  drilldown: Awaited<ReturnType<typeof fetchEventDrilldown>> | null
  orders: Awaited<ReturnType<typeof fetchOrderReconciliation>> | null
  matureOrderCounts: { A: number; B: number } | null
  missingRenderAcks: { A: number; B: number } | null
  diagnostics: Awaited<ReturnType<typeof fetchArmDiagnostics>> | null
  qualityFlags: string[]
  diagnosticFlags: string[]
  unavailableCounters: {
    rejectedEvents: number | 'unavailable'
    duplicateEventAttempts: number | 'unavailable'
    duplicateOrderAttempts: number | 'unavailable'
    unattributedRejectedEvents: number | 'unavailable'
    unattributedDuplicateEventAttempts: number | 'unavailable'
    unattributedDuplicateOrderAttempts: number | 'unavailable'
    note: string
  }
  causalTrustworthy: boolean
  analysisStatus: 'interim_exploratory' | 'final_eligible' | 'unavailable'
  assumptions: string[]
  limitations: string[]
}

export type ExperimentReport = ReportOk | ReportError

export type ReportSource = 'd1' | 'fixture' | 'demo'

function unavailableMessage(error: string, message: string, status = 503): ReportError {
  return { ok: false, status, error, message }
}

function armFromOutcomes(
  rows: Array<{ variant: 'A' | 'B'; bookings_cents: number; order_count: number }>,
  variant: 'A' | 'B',
): ArmSummary {
  const list = rows.filter((r) => r.variant === variant)
  const purchasing = list.filter((r) => r.bookings_cents > 0).length
  const described = describeSample(list.map((r) => centsToUsd(r.bookings_cents)))
  return {
    matureIncluded: list.length,
    purchasingVisitors: purchasing,
    conversion: rateOrNull(purchasing, list.length),
    orderCount: list.reduce((s, r) => s + r.order_count, 0),
    totalBookingsCents: list.reduce((s, r) => s + r.bookings_cents, 0),
    meanUsd: described.mean,
    variance: described.variance,
    stdDev: described.stdDev,
  }
}

export function parseReportQuery(url: URL):
  | {
      ok: true
      cutoffMs: number
      source: ReportSource
      scenario: FixtureScenario | null
      format: 'json' | 'csv'
      download: boolean
      page: number
    }
  | { ok: false; error: string } {
  const cutoffRaw = url.searchParams.get('cutoff')
  let cutoffMs = Date.now()
  if (cutoffRaw && cutoffRaw !== 'now') {
    cutoffMs = Number(cutoffRaw)
    if (!Number.isFinite(cutoffMs) || cutoffMs <= 0) {
      return { ok: false, error: 'invalid_cutoff' }
    }
  }
  const source = (url.searchParams.get('source') ?? 'd1') as ReportSource
  if (source !== 'd1' && source !== 'fixture' && source !== 'demo') {
    return { ok: false, error: 'invalid_source' }
  }
  const scenarioRaw = url.searchParams.get('scenario')
  const scenario =
    scenarioRaw && scenarioRaw in FIXTURE_SCENARIOS
      ? (scenarioRaw as FixtureScenario)
      : null
  if ((source === 'fixture' || source === 'demo') && !scenario) {
    return { ok: false, error: 'scenario_required' }
  }
  const format = (url.searchParams.get('format') ?? 'json') as 'json' | 'csv'
  if (format !== 'json' && format !== 'csv') {
    return { ok: false, error: 'invalid_format' }
  }
  const page = Number(url.searchParams.get('page') ?? '1')
  if (!Number.isInteger(page) || page < 1) {
    return { ok: false, error: 'invalid_page' }
  }
  const download = url.searchParams.get('download') === '1' || format === 'csv'
  return { ok: true, cutoffMs, source, scenario, format, download, page }
}

async function buildD1LikeReport(input: {
  env: NoshlyEnv
  experimentId: string
  version: number
  cutoffMs: number
  page: number
  provenance: 'd1_observed' | 'd1_demo_scenario'
  label: string
}): Promise<ExperimentReport> {
  const versionRow = await getExperimentVersion(
    input.env.DB,
    input.experimentId,
    input.version,
  )
  if (!versionRow) {
    return unavailableMessage(
      input.provenance === 'd1_demo_scenario'
        ? 'demo_dataset_not_loaded'
        : 'version_not_found',
      input.provenance === 'd1_demo_scenario'
        ? 'This isolated demo dataset is not loaded in D1.'
        : 'No published experiment version matches this report.',
      404,
    )
  }
  const config = parseConfigFromVersionRow(versionRow)
  const outcomes = await fetchVisitorOutcomes(
    input.env.DB,
    versionRow.id,
    input.cutoffMs,
  )
  const counts = await fetchCohortCounts(
    input.env.DB,
    versionRow.id,
    input.cutoffMs,
  )
  const diagnostics = await fetchArmDiagnostics(
    input.env.DB,
    versionRow.id,
    input.cutoffMs,
  )
  const analysis = analyzeExperiment({
    experimentId: config.experiment_id,
    experimentVersion: config.version,
    analysisCutoffMs: input.cutoffMs,
    outcomes: outcomes.map((r) => ({
      variant: r.variant,
      bookingsCents: r.bookings_cents,
    })),
    pendingInclusions: counts.pending_inclusions,
    matureInclusions: counts.mature_inclusions,
    bucketed: {
      A: counts.bucketed_A,
      B: counts.bucketed_B,
      OUT: counts.bucketed_OUT,
    },
    included: { A: counts.included_A, B: counts.included_B },
    renderAcks: { A: diagnostics.renderAcksA, B: diagnostics.renderAcksB },
    trafficFraction: config.traffic_fraction,
    pA: config.allocation.A,
    pB: config.allocation.B,
    alpha: config.analysis.alpha,
    epsilon: config.analysis.equivalence_margin_usd,
    planningSd: config.analysis.planning_sd_usd,
    targetEffect: config.analysis.target_effect_usd,
    sampleTargetPerArm: config.analysis.sample_target_per_arm,
  })

  const qualityFlags: string[] = []
  if (analysis.srmBucketing?.status === 'mismatch') {
    qualityFlags.push('bucketing_srm_mismatch')
  }
  if (analysis.srmInclusion?.status === 'mismatch') {
    qualityFlags.push('inclusion_srm_mismatch')
  }
  if (diagnostics.assignmentRows !== diagnostics.bucketEvents) {
    qualityFlags.push('lifecycle_bucket_mismatch')
  }
  if (diagnostics.inclusionRows !== diagnostics.includeEvents) {
    qualityFlags.push('lifecycle_inclusion_mismatch')
  }

  const funnel = await fetchFunnel(input.env.DB, versionRow.id, input.cutoffMs)
  const drilldown = await fetchEventDrilldown(
    input.env.DB,
    versionRow.id,
    25,
    (input.page - 1) * 25,
    input.cutoffMs,
  )
  const orders = await fetchOrderReconciliation(
    input.env.DB,
    versionRow.id,
    input.cutoffMs,
  )
  const matureOrderCounts = await fetchMatureOrderCounts(
    input.env.DB,
    versionRow.id,
    input.cutoffMs,
    MATURITY_LAG_DAYS * MS_PER_DAY,
  )
  const missingRenderAcks = await fetchMissingRenderAcks(
    input.env.DB,
    versionRow.id,
    input.cutoffMs,
  )
  const ingestCounters = await readIngestCounters(input.env.DB, versionRow.id)
  const diagnosticFlags: string[] = []
  if (
    analysis.renderAckRateB != null &&
    analysis.renderAckRateA != null &&
    analysis.renderAckRateB < 0.5 &&
    analysis.renderAckRateA >= 0.8
  ) {
    diagnosticFlags.push('asymmetric_missing_render_acks')
  }

  const empty = counts.bucketed_A + counts.bucketed_B + counts.bucketed_OUT === 0

  return {
    ok: true,
    provenance: input.provenance,
    label: input.label,
    experimentId: config.experiment_id,
    experimentVersion: config.version,
    configDigest: versionRow.content_digest,
    analysisCutoffMs: input.cutoffMs,
    populationDefinition: analysis.populationDefinition,
    observationWindowDays: config.analysis.outcome_window_days,
    maturityLagDays: MATURITY_LAG_DAYS,
    maturityPolicyVersion: MATURITY_POLICY_VERSION,
    statisticalMethod: 'normal_approximation',
    frozenConfig: {
      traffic_fraction: config.traffic_fraction,
      allocation: config.allocation,
      analysis: config.analysis,
      variants: config.variants,
    },
    candidates: counts.bucketed_A + counts.bucketed_B + counts.bucketed_OUT,
    bucketed: {
      A: counts.bucketed_A,
      B: counts.bucketed_B,
      OUT: counts.bucketed_OUT,
    },
    included: { A: counts.included_A, B: counts.included_B },
    pendingInclusions: counts.pending_inclusions,
    matureInclusions: counts.mature_inclusions,
    armSummaries: {
      A: armFromOutcomes(outcomes, 'A'),
      B: armFromOutcomes(outcomes, 'B'),
    },
    analysis,
    fixture: null,
    funnel,
    drilldown,
    orders,
    matureOrderCounts,
    missingRenderAcks,
    diagnostics,
    qualityFlags,
    diagnosticFlags,
    unavailableCounters: ingestCounters
      ? {
          rejectedEvents: ingestCounters.attributed.rejectedEvents,
          duplicateEventAttempts: ingestCounters.attributed.duplicateEventAttempts,
          duplicateOrderAttempts: ingestCounters.attributed.duplicateOrderAttempts,
          unattributedRejectedEvents: ingestCounters.unattributed.rejectedEvents,
          unattributedDuplicateEventAttempts:
            ingestCounters.unattributed.duplicateEventAttempts,
          unattributedDuplicateOrderAttempts:
            ingestCounters.unattributed.duplicateOrderAttempts,
          note: 'Version counters include only attempts tied to this experiment version. Unattributed counters are attempts whose experiment version could not be established. Unique D1 rows remain authoritative.',
        }
      : {
          rejectedEvents: 'unavailable',
          duplicateEventAttempts: 'unavailable',
          duplicateOrderAttempts: 'unavailable',
          unattributedRejectedEvents: 'unavailable',
          unattributedDuplicateEventAttempts: 'unavailable',
          unattributedDuplicateOrderAttempts: 'unavailable',
          note: 'Ingest counters are unavailable for this store. Unavailable is not zero.',
        },
    causalTrustworthy:
      qualityFlags.length === 0 &&
      analysis.analysisStatus === 'final_eligible' &&
      !empty,
    analysisStatus: analysis.analysisStatus,
    assumptions: analysis.assumptions,
    limitations: [
      ...analysis.limitations,
      empty
        ? 'No assignment rows exist for this version at the current store. Counts of zero are observed emptiness, not a failed query.'
        : 'Observed reports may include live storefront browsing identities; they are synthetic learning traffic and are not pooled with isolated demo scenarios.',
      'Do not pool isolated demo scenarios with live catering-menu records.',
    ],
  }
}

export async function buildExperimentReport(input: {
  env: NoshlyEnv | null
  version: number
  cutoffMs: number
  source: ReportSource
  scenario: FixtureScenario | null
  page: number
}): Promise<ExperimentReport> {
  if (!Number.isInteger(input.version) || input.version < 1) {
    return unavailableMessage('invalid_version', 'Experiment version must be a positive integer.', 400)
  }

  if (input.source === 'fixture' && input.scenario) {
    const fixtureConfig = frozenConfigForVersion(input.version)
    if (!fixtureConfig) {
      return unavailableMessage(
        'version_not_found',
        'No frozen experiment configuration matches this fixture report.',
        404,
      )
    }
    const fixture = buildFixtureAnalysis(input.scenario)
    const seed = fixture.seed
    const analysis = analyzeExperiment({
      experimentId: fixtureConfig.experiment_id,
      experimentVersion: fixtureConfig.version,
      analysisCutoffMs: input.cutoffMs,
      outcomes: [],
      pendingInclusions: 0,
      matureInclusions: seed.nA + seed.nB,
      bucketed: seed.bucketed,
      included: seed.included,
      renderAcks: seed.renderAcks,
      trafficFraction: fixtureConfig.traffic_fraction,
      pA: fixtureConfig.allocation.A,
      pB: fixtureConfig.allocation.B,
      alpha: fixtureConfig.analysis.alpha,
      epsilon: fixtureConfig.analysis.equivalence_margin_usd,
      planningSd: fixtureConfig.analysis.planning_sd_usd,
      targetEffect: fixtureConfig.analysis.target_effect_usd,
      sampleTargetPerArm: fixtureConfig.analysis.sample_target_per_arm,
    })
    analysis.normalApproximation = fixture.normal
    analysis.welchTReference = fixture.welch
    analysis.tostNormal = fixture.tost
    analysis.tostWelch = tostFromDifference(
      fixture.welch,
      fixtureConfig.analysis.equivalence_margin_usd,
    )
    analysis.noninferiority = fixture.noninferiority
    analysis.unavailable = []
    analysis.nA = seed.nA
    analysis.nB = seed.nB
    analysis.descriptive.meanUsdA = seed.meanA
    analysis.descriptive.meanUsdB = seed.meanB
    analysis.descriptive.varianceA = seed.sdA ** 2
    analysis.descriptive.varianceB = seed.sdB ** 2
    analysis.srmBucketing = bucketingSrm(
      seed.bucketed,
      fixtureConfig.traffic_fraction,
      fixtureConfig.allocation.A,
      fixtureConfig.allocation.B,
    )
    analysis.srmInclusion = inclusionSrm(
      seed.included.A,
      seed.included.B,
      fixtureConfig.allocation.A,
      fixtureConfig.allocation.B,
    )
    analysis.inclusionRateA = rateOrNull(seed.included.A, seed.bucketed.A)
    analysis.inclusionRateB = rateOrNull(seed.included.B, seed.bucketed.B)
    analysis.renderAckRateA = rateOrNull(seed.renderAcks.A, seed.included.A)
    analysis.renderAckRateB = rateOrNull(seed.renderAcks.B, seed.included.B)
    analysis.analysisStatus =
      seed.nA >= fixtureConfig.analysis.sample_target_per_arm &&
      seed.nB >= fixtureConfig.analysis.sample_target_per_arm
        ? 'final_eligible'
        : 'interim_exploratory'

    const qualityFlags: string[] = []
    if (analysis.srmInclusion?.status === 'mismatch') {
      qualityFlags.push('inclusion_srm_mismatch')
    }
    if (seed.scenario === 'broken_inclusion') {
      qualityFlags.push('treatment_dependent_inclusion')
    }
    const diagnosticFlags: string[] = []
    if (seed.scenario === 'missing_acks') {
      diagnosticFlags.push('asymmetric_missing_render_acks')
    }

    return {
      ok: true,
      provenance: 'reference_statistical_fixture',
      label: seed.label,
      experimentId: 'catering-menu',
      experimentVersion: input.version,
      configDigest: null,
      analysisCutoffMs: input.cutoffMs,
      populationDefinition:
        'Reference statistical fixture. Not reconstructed from D1 visitor rows.',
      observationWindowDays: fixtureConfig.analysis.outcome_window_days,
      maturityLagDays: MATURITY_LAG_DAYS,
      maturityPolicyVersion: MATURITY_POLICY_VERSION,
      statisticalMethod: 'normal_approximation',
      frozenConfig: {
        traffic_fraction: fixtureConfig.traffic_fraction,
        allocation: fixtureConfig.allocation,
        analysis: fixtureConfig.analysis,
        variants: fixtureConfig.variants,
      },
      candidates: seed.bucketed.A + seed.bucketed.B + seed.bucketed.OUT,
      bucketed: seed.bucketed,
      included: seed.included,
      pendingInclusions: 0,
      matureInclusions: seed.nA + seed.nB,
      armSummaries: {
        A: {
          matureIncluded: seed.nA,
          purchasingVisitors: null,
          conversion: null,
          orderCount: null,
          totalBookingsCents: Math.round(seed.meanA * seed.nA * 100),
          meanUsd: seed.meanA,
          variance: seed.sdA ** 2,
          stdDev: seed.sdA,
        },
        B: {
          matureIncluded: seed.nB,
          purchasingVisitors: null,
          conversion: null,
          orderCount: null,
          totalBookingsCents: Math.round(seed.meanB * seed.nB * 100),
          meanUsd: seed.meanB,
          variance: seed.sdB ** 2,
          stdDev: seed.sdB,
        },
      },
      analysis,
      fixture,
      funnel: null,
      drilldown: null,
      orders: null,
      matureOrderCounts: null,
      missingRenderAcks: {
        A: seed.included.A - seed.renderAcks.A,
        B: seed.included.B - seed.renderAcks.B,
      },
      diagnostics: {
        includedA: seed.included.A,
        includedB: seed.included.B,
        renderAcksA: seed.renderAcks.A,
        renderAcksB: seed.renderAcks.B,
        bucketEvents: seed.bucketed.A + seed.bucketed.B + seed.bucketed.OUT,
        includeEvents: seed.included.A + seed.included.B,
        assignmentRows: seed.bucketed.A + seed.bucketed.B + seed.bucketed.OUT,
        inclusionRows: seed.included.A + seed.included.B,
      },
      qualityFlags,
      diagnosticFlags,
      unavailableCounters: {
        rejectedEvents: 'unavailable',
        duplicateEventAttempts: 'unavailable',
        duplicateOrderAttempts: 'unavailable',
        unattributedRejectedEvents: 'unavailable',
        unattributedDuplicateEventAttempts: 'unavailable',
        unattributedDuplicateOrderAttempts: 'unavailable',
        note: 'Fixture reports do not include live ingest counters.',
      },
      causalTrustworthy: false,
      analysisStatus: analysis.analysisStatus,
      assumptions: [
        seed.note,
        'Primary inference uses the large-sample normal approximation.',
      ],
      limitations: [
        'This view is a labeled statistical fixture, not measured D1 traffic.',
        'Do not pool fixture scenarios with local observed records.',
        'Purchasing-visitor conversion and order counts are unavailable for summary fixtures.',
      ],
    }
  }

  if (!input.env) {
    return unavailableMessage(
      'storage_unavailable',
      'Experiment storage is unavailable. Metrics are not reported as zero.',
    )
  }

  try {
    if (input.source === 'demo' && input.scenario) {
      return await buildD1LikeReport({
        env: input.env,
        experimentId: demoExperimentId(input.scenario),
        version: 1,
        cutoffMs: input.cutoffMs,
        page: input.page,
        provenance: 'd1_demo_scenario',
        label: `Isolated D1 demo dataset: ${input.scenario}`,
      })
    }
    return await buildD1LikeReport({
      env: input.env,
      experimentId: 'catering-menu',
      version: input.version,
      cutoffMs: input.cutoffMs,
      page: input.page,
      provenance: 'd1_observed',
      label: 'Observed D1 records for this experiment version',
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const quota = /limit|quota|too many/i.test(message)
    return unavailableMessage(
      quota ? 'quota_exhausted' : 'report_query_failed',
      quota
        ? 'A free-tier quota appears exhausted. Report metrics are unavailable, not zero.'
        : 'The report query failed. Metrics are unavailable, not zero.',
    )
  }
}

function frozenConfigForVersion(version: number): ExperimentConfig | null {
  const raw = version === 1 ? v1ConfigJson : version === 2 ? v2ConfigJson : null
  if (!raw) return null
  const parsed = validateExperimentConfig(raw)
  return parsed.ok ? parsed.config : null
}

export function reportToCsv(report: ReportOk, outcomes: Array<{
  visitor: string
  variant: string
  bookingsCents: number
}>): string {
  const header = 'redacted_visitor,variant,bookings_cents,bookings_usd,provenance'
  const lines = outcomes.map(
    (r) =>
      `${r.visitor},${r.variant},${r.bookingsCents},${centsToUsd(r.bookingsCents)},${report.provenance}`,
  )
  return [header, ...lines].join('\n')
}

export function fixtureCsv(scenario: FixtureScenario): string {
  const seed = FIXTURE_SCENARIOS[scenario]
  return [
    'scenario,n_a,n_b,mean_a,mean_b,sd_a,sd_b,provenance',
    `${scenario},${seed.nA},${seed.nB},${seed.meanA},${seed.meanB},${seed.sdA},${seed.sdB},reference_statistical_fixture`,
  ].join('\n')
}

export function reportToExportJson(report: ReportOk): string {
  return JSON.stringify(
    {
      experimentId: report.experimentId,
      experimentVersion: report.experimentVersion,
      configDigest: report.configDigest,
      analysisCutoffMs: report.analysisCutoffMs,
      statisticalMethod: report.statisticalMethod,
      outcomePolicyVersion: report.maturityPolicyVersion,
      provenance: report.provenance,
      label: report.label,
      populationDefinition: report.populationDefinition,
      observationWindowDays: report.observationWindowDays,
      maturityLagDays: report.maturityLagDays,
      candidates: report.candidates,
      bucketed: report.bucketed,
      included: report.included,
      pendingInclusions: report.pendingInclusions,
      matureInclusions: report.matureInclusions,
      armSummaries: report.armSummaries,
      analysis: report.analysis,
      qualityFlags: report.qualityFlags,
      diagnosticFlags: report.diagnosticFlags,
      unavailableCounters: report.unavailableCounters,
      causalTrustworthy: report.causalTrustworthy,
      analysisStatus: report.analysisStatus,
      assumptions: report.assumptions,
      limitations: report.limitations,
      diagnostics: report.diagnostics,
      orders: report.orders,
      funnel: report.funnel,
    },
    null,
    2,
  )
}
