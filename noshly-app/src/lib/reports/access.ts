import type { ReportSource } from '../search'
import { isDevelopmentRuntime } from '../runtime'
import type { FixtureScenario } from './fixtures'

/** Observed live D1 reports stay available locally. Public production demos are synthetic-only. */
export function observedReportsAllowed(): boolean {
  return isDevelopmentRuntime()
}

/** Isolated positive synthetic dataset is the default demonstration report. */
export function defaultReportSource(): ReportSource {
  return 'demo'
}

export function defaultReportScenario(): FixtureScenario {
  return 'positive'
}

export function publicObservedReportBlocked(source: ReportSource): boolean {
  return source === 'd1' && !observedReportsAllowed()
}

export const PUBLIC_OBSERVED_REPORT_MESSAGE =
  'Public demonstration reports use synthetic datasets only. Observed live records are not available on the public report.'

export const DEMO_UNAVAILABLE_FIXTURE_HINT =
  'The isolated positive synthetic dataset is unavailable. Use the labeled reference statistical fixture instead of treating missing results as zero.'
