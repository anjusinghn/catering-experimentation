import { createFileRoute } from '@tanstack/react-router'
import { tryGetExperimentEnv } from '../../server/experiment/env'
import {
  buildExperimentReport,
  fixtureCsv,
  parseReportQuery,
  reportToCsv,
  reportToExportJson,
} from '../../server/reports/build-report'
import { getExperimentVersion } from '../../server/experiment/db'
import { fetchVisitorOutcomes } from '../../server/sql/outcomes'
import { redactId } from '../../lib/reports/format'
import type { FixtureScenario } from '../../lib/reports/fixtures'
import { demoExperimentId } from '../../lib/reports/demo-ids'
import {
  PUBLIC_OBSERVED_REPORT_MESSAGE,
  publicObservedReportBlocked,
} from '../../lib/reports/access'

export const Route = createFileRoute('/api/experiments/$version/report')({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const version = Number(params.version)
        const url = new URL(request.url)
        const parsed = parseReportQuery(url)
        if (!parsed.ok) {
          return Response.json(
            {
              ok: false,
              error: parsed.error,
              message: 'Invalid report parameters. Metrics are unavailable, not zero.',
            },
            { status: 400 },
          )
        }

        const sourceParam = url.searchParams.get('source')
        const source = sourceParam ? parsed.source : 'demo'
        const scenario = sourceParam
          ? parsed.scenario
          : (parsed.scenario ?? 'positive')

        if (publicObservedReportBlocked(source)) {
          return Response.json(
            {
              ok: false,
              error: 'observed_reports_restricted',
              message: PUBLIC_OBSERVED_REPORT_MESSAGE,
            },
            { status: 403 },
          )
        }

        const env = tryGetExperimentEnv()
        const report = await buildExperimentReport({
          env,
          version,
          cutoffMs: parsed.cutoffMs,
          source,
          scenario,
          page: parsed.page,
        })

        if (!report.ok) {
          return Response.json(report, { status: report.status })
        }

        if (parsed.format === 'csv') {
          if (source === 'fixture' && scenario) {
            return new Response(fixtureCsv(scenario as FixtureScenario), {
              headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="fixture-${scenario}.csv"`,
              },
            })
          }
          if (!env) {
            return Response.json(
              {
                ok: false,
                error: 'storage_unavailable',
                message: 'CSV export unavailable because D1 is unavailable.',
              },
              { status: 503 },
            )
          }
          const experimentId =
            source === 'demo' && scenario
              ? demoExperimentId(scenario)
              : 'catering-menu'
          const lookupVersion = source === 'demo' ? 1 : version
          const versionRow = await getExperimentVersion(
            env.DB,
            experimentId,
            lookupVersion,
          )
          const outcomes = versionRow
            ? await fetchVisitorOutcomes(env.DB, versionRow.id, parsed.cutoffMs)
            : []
          const csv = reportToCsv(
            report,
            outcomes.map((r) => ({
              visitor: redactId(r.visitor_id),
              variant: r.variant,
              bookingsCents: r.bookings_cents,
            })),
          )
          return new Response(csv, {
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="outcomes-v${version}.csv"`,
            },
          })
        }

        if (parsed.download) {
          return new Response(reportToExportJson(report), {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Disposition': `attachment; filename="report-v${version}.json"`,
            },
          })
        }

        return Response.json(report, {
          headers: { 'Cache-Control': 'private, no-store' },
        })
      },
    },
  },
})
