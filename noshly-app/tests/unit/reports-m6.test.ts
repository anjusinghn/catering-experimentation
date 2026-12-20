import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  formatCount,
  formatPct,
  formatRequiredCount,
  formatUsd,
  redactId,
  requiredVisitorCount,
} from '../../src/lib/reports/format'
import { FIXTURE_SCENARIOS, buildFixtureAnalysis } from '../../src/lib/reports/fixtures'
import {
  PLANNER_DEFAULTS,
  runPlanner,
  validatePlannerInputs,
} from '../../src/lib/reports/planner'
import {
  buildExperimentReport,
  fixtureCsv,
  parseReportQuery,
  reportToExportJson,
} from '../../src/server/reports/build-report'
import { analyzeDifferenceFromSummariesNormal } from '../../src/lib/statistics/inference'

const ROOT = path.resolve(__dirname, '../..')

describe('M6 report helpers', () => {
  it('never formats unavailable values as zero', () => {
    expect(formatUsd(null)).toBe('Unavailable')
    expect(formatPct(undefined)).toBe('Unavailable')
    expect(formatCount(null)).toBe('Unavailable')
    expect(formatUsd(0)).toBe('$0.00')
  })

  it('redacts visitor identifiers', () => {
    expect(redactId('vid_abcdefghijklmnop')).toBe('vid_ab…mnop')
    expect(redactId('vid_abcdefghijklmnop')).not.toContain('cdefghij')
  })

  it('validates report query parameters', () => {
    expect(parseReportQuery(new URL('http://x/api?cutoff=nope')).ok).toBe(false)
    expect(parseReportQuery(new URL('http://x/api?source=fixture')).ok).toBe(false)
    expect(parseReportQuery(new URL('http://x/api?page=0')).ok).toBe(false)
    const ok = parseReportQuery(
      new URL('http://x/api?source=fixture&scenario=positive&cutoff=1700000000000'),
    )
    expect(ok.ok).toBe(true)
  })

  it('labels fixture reports and keeps conversion unavailable', async () => {
    const report = await buildExperimentReport({
      env: null,
      version: 1,
      cutoffMs: 1_700_000_000_000,
      source: 'fixture',
      scenario: 'positive',
      page: 1,
    })
    expect(report.ok).toBe(true)
    if (!report.ok) return
    expect(report.provenance).toBe('reference_statistical_fixture')
    expect(report.armSummaries?.A.conversion).toBeNull()
    expect(report.causalTrustworthy).toBe(false)
    expect(report.label).toMatch(/fixture/i)
    const exported = reportToExportJson(report)
    expect(exported).toContain('reference_statistical_fixture')
    expect(exported).not.toMatch(/noshly_visitor_v1|ASSIGNMENT_HMAC|customer_phone/)
  })

  it('reproduces fixture inference from exported summary statistics', () => {
    const seed = FIXTURE_SCENARIOS.positive
    const recomputed = analyzeDifferenceFromSummariesNormal(
      { n: seed.nA, mean: seed.meanA, variance: seed.sdA ** 2 },
      { n: seed.nB, mean: seed.meanB, variance: seed.sdB ** 2 },
    )
    const built = buildFixtureAnalysis('positive')
    expect(recomputed.effect).toBeCloseTo(built.normal.effect ?? NaN, 10)
    expect(recomputed.pTwoSided).toBeCloseTo(built.normal.pTwoSided ?? NaN, 10)
    expect(fixtureCsv('positive')).toContain('reference_statistical_fixture')
  })

  it('returns explicit unavailable storage when env is missing', async () => {
    const report = await buildExperimentReport({
      env: null,
      version: 1,
      cutoffMs: Date.now(),
      source: 'd1',
      scenario: null,
      page: 1,
    })
    expect(report.ok).toBe(false)
    if (report.ok) return
    expect(report.error).toBe('storage_unavailable')
    expect(report.message).toMatch(/not reported as zero/i)
  })

  it('rejects invalid versions', async () => {
    const report = await buildExperimentReport({
      env: null,
      version: 0,
      cutoffMs: Date.now(),
      source: 'fixture',
      scenario: 'positive',
      page: 1,
    })
    expect(report.ok).toBe(false)
  })

  it('validates planner inputs and default calculations', () => {
    expect(validatePlannerInputs({ ...PLANNER_DEFAULTS, sdUsd: 0 }).ok).toBe(false)
    expect(validatePlannerInputs({ ...PLANNER_DEFAULTS, trafficFraction: 0 }).ok).toBe(
      true,
    )
    const planned = runPlanner(PLANNER_DEFAULTS)
    expect(planned.result?.sampleSize.nPerArm).toBe(156_978)
    expect(planned.result?.sampleSize.nPerArm! * 2).toBe(313_956)
    expect(formatRequiredCount(156_977.58976959632)).toBe('156,978')
    expect(requiredVisitorCount(156_977.58976959632)! * 2).toBe(313_956)
    expect(formatCount(156_977.58976959632 * 2)).toBe('313,955')
    expect(planned.result?.equivalenceSampleSize.nPerArm).toBeGreaterThan(1_000_000)
    expect(Number.isInteger(planned.result?.equivalenceSampleSize.nPerArm)).toBe(true)
    const zeroTraffic = runPlanner({ ...PLANNER_DEFAULTS, trafficFraction: 0 })
    expect(zeroTraffic.result?.duration?.status).toBe('infinite')
  })

  it('keeps Chart.js off the SSR module graph', () => {
    const chart = readFileSync(
      path.join(ROOT, 'src/components/reports/ReportChart.tsx'),
      'utf8',
    )
    const route = readFileSync(path.join(ROOT, 'src/routes/reports.$version.tsx'), 'utf8')
    expect(chart).toContain("import('chart.js/auto')")
    expect(chart).toContain('chart?.destroy()')
    expect(chart).not.toMatch(/^import (?!type ).*from ['"]chart\.js/m)
    expect(route).not.toContain('chart.js')
    expect(route).not.toContain('simulator')
    expect(route).not.toContain('monte-carlo')
    expect(route).toContain('Loading report')
    expect(route).toContain('invalid_cutoff')
  })

  it('renders confidence-interval and SRM diagnostic contracts in the views', () => {
    const results = readFileSync(
      path.join(ROOT, 'src/components/reports/ResultsView.tsx'),
      'utf8',
    )
    const quality = readFileSync(
      path.join(ROOT, 'src/components/reports/QualityView.tsx'),
      'utf8',
    )
    const planner = readFileSync(
      path.join(ROOT, 'src/components/reports/PlannerView.tsx'),
      'utf8',
    )
    expect(results).toContain('confidence interval')
    expect(results).toContain('Effect estimate (USD)')
    expect(results).toContain('Practical equivalence judgment')
    expect(results).toContain('Interim analysis')
    expect(results).toContain('not live D1 measurements')
    expect(results).toContain('not proof of no effect')
    expect(quality).toContain('Bucketing SRM')
    expect(quality).toContain('Inclusion SRM')
    expect(quality).toContain('not a')
    expect(planner).toContain('Planning assumptions only')
    expect(planner).toContain('never modifies the frozen v1')
  })

  it('preserves report search params in production-safe validation', async () => {
    const { validateAppSearch } = await import('../../src/lib/search')
    const parsed = validateAppSearch({
      view: 'quality',
      source: 'fixture',
      scenario: 'harmful',
      page: '2',
    })
    expect(parsed.view).toBe('quality')
    expect(parsed.source).toBe('fixture')
    expect(parsed.scenario).toBe('harmful')
    expect(parsed.page).toBe(2)
  })
})
