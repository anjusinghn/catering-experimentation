import { createServerFn } from '@tanstack/react-start'
import { tryGetExperimentEnv } from '../experiment/env'
import { buildExperimentReport, type ReportSource } from './build-report'
import type { FixtureScenario } from '../../lib/reports/fixtures'
import {
  PUBLIC_OBSERVED_REPORT_MESSAGE,
  publicObservedReportBlocked,
} from '../../lib/reports/access'

export const fetchExperimentReport = createServerFn({ method: 'GET' })
  .validator(
    (data: {
      version: number
      cutoffMs: number
      source: ReportSource
      scenario: FixtureScenario | null
      page: number
    }) => data,
  )
  .handler(async ({ data }) => {
    if (publicObservedReportBlocked(data.source)) {
      return {
        ok: false as const,
        status: 403,
        error: 'observed_reports_restricted',
        message: PUBLIC_OBSERVED_REPORT_MESSAGE,
      }
    }
    return buildExperimentReport({
      env: tryGetExperimentEnv(),
      version: data.version,
      cutoffMs: data.cutoffMs,
      source: data.source,
      scenario:
        data.source === 'd1' ? null : (data.scenario ?? 'positive'),
      page: data.page,
    })
  })
